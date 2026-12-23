import { PROJECT_STAGES } from '../../shared/projectStages';
import defaults from '../../../../../org/default/organization.json';
import type {
  PlanningBundleData,
  WorkflowBand,
  WorkflowData,
  WorkflowNode,
} from '../../shared/types.js';

export const PDT_LANES: ReadonlyArray<{ id: Exclude<WorkflowBand, 'gate'>; name: string }> = [
  { id: 'biz', name: '产品与市场' },
  { id: 'eng', name: '研发与工程' },
  { id: 'mfg', name: '采购与制造' },
];

export const PDP_STAGES = PROJECT_STAGES.map(s => s.label);
export const LINES = ['便携仪器', '阵列成像', '数采平台'] as const;

export function feishuProjectUrl(workItemId: string, config: unknown = defaults): string {
  const base = (config as { endpoints?: { planningBaseUrl?: unknown } } | null)?.endpoints?.planningBaseUrl;
  const fallback = 'https://planning.example.com';
  let endpoint = fallback;
  if (typeof base === 'string' && base) {
    try {
      const url = new URL(base);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
        endpoint = url.href.replace(/\/+$/, '');
      }
    } catch {
      // An invalid override must not change the neutral destination.
    }
  }
  return `${endpoint}/project/detail/${encodeURIComponent(workItemId)}`;
}

export function getCurrentStage(wf: WorkflowData): string {
  for (const st of wf.stages) {
    if (wf.nodes.some((n) => n.st === st && n.s === 'doing')) return st;
  }
  for (const st of wf.stages) {
    if (wf.nodes.some((n) => n.st === st && n.s !== 'finished')) return st;
  }
  return wf.stages[wf.stages.length - 1] ?? '立项';
}

export interface ActivityPackage {
  id: string;
  title: string;
  stage: string;
  track: WorkflowBand;
  isGate: boolean;
  nodes: WorkflowNode[];
  pre: string[];
  nxt: string[];
}

export function buildPackages(wf: WorkflowData): {
  pkgList: ActivityPackage[];
  pkgById: Record<string, ActivityPackage>;
} {
  const pkgList: ActivityPackage[] = [];
  const pkgById: Record<string, ActivityPackage> = {};
  const nodeToPkg: Record<string, string> = {};
  // Older snapshots attach reviews to functional lanes and can carry
  // additional engineering lane IDs. Keep their original nodes for the drawer.
  const trackOf = (node: WorkflowNode) => node.g === 1 ? 'gate' : node.bd;
  const allTracks = new Set<WorkflowBand>(['gate', 'biz', 'eng', 'mfg', ...wf.nodes.map(trackOf)]);

  for (const st of new Set([...wf.stages, ...wf.nodes.map(n => n.st)])) {
    for (const tr of allTracks) {
      const cellNodes = wf.nodes.filter((n) => n.st === st && trackOf(n) === tr);
      const map = new Map<string, ActivityPackage>();
      for (const n of cellNodes) {
        const key = `${st}|${tr}|${n.pk}`;
        let obj = map.get(key);
        if (!obj) {
          obj = {
            id: key,
            title: n.pk,
            stage: st,
            track: tr,
            isGate: tr === 'gate',
            nodes: [],
            pre: [],
            nxt: [],
          };
          map.set(key, obj);
          pkgList.push(obj);
          pkgById[key] = obj;
        }
        obj.nodes.push(n);
        nodeToPkg[n.k] = key;
      }
    }
  }

  for (const pkg of pkgList) {
    const pre = new Set<string>();
    const nxt = new Set<string>();
    for (const n of pkg.nodes) {
      for (const p of n.pr) {
        const pk = nodeToPkg[p];
        if (pk && pk !== pkg.id) pre.add(pk);
      }
      for (const x of n.nx) {
        const pk = nodeToPkg[x];
        if (pk && pk !== pkg.id) nxt.add(pk);
      }
    }
    pkg.pre = Array.from(pre);
    pkg.nxt = Array.from(nxt);
  }

  return { pkgList, pkgById };
}

export const FLOW_CELL_COLLAPSE_LIMIT = 6;

export interface FlowCellCollapseOptions {
  /** Max items shown in collapsed state (defaults to 6) */
  maxVisible?: number;
  /** Whether the user has manually expanded this cell */
  expanded?: boolean;
  /** Active role filter ('ALL' or a specific role label) */
  roleFilter?: string;
  /** Currently selected package ID (never hidden when collapsed) */
  selectedPkgId?: string | null;
}

export interface FlowCellCollapseResult {
  visible: ActivityPackage[];
  hiddenCount: number;
  totalCount: number;
  isCollapsible: boolean;
}

/**
 * Priority tier for Flow Compactness Plan A cell collapsing:
 * 0 = In-progress (doing) or selected — NEVER hidden
 * 1 = Overdue / delayed active or pending node (s !== 'finished' && dl > 0) — NEVER hidden
 * 2 = Core milestone review (TR/DCP gate) or missing-deliverable / suspect / partial-progress item
 * 3 = Routine finished or not-started item
 */
export function getFlowPackagePriority(
  pkg: ActivityPackage,
  selectedPkgId?: string | null,
): number {
  if (selectedPkgId && pkg.id === selectedPkgId) return 0;
  if (pkg.nodes.some((n) => n.s === 'doing')) return 0;
  if (pkg.nodes.some((n) => n.s !== 'finished' && n.dl > 0)) return 1;

  const hasMissingOrSuspect = pkg.nodes.some(
    (n) => n.sp === 1 || (n.rc > 0 && n.rf < n.rc && n.s === 'finished'),
  );
  if (hasMissingOrSuspect) return 2;

  const doneCount = pkg.nodes.filter((n) => n.s === 'finished').length;
  if (doneCount > 0 && doneCount < pkg.nodes.length) return 2;

  if (
    pkg.isGate &&
    pkg.nodes.some((n) =>
      /\b(TR\d+[A-Z]?|DCP\d*|CDCP|PDCP|ADCP|LDCP|GA)\b/i.test(`${n.t ?? ''} ${pkg.title}`),
    )
  ) {
    return 2;
  }

  return 3;
}

export function selectFlowCellPackages(
  packages: ActivityPackage[],
  options: FlowCellCollapseOptions = {},
): FlowCellCollapseResult {
  const maxVisible = options.maxVisible ?? FLOW_CELL_COLLAPSE_LIMIT;
  const expanded = options.expanded === true;
  const roleFilter = options.roleFilter ?? 'ALL';
  const selectedPkgId = options.selectedPkgId ?? null;

  if (roleFilter !== 'ALL') {
    if (packages.length <= maxVisible) {
      return {
        visible: packages,
        hiddenCount: 0,
        totalCount: packages.length,
        isCollapsible: false,
      };
    }

    const matchingSet = new Set(
      packages.filter((pk) => pk.nodes.some((n) => n.rl === roleFilter)).map((pk) => pk.id),
    );
    const hasSelectedInCell = Boolean(
      selectedPkgId && packages.some((pk) => pk.id === selectedPkgId),
    );

    // Case 1: Zero items match the active role filter in a >6 cell.
    // Keep any selectedPkgId visible and expose a clear "+ 展开其余 N 项" toggle
    // so users can still inspect dimmed items (consistent with <=6 cells).
    if (matchingSet.size === 0) {
      const collapsedVisible = hasSelectedInCell
        ? packages.filter((pk) => pk.id === selectedPkgId)
        : [];
      const hiddenCount = packages.length - collapsedVisible.length;
      if (expanded) {
        return {
          visible: packages,
          hiddenCount,
          totalCount: packages.length,
          isCollapsible: hiddenCount > 0,
        };
      }
      return {
        visible: collapsedVisible,
        hiddenCount,
        totalCount: packages.length,
        isCollapsible: hiddenCount > 0,
      };
    }

    // Preserve any non-matching selectedPkgId in original order so selection is never silently swallowed
    const filteredPool = packages.filter(
      (pk) => matchingSet.has(pk.id) || (hasSelectedInCell && pk.id === selectedPkgId),
    );

    // Case 2: Role-matching count is <= maxVisible -> auto-show all matching (+ selectedPkgId) without collapsing
    if (matchingSet.size <= maxVisible) {
      return {
        visible: filteredPool,
        hiddenCount: 0,
        totalCount: filteredPool.length,
        isCollapsible: false,
      };
    }

    // Case 3: More than maxVisible items still match the role filter -> apply priority collapse to the pool
    return selectFlowCellPackages(filteredPool, {
      maxVisible,
      expanded,
      roleFilter: 'ALL',
      selectedPkgId,
    });
  }

  if (packages.length <= maxVisible) {
    return {
      visible: packages,
      hiddenCount: 0,
      totalCount: packages.length,
      isCollapsible: false,
    };
  }

  const annotated = packages.map((pkg, index) => ({
    pkg,
    index,
    priority: getFlowPackagePriority(pkg, selectedPkgId),
  }));

  // Priority 0 (doing/selected) & Priority 1 (overdue) are NEVER hidden even if > maxVisible
  const mustShow = annotated.filter((item) => item.priority <= 1);
  const optional = annotated
    .filter((item) => item.priority > 1)
    .sort((a, b) => a.priority - b.priority || a.index - b.index);

  const slotsLeft = Math.max(0, maxVisible - mustShow.length);
  const chosenCollapsed = [...mustShow, ...optional.slice(0, slotsLeft)].sort(
    (a, b) => a.index - b.index,
  );
  const hiddenCount = packages.length - chosenCollapsed.length;

  if (hiddenCount <= 0) {
    return {
      visible: packages,
      hiddenCount: 0,
      totalCount: packages.length,
      isCollapsible: false,
    };
  }

  if (expanded) {
    return {
      visible: packages,
      hiddenCount,
      totalCount: packages.length,
      isCollapsible: true,
    };
  }

  return {
    visible: chosenCollapsed.map((item) => item.pkg),
    hiddenCount,
    totalCount: packages.length,
    isCollapsible: true,
  };
}

export function dateToPct(dateStr: string): number {
  const start = Date.UTC(2026, 4, 1);
  const end = Date.UTC(2027, 5, 1);
  const parts = dateStr.split('-').map(Number);
  const y = parts[0] ?? 2026;
  const m = parts[1] ?? 12;
  const d = parts[2] ?? 1;
  return Math.max(0.5, Math.min(98.5, ((Date.UTC(y, m - 1, d) - start) / (end - start)) * 100));
}

const MS_PER_DAY = 86_400_000;
const ROADMAP_PX_PER_DAY = 4;

export function parseRoadmapDate(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

export function createRoadmapTimeline(today: string, dates: readonly string[], quarter = false) {
  const current = new Date(parseRoadmapDate(today));
  const monthStart = (time: number, offset: number) => {
    const date = new Date(time);
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.getTime();
  };
  let start = monthStart(current.getTime(), -6);
  let end = monthStart(current.getTime(), 7);
  for (const date of dates) {
    const time = parseRoadmapDate(date);
    if (!Number.isFinite(time)) continue;
    start = Math.min(start, monthStart(time, 0));
    end = Math.max(end, monthStart(time, 1));
  }
  if (quarter) {
    start = monthStart(start, -(new Date(start).getUTCMonth() % 3));
    end = monthStart(end, (3 - new Date(end).getUTCMonth() % 3) % 3);
  }
  const step = quarter ? 3 : 1;
  const toPixels = (time: number) => (time / MS_PER_DAY) * (quarter ? 2 : ROADMAP_PX_PER_DAY);
  const origin = toPixels(start);
  const months = [];
  for (let time = start; time < end; time = monthStart(time, step)) {
    const label = new Date(time).toISOString().slice(0, 7);
    months.push({
      label: quarter ? `${label.slice(0, 4)} Q${1 + new Date(time).getUTCMonth() / 3}` : label.replace('-', '/'),
      left: toPixels(time) - origin,
      width: toPixels(monthStart(time, step)) - toPixels(time),
      current: current.getTime() >= time && current.getTime() < monthStart(time, step),
    });
  }
  return {
    origin,
    months,
    width: toPixels(end) - origin,
    todayLeft: toPixels(current.getTime()) - origin,
    position: (date: string) => toPixels(parseRoadmapDate(date)) - origin,
  };
}

export function placeRoadmapCards<T>(
  items: readonly T[], position: (item: T) => number, cardWidth: number, gap: number,
) {
  const rowEnds: number[] = [];
  const placed = items.map((item) => {
    const left = position(item);
    const available = rowEnds.findIndex((end) => end + gap <= left);
    const row = available === -1 ? rowEnds.length : available;
    rowEnds[row] = left + cardWidth;
    return { item, left, row };
  });
  return { placed, rowCount: rowEnds.length };
}

export type WaistKind = 'ind' | 'app' | 'fam' | 'line' | 'plat' | 'tp' | 'tech';

export interface WaistSelection {
  kind: WaistKind;
  id: string;
}

export type WaistRelatedSets = Record<WaistKind, Set<string>>;

export function computeWaistRelated(
  pl: PlanningBundleData,
  sel: WaistSelection | null,
): WaistRelatedSets | null {
  if (!sel) return null;
  const { famInd, famApp, famPlat, platTp, tpTech } = pl.links;
  const famToLine: Record<string, string> = {};
  for (const l of pl.lines) {
    for (const f of l.families) {
      famToLine[f.code] = l.code;
    }
  }

  const indToFam: Record<string, Set<string>> = {};
  const appToFam: Record<string, Set<string>> = {};
  const platToFam: Record<string, Set<string>> = {};
  const tpToPlat: Record<string, Set<string>> = {};
  const techToTp: Record<string, Set<string>> = {};

  const add = (m: Record<string, Set<string>>, k: string, v: string) => {
    const s = (m[k] = m[k] ?? new Set());
    s.add(v);
  };
  for (const [fc, arr] of Object.entries(famInd)) {
    for (const x of arr) add(indToFam, x, fc);
  }
  for (const [fc, arr] of Object.entries(famApp)) {
    for (const x of arr) add(appToFam, x, fc);
  }
  for (const [fc, arr] of Object.entries(famPlat)) {
    for (const x of arr) add(platToFam, x, fc);
  }
  for (const [p, arr] of Object.entries(platTp)) {
    for (const x of arr) add(tpToPlat, x, p);
  }
  for (const [tp, arr] of Object.entries(tpTech)) {
    for (const x of arr) add(techToTp, x, tp);
  }

  const rel: WaistRelatedSets = {
    ind: new Set(),
    app: new Set(),
    fam: new Set(),
    line: new Set(),
    plat: new Set(),
    tp: new Set(),
    tech: new Set(),
  };

  const expandFromFams = (fams: Iterable<string>) => {
    for (const fc of fams) {
      rel.fam.add(fc);
      const lnCode = famToLine[fc];
      if (lnCode) rel.line.add(lnCode);
      for (const x of famInd[fc] ?? []) rel.ind.add(x);
      for (const x of famApp[fc] ?? []) rel.app.add(x);
      for (const p of famPlat[fc] ?? []) {
        rel.plat.add(p);
        for (const tp of platTp[p] ?? []) {
          rel.tp.add(tp);
          for (const t of tpTech[tp] ?? []) rel.tech.add(t);
        }
      }
    }
  };

  const { kind, id } = sel;
  rel[kind].add(id);
  if (kind === 'ind') expandFromFams(indToFam[id] ?? []);
  else if (kind === 'app') expandFromFams(appToFam[id] ?? []);
  else if (kind === 'fam') expandFromFams([id]);
  else if (kind === 'line') {
    const ln = pl.lines.find((l) => l.code === id);
    if (ln) expandFromFams(ln.families.map((f) => f.code));
  } else if (kind === 'plat') {
    for (const tp of platTp[id] ?? []) {
      rel.tp.add(tp);
      for (const t of tpTech[tp] ?? []) rel.tech.add(t);
    }
    expandFromFams(platToFam[id] ?? []);
  } else if (kind === 'tp') {
    for (const t of tpTech[id] ?? []) rel.tech.add(t);
    const fams = new Set<string>();
    for (const p of tpToPlat[id] ?? []) {
      rel.plat.add(p);
      for (const fc of platToFam[p] ?? []) fams.add(fc);
    }
    expandFromFams(fams);
  } else if (kind === 'tech') {
    const fams = new Set<string>();
    for (const tp of techToTp[id] ?? []) {
      rel.tp.add(tp);
      for (const p of tpToPlat[tp] ?? []) {
        rel.plat.add(p);
        for (const fc of platToFam[p] ?? []) fams.add(fc);
      }
    }
    expandFromFams(fams);
  }

  return rel;
}

export type TechSelKind = 'tech' | 'tp' | 'plat';

export interface TechSelection {
  kind: TechSelKind;
  id: string;
}

export function computeTechRelated(
  pl: PlanningBundleData,
  sel: TechSelection | null,
): { relTech: Set<string>; relTp: Set<string>; relPlat: Set<string> } | null {
  if (!sel) return null;
  const { tpTech, platTp } = pl.links;
  const techToTp: Record<string, Set<string>> = {};
  const tpToPlat: Record<string, Set<string>> = {};

  for (const [tp, arr] of Object.entries(tpTech)) {
    for (const t of arr) {
      const s = (techToTp[t] = techToTp[t] ?? new Set());
      s.add(tp);
    }
  }
  for (const [p, arr] of Object.entries(platTp)) {
    for (const tp of arr) {
      const s = (tpToPlat[tp] = tpToPlat[tp] ?? new Set());
      s.add(p);
    }
  }

  const relTech = new Set<string>();
  const relTp = new Set<string>();
  const relPlat = new Set<string>();
  const { kind, id } = sel;

  if (kind === 'tech') {
    relTech.add(id);
    for (const tp of techToTp[id] ?? []) {
      relTp.add(tp);
      for (const p of tpToPlat[tp] ?? []) relPlat.add(p);
    }
  } else if (kind === 'tp') {
    relTp.add(id);
    for (const t of tpTech[id] ?? []) relTech.add(t);
    for (const p of tpToPlat[id] ?? []) relPlat.add(p);
  } else if (kind === 'plat') {
    relPlat.add(id);
    for (const tp of platTp[id] ?? []) {
      relTp.add(tp);
      for (const t of tpTech[tp] ?? []) relTech.add(t);
    }
  }

  return { relTech, relTp, relPlat };
}

export function attachDragPan(scroller: HTMLElement): () => void {
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startScroll = 0;
  let ptrId = 0;

  const onDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      e.button !== 0 ||
      target?.closest("button, a, [role='button'], .ipd-l2-card, .ipd-l3-row")
    ) {
      return;
    }
    dragging = true;
    moved = false;
    startX = e.clientX;
    startScroll = scroller.scrollLeft;
    ptrId = e.pointerId;
  };

  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    if (!moved && Math.abs(dx) > 8) {
      moved = true;
      scroller.classList.add('is-panning');
      try {
        scroller.setPointerCapture(ptrId);
      } catch {
        // ignore
      }
    }
    if (moved) {
      scroller.scrollLeft = startScroll - dx;
    }
  };

  const endPan = () => {
    dragging = false;
    moved = false;
    scroller.classList.remove('is-panning');
  };

  scroller.addEventListener('pointerdown', onDown);
  scroller.addEventListener('pointermove', onMove);
  scroller.addEventListener('pointerup', endPan);
  scroller.addEventListener('pointercancel', endPan);

  return () => {
    scroller.removeEventListener('pointerdown', onDown);
    scroller.removeEventListener('pointermove', onMove);
    scroller.removeEventListener('pointerup', endPan);
    scroller.removeEventListener('pointercancel', endPan);
  };
}

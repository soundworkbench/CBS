import type {
  PlanningApplicationGroup,
  PlanningBundleData,
  PlanningBundleResponse,
  PlanningFamily,
  PlanningIndustryGroup,
  PlanningLine,
  PlanningLinks,
  PlanningPlatform,
  PlanningProduct,
  PlanningSeries,
  PlanningSourceStatus,
  PlanningTechDomain,
  PlanningTechItem,
  PlanningTechPlatform,
} from '../shared/types';
import { loadBundledJson } from './seed';

export const PLANNING_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const PLANNING_REFRESH_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MCP_TIMEOUT_MS = 10_000;

export const ARCHITECTURE_VIEW_SPECS = [
  { line_id: 'EL', view: 'electroacoustic' },
  { line_id: 'IM', view: 'imaging' },
  { line_id: 'IM', view: 'noise' },
  { line_id: 'DA', view: 'daq' },
  { line_id: 'DA', view: 'sensor' },
] as const;

export const ARCHITECTURE_VIEWS = [
  'electroacoustic',
  'imaging',
  'noise',
  'daq',
  'sensor',
] as const;

export const CATALOG_LINES = ['L1', 'L2', 'L3', 'L4', 'L5'] as const;

const LINE_META: Record<string, { name: string; short: string }> = {
  L1: { name: '信号产品线', short: '信号' },
  L2: { name: '光测产品线', short: '光测' },
  L3: { name: '噪声产品线', short: '噪声' },
  L4: { name: '示例乙产品线', short: '数采' },
  L5: { name: '传感产品线', short: '传感' },
};

export const TECH_DOMAIN_CONFIG: Record<
  'TD-ACOUSTICS' | 'TD-ALGORITHM' | 'TD-CHIP' | 'TD-OTHER',
  { name: string; ids: string[]; keywords: string[] }
> = {
  'TD-ACOUSTICS': {
    name: '声学',
    ids: ['P-SIM', 'P-EA', 'P-MIC', 'P-ARRAY', 'P-CALIB', 'P-ANECHOIC', 'P-VIB'],
    keywords: ['声学', '信号', '麦克风', '传声器', '声阵', '阵列', '消声', '校准', '声压', '声级', '超声', '振动'],
  },
  'TD-ALGORITHM': {
    name: '算法',
    ids: ['P-BF', 'P-AI', 'P-DSP', 'P-NVH', 'P-LEAK', 'P-PD', 'P-ANOMALY'],
    keywords: ['算法', 'AI', '波束', '成像', '降噪', '异响', '局放', '泄漏', '信号处理', 'DSP', '识别', '诊断', '模型'],
  },
  'TD-CHIP': {
    name: '芯片',
    ids: ['P-ASIC', 'P-FPGA', 'P-ADC', 'P-MEMS', 'P-SOC'],
    keywords: ['芯片', 'FPGA', 'ASIC', 'ADC', 'DAC', 'MEMS', 'SoC', 'MCU', '前置放大', '模拟前端', '电路'],
  },
  'TD-OTHER': {
    name: '其他',
    ids: [],
    keywords: [],
  },
};

export function classifyTechDomain(
  techId: string,
  techName: string,
): 'TD-ACOUSTICS' | 'TD-ALGORITHM' | 'TD-CHIP' | 'TD-OTHER' {
  const upperId = techId.toUpperCase();
  for (const domainId of ['TD-ACOUSTICS', 'TD-ALGORITHM', 'TD-CHIP'] as const) {
    const cfg = TECH_DOMAIN_CONFIG[domainId];
    if (cfg.ids.some((id) => id.toUpperCase() === upperId)) {
      return domainId;
    }
  }
  for (const domainId of ['TD-ACOUSTICS', 'TD-ALGORITHM', 'TD-CHIP'] as const) {
    const cfg = TECH_DOMAIN_CONFIG[domainId];
    if (cfg.keywords.some((kw) => techName.includes(kw))) {
      return domainId;
    }
  }
  return 'TD-OTHER';
}

export function parseMcpResponseBody(contentType: string, rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('MCP_EMPTY_RESPONSE');
  }

  const isSse =
    contentType.toLowerCase().includes('text/event-stream') ||
    trimmed.startsWith('event:') ||
    trimmed.startsWith('data:');

  if (!isSse) {
    return JSON.parse(trimmed) as unknown;
  }

  const events = trimmed.split(/\r?\n\r?\n/);
  let lastParsed: unknown = null;
  for (const block of events) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    if (dataLines.length === 0) continue;
    const joined = dataLines.join('\n');
    if (joined === '[DONE]') continue;
    try {
      const parsed = JSON.parse(joined) as Record<string, unknown>;
      lastParsed = parsed;
      if ('result' in parsed || 'error' in parsed) {
        return parsed;
      }
    } catch {
      // Ignore non-JSON SSE control frames
    }
  }

  if (lastParsed !== null) {
    return lastParsed;
  }
  throw new Error('MCP_SSE_PARSE_FAILED');
}

function unwrapNestedResultEnvelope(obj: Record<string, unknown>): Record<string, unknown> {
  if (
    obj.result &&
    typeof obj.result === 'object' &&
    !Array.isArray(obj.result) &&
    Object.keys(obj.result as Record<string, unknown>).length > 0
  ) {
    return obj.result as Record<string, unknown>;
  }
  return obj;
}

export function unwrapMcpToolResult(rpcPayload: unknown): Record<string, unknown> {
  if (!rpcPayload || typeof rpcPayload !== 'object') {
    throw new Error('MCP_INVALID_RPC_PAYLOAD');
  }
  const obj = rpcPayload as Record<string, unknown>;
  if (obj.error) {
    const errMsg =
      typeof (obj.error as { message?: unknown }).message === 'string'
        ? (obj.error as { message: string }).message
        : 'MCP tool error';
    throw new Error(`MCP_RPC_ERROR: ${errMsg}`);
  }
  const result = obj.result as Record<string, unknown> | undefined;
  if (!result || typeof result !== 'object') {
    throw new Error('MCP_MISSING_RESULT');
  }
  if (result.isError === true) {
    let detail = 'MCP tool returned isError=true';
    if (Array.isArray(result.content)) {
      const texts = result.content
        .map((item) =>
          item && typeof item === 'object' && typeof (item as Record<string, unknown>).text === 'string'
            ? ((item as Record<string, unknown>).text as string).trim()
            : '',
        )
        .filter(Boolean);
      if (texts.length > 0) detail = texts.join(' | ');
    } else if (result.structuredContent && typeof result.structuredContent === 'object') {
      detail = JSON.stringify(result.structuredContent);
    }
    throw new Error(`MCP_TOOL_ERROR: ${detail}`);
  }
  if (
    result.structuredContent &&
    typeof result.structuredContent === 'object' &&
    !Array.isArray(result.structuredContent)
  ) {
    return unwrapNestedResultEnvelope(result.structuredContent as Record<string, unknown>);
  }
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (item && typeof item === 'object') {
        const part = item as Record<string, unknown>;
        if (part.type === 'text' && typeof part.text === 'string') {
          try {
            const parsed = JSON.parse(part.text) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              return unwrapNestedResultEnvelope(parsed as Record<string, unknown>);
            }
          } catch {
            // continue
          }
        }
      }
    }
  }
  return result;
}

export async function callPlanningMcpTool(
  endpointUrl: string,
  token: string,
  toolName: string,
  args: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MCP_TIMEOUT_MS);
  try {
    const res = await fetchImpl(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `${toolName}-${Date.now()}`,
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: args,
        },
      }),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`MCP_HTTP_${res.status}`);
    }
    const contentType = res.headers.get('content-type') ?? 'application/json';
    const rpcPayload = parseMcpResponseBody(contentType, text);
    return unwrapMcpToolResult(rpcPayload);
  } finally {
    clearTimeout(timer);
  }
}

function addLink(map: Record<string, string[]>, key: string, value: string): void {
  if (!key || !value) return;
  const arr = (map[key] = map[key] ?? []);
  if (!arr.includes(value)) arr.push(value);
}

function asArray<T = Record<string, unknown>>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : [];
}

function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val.trim() : fallback;
}

const FAMILY_PREFIX_TO_LINE: Record<string, (typeof CATALOG_LINES)[number]> = {
  EL: 'L1',
  IM: 'L2',
  NO: 'L3',
  DA: 'L4',
  SE: 'L5',
};

function inferCatalogLineFromFamilyCode(familyCode: string): (typeof CATALOG_LINES)[number] | null {
  const prefix = familyCode.trim().toUpperCase().split(/[._-]/)[0] ?? '';
  return FAMILY_PREFIX_TO_LINE[prefix] ?? null;
}

export function buildPlanningBundleFromMcp(
  archResults: Array<{ view: string; payload: Record<string, unknown> }>,
  catalogResults: Array<{ line: string; payload: Record<string, unknown> }>,
  baseFallback?: PlanningBundleData,
): { bundle: PlanningBundleData; revisions: Record<string, number> } {
  const revisions: Record<string, number> = {};
  const indGroups = new Map<string, PlanningIndustryGroup>();
  const appGroups = new Map<string, PlanningApplicationGroup>();
  const linesMap = new Map<string, PlanningLine>();
  const platformsMap = new Map<string, PlanningPlatform>();
  const techPlatformsMap = new Map<string, PlanningTechPlatform>();
  const techItemsMap = new Map<string, PlanningTechItem>();
  const seriesMap = new Map<string, PlanningSeries>();
  const productsMap = new Map<string, PlanningProduct>();
  const cbbsMap = new Map<
    string,
    { id: string; name: string; status?: string; linkedPlatforms?: string[]; note?: string }
  >();
  const links: PlanningLinks = {
    famInd: {},
    famApp: {},
    famPlat: {},
    platTp: {},
    tpTech: {},
  };

  for (const code of CATALOG_LINES) {
    const meta = LINE_META[code]!;
    linesMap.set(code, {
      code,
      name: meta.name,
      short: meta.short,
      desc: '',
      families: [],
    });
  }

  const upsertFamily = (lineCode: string, rawFam: Record<string, unknown>): string => {
    const code = asStr(rawFam.code ?? rawFam.id);
    if (!code) return '';
    const targetLine = linesMap.get(lineCode) ?? {
      code: lineCode,
      name: LINE_META[lineCode]?.name ?? lineCode,
      short: LINE_META[lineCode]?.short ?? lineCode,
      desc: '',
      families: [],
    };
    if (!targetLine.families.some((f) => f.code === code)) {
      targetLine.families.push({
        code,
        name: asStr(rawFam.name, code),
        st: asStr(rawFam.status ?? rawFam.st, '现售'),
        note: asStr(rawFam.note ?? rawFam.description),
      });
    }
    linesMap.set(lineCode, targetLine);
    return code;
  };

  const upsertSeries = (
    rawSer: Record<string, unknown>,
    defaultLine: string,
    defaultFamilyCode = '',
  ): string => {
    const id = asStr(rawSer.id ?? rawSer.code);
    if (!id) return '';
    if (!seriesMap.has(id)) {
      seriesMap.set(id, {
        id,
        name: asStr(rawSer.name, id),
        fc: asStr(rawSer.familyCode ?? rawSer.fc ?? rawSer.family_id, defaultFamilyCode),
        ln: asStr(rawSer.lineCode ?? rawSer.ln, defaultLine),
        res: Boolean(rawSer.inResearch ?? rawSer.res ?? rawSer.status === '在研'),
      });
    }
    return id;
  };

  const upsertProduct = (
    rawProd: Record<string, unknown>,
    defaultFamilyCode = '',
    defaultSeriesId = '',
  ): void => {
    const id = asStr(rawProd.id ?? rawProd.code);
    if (!id || productsMap.has(id)) return;
    productsMap.set(id, {
      id,
      c: asStr(rawProd.code ?? rawProd.c ?? rawProd.model),
      n: asStr(rawProd.name ?? rawProd.n, id),
      fc: asStr(rawProd.familyCode ?? rawProd.fc ?? rawProd.family_id, defaultFamilyCode),
      sr: asStr(rawProd.seriesId ?? rawProd.sr ?? rawProd.series_id, defaultSeriesId),
      st: asStr(rawProd.status ?? rawProd.st, '现售'),
      ns: asStr(rawProd.noteStatus ?? rawProd.ns),
      s: asStr(rawProd.source ?? rawProd.s, '规划中心'),
      u: asStr(rawProd.url ?? rawProd.u),
      tags: Array.isArray(rawProd.tags) ? rawProd.tags.map(String) : undefined,
      maturity: asStr(rawProd.maturity) || undefined,
    });
  };

  for (const { line, payload } of catalogResults) {
    const nestedCatalog =
      payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : null;
    const catalogSources = [payload, nestedCatalog].filter(
      (src): src is Record<string, unknown> => Boolean(src),
    );
    const collectCatalogArrays = (...keys: string[]): Record<string, unknown>[] => {
      const out: Record<string, unknown>[] = [];
      for (const src of catalogSources) {
        for (const key of keys) {
          out.push(...asArray(src[key]));
        }
      }
      return out;
    };

    const rev = payload.revision ?? nestedCatalog?.revision;
    if (typeof rev === 'number') {
      revisions[line] = rev;
    }
    const lineObj = linesMap.get(line) ?? {
      code: line,
      name: asStr(payload.lineName ?? payload.name ?? nestedCatalog?.lineName ?? nestedCatalog?.name, line),
      short: LINE_META[line]?.short ?? line,
      desc: '',
      families: [],
    };
    const desc = asStr(payload.description ?? payload.desc ?? nestedCatalog?.description ?? nestedCatalog?.desc);
    if (desc) lineObj.desc = desc;
    const lineName = asStr(payload.lineName ?? payload.name ?? nestedCatalog?.lineName ?? nestedCatalog?.name);
    if (lineName) lineObj.name = lineName;
    linesMap.set(line, lineObj);

    for (const rawFam of collectCatalogArrays('families')) {
      const famCode = upsertFamily(line, rawFam);
      for (const nestedSer of asArray(rawFam.series)) {
        const serId = upsertSeries(nestedSer, line, famCode);
        for (const nestedProd of asArray(nestedSer.products)) {
          upsertProduct(nestedProd, famCode, serId);
        }
      }
      for (const nestedProd of asArray(rawFam.products)) {
        upsertProduct(nestedProd, famCode);
      }
    }

    for (const rawSer of collectCatalogArrays('series')) {
      const serId = upsertSeries(rawSer, line);
      const serFam = asStr(rawSer.familyCode ?? rawSer.fc ?? rawSer.family_id);
      for (const nestedProd of asArray(rawSer.products)) {
        upsertProduct(nestedProd, serFam, serId);
      }
    }

    for (const rawProd of collectCatalogArrays('products')) {
      upsertProduct(rawProd);
    }
  }

  const fallbackPlatformIds = new Set<string>(
    (baseFallback?.platforms ?? []).map((p) => p.id),
  );
  const pendingAssets: Array<{ parent: string; label: string }> = [];

  for (const { view, payload } of archResults) {
    const nestedData =
      payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : null;
    const nestedArch =
      payload.architecture &&
      typeof payload.architecture === 'object' &&
      !Array.isArray(payload.architecture)
        ? (payload.architecture as Record<string, unknown>)
        : null;
    const rev = payload.revision ?? nestedData?.revision ?? nestedArch?.revision;
    if (typeof rev === 'number') {
      revisions[`arch:${view}`] = rev;
    }

    const archSources = [payload, nestedData, nestedArch].filter(
      (src): src is Record<string, unknown> => Boolean(src),
    );
    const collectArrays = (...keys: string[]): Record<string, unknown>[] => {
      const out: Record<string, unknown>[] = [];
      for (const src of archSources) {
        for (const key of keys) {
          out.push(...asArray(src[key]));
        }
      }
      return out;
    };

    const flatNodes = collectArrays('nodes');
    const nodeKind = (n: Record<string, unknown>): string => asStr(n.type ?? n.kind).toLowerCase();

    const allPlatforms = [
      ...collectArrays('platforms', 'platform'),
      ...flatNodes.filter((n) => ['platform', 'product_platform', 'v_platform'].includes(nodeKind(n))),
    ];
    const allTechPlatforms = [
      ...collectArrays('techPlatforms', 'tech_platform', 'tech_platforms'),
      ...flatNodes.filter((n) => ['tech_platform', 'tp'].includes(nodeKind(n))),
    ];
    const allCoreTechs = [
      ...collectArrays('coreTechs', 'core_tech', 'core_techs', 'technologies'),
      ...flatNodes.filter((n) => ['core_tech', 'tech', 'technology'].includes(nodeKind(n))),
    ];
    const allCbbs = [
      ...collectArrays('companyCbbs', 'company_cbbs', 'cbbs', 'cbb'),
      ...flatNodes.filter((n) => nodeKind(n) === 'cbb'),
    ];
    const allInds = [
      ...collectArrays('industries'),
      ...flatNodes.filter((n) => nodeKind(n) === 'industry'),
    ];
    const allApps = [
      ...collectArrays('applications'),
      ...flatNodes.filter((n) => nodeKind(n) === 'application'),
    ];
    const allArchFamilies = flatNodes.filter((n) => ['family', 'product_family'].includes(nodeKind(n)));
    const allAssets = [
      ...collectArrays('assets'),
      ...flatNodes.filter((n) => nodeKind(n) === 'asset'),
    ];

    for (const rawFam of allArchFamilies) {
      const famCode = asStr(rawFam.code ?? rawFam.id);
      if (!famCode) continue;
      const explicitLine = asStr(rawFam.lineCode ?? rawFam.ln);
      const inferredLine =
        (CATALOG_LINES as readonly string[]).includes(explicitLine)
          ? explicitLine
          : inferCatalogLineFromFamilyCode(famCode);
      if (inferredLine) {
        upsertFamily(inferredLine, rawFam);
      }
    }

    for (const rawAsset of allAssets) {
      const parent = asStr(rawAsset.parent ?? rawAsset.parent_id ?? rawAsset.parentId);
      const label = asStr(rawAsset.name ?? rawAsset.id);
      if (parent && label) {
        pendingAssets.push({ parent, label });
      }
    }

    for (const rawInd of allInds) {
      if (Array.isArray(rawInd.nodes)) {
        const gid = asStr(rawInd.id, asStr(rawInd.name));
        if (!gid) continue;
        const grp = indGroups.get(gid) ?? { id: gid, name: asStr(rawInd.name, gid), nodes: [] };
        for (const child of asArray(rawInd.nodes)) {
          const cid = asStr(child.id);
          if (cid && !grp.nodes.some((x) => x.id === cid)) {
            grp.nodes.push({ id: cid, name: asStr(child.name, cid) });
          }
        }
        indGroups.set(gid, grp);
      } else {
        const id = asStr(rawInd.id);
        if (!id) continue;
        const gid = asStr(rawInd.groupId ?? rawInd.category, 'CI-other');
        const gname = asStr(rawInd.groupName ?? rawInd.categoryName, '行业领域');
        const grp = indGroups.get(gid) ?? { id: gid, name: gname, nodes: [] };
        if (!grp.nodes.some((x) => x.id === id)) {
          grp.nodes.push({ id, name: asStr(rawInd.name, id) });
        }
        indGroups.set(gid, grp);
      }
    }

    for (const rawApp of allApps) {
      if (Array.isArray(rawApp.nodes)) {
        const gid = asStr(rawApp.id, asStr(rawApp.name));
        if (!gid) continue;
        const grp = appGroups.get(gid) ?? { id: gid, name: asStr(rawApp.name, gid), nodes: [] };
        for (const child of asArray(rawApp.nodes)) {
          const cid = asStr(child.id);
          if (cid && !grp.nodes.some((x) => x.id === cid)) {
            grp.nodes.push({ id: cid, name: asStr(child.name, cid) });
          }
        }
        appGroups.set(gid, grp);
      } else {
        const id = asStr(rawApp.id);
        if (!id) continue;
        const gid = asStr(rawApp.groupId ?? rawApp.category, 'A-other');
        const gname = asStr(rawApp.groupName ?? rawApp.categoryName, '应用场景');
        const grp = appGroups.get(gid) ?? { id: gid, name: gname, nodes: [] };
        if (!grp.nodes.some((x) => x.id === id)) {
          grp.nodes.push({ id, name: asStr(rawApp.name, id) });
        }
        appGroups.set(gid, grp);
      }
    }

    for (const p of allPlatforms) {
      const id = asStr(p.id ?? p.code);
      if (!id || platformsMap.has(id)) continue;
      platformsMap.set(id, {
        id,
        name: asStr(p.name, id),
        st: asStr(p.status ?? p.st, '现役 V'),
        owner: asStr(p.owner),
        scope: asStr(p.scope),
        note: asStr(p.note ?? p.description),
        assets: Array.isArray(p.assets) ? p.assets.map(String) : [],
      });
    }

    for (const tp of allTechPlatforms) {
      const id = asStr(tp.id ?? tp.code);
      if (!id || techPlatformsMap.has(id)) continue;
      techPlatformsMap.set(id, {
        id,
        name: asStr(tp.name, id),
        scope: asStr(tp.scope ?? tp.description),
      });
    }

    for (const cbb of allCbbs) {
      const id = asStr(cbb.id ?? cbb.code);
      if (!id) continue;
      const dedupKey = id.toUpperCase();
      const rawPlatforms =
        cbb.linkedPlatforms ?? cbb.platforms ?? cbb.platformIds ?? cbb.platform_ids;
      let linkedPlatforms = Array.isArray(rawPlatforms)
        ? rawPlatforms
            .map((x) =>
              typeof x === 'string'
                ? x.trim()
                : asStr((x as Record<string, unknown>)?.name ?? (x as Record<string, unknown>)?.id),
            )
            .filter(Boolean)
        : undefined;
      if (!linkedPlatforms || linkedPlatforms.length === 0) {
        const parentRef = asStr(cbb.parent ?? cbb.parent_id ?? cbb.parentId);
        if (
          parentRef &&
          (platformsMap.has(parentRef) || fallbackPlatformIds.has(parentRef) || /^V-/i.test(parentRef))
        ) {
          linkedPlatforms = [parentRef];
        }
      }
      const existing = cbbsMap.get(dedupKey);
      if (existing) {
        if (linkedPlatforms && linkedPlatforms.length > 0) {
          existing.linkedPlatforms = Array.from(
            new Set([...(existing.linkedPlatforms ?? []), ...linkedPlatforms]),
          );
        }
        if (!existing.status) {
          const st = asStr(cbb.status ?? cbb.st);
          if (st) existing.status = st;
        }
        if (!existing.note) {
          const note = asStr(cbb.note ?? cbb.reuseNote ?? cbb.description);
          if (note) existing.note = note;
        }
        continue;
      }
      cbbsMap.set(dedupKey, {
        id,
        name: asStr(cbb.name ?? cbb.label, id),
        status: asStr(cbb.status ?? cbb.st) || undefined,
        linkedPlatforms: linkedPlatforms && linkedPlatforms.length > 0 ? linkedPlatforms : undefined,
        note: asStr(cbb.note ?? cbb.reuseNote ?? cbb.description) || undefined,
      });
    }

    for (const t of allCoreTechs) {
      const id = asStr(t.id ?? t.code);
      if (!id) continue;
      const status = asStr(t.status ?? t.st, '待评价');
      const hist = Array.isArray(t.hist) ? t.hist.map(String) : [status];
      if (!techItemsMap.has(id)) {
        techItemsMap.set(id, {
          id,
          name: asStr(t.name, id),
          sourceIds: [id],
          status,
          hist,
          period: asStr(t.period),
          note: asStr(t.note ?? t.description),
          subs: Array.isArray(t.subs) ? t.subs.map(String) : [],
        });
      }
    }

    const rawLinks = payload.links ?? nestedData?.links ?? nestedArch?.links;
    if (rawLinks && !Array.isArray(rawLinks) && typeof rawLinks === 'object') {
      const linkObj = rawLinks as Record<string, unknown>;
      for (const mapKey of ['famInd', 'famApp', 'famPlat', 'platTp', 'tpTech'] as const) {
        const sub = linkObj[mapKey];
        if (sub && typeof sub === 'object' && !Array.isArray(sub)) {
          for (const [k, vals] of Object.entries(sub as Record<string, unknown>)) {
            for (const v of asArray<string>(vals)) {
              addLink(links[mapKey], k, String(v));
            }
          }
        }
      }
    } else if (Array.isArray(rawLinks)) {
      for (const edge of rawLinks as Array<Record<string, unknown>>) {
        const from = asStr(edge.from ?? edge.source);
        const to = asStr(edge.to ?? edge.target);
        const relType = asStr(edge.type ?? edge.relation);
        if (!from || !to) continue;
        if (relType.includes('ind')) addLink(links.famInd, from, to);
        else if (relType.includes('app')) addLink(links.famApp, from, to);
        else if (relType.includes('plat_tp') || (platformsMap.has(from) && techPlatformsMap.has(to))) {
          addLink(links.platTp, from, to);
        } else if (relType.includes('tp_tech') || (techPlatformsMap.has(from) && techItemsMap.has(to))) {
          addLink(links.tpTech, from, to);
        } else if (platformsMap.has(to)) {
          addLink(links.famPlat, from, to);
        }
      }
    }
  }

  for (const { parent, label } of pendingAssets) {
    const plat = platformsMap.get(parent);
    if (plat) {
      const assets = (plat.assets = plat.assets ?? []);
      if (!assets.includes(label)) {
        assets.push(label);
      }
    }
  }

  const domainBuckets: Record<
    'TD-ACOUSTICS' | 'TD-ALGORITHM' | 'TD-CHIP' | 'TD-OTHER',
    PlanningTechDomain
  > = {
    'TD-ACOUSTICS': { id: 'TD-ACOUSTICS', name: '声学', techs: [] },
    'TD-ALGORITHM': { id: 'TD-ALGORITHM', name: '算法', techs: [] },
    'TD-CHIP': { id: 'TD-CHIP', name: '芯片', techs: [] },
    'TD-OTHER': { id: 'TD-OTHER', name: '其他', techs: [] },
  };
  for (const tech of techItemsMap.values()) {
    const domainId = classifyTechDomain(tech.id, tech.name);
    domainBuckets[domainId].techs.push(tech);
  }

  const techDomains = Object.values(domainBuckets);
  const hasLiveLinks =
    Object.keys(links.famPlat).length > 0 || Object.keys(links.tpTech).length > 0;
  const resolvedLinks = hasLiveLinks ? links : (baseFallback?.links ?? links);

  const fallbackLineByCode = new Map<string, PlanningLine>(
    (baseFallback?.lines ?? []).map((l) => [l.code, l]),
  );
  const resolvedLines = Array.from(linesMap.values()).map((lineObj) => {
    const fbLine = fallbackLineByCode.get(lineObj.code);
    if (lineObj.families.length === 0 && fbLine && fbLine.families.length > 0) {
      return {
        ...lineObj,
        name: lineObj.name || fbLine.name,
        desc: lineObj.desc || fbLine.desc,
        families: fbLine.families,
      };
    }
    if (!lineObj.desc && fbLine?.desc) {
      return { ...lineObj, desc: fbLine.desc };
    }
    return lineObj;
  });

  const resolvedPlatforms = (() => {
    if (platformsMap.size === 0) return baseFallback?.platforms ?? [];
    if (hasLiveLinks || !baseFallback?.platforms || baseFallback.platforms.length === 0) {
      return Array.from(platformsMap.values());
    }
    const merged = new Map<string, PlanningPlatform>();
    for (const fbPlat of baseFallback.platforms) {
      merged.set(fbPlat.id, { ...fbPlat, assets: [...(fbPlat.assets ?? [])] });
    }
    for (const [id, livePlat] of platformsMap.entries()) {
      const prev = merged.get(id);
      if (prev) {
        const liveAssets = livePlat.assets ?? [];
        merged.set(id, {
          ...prev,
          name: livePlat.name || prev.name,
          st: livePlat.st || prev.st,
          owner: livePlat.owner || prev.owner,
          scope: livePlat.scope || prev.scope,
          note: livePlat.note || prev.note,
          assets: liveAssets.length > 0 ? liveAssets : prev.assets,
        });
      } else {
        merged.set(id, livePlat);
      }
    }
    return Array.from(merged.values());
  })();

  const resolvedTechPlatforms = (() => {
    if (techPlatformsMap.size === 0) return baseFallback?.techPlatforms ?? [];
    if (hasLiveLinks || !baseFallback?.techPlatforms || baseFallback.techPlatforms.length === 0) {
      return Array.from(techPlatformsMap.values());
    }
    const merged = new Map<string, PlanningTechPlatform>();
    for (const fbTp of baseFallback.techPlatforms) {
      merged.set(fbTp.id, { ...fbTp });
    }
    for (const [id, liveTp] of techPlatformsMap.entries()) {
      const prev = merged.get(id);
      merged.set(
        id,
        prev
          ? {
              ...prev,
              name: liveTp.name || prev.name,
              scope: liveTp.scope || prev.scope,
            }
          : liveTp,
      );
    }
    return Array.from(merged.values());
  })();

  const bundle: PlanningBundleData = {
    meta: {
      version: 'owner',
      updatedAt: new Date().toISOString(),
      source: 'planning-center-mcp',
    },
    industries:
      indGroups.size > 0 ? Array.from(indGroups.values()) : (baseFallback?.industries ?? []),
    applications:
      appGroups.size > 0 ? Array.from(appGroups.values()) : (baseFallback?.applications ?? []),
    lines: resolvedLines,
    platforms: resolvedPlatforms,
    techPlatforms: resolvedTechPlatforms,
    techDomains: techItemsMap.size > 0 ? techDomains : (baseFallback?.techDomains ?? techDomains),
    cbbs: cbbsMap.size > 0 ? Array.from(cbbsMap.values()) : (baseFallback?.cbbs ?? []),
    series: seriesMap.size > 0 ? Array.from(seriesMap.values()) : (baseFallback?.series ?? []),
    products:
      productsMap.size > 0 ? Array.from(productsMap.values()) : (baseFallback?.products ?? []),
    links: resolvedLinks,
  };

  return { bundle, revisions };
}

interface PlanningCacheState {
  bundle: PlanningBundleData;
  revisions: Record<string, number>;
  sourceStatus: PlanningSourceStatus;
  cachedAtMs: number;
  lastForcedRefreshMs: number;
}

let memoryPlanningCache: PlanningCacheState | null = null;
let cachedDevPlanningSeed: PlanningBundleData | null = null;
let inflightPlanningFetch: Promise<PlanningBundleResponse> | null = null;

export function resetPlanningCacheForTests(): void {
  memoryPlanningCache = null;
  inflightPlanningFetch = null;
}

function loadDevPlanningSeed(): PlanningBundleData {
  if (!cachedDevPlanningSeed) {
    cachedDevPlanningSeed = loadBundledJson<PlanningBundleData>('dev-planning.json');
  }
  return structuredClone(cachedDevPlanningSeed);
}

export function resolvePlanningMcpEndpoint(
  env: Record<string, string | undefined> = process.env,
): string {
  const explicitUrl = (env.PLANNING_MCP_URL ?? '').trim();
  if (explicitUrl) return explicitUrl;
  const base = (env.PLANNING_MCP_BASE_URL ?? 'https://planning.example.com')
    .trim()
    .replace(/\/+$/, '');
  return `${base}/api/data/mcp`;
}

export async function getPlanningBundle(
  options: {
    forceRefresh?: boolean;
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  } = {},
): Promise<PlanningBundleResponse> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now();
  const forceRefresh = Boolean(options.forceRefresh);
  const token = (env.PLANNING_MCP_TOKEN ?? '').trim();
  const endpointUrl = resolvePlanningMcpEndpoint(env);

  if (!token) {
    const seed = loadDevPlanningSeed();
    return {
      ...seed,
      sourceStatus: 'dev-fallback',
      cachedAt: new Date(nowMs).toISOString(),
      revisions: { L1: 1, L2: 1, L3: 1, L4: 1, L5: 1 },
    };
  }

  if (memoryPlanningCache) {
    const cacheFresh = nowMs - memoryPlanningCache.cachedAtMs < PLANNING_CACHE_TTL_MS;
    const inRefreshCooldown =
      forceRefresh && nowMs - memoryPlanningCache.lastForcedRefreshMs < PLANNING_REFRESH_COOLDOWN_MS;
    if ((!forceRefresh && cacheFresh) || inRefreshCooldown) {
      return {
        ...memoryPlanningCache.bundle,
        sourceStatus: 'cached',
        cachedAt: new Date(memoryPlanningCache.cachedAtMs).toISOString(),
        revisions: memoryPlanningCache.revisions,
      };
    }
  }

  if (inflightPlanningFetch) {
    return inflightPlanningFetch;
  }

  const fetchPromise = (async (): Promise<PlanningBundleResponse> => {
    try {
      const [archSettled, catalogSettled] = await Promise.all([
        Promise.allSettled(
          ARCHITECTURE_VIEW_SPECS.map(async ({ line_id, view }) => ({
            view,
            payload: await callPlanningMcpTool(
              endpointUrl,
              token,
              'planning_get_architecture',
              { line_id, view, version: 'owner' },
              fetchImpl,
            ),
          })),
        ),
        Promise.allSettled(
          CATALOG_LINES.map(async (line) => ({
            line,
            payload: await callPlanningMcpTool(
              endpointUrl,
              token,
              'planning_get_catalog',
              { line_id: line, version: 'owner' },
              fetchImpl,
            ),
          })),
        ),
      ]);

      const archResults: Array<{ view: string; payload: Record<string, unknown> }> = [];
      for (const r of archSettled) {
        if (r.status === 'fulfilled') archResults.push(r.value);
      }
      const catalogResults: Array<{ line: string; payload: Record<string, unknown> }> = [];
      for (const r of catalogSettled) {
        if (r.status === 'fulfilled') catalogResults.push(r.value);
      }

      if (archResults.length === 0 && catalogResults.length === 0) {
        throw new Error('MCP_ALL_CALLS_FAILED');
      }

      const isCompleteLive =
        archResults.length === ARCHITECTURE_VIEW_SPECS.length &&
        catalogResults.length === CATALOG_LINES.length;

      const seedBase = (() => {
        try {
          return loadDevPlanningSeed();
        } catch {
          return undefined;
        }
      })();
      const fallbackBase = !isCompleteLive && memoryPlanningCache
        ? memoryPlanningCache.bundle
        : seedBase;
      const { bundle, revisions } = buildPlanningBundleFromMcp(
        archResults,
        catalogResults,
        fallbackBase,
      );

      if (isCompleteLive) {
        const nextCache: PlanningCacheState = {
          bundle,
          revisions,
          sourceStatus: 'live',
          cachedAtMs: nowMs,
          lastForcedRefreshMs: forceRefresh ? nowMs : (memoryPlanningCache?.lastForcedRefreshMs ?? 0),
        };
        memoryPlanningCache = nextCache;

        return {
          ...bundle,
          sourceStatus: 'live',
          cachedAt: new Date(nowMs).toISOString(),
          revisions,
        };
      }

      // Partial MCP failure: never poison or overwrite the 10-minute healthy live cache
      const mergedRevisions = memoryPlanningCache
        ? { ...memoryPlanningCache.revisions, ...revisions }
        : revisions;
      return {
        ...bundle,
        sourceStatus: 'degraded',
        cachedAt: new Date(nowMs).toISOString(),
        revisions: mergedRevisions,
      };
    } catch {
      if (memoryPlanningCache) {
        return {
          ...memoryPlanningCache.bundle,
          sourceStatus: 'degraded',
          cachedAt: new Date(memoryPlanningCache.cachedAtMs).toISOString(),
          revisions: memoryPlanningCache.revisions,
        };
      }
      const seed = loadDevPlanningSeed();
      return {
        ...seed,
        sourceStatus: 'dev-fallback',
        cachedAt: new Date(nowMs).toISOString(),
        revisions: { L1: 1, L2: 1, L3: 1, L4: 1, L5: 1 },
      };
    } finally {
      inflightPlanningFetch = null;
    }
  })();

  inflightPlanningFetch = fetchPromise;
  return fetchPromise;
}

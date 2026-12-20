import {
  hasContactData,
  type ShellAdapterActor,
  type ShellPendingSummary,
  type ShellSearchContext,
  type ShellSearchResult,
  type WorkbenchRegistration,
} from '../../../workbench-shell/src/shared/registration';
import { QMS_ALL_ACCESS_ROLES, QMS_INSPECTION_READ_ROLES } from './roles';

export const QMS_WORKBENCH_ICON = 'shield-check' as const;

export const QMS_ROUTES = {
  root: '/qms',
  dashboard: '/qms/dashboard',
  rma: '/qms/rma',
  inspections: '/qms/inspections',
  ncr: '/qms/ncr',
  capa: '/qms/capa',
  scar: '/qms/scar',
  supplierQuality: '/qms/supplier-quality',
  documents: '/qms/documents',
  audits: '/qms/audits',
  training: '/qms/training',
  overview: '/qms/overview',
} as const;

export interface QmsSearchEntry {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly detail: string;
  readonly keywords: readonly string[];
}

const QMS_SEARCH_CATALOG: readonly QmsSearchEntry[] = [
  {
    id: 'qms:dashboard',
    label: '质量总览',
    path: QMS_ROUTES.dashboard,
    detail: '质量工作台 · 总览指标与待办概览',
    keywords: ['质量总览', '总览', '质量', 'dashboard', 'qms'],
  },
  {
    id: 'qms:rma',
    label: '客诉客退',
    path: QMS_ROUTES.rma,
    detail: '质量总览 · 客诉台账与拆检看板',
    keywords: ['客诉', '客退', '拆检', '售后', 'rma'],
  },
  {
    id: 'qms:inspections',
    label: '检验检测',
    path: QMS_ROUTES.inspections,
    detail: '问题闭环 · 来料/过程/出货检验、SIP 模板与首批追踪',
    keywords: ['检验检测', '问题闭环', '来料检验', '过程检验', '出货检验', 'sip', '首批追踪', 'inspections'],
  },
  {
    id: 'qms:ncr',
    label: '不合格品',
    path: QMS_ROUTES.ncr,
    detail: '问题闭环 · 不合格品评审与处置',
    keywords: ['不合格品', '问题闭环', '评审', '处置', 'ncr'],
  },
  {
    id: 'qms:capa',
    label: '纠正预防',
    path: QMS_ROUTES.capa,
    detail: '问题闭环 · 根因分析与纠正预防措施',
    keywords: ['纠正预防', '问题闭环', '根因', '预防', 'capa'],
  },
  {
    id: 'qms:scar',
    label: '供应改善',
    path: QMS_ROUTES.scar,
    detail: '供应质量 · 供应商异常整改闭环',
    keywords: ['供应改善', '供应质量', '供应商', '整改', 'scar'],
  },
  {
    id: 'qms:supplier-quality',
    label: '供应绩效',
    path: QMS_ROUTES.supplierQuality,
    detail: '供应质量 · 绩效评分与冻结审批',
    keywords: ['供应商', '评分', '风险预警', '优选冻结', '绩效'],
  },
  {
    id: 'qms:training',
    label: '培训签收',
    path: QMS_ROUTES.training,
    detail: '体系合规 · 质量体系文件宣贯与签收',
    keywords: ['培训签收', '体系合规', '培训', '签收', 'training'],
  },
  {
    id: 'qms:documents',
    label: '体系文件',
    path: QMS_ROUTES.documents,
    detail: '体系合规 · 受控文库与复审提醒',
    keywords: ['体系合规', '体系文件', 'documents'],
  },
  {
    id: 'qms:audits',
    label: '内外审核',
    path: QMS_ROUTES.audits,
    detail: '体系合规 · 审核计划、不符合项与迎审资料',
    keywords: ['体系合规', '内外审核', 'audits'],
  },
  {
    id: 'qms:overview',
    label: '系统蓝图',
    path: QMS_ROUTES.overview,
    detail: '质量工作台 · 架构与演进蓝图（只读）',
    keywords: ['系统蓝图', '蓝图', '架构', 'overview', 'blueprint'],
  },
];

const DEFAULT_SEARCH_TIMEOUT_MS = 1_500;
const PENDING_CACHE_TTL_MS = 15_000;

export interface QmsPendingFetcher {
  (actor?: ShellAdapterActor): Promise<ShellPendingSummary>;
}

interface PendingCacheEntry {
  readonly expiresAt: number;
  readonly value: ShellPendingSummary;
}

const pendingCache = new Map<string, PendingCacheEntry>();

export function clearQmsPendingCache(): void {
  pendingCache.clear();
}

function sanitizeSearchText(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

function isSafeSearchResult(item: ShellSearchResult): boolean {
  return !hasContactData(item.id)
    && !hasContactData(item.label)
    && !hasContactData(item.path)
    && !hasContactData(item.detail ?? '');
}

function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function createQmsSearchAdapter(options?: {
  timeoutMs?: number;
  extraProvider?: (query: string, signal: AbortSignal) => Promise<ShellSearchResult[]>;
}) {
  const timeoutMs = Math.max(50, options?.timeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS);
  return async function searchQms(
    query: string,
    signal?: AbortSignal,
    context?: ShellSearchContext,
  ): Promise<ShellSearchResult[]> {
    const effectiveSignal = signal ?? (context && 'signal' in context ? context.signal : undefined);
    if (effectiveSignal?.aborted) {
      throw createAbortError('质量工作台检索已取消');
    }

    const normalized = sanitizeSearchText(query).toLowerCase();
    if (!normalized) return [];

    // Guard against contact / PII queries leaking into external providers.
    if (hasContactData(normalized)) return [];

    const controller = new AbortController();
    const onParentAbort = () => controller.abort(effectiveSignal?.reason ?? createAbortError('检索已取消'));
    effectiveSignal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => {
      controller.abort(createAbortError('质量工作台检索超时'));
    }, timeoutMs);

    try {
      const localMatches: ShellSearchResult[] = QMS_SEARCH_CATALOG
        .filter((entry) =>
          entry.label.toLowerCase().includes(normalized)
          || entry.detail.toLowerCase().includes(normalized)
          || entry.keywords.some((kw) => kw.toLowerCase().includes(normalized)),
        )
        .map(({ id, label, path, detail }) => ({ id, label, path, detail }));

      let extraMatches: ShellSearchResult[] = [];
      if (options?.extraProvider) {
        extraMatches = await new Promise<ShellSearchResult[]>((resolve, reject) => {
          if (controller.signal.aborted) {
            reject(controller.signal.reason ?? createAbortError('质量工作台检索超时'));
            return;
          }
          const onAbort = () => reject(controller.signal.reason ?? createAbortError('质量工作台检索超时'));
          controller.signal.addEventListener('abort', onAbort, { once: true });
          options.extraProvider!(normalized, controller.signal).then(
            (rows) => {
              controller.signal.removeEventListener('abort', onAbort);
              resolve(rows);
            },
            (err) => {
              controller.signal.removeEventListener('abort', onAbort);
              reject(err);
            },
          );
        });
      }

      const seen = new Set<string>();
      const merged: ShellSearchResult[] = [];
      for (const item of [...localMatches, ...extraMatches]) {
        if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
        if (!isSafeSearchResult(item)) continue;
        seen.add(item.id);
        merged.push({
          id: item.id,
          label: sanitizeSearchText(item.label).slice(0, 100),
          path: item.path,
          ...(item.detail ? { detail: sanitizeSearchText(item.detail).slice(0, 300) } : {}),
        });
        if (merged.length >= 30) break;
      }
      return merged;
    } finally {
      clearTimeout(timer);
      effectiveSignal?.removeEventListener('abort', onParentAbort);
    }
  };
}

export function createQmsPendingCountAdapter(options?: {
  ttlMs?: number;
  now?: () => number;
  fetcher?: QmsPendingFetcher;
}) {
  const ttlMs = Math.max(1_000, options?.ttlMs ?? PENDING_CACHE_TTL_MS);
  const now = options?.now ?? (() => Date.now());
  const fetcher: QmsPendingFetcher = options?.fetcher ?? (async () => ({ count: 0, items: [] }));

  return async function getQmsPendingCount(actor?: ShellAdapterActor): Promise<ShellPendingSummary> {
    const cacheKey = actor?.userId ? `user:${actor.userId}` : 'anonymous';
    const currentTime = now();
    const cached = pendingCache.get(cacheKey);
    if (cached && cached.expiresAt > currentTime) {
      return { count: cached.value.count, items: cached.value.items.map((item) => ({ ...item })) };
    }
    const fresh = await fetcher(actor);
    const sanitized: ShellPendingSummary = {
      count: Math.max(0, Math.trunc(fresh.count)),
      items: fresh.items.slice(0, 30).map((item) => ({ ...item })),
    };
    pendingCache.set(cacheKey, { expiresAt: currentTime + ttlMs, value: sanitized });
    return { count: sanitized.count, items: sanitized.items.map((item) => ({ ...item })) };
  };
}

export const QMS_SHELL_DOMAIN = {
  id: 'qms',
  layoutMode: 'inset',
  displayTitle: '质量工作台',
  shortName: '质量',
  group: 'core-process',
  basePath: QMS_ROUTES.root,
  requiredRoles: [...new Set([...QMS_ALL_ACCESS_ROLES, ...QMS_INSPECTION_READ_ROLES])],
  menus: [
    {
      key: 'summary',
      label: '质量总览',
      path: QMS_ROUTES.root,
      icon: QMS_WORKBENCH_ICON,
      children: [
        { key: 'dashboard', label: '质量总览', path: QMS_ROUTES.dashboard },
        { key: 'rma', label: '客诉客退', path: QMS_ROUTES.rma },
      ],
    },
    {
      key: 'issues',
      label: '问题闭环',
      path: '/qms/issues',
      icon: 'alert-circle',
      children: [
        { key: 'inspections', label: '检验检测', path: QMS_ROUTES.inspections },
        { key: 'ncr', label: '不合格品', path: QMS_ROUTES.ncr },
        { key: 'capa', label: '纠正预防', path: QMS_ROUTES.capa },
      ],
    },
    {
      key: 'supplier',
      label: '供应质量',
      path: '/qms/supplier',
      icon: 'package-check',
      children: [
        { key: 'scar', label: '供应改善', path: QMS_ROUTES.scar },
        { key: 'supplier-quality', label: '供应绩效', path: QMS_ROUTES.supplierQuality },
      ],
    },
    {
      key: 'compliance',
      label: '体系合规',
      path: '/qms/compliance',
      icon: 'book-open',
      children: [
        { key: 'documents', label: '体系文件', path: QMS_ROUTES.documents },
        { key: 'training', label: '培训签收', path: QMS_ROUTES.training },
        { key: 'audits', label: '内外审核', path: QMS_ROUTES.audits },
      ],
    },
  ],
  settings: [
    {
      key: 'overview',
      label: '系统蓝图',
      path: QMS_ROUTES.overview,
      scope: 'workbench',
      section: 'tools',
      icon: 'map',
    },
  ],
} as const;

export const QMS_WORKBENCH_REGISTRATION: WorkbenchRegistration = {
  id: QMS_SHELL_DOMAIN.id,
  layoutMode: QMS_SHELL_DOMAIN.layoutMode,
  displayTitle: QMS_SHELL_DOMAIN.displayTitle,
  shortName: QMS_SHELL_DOMAIN.shortName,
  group: QMS_SHELL_DOMAIN.group,
  basePath: QMS_SHELL_DOMAIN.basePath,
  requiredRoles: [...QMS_SHELL_DOMAIN.requiredRoles],
  menus: QMS_SHELL_DOMAIN.menus.map((menu) => ({
    key: menu.key,
    label: menu.label,
    path: menu.path,
    icon: menu.icon,
    children: menu.children.map((child) => ({
      key: child.key,
      label: child.label,
      path: child.path,
    })),
  })),
  settings: QMS_SHELL_DOMAIN.settings.map((setting) => ({
    key: setting.key,
    label: setting.label,
    path: setting.path,
    scope: setting.scope,
    section: setting.section,
    icon: setting.icon,
  })),
  searchAdapter: createQmsSearchAdapter(),
  pendingCountAdapter: createQmsPendingCountAdapter(),
};

export interface QmsShellRegistry {
  register(registration: WorkbenchRegistration): () => void;
  getSnapshot(): readonly { id: string }[];
}

export function registerQmsNavigation(
  registry?: QmsShellRegistry,
  overrides?: Partial<Pick<WorkbenchRegistration, 'prefetch' | 'searchAdapter' | 'pendingCountAdapter'>>,
): (() => void) | undefined {
  if (!registry) return undefined;
  try {
    if (registry.getSnapshot().some((item) => item.id === QMS_WORKBENCH_REGISTRATION.id)) {
      return undefined;
    }
    return registry.register({
      ...QMS_WORKBENCH_REGISTRATION,
      ...overrides,
    });
  } catch {
    return undefined;
  }
}

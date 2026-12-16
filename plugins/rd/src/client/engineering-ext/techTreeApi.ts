import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';

export const TECH_TREE_STATUSES = ['已成熟', '需迭代', '规划方向', '未掌握'] as const;
export type TechTreeStatus = (typeof TECH_TREE_STATUSES)[number];

export type TechTreeNodeKind = 'domain' | 'technology' | 'subtechnology';
export type TechTreeLinkType = 'platform_tech' | 'tech_product' | 'tech_cbb';

export interface TechTreeTrlSummary {
  techCode: string;
  currentTrl: number;
  targetTrlForNpi: number;
  riskFlag: string | null;
  npiBlocked: boolean;
  assessedAt: string | null;
}

export interface TechTreeCbbLink {
  sapCode: string;
  name?: string;
  distinctFinishedCount?: number | null;
  note?: string;
}

export interface TechTreeSubNodeView {
  nodeCode: string;
  domainCode: string;
  parentCode: string;
  displayName: string;
  statuses: string[];
  ownerRole: string;
  summary: string;
  lockVersion: number;
  sortOrder: number;
}

export interface TechTreeTechNodeView {
  nodeCode: string;
  domainCode: string;
  parentCode: string;
  displayName: string;
  statuses: string[];
  trlTechCode: string | null;
  trlSummary: TechTreeTrlSummary | null;
  cbbLinks: TechTreeCbbLink[];
  linkedProducts: string[];
  productCount: number;
  ownerRole: string;
  summary: string;
  lockVersion: number;
  sortOrder: number;
  subtechnologies: TechTreeSubNodeView[];
}

export interface TechTreeDomainView {
  nodeCode: string;
  displayName: string;
  ownerRole: string;
  summary: string;
  lockVersion: number;
  sortOrder: number;
  technologies: TechTreeTechNodeView[];
}

export interface TechTreePlatformView {
  platformCode: string;
  displayName: string;
  technicalScope: string;
  ownerRole: string;
  lockVersion: number;
  sortOrder: number;
  technologyCodes: string[];
  technologies: string[];
  productCount: number;
}

export interface TechTreeNormalizedData {
  domains: TechTreeDomainView[];
  platforms: TechTreePlatformView[];
  totalDomains: number;
  totalTechnologies: number;
  totalSubtechnologies: number;
  totalPlatforms: number;
  trlLinkedCount: number;
  cbbLinkedCount: number;
}

export interface TechTreeNodeUpsertInput {
  node_code: string;
  node_kind: TechTreeNodeKind;
  parent_code?: string | null;
  domain_code: string;
  display_name: string;
  statuses?: string[];
  trl_tech_code?: string | null;
  owner_role?: string;
  summary?: string;
  sort_order?: number;
  expected_lock_version?: number;
}

export interface TechTreePlatformUpsertInput {
  platform_code: string;
  display_name: string;
  technical_scope?: string;
  owner_role?: string;
  sort_order?: number;
  technology_codes?: string[];
  expected_lock_version?: number;
}

export interface TechTreeLinkMutateInput {
  operation: 'link' | 'unlink';
  link_type: TechTreeLinkType;
  source_code: string;
  target_code: string;
  note?: string;
  trl_tech_code?: string | null;
}

export interface TechTreeApiClient {
  getTechTree(options?: { refresh?: '1' }): Promise<TechTreeNormalizedData>;
  upsertNode(input: TechTreeNodeUpsertInput): Promise<unknown>;
  upsertPlatform(input: TechTreePlatformUpsertInput): Promise<unknown>;
  linkCbb(input: TechTreeLinkMutateInput): Promise<unknown>;
  syncFromPlanning(input?: Record<string, unknown>): Promise<unknown>;
}

export class TechTreeApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'TechTreeApiError';
    this.status = status;
    this.code = code;
  }
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

function asNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.map((item) => String(item).trim()).filter(Boolean);
}

function normalizeTrlSummary(raw: unknown, fallbackCode?: string | null): TechTreeTrlSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const currentTrl = asNumber(obj.currentTrl ?? obj.current_trl, NaN);
  if (!Number.isFinite(currentTrl)) return null;
  const targetTrl = asNumber(obj.targetTrlForNpi ?? obj.target_trl_for_npi, 6);
  return {
    techCode: asString(obj.techCode ?? obj.tech_code, fallbackCode ?? ''),
    currentTrl,
    targetTrlForNpi: targetTrl,
    riskFlag: asString(obj.riskFlag ?? obj.risk_flag) || null,
    npiBlocked:
      typeof obj.npiBlocked === 'boolean'
        ? obj.npiBlocked
        : typeof obj.npi_blocked === 'boolean'
          ? obj.npi_blocked
          : currentTrl < targetTrl,
    assessedAt: asString(obj.assessedAt ?? obj.assessed_at) || null,
  };
}

function normalizeCbbLinks(raw: unknown): TechTreeCbbLink[] {
  if (!Array.isArray(raw)) return [];
  const items: TechTreeCbbLink[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string' && entry.trim()) {
      items.push({ sapCode: entry.trim() });
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const sapCode = asString(obj.sapCode ?? obj.sap_code ?? obj.target_code ?? obj.code);
      if (!sapCode) continue;
      const finished = obj.distinctFinishedCount ?? obj.distinct_finished_count;
      items.push({
        sapCode,
        name: asString(obj.name ?? obj.display_name) || undefined,
        distinctFinishedCount:
          finished !== null && finished !== undefined && Number.isFinite(Number(finished))
            ? Number(finished)
            : null,
        note: asString(obj.note) || undefined,
      });
    }
  }
  return items;
}

/**
 * Normalizes both RD SSOT (`rdWorkbench:techTreeGet`) responses and Planning-compatible
 * `{ domains, platforms }` projections into one consistent view model.
 */
export function normalizeTechTreeResponse(raw: unknown): TechTreeNormalizedData {
  const root = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawLinks = Array.isArray(root.links) ? (root.links as Array<Record<string, unknown>>) : [];

  const cbbLinksByTech = new Map<string, TechTreeCbbLink[]>();
  const productLinksByTech = new Map<string, string[]>();
  const techCodesByPlatform = new Map<string, string[]>();

  for (const link of rawLinks) {
    const type = asString(link.link_type ?? link.linkType);
    const src = asString(link.source_code ?? link.sourceCode);
    const tgt = asString(link.target_code ?? link.targetCode);
    if (!src || !tgt) continue;
    if (type === 'tech_cbb') {
      const arr = cbbLinksByTech.get(src) ?? [];
      if (!arr.some((x) => x.sapCode === tgt)) {
        arr.push({ sapCode: tgt, note: asString(link.note) || undefined });
      }
      cbbLinksByTech.set(src, arr);
    } else if (type === 'tech_product') {
      const arr = productLinksByTech.get(src) ?? [];
      if (!arr.includes(tgt)) arr.push(tgt);
      productLinksByTech.set(src, arr);
    } else if (type === 'platform_tech') {
      const arr = techCodesByPlatform.get(src) ?? [];
      if (!arr.includes(tgt)) arr.push(tgt);
      techCodesByPlatform.set(src, arr);
    }
  }

  const rawDomains = Array.isArray(root.domains)
    ? (root.domains as Array<Record<string, unknown>>)
    : [];

  const techNameByCode = new Map<string, string>();
  const domains: TechTreeDomainView[] = [];
  let totalTechnologies = 0;
  let totalSubtechnologies = 0;
  let trlLinkedCount = 0;
  let cbbLinkedCount = 0;

  for (let dIdx = 0; dIdx < rawDomains.length; dIdx += 1) {
    const dom = rawDomains[dIdx]!;
    const domainCode = asString(dom.node_code ?? dom.nodeCode ?? dom.id, `DOM-${dIdx + 1}`);
    const domainName = asString(dom.display_name ?? dom.displayName ?? dom.name, domainCode);
    const rawTechs = Array.isArray(dom.technologies)
      ? (dom.technologies as Array<Record<string, unknown>>)
      : Array.isArray(dom.children)
        ? (dom.children as Array<Record<string, unknown>>)
        : [];

    const technologies: TechTreeTechNodeView[] = [];
    for (let tIdx = 0; tIdx < rawTechs.length; tIdx += 1) {
      const tech = rawTechs[tIdx]!;
      const techCode = asString(tech.node_code ?? tech.nodeCode ?? tech.id, `${domainCode}-T${tIdx + 1}`);
      const techName = asString(tech.display_name ?? tech.displayName ?? tech.name, techCode);
      techNameByCode.set(techCode, techName);

      const statuses = asStringArray(tech.statuses_json ?? tech.statuses);
      const trlTechCode = asString(tech.trl_tech_code ?? tech.trlTechCode) || null;
      const trlSummary = normalizeTrlSummary(tech.trlSummary ?? tech.trl_summary, trlTechCode);

      const inlineCbbs = normalizeCbbLinks(tech.cbbLinks ?? tech.cbb_links ?? tech.linkedCbbs);
      const linkCbbs = cbbLinksByTech.get(techCode) ?? [];
      const mergedCbbs = [...inlineCbbs];
      for (const lc of linkCbbs) {
        if (!mergedCbbs.some((x) => x.sapCode === lc.sapCode)) mergedCbbs.push(lc);
      }

      const inlineProducts = asStringArray(
        tech.linkedProductCodes ?? tech.linked_product_codes ?? tech.linkedProducts ?? tech.linked_products,
      );
      const linkProducts = productLinksByTech.get(techCode) ?? [];
      const mergedProducts = Array.from(new Set([...inlineProducts, ...linkProducts]));
      const productCount = Math.max(
        mergedProducts.length,
        asNumber(tech.productCount ?? tech.product_count, 0),
      );

      const rawSubs = Array.isArray(tech.subtechnologies)
        ? (tech.subtechnologies as Array<Record<string, unknown>>)
        : Array.isArray(tech.children)
          ? (tech.children as Array<Record<string, unknown>>)
          : [];

      const subtechnologies: TechTreeSubNodeView[] = rawSubs.map((sub, sIdx) => {
        const subCode = asString(
          sub.node_code ?? sub.nodeCode ?? sub.id,
          `${techCode}-S${sIdx + 1}`,
        );
        return {
          nodeCode: subCode,
          domainCode,
          parentCode: techCode,
          displayName: asString(sub.display_name ?? sub.displayName ?? sub.name, subCode),
          statuses: asStringArray(sub.statuses_json ?? sub.statuses),
          ownerRole: asString(sub.owner_role ?? sub.ownerRole, '研发工程师'),
          summary: asString(sub.summary),
          lockVersion: asNumber(sub.lock_version ?? sub.lockVersion, 1),
          sortOrder: asNumber(sub.sort_order ?? sub.sortOrder, sIdx),
        };
      });

      totalTechnologies += 1;
      totalSubtechnologies += subtechnologies.length;
      if (trlSummary || trlTechCode) trlLinkedCount += 1;
      if (mergedCbbs.length > 0) cbbLinkedCount += 1;

      technologies.push({
        nodeCode: techCode,
        domainCode,
        parentCode: domainCode,
        displayName: techName,
        statuses,
        trlTechCode: trlTechCode ?? trlSummary?.techCode ?? null,
        trlSummary,
        cbbLinks: mergedCbbs,
        linkedProducts: mergedProducts,
        productCount,
        ownerRole: asString(tech.owner_role ?? tech.ownerRole, '研发架构师'),
        summary: asString(tech.summary),
        lockVersion: asNumber(tech.lock_version ?? tech.lockVersion, 1),
        sortOrder: asNumber(tech.sort_order ?? tech.sortOrder, tIdx),
        subtechnologies,
      });
    }

    domains.push({
      nodeCode: domainCode,
      displayName: domainName,
      ownerRole: asString(dom.owner_role ?? dom.ownerRole, '技术领域负责人'),
      summary: asString(dom.summary),
      lockVersion: asNumber(dom.lock_version ?? dom.lockVersion, 1),
      sortOrder: asNumber(dom.sort_order ?? dom.sortOrder, dIdx),
      technologies,
    });
  }

  const rawPlatforms = Array.isArray(root.platforms)
    ? (root.platforms as Array<Record<string, unknown>>)
    : [];

  const platforms: TechTreePlatformView[] = rawPlatforms.map((plat, pIdx) => {
    const platformCode = asString(
      plat.platform_code ?? plat.platformCode ?? plat.id,
      `PLAT-${pIdx + 1}`,
    );
    const inlineTechCodes = asStringArray(plat.technologyCodes ?? plat.technology_codes);
    const linkTechCodes = techCodesByPlatform.get(platformCode) ?? [];
    const technologyCodes = Array.from(new Set([...inlineTechCodes, ...linkTechCodes]));
    const inlineTechLabels = asStringArray(
      plat.technologyNames ?? plat.technology_names ?? plat.technologies,
    );
    const resolvedLabels =
      inlineTechLabels.length > 0
        ? inlineTechLabels
        : technologyCodes.map((code) => techNameByCode.get(code) ?? code);

    return {
      platformCode,
      displayName: asString(plat.display_name ?? plat.displayName ?? plat.name, platformCode),
      technicalScope: asString(plat.technical_scope ?? plat.technicalScope ?? plat.scope),
      ownerRole: asString(plat.owner_role ?? plat.ownerRole, '系统架构师'),
      lockVersion: asNumber(plat.lock_version ?? plat.lockVersion, 1),
      sortOrder: asNumber(plat.sort_order ?? plat.sortOrder, pIdx),
      technologyCodes,
      technologies: resolvedLabels,
      productCount: asNumber(plat.productCount ?? plat.product_count, 0),
    };
  });

  return {
    domains,
    platforms,
    totalDomains: domains.length,
    totalTechnologies,
    totalSubtechnologies,
    totalPlatforms: platforms.length,
    trlLinkedCount,
    cbbLinkedCount,
  };
}

let activeTechTreeHostClient: APIClientLike | null = null;

export function setTechTreeApiClient(client: APIClientLike | null): void {
  activeTechTreeHostClient = client;
}

type UseApiClientHook = () => APIClientLike | null;

function resolveHostUseApiClient(): UseApiClientHook | null {
  try {
    if (typeof require === 'function') {
      const mod = require('@nocobase/client') as { useAPIClient?: UseApiClientHook };
      if (typeof mod?.useAPIClient === 'function') return mod.useAPIClient;
    }
  } catch {
    // Peer dependency absent in standalone tests
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  return typeof nbGlobal?.useAPIClient === 'function' ? nbGlobal.useAPIClient : null;
}

function unwrapData<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in (payload as Record<string, unknown>) &&
    (payload as Record<string, unknown>).data !== undefined
  ) {
    return (payload as Record<string, unknown>).data as T;
  }
  return payload as T;
}

function extractError(status: number, payload: unknown, fallback: string): { code: string; message: string } {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, any> | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    `TECH_TREE_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    fallback;
  return { code, message };
}

export function createTechTreeApi(
  hostClient: APIClientLike | null = activeTechTreeHostClient,
): TechTreeApiClient {
  async function request<T>(options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  }): Promise<T> {
    const method = options.method ?? 'GET';
    const client = hostClient ?? activeTechTreeHostClient;

    if (client && typeof client.request === 'function') {
      try {
        const res = await client.request({
          url: `rdWorkbench:${options.action}`,
          method: method.toLowerCase(),
          params: options.params,
          data: options.data,
        });
        return unwrapData<T>(res.data);
      } catch (err: any) {
        if (canceled(err)) throw err;
        const status = Number(err?.response?.status ?? err?.status ?? 500);
        const { code, message } = extractError(
          status,
          err?.response?.data,
          err?.message || `请求失败 (${status})`,
        );
        throw new TechTreeApiError(status, code, message);
      }
    }

    const search = new URLSearchParams();
    if (options.params) {
      for (const [k, v] of Object.entries(options.params)) {
        if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
      }
    }
    const qs = search.toString();
    const endpoint = `/api/rdWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    const init: RequestInit = { method, credentials: 'same-origin', headers };
    if (method === 'POST' && options.data !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.data);
    }
    const response = await fetch(endpoint, init);
    let raw: unknown = null;
    try {
      raw = await response.json();
    } catch {
      raw = null;
    }
    if (!response.ok) {
      const { code, message } = extractError(response.status, raw, `请求失败 (${response.status})`);
      throw new TechTreeApiError(response.status, code, message);
    }
    return unwrapData<T>(raw);
  }

  return {
    getTechTree: async (options) => {
      const raw = await request<unknown>({
        action: 'techTreeGet',
        method: 'GET',
        params: options?.refresh ? { refresh: '1' } : undefined,
      });
      return normalizeTechTreeResponse(raw);
    },
    upsertNode: (input) =>
      request({
        action: 'techTreeNodeUpsert',
        method: 'POST',
        data: input,
      }),
    upsertPlatform: (input) =>
      request({
        action: 'techTreeNodeUpsert',
        method: 'POST',
        data: { node_kind: 'platform', ...input },
      }),
    linkCbb: (input) =>
      request({
        action: 'techTreeLinkCbb',
        method: 'POST',
        data: input,
      }),
    syncFromPlanning: (input = {}) =>
      request({
        action: 'techTreeSyncFromPlanning',
        method: 'POST',
        data: input,
      }),
  };
}

export function useTechTreeApi(explicitClient?: APIClientLike | null): TechTreeApiClient {
  let contextClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      contextClient = hostHook();
    } catch {
      contextClient = null;
    }
  }
  const resolved = explicitClient ?? contextClient;

  useEffect(() => {
    if (resolved) setTechTreeApiClient(resolved);
  }, [resolved]);

  return useMemo(() => createTechTreeApi(resolved), [resolved]);
}

registerTransport(setTechTreeApiClient);

import type { Database } from '@nocobase/database';
import {
  INSIGHT_ALLOWED_SECTIONS,
  INSIGHT_SYNC_STATUSES,
  type InsightAllowedSection,
  type InsightSyncStatus,
  type InsightSyncStatusResponse,
  type InsightSyncWatermarkRecord,
} from '../../shared/insight-actions/index';
import {
  defaultDnsLookup,
  isExplicitLoopbackHost,
  validateInsightEndpointTarget,
  type DnsLookupFn,
} from '../intel-intake/ssrf-guard';
import {
  assertAllowedInsightSection,
  buildTxOpts,
  InsightActionsError,
  toPlainRow,
} from './errors';
import { INSIGHT_EVIDENCE_HOSTS, INSIGHT_EVIDENCE_ORIGINS } from './evidence-locators';
import { makeTimeoutError, pinnedHttpGet, raceWithAbort, readResponseWithLimit } from './http-transport';
import {
  assertNoFormulaInjection,
  hasPeoplePath,
  safeCursor,
  safeDate,
  sanitizeUpstreamRows,
  scrubInlinePiiText,
  stripUpstreamPii,
} from './payload-guards';
import {
  applySignalPage,
  isDeletedSignal,
  normalizeStructuredSignal,
  readPendingSignals,
  readSignalSourceId,
  retainPendingSignals,
  type StructuredInsightSignal,
} from './structured-signals';

export {
  assertNoFormulaInjection,
  sanitizeUpstreamRows,
  scrubInlinePiiText,
  stripUpstreamPii,
};

export const INSIGHT_DATA_API_PREFIX = '/api/data/v1';
export const DEFAULT_INSIGHT_DATA_API_URL = new URL(INSIGHT_DATA_API_PREFIX, INSIGHT_EVIDENCE_ORIGINS[0]).href;
const DATA_API_HOSTS: readonly string[] = INSIGHT_EVIDENCE_HOSTS;
const TAXONOMY_ARRAY_FIELDS = ['productLines', 'productFamilies', 'segments', 'industries', 'applications'] as const;
export const DATA_API_TIMEOUT_MS = 8_000;
export const DATA_API_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB
export const DEFAULT_FETCH_SECTIONS: readonly InsightAllowedSection[] = [
  'tenders',
  'products',
  'news',
  'exhibitions',
];

export interface DataApiEnv {
  INSIGHT_CENTER_DATA_API_URL?: string;
  INSIGHT_CENTER_DATA_API_TOKEN?: string;
  INSIGHT_CENTER_ALLOW_LOCALHOST?: string;
}

export interface DataApiClientDeps {
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  env?: DataApiEnv;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface SectionFetchResult {
  section: InsightAllowedSection;
  items: StructuredInsightSignal[];
  deletedIds: ReadonlySet<string>;
  fetchedCount: number;
  nextCursor: string | null;
  asOf: string | null;
}

export interface InsightDataFetchBundleResult {
  configured: boolean;
  mode: 'live_api' | 'local_signals_only';
  endpointHost: string | null;
  watermarks: SyncCheckpoint[];
  data: StructuredInsightSignal[];
  message: string;
}

export function normalizeInsightDataApiBaseUrl(rawUrl?: string | null): string {
  const source = rawUrl?.trim() || DEFAULT_INSIGHT_DATA_API_URL;
  try {
    const parsed = new URL(source);
    const rawPath = /^[a-z]+:\/\/[^/\\?#]+([^?#]*)$/i.exec(source)?.[1];
    if (source.length > 1024 || rawPath === undefined || parsed.username || parsed.password || parsed.search ||
        parsed.hash || /[\r\n\t]/.test(source)) {
      throw new Error();
    }
    if (hasPeoplePath(rawPath)) {
      throw new InsightActionsError('FORBIDDEN_INSIGHT_SECTION', 400, '安全红线：禁止请求 people 路径');
    }
    if (!['', '/', INSIGHT_DATA_API_PREFIX].includes(rawPath) ||
        (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) throw new Error();
    return `${parsed.origin}${INSIGHT_DATA_API_PREFIX}`;
  } catch (err) {
    if (err instanceof InsightActionsError) throw err;
    throw new InsightActionsError('SSRF_ENDPOINT_BLOCKED', 400, '洞察中心 Data API 地址或路径无效');
  }
}

export function buildInsightDataSubpathUrl(baseRaw: string | undefined, subpath: string): string {
  const cleanSub = subpath.trim().replace(/^\/+|\/+$/g, '');
  const section = cleanSub === 'sections' ? cleanSub : assertAllowedInsightSection(cleanSub);
  return `${normalizeInsightDataApiBaseUrl(baseRaw)}/${section}`;
}

function checkedEndpointHost(url: URL, deps: DataApiClientDeps): string {
  const host = url.hostname;
  const testLoopback = process.env.NODE_ENV === 'test' &&
    deps.env?.INSIGHT_CENTER_ALLOW_LOCALHOST === 'true' &&
    isExplicitLoopbackHost(host.replace(/^\[|\]$/g, ''));
  if (testLoopback) return host;
  if (!DATA_API_HOSTS.includes(host)) {
    throw new InsightActionsError('SSRF_HOST_NOT_ALLOWED', 400, '洞察中心 Data API 主机不在白名单内');
  }
  if (url.protocol !== 'https:' || url.port) {
    throw new InsightActionsError('SSRF_ENDPOINT_BLOCKED', 400, '洞察中心 Data API 必须使用标准 HTTPS 端口');
  }
  return host;
}

export async function fetchInsightDataSection(
  rawSection: string,
  options: { cursor?: string | null; updatedSince?: string | null; limit?: number } = {},
  deps: DataApiClientDeps = {},
): Promise<SectionFetchResult> {
  const section = assertAllowedInsightSection(rawSection);
  const env = deps.env ?? (process.env as DataApiEnv);
  const token = String(env.INSIGHT_CENTER_DATA_API_TOKEN ?? '').trim();
  if (!token) {
    throw new InsightActionsError(
      'DATA_API_NOT_CONFIGURED',
      503,
      '未配置 INSIGHT_CENTER_DATA_API_TOKEN，无法直连洞察中心 Data API',
    );
  }

  const targetUrl = new URL(buildInsightDataSubpathUrl(env.INSIGHT_CENTER_DATA_API_URL, section));
  const host = checkedEndpointHost(targetUrl, deps);
  const dnsLookup = deps.dnsLookup ?? defaultDnsLookup;
  // Taxonomy is an unpaginated snapshot endpoint with no query parameters.
  const cursor = section === 'taxonomy' ? null : safeCursor(options.cursor);
  if (cursor) targetUrl.searchParams.set('cursor', cursor);
  const updatedSince = section === 'taxonomy' ? null : safeDate(options.updatedSince);
  if (updatedSince) targetUrl.searchParams.set('updated_since', updatedSince);
  if (section !== 'taxonomy' && options.limit && Number.isInteger(options.limit) && options.limit > 0) {
    targetUrl.searchParams.set('limit', String(Math.min(options.limit, 100)));
  }

  const timeoutMs = deps.timeoutMs ?? DATA_API_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? DATA_API_MAX_BYTES;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'SoundWorkbench-RD-Workbench-InsightActions/1.0 (read-only)',
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let rawText: string;
  let status: number;
  try {
    const validatedTarget = await raceWithAbort(
      validateInsightEndpointTarget(targetUrl.toString(), {
        INSIGHT_CENTER_ALLOWED_HOSTS: host,
        INSIGHT_CENTER_ALLOW_LOCALHOST: String(!DATA_API_HOSTS.includes(host)),
      }, dnsLookup),
      controller.signal,
      timeoutMs,
    ).catch((err: unknown) => {
      if (err instanceof InsightActionsError) throw err;
      const failure = err as { code?: string; status?: number };
      throw new InsightActionsError(
        failure.code ?? 'SSRF_ENDPOINT_BLOCKED', failure.status ?? 400, '洞察中心端点校验失败',
      );
    });
    if (deps.fetchImpl) {
      let resp: Response;
      try {
        resp = await raceWithAbort(deps.fetchImpl(targetUrl.toString(), {
          method: 'GET',
          headers,
          redirect: 'error',
          signal: controller.signal,
        }), controller.signal, timeoutMs);
      } catch (err: any) {
        if (controller.signal.aborted || err?.name === 'AbortError') throw makeTimeoutError(timeoutMs);
        throw new InsightActionsError(
          'UPSTREAM_FETCH_FAILED',
          502,
          `洞察中心 ${section} 拉取失败`,
        );
      }
      if (resp.status >= 300 && resp.status < 400) {
        throw new InsightActionsError(
          'SSRF_REDIRECT_BLOCKED',
          502,
          '洞察中心返回 3xx 重定向，为防止令牌泄露与 SSRF 已拦截',
        );
      }
      status = resp.status;
      rawText = resp.ok || (cursor && status === 400)
        ? await readResponseWithLimit(resp, maxBytes, controller.signal, timeoutMs) : '';
    } else {
      const res = await pinnedHttpGet(targetUrl, headers, {
        dnsLookup,
        allowLoopback: validatedTarget.allowLoopbackAtConnect,
        requireLoopbackOnly: validatedTarget.requireLoopbackOnly,
        maxBytes,
        signal: controller.signal,
        timeoutMs,
      });
      status = res.status;
      rawText = res.text;
    }
    if (cursor && (status === 410 || (status === 400 && isInvalidUpstreamCursor(rawText)))) {
      throw new InsightActionsError('UPSTREAM_CURSOR_EXPIRED', 502, '洞察中心分页游标已到期');
    }
    if (status < 200 || status >= 300) {
      throw new InsightActionsError('UPSTREAM_HTTP_ERROR', 502, `洞察中心 ${section} 返回 HTTP ${status}`);
    }
  } finally {
    clearTimeout(timer);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new InsightActionsError('UPSTREAM_INVALID_JSON', 502, `洞察中心 ${section} 响应不是合法 JSON`);
  }

  const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
  const rawArr = section === 'taxonomy'
    ? readTaxonomyRows(obj)
    : Array.isArray(parsed) ? parsed : Array.isArray(obj?.items) ? obj.items : obj?.data;
  if (!Array.isArray(rawArr)) {
    throw new InsightActionsError('UPSTREAM_INVALID_SHAPE', 502, `洞察中心 ${section} 响应缺少数组数据`);
  }

  const rawRecords = rawArr.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === 'object' && !Array.isArray(item),
  );
  const deletedIds = new Set<string>();
  const activeRows = rawRecords.flatMap((row) => {
    const id = readSignalSourceId(section, row);
    if (!id) return [];
    if (isDeletedSignal(row)) {
      deletedIds.add(id);
      return [];
    }
    return [{ ...row, source_id: id }];
  });
  const sanitized = sanitizeUpstreamRows(activeRows, `洞察中心 ${section}`);
  const items = sanitized.flatMap((row) => {
    const signal = normalizeStructuredSignal(section, row);
    return signal ? [signal] : [];
  });

  const rawCursor = section === 'taxonomy' ? null : obj?.nextCursor ?? obj?.next_cursor;
  const nextCursor = safeCursor(rawCursor);
  if (rawCursor != null && rawCursor !== '' && (!nextCursor || nextCursor === cursor)) {
    throw new InsightActionsError('UPSTREAM_INVALID_CURSOR', 502, '洞察中心返回异常分页游标');
  }
  const asOf = [obj?.asOf, obj?.as_of, obj?.syncedAt, obj?.synced_at].map(safeDate).find(Boolean) ?? null;
  return { section, items, deletedIds, fetchedCount: rawRecords.length, nextCursor, asOf };
}

function readTaxonomyRows(snapshot: Record<string, unknown> | null): unknown[] | null {
  const arrays = TAXONOMY_ARRAY_FIELDS.map((field) => snapshot?.[field]);
  if (!arrays.every(Array.isArray)) return null;
  return arrays.flat();
}

function isInvalidUpstreamCursor(text: string): boolean {
  try {
    return JSON.parse(text)?.code === 'invalid_cursor';
  } catch {
    return false;
  }
}

export function mapWatermarkRow(raw: Record<string, unknown>): InsightSyncWatermarkRecord {
  const allowedStatus = INSIGHT_SYNC_STATUSES.find((status) => status === raw.last_status);
  return {
    id: Number(raw.id) || 0,
    section: assertAllowedInsightSection(raw.section),
    last_as_of: safeDate(raw.last_as_of),
    last_synced_at: safeDate(raw.last_synced_at),
    last_status: allowedStatus ?? 'idle',
    fetched_count: Math.max(0, Number(raw.fetched_count) || 0),
    last_error: raw.last_error ? '上次同步异常' : null,
    created_at: safeDate(raw.created_at ?? raw.createdAt) ?? '',
    updated_at: safeDate(raw.updated_at ?? raw.updatedAt) ?? '',
  };
}

async function readWatermarks(db: Database, tx?: unknown): Promise<Record<string, unknown>[]> {
  const model = db.getCollection('rd_insight_sync_watermarks')?.model;
  if (!model) return [];
  return (await model.findAll({ order: [['section', 'ASC']], ...buildTxOpts(tx) })).map(toPlainRow);
}

interface SyncCheckpoint {
  section: InsightAllowedSection;
  cursor_value: string | null;
  cursor_updated_since: string | null;
  last_as_of: string | null;
  last_synced_at: string | null;
  fetched_count: number;
  pending_signals_json: StructuredInsightSignal[];
}

export async function upsertSyncWatermark(db: Database, input: SyncCheckpoint, tx: unknown): Promise<void> {
  const model = db.getCollection('rd_insight_sync_watermarks')?.model;
  if (typeof model?.upsert !== 'function') {
    throw new InsightActionsError('COLLECTION_NOT_READY', 500, '洞察同步水位表无法执行原子更新');
  }
  const section = assertAllowedInsightSection(input.section);
  const now = new Date();
  await model.upsert({
    section,
    cursor_value: safeCursor(input.cursor_value),
    cursor_updated_since: input.cursor_updated_since ? new Date(input.cursor_updated_since) : null,
    last_as_of: safeDate(input.last_as_of),
    last_synced_at: input.last_synced_at ? new Date(input.last_synced_at) : null,
    updated_at: now,
    last_status: 'ok' as InsightSyncStatus,
    fetched_count: input.fetched_count,
    pending_signals_json: retainPendingSignals([...readPendingSignals(section, input.pending_signals_json).values()]),
    last_error: null,
  }, { conflictFields: ['section'], ...buildTxOpts(tx) });
}

export async function getInsightSyncStatus(
  db: Database,
  deps: DataApiClientDeps = {},
): Promise<InsightSyncStatusResponse> {
  const env = deps.env ?? (process.env as DataApiEnv);
  const token = String(env.INSIGHT_CENTER_DATA_API_TOKEN ?? '').trim();
  let host: string | null = null;
  try {
    if (token) host = checkedEndpointHost(new URL(normalizeInsightDataApiBaseUrl(env.INSIGHT_CENTER_DATA_API_URL)), deps);
  } catch {
    host = null;
  }
  const watermarks = (await readWatermarks(db))
    .filter((row) => INSIGHT_ALLOWED_SECTIONS.some((section) => section === row.section))
    .map(mapWatermarkRow);
  if (!token) {
    return {
      configured: false,
      mode: 'local_signals_only',
      endpoint_host: null,
      allowed_sections: INSIGHT_ALLOWED_SECTIONS,
      watermarks,
      message: '未配置 INSIGHT_CENTER_DATA_API_TOKEN，当前运行在仅本地情报模式（无缝兼容本地情报/RMA/认证/TRL）',
    };
  }
  return {
    configured: true,
    mode: 'live_api',
    endpoint_host: host,
    allowed_sections: INSIGHT_ALLOWED_SECTIONS,
    watermarks,
    message: `已配置洞察中心只读 Data API（${host ?? 'insights'}），允许白名单栏目：${INSIGHT_ALLOWED_SECTIONS.join(', ')}`,
  };
}

export async function fetchInsightDataBundle(
  db: Database,
  options: { sections?: string[]; maxPages?: number } = {},
  deps: DataApiClientDeps = {},
  tx?: unknown,
): Promise<InsightDataFetchBundleResult> {
  const requested = options.sections?.length ? options.sections : DEFAULT_FETCH_SECTIONS;
  const validatedSections = [...new Set(requested.map(assertAllowedInsightSection))];
  const maxPages = options.maxPages ?? 1;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 5) {
    throw new InsightActionsError('INVALID_SCAN_INPUT', 400, 'maxPages 必须为 1 至 5 的整数');
  }
  const data: StructuredInsightSignal[] = [];
  const watermarks: SyncCheckpoint[] = [];
  const env = deps.env ?? (process.env as DataApiEnv);
  if (!env.INSIGHT_CENTER_DATA_API_TOKEN?.trim()) {
    return {
      configured: false,
      mode: 'local_signals_only',
      endpointHost: null,
      watermarks,
      data,
      message: '未配置 INSIGHT_CENTER_DATA_API_TOKEN，已降级为仅本地情报模式生成研发行动建议',
    };
  }

  const endpointHost = checkedEndpointHost(new URL(normalizeInsightDataApiBaseUrl(env.INSIGHT_CENTER_DATA_API_URL)), deps);
  const previous = new Map((await readWatermarks(db, tx)).map((row) => [row.section, row]));
  for (const section of validatedSections) {
    const checkpoint = previous.get(section);
    let cursor = safeCursor(checkpoint?.cursor_value);
    const lastSyncedAt = safeDate(checkpoint?.last_synced_at);
    const updatedSince = cursor ? safeDate(checkpoint?.cursor_updated_since) : lastSyncedAt;
    let asOf = cursor ? safeDate(checkpoint?.last_as_of) : null;
    const visited = new Set<string>();
    let fetchedCount = 0;
    const pending = readPendingSignals(section, checkpoint?.pending_signals_json);
    for (let page = 0; page < maxPages; page += 1) {
      if (cursor) visited.add(cursor);
      const result = await fetchInsightDataSection(section, { cursor, updatedSince }, deps).catch((err: unknown) => {
        if (page === 0 && err instanceof InsightActionsError && err.code === 'UPSTREAM_CURSOR_EXPIRED') {
          visited.clear();
          return fetchInsightDataSection(section, { updatedSince }, deps);
        }
        throw err;
      });
      fetchedCount += result.fetchedCount;
      applySignalPage(pending, result.items, result.deletedIds);
      // Earlier pages may predate changes inserted behind the cursor during the scan.
      if (result.asOf && (!asOf || result.asOf < asOf)) asOf = result.asOf;
      cursor = result.nextCursor;
      if (!cursor) break;
      if (visited.has(cursor)) {
        throw new InsightActionsError('UPSTREAM_INVALID_CURSOR', 502, '洞察中心返回重复分页游标');
      }
    }
    const signals = [...pending.values()];
    data.push(...signals);
    watermarks.push({
      section,
      cursor_value: cursor,
      cursor_updated_since: cursor ? updatedSince : null,
      last_as_of: asOf,
      last_synced_at: cursor ? lastSyncedAt : asOf ?? new Date().toISOString(),
      fetched_count: fetchedCount,
      pending_signals_json: signals,
    });
  }

  return {
    configured: true,
    mode: 'live_api',
    endpointHost,
    watermarks,
    data,
    message: `已从洞察中心（${endpointHost}）读取 ${validatedSections.length} 个白名单栏目`,
  };
}

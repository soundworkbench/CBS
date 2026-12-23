import { createHash } from 'node:crypto';
import {
  assertSyncSection, ChangedAtSchema, ENTITY_SCHEMAS, INSIGHTS_SYNC_SECTIONS, ListResponseSchema,
  TAXONOMY_GROUPS, TaxonomySnapshotSchema, TombstoneSchema,
  type EntitySection, type Json, type JsonObject, type ProductPolicyMode, type SyncSection,
} from './contracts';
import { sanitizeProjectedValue, sanitizeTenderContacts } from './pii-sanitizer';

import { ALLOWED_HOSTS, DATA_API_PATH, mediaFields, mediaImagePath, mediaSection, productImagePath } from '../product-image-path';
export { ALLOWED_HOSTS, DATA_API_PATH };
export const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export type SyncMode = 'full' | 'incremental' | 'snapshot';
export type Fetcher = (url: URL, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;
type SyncLog = (event: Readonly<{ section: SyncSection; code: string; status?: number }>) => void;

export interface Watermark {
  asOf: string;
  lastSuccessfulAt: string;
  revision: number;
  policyMode: ProductPolicyMode | null;
}
export interface MirrorRow {
  section: SyncSection;
  sourceId: string;
  nodeType: string;
  snapshotPosition: number | null;
  payload: JsonObject | null;
  contentHash: string | null;
  changedAt: string | null;
  deleted: boolean;
}
export const SYNC_BATCH_SIZE = 100;
export type MirrorState = Pick<MirrorRow, 'sourceId' | 'nodeType' | 'snapshotPosition' | 'deleted' | 'contentHash'>;
export interface SyncTransaction {
  // Only a full rebuild or taxonomy snapshot requests a partition scan (null).
  readRows(section: SyncSection, sourceIds: readonly string[] | null): AsyncIterable<readonly MirrorState[]>;
  writeRows(rows: readonly MirrorRow[]): Promise<void>;
  writeWatermark(section: SyncSection, previousRevision: number | null, watermark: Watermark): Promise<void>;
}
export interface SyncStorage {
  readWatermark(section: SyncSection): Promise<Watermark | null>;
  transaction<T>(callback: (transaction: SyncTransaction) => Promise<T>): Promise<T>;
}
interface Dependencies {
  env: Readonly<Record<string, string | undefined>>;
  storage: SyncStorage;
  fetcher?: Fetcher;
  now?: () => Date;
  log?: SyncLog;
}
export interface SyncOptions {
  forceFullResync?: boolean;
  signal?: AbortSignal;
}
export interface SyncResult {
  section: SyncSection;
  mode: SyncMode;
  asOf: string;
  writes: number;
  skipped: number;
  created: number;
  updated: number;
  deleted: number;
}

export class SyncError extends Error {
  constructor(readonly code: string, readonly status?: number) {
    super(status === undefined ? code : `${code} (HTTP ${status})`);
    this.name = 'SyncError';
  }
}

export function readSyncConfig(env: Dependencies['env']) {
  const endpoint = env.INSIGHTS_WORKBENCH_DATA_API_URL?.trim();
  const token = env.INSIGHTS_WORKBENCH_DATA_API_TOKEN?.trim();
  if (!endpoint || !token || /\s/.test(token)) throw new SyncError('sync_config_missing');
  const expectedVerifiedOnly = env.INSIGHTS_WORKBENCH_PRODUCT_VERIFIED_ONLY?.trim() ?? 'false';
  if (expectedVerifiedOnly !== 'true' && expectedVerifiedOnly !== 'false') {
    throw new SyncError('sync_config_product_policy');
  }
  const policyMode: ProductPolicyMode = expectedVerifiedOnly === 'true' ? 'verified_only' : 'internal';
  let base: URL;
  try {
    base = new URL(endpoint);
  } catch {
    throw new SyncError('sync_config_endpoint');
  }
  if (
    base.protocol !== 'https:' || !ALLOWED_HOSTS.includes(base.hostname) || base.port ||
    base.username || base.password || base.search || base.hash ||
    base.pathname.replace(/\/$/, '') !== DATA_API_PATH
  ) throw new SyncError('sync_config_endpoint');
  return { base: new URL(DATA_API_PATH + '/', base.origin), token, policyMode };
}

function stableJson(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
}

export function contentHash(payload: JsonObject): string {
  return createHash('sha256').update(stableJson(payload)).digest('hex');
}

function orderTimestamps(a: string, b: string): number {
  const millis = Date.parse(a) - Date.parse(b);
  if (millis) return millis;
  const subMillis = (value: string) => (value.match(/\.(\d+)/)?.[1] ?? '').padEnd(9, '0').slice(3);
  return subMillis(a).localeCompare(subMillis(b));
}

function liveRow(
  section: EntitySection, input: unknown, mode: SyncMode, policyMode: ProductPolicyMode,
): MirrorRow {
  const parsed = ENTITY_SCHEMAS[section].parse(input);
  const id = parsed.id;
  if (section === 'products' && policyMode === 'verified_only' && 'specs' in parsed) {
    if (parsed.aliases.length || parsed.role !== null || parsed.scope !== null ||
        parsed.specs.some((parameter) => parameter.verification !== 'verified')) {
      throw new SyncError('sync_product_policy_mismatch');
    }
  }
  const changedAt = mode === 'incremental' ? ChangedAtSchema.parse(input).changedAt : null;
  const payload = sanitizeProjectedValue(parsed as JsonObject) as JsonObject;
  if (section === 'tenders' && 'contacts' in parsed) {
    payload.contacts = parsed.region === 'overseas' ? {} : { ...sanitizeTenderContacts(parsed.contacts) };
  }
  if (section === 'products' && 'imageUrl' in parsed) payload.imageUrl = productImagePath(parsed.imageUrl, id);
  for (const kind of ['logo', 'sourceLogo', 'cover'] as const) {
    if (mediaSection(kind) !== section) continue;
    const fields = mediaFields[kind];
    if (fields.some((field) => field in parsed)) {
      // The upstream may also supply the exact same-entity API path without an origin.
      const path = mediaImagePath(kind, parsed, id, true);
      for (const field of fields) delete payload[field];
      payload[fields[0]] = path;
    }
  }
  return {
    section, sourceId: id, nodeType: '', snapshotPosition: null, payload, changedAt, contentHash: contentHash(payload), deleted: false,
  };
}

function rowKey(row: MirrorState): string {
  return JSON.stringify([row.nodeType, row.sourceId]);
}

function stageRow(rows: Map<string, MirrorRow>, row: MirrorRow, mode: SyncMode) {
  const key = rowKey(row);
  const previous = rows.get(key);
  if (previous && mode === 'snapshot') throw new SyncError('sync_duplicate_taxonomy_node');
  if (previous?.changedAt && row.changedAt && orderTimestamps(previous.changedAt, row.changedAt) > 0) return;
  rows.set(key, row);
}

function httpError(status: number) {
  if (status === 401) return new SyncError('sync_unauthorized', status);
  if (status === 403) return new SyncError('sync_forbidden', status);
  if (status === 429) return new SyncError('sync_rate_limited', status);
  if (status === 503) return new SyncError('sync_unavailable', status);
  return new SyncError('sync_http_error', status);
}

export class InsightsSyncEngine {
  private readonly fetcher: Fetcher;
  private readonly now: () => Date;
  private readonly config: ReturnType<typeof readSyncConfig>;

  constructor(private readonly dependencies: Dependencies) {
    this.config = readSyncConfig(dependencies.env);
    this.fetcher = dependencies.fetcher ?? fetch;
    this.now = dependencies.now ?? (() => new Date());
  }

  private async get(section: SyncSection, signal?: AbortSignal, since: string | null = null, cursor: string | null = null): Promise<unknown> {
    signal?.throwIfAborted();
    const url = new URL(section, this.config.base);
    if (since) url.searchParams.set('updated_since', since);
    if (cursor) url.searchParams.set('cursor', cursor);
    let response: Awaited<ReturnType<Fetcher>>;
    try {
      response = await this.fetcher(url, {
        method: 'GET', redirect: 'error', signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30_000)]),
        headers: { Accept: 'application/json', Authorization: `Bearer ${this.config.token}` },
      });
    } catch {
      throw new SyncError('sync_network_error');
    }
    if (!response.ok) throw httpError(response.status);
    try {
      return await response.json();
    } catch {
      throw new SyncError('sync_invalid_response');
    }
  }

  private async readRound(section: SyncSection, mode: SyncMode, since: string | null, signal?: AbortSignal) {
    const rows = new Map<string, MirrorRow>();
    if (section === 'taxonomy') {
      const snapshot = TaxonomySnapshotSchema.parse(await this.get(section, signal));
      for (const nodeType of TAXONOMY_GROUPS) {
        for (const [snapshotPosition, node] of snapshot[nodeType].entries()) {
          const payload = sanitizeProjectedValue(node) as JsonObject;
          stageRow(rows, {
            section, nodeType, snapshotPosition, sourceId: node.id, payload, contentHash: contentHash(payload),
            changedAt: snapshot.asOf, deleted: false,
          }, mode);
        }
      }
      return { asOf: snapshot.asOf, rows };
    }

    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    let asOf: string | undefined;
    do {
      const page = ListResponseSchema.parse(await this.get(section, signal, since, cursor));
      if (page.section !== section) throw new SyncError('sync_response_section');
      if (!asOf || orderTimestamps(page.asOf, asOf) < 0) asOf = page.asOf;
      for (const item of page.items) {
        if (item !== null && typeof item === 'object' && 'deleted' in item) {
          const tombstone = TombstoneSchema.parse(item);
          if (mode !== 'incremental' || tombstone.section !== section) throw new SyncError('sync_invalid_tombstone');
          stageRow(rows, {
            section, nodeType: '', snapshotPosition: null, sourceId: tombstone.id, payload: null, contentHash: null,
            deleted: true, changedAt: tombstone.changedAt,
          }, mode);
        } else {
          stageRow(rows, liveRow(section, item, mode, this.config.policyMode), mode);
        }
      }
      cursor = page.nextCursor;
      if (cursor && seenCursors.has(cursor)) throw new SyncError('sync_repeated_cursor');
      if (cursor) seenCursors.add(cursor);
    } while (cursor !== null);
    return { asOf, rows };
  }

  async forceFullResync(sections: readonly SyncSection[] = INSIGHTS_SYNC_SECTIONS): Promise<SyncResult[]> {
    const selected = [...new Set(sections)];
    for (const section of selected) assertSyncSection(section);
    const results: SyncResult[] = [];
    for (const section of selected) results.push(await this.sync(section, { forceFullResync: true }));
    return results;
  }

  async sync(sectionInput: unknown, options: SyncOptions = {}): Promise<SyncResult> {
    assertSyncSection(sectionInput);
    const section = sectionInput;
    const signal = options.signal;
    try {
      signal?.throwIfAborted();
      const previous = await this.dependencies.storage.readWatermark(section);
      const freshAfter = this.now().getTime() - TOMBSTONE_RETENTION_MS;
      const fresh = previous && Date.parse(previous.lastSuccessfulAt) >= freshAfter && Date.parse(previous.asOf) >= freshAfter;
      const policyMode = section === 'products' ? this.config.policyMode : null;
      const policyChanged = section === 'products' && previous?.policyMode !== policyMode;
      const incremental = fresh && !policyChanged && options.forceFullResync !== true;
      const mode: SyncMode = section === 'taxonomy' ? 'snapshot' : incremental ? 'incremental' : 'full';
      const { asOf, rows } = await this.readRound(section, mode, mode === 'incremental' ? previous?.asOf ?? null : null, signal);
      signal?.throwIfAborted();
      return await this.dependencies.storage.transaction(async (transaction) => {
        signal?.throwIfAborted();
        // Claim the revision before touching rows. The adapter rolls it back with the mirror on failure.
        await transaction.writeWatermark(section, previous?.revision ?? null, {
          asOf, lastSuccessfulAt: this.now().toISOString(), revision: (previous?.revision ?? 0) + 1, policyMode,
        });
        const sourceIds = mode === 'incremental' ? Array.from(rows.values(), row => row.sourceId) : null;
        let created = 0;
        let updated = 0;
        let deleted = 0;
        let skipped = 0;
        let pending: MirrorRow[] = [];
        const flush = async () => {
          signal?.throwIfAborted();
          if (pending.length) await transaction.writeRows(pending);
          pending = [];
        };

        // Consume matched keys page by page. Insert new keys only after the scan
        // so they cannot appear again beyond the current primary key cursor.
        const pages = sourceIds?.length === 0 ? [] : transaction.readRows(section, sourceIds);
        for await (const page of pages) {
          signal?.throwIfAborted();
          for (const current of page) {
            const key = rowKey(current);
            let row = rows.get(key);
            if (row) {
              rows.delete(key);
              if (current.deleted === row.deleted && current.contentHash === row.contentHash &&
                  current.snapshotPosition === row.snapshotPosition) {
                skipped++;
                continue;
              }
            } else {
              if (mode === 'incremental' || current.deleted) continue;
              row = { section, nodeType: current.nodeType, sourceId: current.sourceId, payload: null,
                contentHash: null, changedAt: asOf, snapshotPosition: null, deleted: true };
            }
            if (row.deleted) deleted++;
            else if (current.deleted) created++;
            else updated++;
            pending.push(row);
            if (pending.length === SYNC_BATCH_SIZE) await flush();
          }
        }
        for (const row of rows.values()) {
          if (row.deleted) deleted++;
          else created++;
          pending.push(row);
          if (pending.length === SYNC_BATCH_SIZE) await flush();
        }
        await flush();
        signal?.throwIfAborted();
        return { section, mode, asOf, writes: created + updated + deleted, skipped, created, updated, deleted };
      });
    } catch (error) {
      if (signal?.aborted) throw new SyncError('sync_cancelled');
      const safe = error instanceof SyncError
        ? error
        : new SyncError(error instanceof Error && error.name === 'ZodError' ? 'sync_invalid_response' : 'sync_storage_error');
      this.dependencies.log?.({
        section, code: safe.code, ...(safe.status === undefined ? {} : { status: safe.status }),
      });
      throw safe;
    }
  }
}

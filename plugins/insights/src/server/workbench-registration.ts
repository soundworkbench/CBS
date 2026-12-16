import { AsyncResource } from 'node:async_hooks';
import {
  insightsWorkbench, pathWithin, shellAdapterActorSchema, shellPendingSummarySchema, shellSearchResultSchema, workbenchRoutes, type ShellSearchResult,
  searchContextSchema, type CategoryReport, type WorkbenchRegistration,
} from '../shared/workbench-registration';
import { createWorkbenchRegistry, type WorkbenchRegistry } from '../shared/workbench-registry';
import { MIRROR_TABLE_BY_SECTION } from './collections';
import { SourceIdSchema } from './sync/contracts';
import { minimumSearchTransactionMs, businessId, type DatabaseRow, SupplementFailure, hasPersonalContext, highPriorityTender, InsightsData, mirrorPayload, searchCollections, text } from './workbench-data';

const registryKey = Symbol.for('soundworkbench.shell.registries');
const runtime = globalThis as typeof globalThis & { [registryKey]?: WeakMap<object, WorkbenchRegistry> };
const shellPaths = new Map(workbenchRoutes(insightsWorkbench).map(({ key, path }) => [key, path]));

const businessTopic = /仪器|设备|市场|行业|声学|场景|采购|招标|投标|报价|测试|监测|检测|传感|测量|资讯|技术|应用|产品|展会|工程|系统|材料|模型|型号|机型|政策|产业|发布|公告|\b(?:tender|procurement|industry|market|instrument|sensor|equipment|test|model|application)\b/iu;

const institution = /(?:公司|集团|中心|研究院|研究所|大学|学院|协会|委员会|机构|厂商|工厂|采购部|\b(?:Inc|Ltd|LLC|Corp|Lab|Institute|University|Agency|Authority)\.?)$/iu;
const modelCode = /^(?=.*\d)[A-Za-z0-9][A-Za-z0-9._-]{1,60}$/;
const maxSearchPages = 2;
const pageSize = 8;
const maxSearchRows = maxSearchPages * pageSize;
const categoryConcurrency = 2;
const categoryIndex = (category: CategoryReport['category']) => searchCollections.findIndex(c => c.menu === category);
const product = categoryIndex('products');
const scans = [categoryIndex('news'), product];
const market = categoryIndex('markets');
const company = categoryIndex('companies');
const tender = categoryIndex('tenders');
const searchOrder = [...scans, tender, company, market];

function approvedSearchText(value: unknown, kind: 'title' | 'organization' | 'model', limit: number) {
  const candidate = text(value).trim();
  if (!candidate || candidate.length > limit || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(candidate) || hasPersonalContext(candidate)) return '';
  const approved = kind === 'organization' ? institution.test(candidate)
    : kind === 'model' ? modelCode.test(candidate) || businessTopic.test(candidate) : businessTopic.test(candidate);
  return approved ? candidate : '';
}

type Collection = typeof searchCollections[number];
function failure(error: unknown): Pick<CategoryReport, 'status' | 'reason'> {
  const e = error as { name?: string; original?: { code?: string }; code?: string } | undefined;
  if (error === 'deadline' || e?.name === 'TimeoutError' || e?.name === 'SequelizeConnectionAcquireTimeoutError' ||
    ['57014', '55P03'].includes(e?.original?.code ?? e?.code ?? '')) return { status: 'timeout', reason: 'deadline' };
  if (e?.code === 'collection_unavailable') return { status: 'error', reason: 'missing_source' };
  if (error === 'client_abort' || e?.name === 'AbortError') return { status: 'aborted', reason: 'client_abort' };
  return { status: 'error', reason: 'source_error' };
}

// Keep a permit until the database has actually returned its connection, even
// when the caller stops waiting. All searches on this database share the cap.
const gates = new WeakMap<object, SearchGate>();
type SearchPlan = {
  deadline: number;
  pending: Map<number, () => void>;
  queued: number;
  firstAdmission?: number;
  admitted: number;
  deferredScan?: number;
};

type Permit = { index: number; plan: SearchPlan };

function pendingBudget(plan: SearchPlan) {
  return plan.pending.size * minimumSearchTransactionMs;
}

function serviceTime(plan: SearchPlan, now: number) {
  return now - (plan.firstAdmission ?? now);
}

class SearchGate {
  private readonly queue = new Set<SearchPlan>();
  private readonly active = new Set<Permit>();

  private selectPlan(now: number, running?: Permit) {
    const waiting = this.queue.values();
    const oldest = waiting.next().value;
    if (!oldest) return;
    const second = waiting.next().value;
    let plan = oldest;
    let scan: SearchPlan | undefined;
    for (const other of this.queue) {
      if (other.deadline < plan.deadline) plan = other;
      if (!scan && other.admitted < scans.length) scan = other;
    }

    const left = oldest.deadline - now;
    const service = serviceTime(oldest, now);
    const tail = pendingBudget(oldest);
    if (plan === oldest && oldest.admitted === scans.length && scan) {
      // Charge one minimum transaction per pending read. While the
      // earlier request owns a seat, it can lend the other. Before
      // lending both, also charge the gap between absolute deadlines.
      // Use observed time per completed operation to estimate whether
      // another scan fits. The SQL timeout still enforces the hard limit.
      const serving = running?.plan === oldest;
      const finished = oldest.admitted - Number(serving);
      const gap = scan.deadline - oldest.deadline;
      const spare = left - tail - gap;
      const fits = spare > service / finished;
      const canShare = left > tail + pendingBudget(scan);
      const protectTail = !serving && spare <= pendingBudget(scan);
      // Keep requests adjacent until half the budget has elapsed.
      const paired = scan === second || now - oldest.queued >= left;
      if (canShare && !protectTail && paired && (fits || (scan.admitted > 0 && spare > 0))) plan = scan;
      else if (canShare && serving && left > tail + service) plan = scan;
    } else if (plan === oldest && second && this.queue.size === 2 && second.admitted >= scans.length &&
        second.admitted < oldest.admitted && second.deadline - oldest.deadline < left - tail) {
      plan = second;
    }

    return plan;
  }

  private selectCategory(plan: SearchPlan, now: number, running?: Permit) {
    const pending = plan.pending;
    let index = pending.keys().next().value!;
    const slack = plan.deadline - now;
    const reserve = pendingBudget(plan);
    if (!plan.admitted && running && scans.includes(running.index)) {
      // In a close race with an older scan still occupying the second
      // seat, fit a lookup before overlapping the two long reads.
      const occupied = serviceTime(running.plan, now);
      if (slack <= reserve + occupied &&
          running.plan.deadline - plan.deadline <= running.plan.pending.size * occupied &&
          running.plan.admitted === scans.length) {
        plan.deferredScan = running.index;
        index = tender;
      } else {
        index = running.index;
      }
    } else if (plan.deferredScan !== undefined && pending.has(plan.deferredScan)) {
      index = plan.deferredScan;
    } else if (running?.plan !== plan && pending.has(market) && slack < reserve &&
        !scans.some(i => pending.has(i))) {
      // The other seat is occupied. A small lookup now can leave
      // enough transaction headroom for the last pending lookup.
      index = market;
    } else if (running?.plan === plan && scans.includes(running.index)) {
      const waitingScan = scans.some(i => pending.has(i));
      if (!waitingScan && plan.admitted === scans.length && slack <= reserve + minimumSearchTransactionMs) {
        // With one transaction of headroom, overlap the larger of the
        // two reference lookups with the remaining scan. Prefer the
        // smallest when only a fraction of that headroom remains.
        index = slack <= reserve + minimumSearchTransactionMs / pending.size ? market : company;
      } else if (waitingScan && (plan.deferredScan !== undefined ||
          (running.index === product && slack <= reserve + (now - plan.queued) && this.queue.size === 1))) {
        index = [...pending.keys()].find(i => !scans.includes(i)) ?? index;
      }
    }
    return index;
  }

  private next() {
    const now = performance.now();
    const running = this.active.values().next().value;
    const plan = this.selectPlan(now, running);
    if (plan) plan.pending.get(this.selectCategory(plan, now, running))!();
  }

  run<T>(signal: AbortSignal, read: () => Promise<T>, plan: SearchPlan, index: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const remove = () => {
        plan.pending.delete(index);
        if (!plan.pending.size) this.queue.delete(plan);
      };
      const abort = () => {
        remove();
        reject(signal.reason);
      };
      const start = AsyncResource.bind(() => {
        remove();
        plan.firstAdmission ??= performance.now();
        plan.admitted++;
        const permit = { index, plan };
        this.active.add(permit);
        const finish = () => {
          signal.removeEventListener('abort', abort);
          this.active.delete(permit);
          this.next();
        };
        Promise.resolve().then(() => {
          signal.throwIfAborted();
          return read();
        }).then((rows) => { finish(); resolve(rows); }, (error) => { finish(); reject(error); });
      });
      if (signal.aborted) return abort();
      signal.addEventListener('abort', abort, { once: true });
      if (this.active.size < categoryConcurrency) start();
      else {
        this.queue.add(plan);
        plan.pending.set(index, start);
      }
    });
  }
}

function searchHit(row: DatabaseRow, collection: Collection, path: string, keyword: string) {
  const payload = mirrorPayload(row);
  const source = SourceIdSchema.safeParse(row.source_id);
  if (!source.success || !businessId.test(source.data) || hasPersonalContext(source.data)) return;
  const title = approvedSearchText(payload[collection.label], collection.kind, 100) ||
    (collection.kind === 'organization' ? approvedSearchText(payload.registeredName, collection.kind, 100) : '') ||
    (collection.menu === 'tenders' ? approvedSearchText(payload.projectNo, 'model', 100) : '');
  const context = collection.detail ? approvedSearchText(payload[collection.detail], 'organization', 300) : '';
  if (!title) return;
  if (![title, context, source.data].some((entry) => entry.normalize('NFKC').toLowerCase().includes(keyword))) return;
  const route = path + '?' + new URLSearchParams({ sourceId: source.data, section: row.section! });
  if (!pathWithin(route, '/insights')) return;
  const result = shellSearchResultSchema.safeParse({
    id: collection.name + ':' + String(row.id), label: title, ...(context ? { detail: context } : {}), path: route,
  });
  if (result.success) return {
    hit: result.data,
    exact: collection.label === 'title' && text(payload.title).trim() === title &&
      title.normalize('NFKC').toLowerCase() === keyword,
  };
}

async function searchCategory(data: InsightsData, collection: Collection, keyword: string, signal: AbortSignal,
  bucket: ShellSearchResult[], deadline: number, deadlineAtMs: number) {
  const path = shellPaths.get(collection.menu);
  if (!path) throw new Error('missing_search_route');
  const postgresWindow = data.db.sequelize.getDialect() === 'postgres' && !!data.db.sequelize.escape;
  const size = postgresWindow ? maxSearchRows : pageSize;
  for (let page = 0; page < maxSearchPages; page++) {
    signal.throwIfAborted();
    let rows: DatabaseRow[];
    let failed: SupplementFailure | undefined;
    try {
      rows = await data.searchRows(collection.name, collection.fields, keyword, size, page * size, signal, deadline);
    } catch (error) {
      if (!(error instanceof SupplementFailure)) throw error;
      failed = error;
      rows = error.first;
    }
    signal.throwIfAborted();
    const titles = postgresWindow && collection.label === 'title';
    const promoted: ShellSearchResult[] = [];
    const ordinary: ShellSearchResult[] = [];
    const seen = new Set(bucket.map(hit => hit.id));
    for (const row of rows.slice(0, titles ? size * 2 : size)) {
      const candidate = searchHit(row, collection, path, keyword);
      if (!candidate || seen.has(candidate.hit.id)) continue;
      seen.add(candidate.hit.id);
      (titles && candidate.exact ? promoted : ordinary).push(candidate.hit);
    }
    signal.throwIfAborted();
    if (performance.now() >= deadline || Date.now() >= deadlineAtMs) throw new DOMException('deadline', 'TimeoutError');
    bucket.push(...promoted.concat(ordinary).slice(0, size));
    if (failed) throw failed;
    if (rows.length < size) return true;
    if (postgresWindow) return rows[0]?.search_has_more === false;
  }
  return false;
}

export function workbenchRegistration(data: InsightsData): WorkbenchRegistration {
  const gate = gates.get(data.db.sequelize) ?? new SearchGate();
  gates.set(data.db.sequelize, gate);
  return {
    ...insightsWorkbench,
    async searchAdapter(query, caller, context) {
      const actorOnly = context !== undefined && shellAdapterActorSchema.safeParse(context).success;
      const ctx = actorOnly ? undefined : searchContextSchema.optional().parse(context);
      if (ctx && ctx.signal !== caller) throw new Error('invalid_search_signal');
      const available = ctx ? ctx.deadlineAtMs - Date.now() : Infinity;
      const budget = Math.min(1100, available);
      const deadline = performance.now() + budget;
      const deadlineAtMs = ctx?.deadlineAtMs ?? Infinity;
      const expired = () => performance.now() >= deadline || Date.now() >= deadlineAtMs;
      // Leave time for the shell to validate and merge within its 1200 ms budget.
      const timer = AbortSignal.timeout(Math.max(0, budget));
      const signal = caller ? AbortSignal.any([caller, timer]) : timer;
      const keyword = query.trim().normalize('NFKC').toLowerCase();
      const limit = Math.min(ctx?.limit ?? 20, 20);
      const buckets: ShellSearchResult[][] = searchCollections.map(() => []);
      const events: CategoryReport[] = searchCollections.map(({ menu }) => ({
        category: menu, elapsedMs: 0, count: 0, status: 'skipped', reason: 'budget',
      }));
      const results: ShellSearchResult[] = [];
      const shown = buckets.map(() => 0);
      const reported = new Set<number>();
      function report(i: number) {
        if (!ctx || reported.has(i)) return;
        reported.add(i);
        try { void Promise.resolve(ctx.reportCategory({ ...events[i] })).catch(() => {}); }
        catch { /* Telemetry is optional. */ }
      }
      const plan: SearchPlan = { deadline, queued: performance.now(), pending: new Map(), admitted: 0 };
      async function schedule(i: number) {
        const event = events[i];
        const start = performance.now();
        let started = false;
        try {
          const exhausted = await gate.run(signal, async () => {
            if (expired()) return;
            signal.throwIfAborted();
            started = true;
            try { void Promise.resolve(ctx?.reportCategoryStart?.(event.category)).catch(() => {}); }
            catch { /* A broken observer must not prevent reading. */ }
            if (expired()) throw new DOMException('deadline', 'TimeoutError');
            return searchCategory(data, searchCollections[i], keyword, signal, buckets[i], deadline, deadlineAtMs);
          }, plan, i);
          if (started) {
            if (!exhausted) {
              event.status = 'partial';
              event.reason = 'scan_limit';
              event.truncated = true;
            } else {
              event.status = 'ok';
              event.truncated = false;
              delete event.reason;
            }
          }
        } catch (error) {
          if (started) {
            const supplemental = error instanceof SupplementFailure;
            const issue = failure(supplemental ? error.cause : error);
            Object.assign(event, signal.aborted && issue.status !== 'timeout' ? failure('client_abort') : issue);
            if (supplemental && (signal.aborted || expired() || issue.status === 'aborted')) {
              buckets[i].length = 0;
              if (!signal.aborted && expired()) Object.assign(event, failure('deadline'));
            } else if (supplemental || (buckets[i].length && !caller?.aborted && issue.status !== 'aborted')) {
              event.status = 'partial';
              event.truncated = true;
            }
          }
        } finally {
          if (started) event.elapsedMs = performance.now() - start;
          event.count = buckets[i].length;
          if (event.status === 'timeout' || event.status === 'error') event.truncated = true;
          // Emit final states as soon as the merge cannot change them.
          if (started && (event.truncated || event.count <= Math.floor(limit / buckets.length))) report(i);
        }
      }
      try {
        if (caller?.aborted || budget <= 0 || !limit) return results;
        if (!keyword || keyword.length > 120 || hasPersonalContext(query)) {
          for (const event of events) event.reason = 'policy';
          return results;
        }
        await Promise.all(searchOrder.map(schedule));
        caller?.throwIfAborted();
        for (let offset = 0; offset < maxSearchRows && results.length < limit; offset++) {
          for (let i = 0; i < buckets.length && results.length < limit; i++) {
            if (buckets[i][offset]) {
              results.push(buckets[i][offset]);
              shown[i]++;
            }
          }
        }
        caller?.throwIfAborted();
        return results;
      } finally {
        if (ctx) events.forEach((event, i) => {
          if (event.status === 'skipped' && caller?.aborted) {
            event.reason = failure(caller.reason).status === 'timeout' ? 'deadline' : 'client_abort';
          }
          if (!caller?.aborted && (shown[i] < event.count || event.reason === 'budget')) event.truncated = true;
          report(i);
        });
      }
    },
    async pendingCountAdapter() {
      const now = Date.now();
      let tenders = 0;
      for await (const row of data.liveRows(MIRROR_TABLE_BY_SECTION.tenders)) {
        if (highPriorityTender(mirrorPayload(row), now)) tenders++;
      }
      return shellPendingSummarySchema.parse({
        count: tenders,
        items: tenders ? [{ id: 'insights-tenders', label: '待研判高优先招投标', path: '/insights/tenders?status=priority', count: tenders }] : [],
      });
    },
  };
}

export function registerInsightsWorkbench(resourceManager: object, data: InsightsData): () => void {
  const registries = runtime[registryKey] ??= new WeakMap();
  let registry = registries.get(resourceManager);
  if (!registry) {
    registry = createWorkbenchRegistry();
    registries.set(resourceManager, registry);
  }
  return registry.register(workbenchRegistration(data));
}

import { INSIGHTS_SYNC_SECTIONS, type SyncSection } from './contracts';
import { SyncError, type InsightsSyncEngine } from './sync-engine';

type Env = Readonly<Record<string, string | undefined>>;
type Engine = Pick<InsightsSyncEngine, 'sync'>;
const DEFAULT_INTERVAL = 600_000;
const MIN_INTERVAL = 60_000;
const MAX_INTERVAL = 2_147_483_647;
const companyCatalogSections = new Set<SyncSection>(['companies', 'news', 'products', 'taxonomy']);
const marketCatalogSections = new Set<SyncSection>([...companyCatalogSections, 'industries', 'applications', 'tenders']);

export class InsightsSyncScheduler {
  private round?: AbortController;
  private timer?: ReturnType<typeof setInterval>;
  private completedRounds = 0;
  private companyRevision = 0;
  private marketRevision = 0;
  private readonly failures = new Set<SyncSection>();

  constructor(private readonly engine: () => Engine) {}

  get overviewRevision() { return this.completedRounds; }
  get busy() { return Boolean(this.round); }
  get companyCatalogRevision() { return this.companyRevision; }
  get marketCatalogRevision() { return this.marketRevision; }

  hasFailed(section: SyncSection) { return this.failures.has(section); }

  async run(sections: readonly SyncSection[], forceFullResync = false) {
    if (this.round) return null;
    const round = new AbortController();
    this.round = round;
    if (sections.some((section) => marketCatalogSections.has(section))) this.marketRevision++;
    try {
      const engine = this.engine();
      const results = [];
      for (const section of new Set(sections)) {
        if (round.signal.aborted) break;
        try {
          const { mode, asOf, created, updated, deleted, skipped } = await engine.sync(section, { forceFullResync, signal: round.signal });
          this.failures.delete(section);
          if (companyCatalogSections.has(section)) this.companyRevision++;
          if (marketCatalogSections.has(section)) this.marketRevision++;
          results.push({ section, mode, asOf, created, updated, deleted, skipped });
        } catch (error) {
          if (round.signal.aborted) {
            results.push({ section, error: 'sync_cancelled' });
            break;
          }
          this.failures.add(section);
          results.push({ section, error: error instanceof SyncError ? error.code : 'sync_failed' });
        }
      }
      return results;
    } finally {
      this.completedRounds++;
      this.round = undefined;
    }
  }

  start(env: Env) {
    if (this.timer || env.INSIGHTS_SYNC_ENABLED !== 'true') return;
    const configured = Number(env.INSIGHTS_SYNC_INTERVAL_MS || DEFAULT_INTERVAL);
    const interval = Number.isFinite(configured)
      ? Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, configured))
      : DEFAULT_INTERVAL;
    this.timer = setInterval(() => {
      void this.run(INSIGHTS_SYNC_SECTIONS).catch(() => {
        for (const section of INSIGHTS_SYNC_SECTIONS) this.failures.add(section);
      });
    }, interval);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.round?.abort();
  }
}

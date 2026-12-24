import { shanghaiDay } from './project-release';
import type { ActionContext, ActionHandler } from '@nocobase/server';
import { extractRoleNames } from './auth-helpers';
import type { RdSnapshotResponse } from '../shared/types';

const TTL = 30_000;
const MAX_ENTRIES = 24;

// Unknown actions invalidate by default, including pollers that claim work via GET.
const reads = new Set([
  'snapshot', 'planningBundle', 'cbbShelf', 'insightsList', 'systemOverview', 'refreshStatus',
  'accessProfileMe', 'engineeringCatalog', 'hubSummary', 'ipdTemplates', 'ipdEmployeeDirectory', 'ipdProjectDetail', 'ipdStageBaselineGet',
  'ipdTasksList', 'ipdIssuesList', 'ipdWorkItemLinks', 'ipdWorkItemCloseCheck', 'ipdWorkItemHistory', 'ipdTimesheetList', 'ipdTimesheetSummary', 'gtmLaunchList',
  'ipdTimesheetMonthly', 'ipdTimesheetExport', 'feishuSunsetReadiness', 'feishuSunsetControls',
  'gtmSummary', 'plmOverview', 'plmParts', 'plmPartDetail', 'plmBom', 'plmBomSearch', 'plmBomCatalogTree',
  'plmPartsCatalogTree', 'plmPartsUnifiedQuery',
  'plmVaultFiles', 'savedViewsList',
]);

export class SnapshotCache {
  private entries = new Map<string, { expires: number; result: Promise<RdSnapshotResponse> }>();

  clear() {
    this.entries.clear();
  }

  read(
    ctx: ActionContext,
    view: string,
    load: () => Promise<RdSnapshotResponse>,
    options: { forceRefresh?: boolean; membershipKey?: unknown } = {},
  ) {
    const { state } = ctx;
    const user = state.currentUser;
    if (!user?.id || user.isGuest) return load();
    const now = Date.now();
    let key: string;
    try {
      key = JSON.stringify([shanghaiDay(now), options.membershipKey, view, user.id, state.currentRole, extractRoleNames(ctx).sort(),
        state.currentRoles, user.roles, state.permissions, user.permissions, state.tenantId]);
    } catch {
      // Some hosts expose circular ORM metadata. Never share a fallback key.
      return load();
    }
    if (!options.forceRefresh) {
      const hit = this.entries.get(key);
      if (hit && hit.expires > now) return hit.result;
    } else {
      this.entries.delete(key);
    }
    for (const [id, entry] of this.entries) {
      if (entry.expires <= now) this.entries.delete(id);
    }
    if (this.entries.size >= MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value!);
    const result = load();
    this.entries.set(key, { expires: now + TTL, result });
    // An evicted read must never replace or delete a newer generation.
    void result.catch(() => {
      if (this.entries.get(key)?.result === result) this.entries.delete(key);
    });
    return result;
  }

  guard(name: string, handler: ActionHandler): ActionHandler {
    if (reads.has(name)) return handler;
    return async (ctx, next) => {
      this.clear();
      try {
        await handler(ctx, async () => {
          this.clear();
          await next();
        });
      } finally {
        this.clear();
      }
    };
  }
}

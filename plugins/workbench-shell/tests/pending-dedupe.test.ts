// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dedupePendingItems, summarizePendingItems } from '../src/shared/pending-dedupe';
import { workbenchRegistry } from '../src/shared/browser-registry';
import {
  invokePending,
  invokeSearch,
  shellPendingItemSchema,
  workbenchRegistrationSchema,
  type ShellBootstrap,
  type WorkbenchRegistration,
} from '../src/shared/registration';
import {
  hasSensitiveFinancialData,
  hasSensitivePriceData,
  isFinancialCaller,
  isPriceFreeSearchResult,
} from '../src/shared/search-privacy';
import { adapterPending, adapterResults, pendingTables, searchTables } from '../src/server/data';
import {
  serverWorkbenchRegistry,
  WorkbenchShellPlugin,
  type HostApp,
  type HostDatabase,
} from '../src/server/index';
import { WorkbenchShell } from '../src/client/WorkbenchShell';

const dispose: Array<() => void> = [];
afterEach(() => {
  cleanup();
  dispose.splice(0).forEach((fn) => fn());
  vi.restoreAllMocks();
});

describe('unified inbox deduplication', () => {
  it('Rule A: collapses duplicate references to the same approval round and prefers direct self-assigned entries', () => {
    const delegatedFirst = [
      {
        id: 'rd:delegated:ecn:ECN-1',
        label: '代理审批 ECN-1',
        path: '/rd/workbox?delegated=1',
        count: 1,
        dedupeKey: 'rd:approval:ecn:ECN-1:r1',
        round: 1,
      },
      {
        id: 'rd:approval:ecn:ECN-1',
        label: 'ECN-1 审批',
        path: '/rd/plm/ecn?id=ECN-1',
        count: 1,
        dedupeKey: 'rd:approval:ecn:ECN-1:r1',
        round: 1,
        actionableByUserId: 'u-1',
      },
    ];
    const summary1 = summarizePendingItems(delegatedFirst, { userId: 'u-1' });
    expect(summary1.count).toBe(1);
    expect(summary1.items).toHaveLength(1);
    expect(summary1.items[0]).toMatchObject({
      id: 'rd:approval:ecn:ECN-1',
      count: 1,
      dedupeKey: 'rd:approval:ecn:ECN-1:r1',
      actionableByUserId: 'u-1',
    });

    const directFirst = [...delegatedFirst].reverse();
    const summary2 = summarizePendingItems(directFirst, { userId: 'u-1' });
    expect(summary2.count).toBe(1);
    expect(summary2.items).toHaveLength(1);
    expect(summary2.items[0]?.id).toBe('rd:approval:ecn:ECN-1');

    // Even if a single approval round entry carries an inflated count, Rule A normalizes it to 1.
    const pkgDupes = summarizePendingItems([
      {
        id: 'rd:pkg-1',
        label: '发布包 PKG-1 审批',
        path: '/rd/plm/packages?id=PKG-1',
        count: 2,
        dedupeKey: 'rd:approval:pkg:PKG-1:r1',
      },
      {
        id: 'rd:delegated:pkg-1',
        label: '转签审批 PKG-1',
        path: '/rd/workbox?id=PKG-1',
        count: 1,
        dedupeKey: 'rd:approval:pkg:PKG-1:r1',
      },
    ]);
    expect(pkgDupes.count).toBe(1);
    expect(pkgDupes.items).toHaveLength(1);
    expect(pkgDupes.items[0]?.count).toBe(1);
  });

  it('Rule B: preserves independent re-verification rounds (r2 vs r1) and separate tasks', () => {
    const byKeySuffix = summarizePendingItems([
      {
        id: 'rd:ecn-r1',
        label: 'ECN-1 首轮审批',
        path: '/rd/plm/ecn?id=ECN-1&round=1',
        count: 1,
        dedupeKey: 'rd:approval:ecn:ECN-1:r1',
        round: 1,
      },
      {
        id: 'rd:ecn-r2',
        label: 'ECN-1 复核审批',
        path: '/rd/plm/ecn?id=ECN-1&round=2',
        count: 1,
        dedupeKey: 'rd:approval:ecn:ECN-1:r2',
        round: 2,
      },
      {
        id: 'rd:verify-task',
        label: '改进需求核验任务',
        path: '/rd/ipd/tasks?id=T-9',
        count: 1,
        dedupeKey: 'rd:verify:task:T-9:r1',
      },
    ]);
    expect(byKeySuffix.count).toBe(3);
    expect(byKeySuffix.items).toHaveLength(3);

    // Distinct round number on the same base dedupeKey also stays separate.
    const byRoundField = summarizePendingItems([
      {
        id: 'rd:review-1',
        label: '评审第 1 轮',
        path: '/rd/ipd/reviews?id=RV-1&round=1',
        count: 1,
        dedupeKey: 'rd:approval:review:RV-1',
        round: 1,
      },
      {
        id: 'rd:review-2',
        label: '评审第 2 轮复核',
        path: '/rd/ipd/reviews?id=RV-1&round=2',
        count: 1,
        dedupeKey: 'rd:approval:review:RV-1',
        round: 2,
      },
    ]);
    expect(byRoundField.count).toBe(2);
    expect(byRoundField.items).toHaveLength(2);
  });

  it('Rule C: omits zero/negative counts and items scoped to other users while keeping sum invariant', () => {
    const deduped = dedupePendingItems(
      [
        { id: 'zero', label: 'Zero', path: '/rd/a', count: 0 },
        { id: 'neg', label: 'Negative', path: '/rd/b', count: -3 },
        { id: 'other-user', label: 'Other User', path: '/rd/c', count: 2, actionableByUserId: 'u-other' },
        { id: 'mine', label: 'My Conflicts', path: '/platform/conflicts', count: 3, dedupeKey: 'platform:ontology-conflicts', actionableByUserId: 'u-1' },
        { id: 'mine-r1', label: 'ECN-1', path: '/rd/ecn', count: 1, dedupeKey: 'rd:approval:ecn:ECN-1:r1', actionableByUserId: 'u-1' },
      ],
      { userId: 'u-1' },
    );
    expect(deduped.map((item) => item.id)).toEqual(['mine', 'mine-r1']);
    const summary = summarizePendingItems(deduped, { userId: 'u-1' });
    expect(summary.count).toBe(summary.items.reduce((sum, item) => sum + item.count, 0));
    expect(summary.count).toBe(4);
  });

  it('validates new optional pending item fields in shellPendingItemSchema', () => {
    expect(shellPendingItemSchema.safeParse({
      id: 'ecn-1',
      label: 'ECN-1 审批',
      path: '/rd/plm/ecn?id=ECN-1',
      count: 1,
      dedupeKey: 'rd:approval:ecn:ECN-1:r1',
      round: 1,
      actionableByUserId: 'u-42',
    }).success).toBe(true);
    expect(shellPendingItemSchema.safeParse({
      id: 'ecn-1',
      label: 'ECN-1 审批',
      path: '/rd/plm/ecn?id=ECN-1',
      count: 1,
      round: 0,
    }).success).toBe(false);
    expect(shellPendingItemSchema.safeParse({
      id: 'ecn-1',
      label: 'ECN-1 审批',
      path: '/rd/plm/ecn?id=ECN-1',
      count: 1,
      dedupeKey: '',
    }).success).toBe(false);
  });

  it('deduplicates server and browser pending overlap in WorkbenchShell without double counting', async () => {
    const rdDomain = {
      id: 'rd',
      shortName: '产品',
      displayTitle: '产品工作台',
      layoutMode: 'inset' as const,
      group: 'core-process' as const,
      basePath: '/rd',
      menus: [{ key: 'overview', label: '总览', path: '/rd/biz/overview' }],
    };
    const pendingAdapter = vi.fn(async () => ({
      count: 2,
      items: [
        {
          id: 'delegated-ecn-1',
          label: '代理审批 ECN-1',
          path: '/rd/workbox?delegated=1',
          count: 1,
          dedupeKey: 'rd:approval:ecn:ECN-1:r1',
          round: 1,
        },
        {
          id: 'ecn-1-r2',
          label: 'ECN-1 复核',
          path: '/rd/plm/ecn?id=ECN-1&round=2',
          count: 1,
          dedupeKey: 'rd:approval:ecn:ECN-1:r2',
          round: 2,
          actionableByUserId: 'u-7',
        },
      ],
    }));
    dispose.push(workbenchRegistry.register({ ...rdDomain, pendingCountAdapter: pendingAdapter }));

    const session: ShellBootstrap = {
      viewerKey: 'u-7',
      roles: ['rd_member'],
      domains: [rdDomain],
      defaultLandingPath: '/rd',
      preferences: { favorites: [], defaultHome: null, theme: 'light' },
      pending: {
        count: 1,
        items: [
          {
            id: 'rd:approval:ecn-1',
            label: 'ECN-1 审批',
            path: '/rd/plm/ecn?id=ECN-1',
            count: 1,
            dedupeKey: 'rd:approval:ecn:ECN-1:r1',
            round: 1,
            actionableByUserId: 'u-7',
          },
        ],
      },
    };
    const api = { search: vi.fn(async () => []), save: vi.fn(), signOut: vi.fn() };
    render(React.createElement(WorkbenchShell, { session, api, location: '/rd' }));

    await waitFor(() => {
      expect(pendingAdapter).toHaveBeenCalledWith({ userId: 'u-7', roles: ['rd_member'] });
      expect(document.querySelector('.sw-inbox-trigger .sw-badge')?.textContent).toBe('2');
    });
  });
});

describe('actor-scoped adapters and platform conflict scoping', () => {
  const rd: WorkbenchRegistration = {
    id: 'rd',
    shortName: '产品',
    group: 'core-process',
    basePath: '/rd',
    menus: [{ key: 'overview', label: '总览', path: '/rd/biz/overview' }],
    requiredRoles: ['rd_member', 'finance_reader'],
  };

  it('supports both actor-aware and zero-arg legacy pending/search adapters', async () => {
    const actorPending = vi.fn(async (actor?: { userId?: string; roles?: readonly string[] }) => ({
      count: 1,
      items: [{
        id: 'task-1',
        label: `Task for ${actor?.userId ?? 'anon'}`,
        path: '/rd/tasks',
        count: 1,
        dedupeKey: 'rd:task:1:r1',
        ...(actor?.userId ? { actionableByUserId: actor.userId } : {}),
      }],
    }));
    const legacyPending = vi.fn(async () => ({ count: 0, items: [] }));
    const actorSearch = vi.fn(async (query: string, caller?: AbortSignal, context?: { userId?: string; roles?: readonly string[] }) => {
      const timer = AbortSignal.timeout(500);
      const combined = caller ? AbortSignal.any([caller, timer]) : timer;
      expect(combined.aborted).toBe(false);
      return [{
        id: 'hit-1',
        label: `${query}-${context?.userId ?? 'anon'}`,
        path: '/rd/tasks',
      }];
    });

    const parsed = workbenchRegistrationSchema.parse({
      ...rd,
      pendingCountAdapter: actorPending,
      searchAdapter: actorSearch,
    });
    const parsedLegacy = workbenchRegistrationSchema.parse({
      ...rd,
      pendingCountAdapter: legacyPending,
    });

    // Zero-arg invocation works for both
    await expect(invokePending(parsedLegacy, parsedLegacy.pendingCountAdapter!, () => true)).resolves.toEqual({ count: 0, items: [] });
    await expect(invokePending(parsed, parsed.pendingCountAdapter!, () => true)).resolves.toMatchObject({ count: 1 });
    expect(actorPending).toHaveBeenLastCalledWith();

    // Actor-scoped invocation passes { userId, roles }
    const actor = { userId: 'u-99', roles: ['rd_member'] };
    await expect(invokePending(parsed, parsed.pendingCountAdapter!, () => true, actor)).resolves.toMatchObject({
      count: 1,
      items: [expect.objectContaining({ actionableByUserId: 'u-99' })],
    });
    expect(actorPending).toHaveBeenLastCalledWith(actor);

    await expect(invokeSearch(parsed, parsed.searchAdapter!, () => true, 'bom', undefined, actor)).resolves.toEqual([
      { id: 'hit-1', label: 'bom-u-99', path: '/rd/tasks' },
    ]);
    expect(actorSearch).toHaveBeenLastCalledWith('bom', undefined, actor);

    // Passing AbortSignal as arg 2 + actor context as arg 3 works cleanly with AbortSignal.any
    const controller = new AbortController();
    await expect(invokeSearch(parsed, parsed.searchAdapter!, () => true, 'bom', controller.signal, actor)).resolves.toEqual([
      { id: 'hit-1', label: 'bom-u-99', path: '/rd/tasks' },
    ]);
    expect(actorSearch).toHaveBeenLastCalledWith('bom', controller.signal, actor);

    // Passing a non-AbortSignal object as arg 2 is rejected at the schema boundary
    await expect(
      invokeSearch(parsed, parsed.searchAdapter!, () => true, 'bom', actor as unknown as AbortSignal),
    ).rejects.toThrow();

    // Invalid actor rejected at boundary
    await expect(
      invokePending(parsed, parsed.pendingCountAdapter!, () => true, { bad: true } as unknown as typeof actor),
    ).rejects.toThrow();
  });

  it('passes { userId, roles } in server bootstrap and search and deduplicates cross-adapter rounds', async () => {
    const metadata = vi.fn(async () => [{ column_name: 'assignee_user_id' }]);
    const query = vi.fn(async (sql: string, options: { bind?: readonly string[] }) => {
      if (sql.includes('ont_entity_conflict_queue')) {
        expect(sql).toContain('assignee_user_id');
        expect(options.bind).toEqual(['42']);
        return [{ count: '2' }];
      }
      return [];
    });
    const db = {
      sequelize: { query: (sql: string, options: { bind?: readonly string[] }) =>
        sql.includes('information_schema.columns') ? metadata() : query(sql, options) },
      getRepository: () => ({ find: async () => [{ roleName: 'ontology_reviewer' }, { roleName: 'rd_member' }] }),
      collection: () => ({ model: { findByPk: vi.fn(async () => null), upsert: vi.fn(), sync: vi.fn() } }),
      getCollection: vi.fn(),
    } as unknown as HostDatabase;
    const define = vi.fn<HostApp['resourceManager']['define']>();
    const app: HostApp = { acl: { allow: vi.fn() }, resourceManager: { define, use: vi.fn() } };
    const rdPending = vi.fn(async (actor?: { userId?: string; roles?: readonly string[] }) => ({
      count: 2,
      items: [
        {
          id: 'delegated-ecn',
          label: '代理审批 ECN-9',
          path: '/rd/workbox?delegated=1',
          count: 1,
          dedupeKey: 'rd:approval:ecn:ECN-9:r1',
          round: 1,
        },
        {
          id: 'direct-ecn',
          label: 'ECN-9 审批',
          path: '/rd/plm/ecn?id=ECN-9',
          count: 1,
          dedupeKey: 'rd:approval:ecn:ECN-9:r1',
          round: 1,
          actionableByUserId: actor?.userId,
        },
      ],
    }));
    const rdSearch = vi.fn(async (_q: string) => [
      { id: 'safe', label: 'BOM 结构树', path: '/rd/plm/bom' },
      { id: 'fin-leak', label: 'A100 商业论证', detail: '毛利率 42.5% 净收入 ¥1,200万', path: '/rd/biz/overview' },
    ]);
    serverWorkbenchRegistry(app).register({
      id: 'platform',
      shortName: '数智底座',
      group: 'enabling',
      basePath: '/platform',
      menus: [{ key: 'conflicts', label: '冲突', path: '/platform/conflicts' }],
      requiredRoles: ['ontology_reviewer'],
    });
    serverWorkbenchRegistry(app).register({
      ...rd,
      pendingCountAdapter: rdPending,
      searchAdapter: rdSearch,
    });
    const Shell = WorkbenchShellPlugin as unknown as new (app: HostApp, db: HostDatabase) => WorkbenchShellPlugin;
    await new Shell(app, db).load();
    const actions = define.mock.calls[0]![0].actions;
    const ctx = {
      request: { method: 'GET' },
      state: { currentUser: { id: 42 }, currentRole: '__union__', currentRoles: ['ontology_reviewer', 'rd_member'] },
      query: { q: 'bom', includePending: '1' },
      body: undefined as unknown,
      set: vi.fn(),
      throw(status: number): never { throw new Error(String(status)); },
    };

    const cold = { ...ctx, query: {} };
    await actions.bootstrap!(cold, async () => undefined);
    expect(cold.body).toMatchObject({ data: { pending: { count: 0, items: [] } } });
    expect(rdPending).not.toHaveBeenCalled();
    expect(metadata).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    await actions.bootstrap!(ctx, async () => undefined);
    expect(rdPending).toHaveBeenCalledWith({ userId: '42', roles: ['ontology_reviewer', 'rd_member'] });
    const boot = (ctx.body as { data: ShellBootstrap }).data;
    expect(boot.pending.count).toBe(3); // 2 ontology conflicts + 1 deduped ECN-9 approval
    expect(boot.pending.items).toEqual([
      expect.objectContaining({ id: 'ontology-conflicts', count: 2, dedupeKey: 'platform:ontology-conflicts' }),
      expect.objectContaining({ id: 'rd:direct-ecn', count: 1, dedupeKey: 'rd:approval:ecn:ECN-9:r1', actionableByUserId: '42' }),
    ]);

    await actions.pending!(ctx, async () => undefined);
    expect(ctx.body).toEqual({ data: boot.pending });
    expect(rdPending).toHaveBeenCalledOnce();
    expect(metadata).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledOnce();

    await actions.search!(ctx, async () => undefined);
    expect(rdSearch).toHaveBeenCalledWith('bom', undefined, { userId: '42', roles: ['ontology_reviewer', 'rd_member'] });
    expect((ctx.body as { data: unknown[] }).data).toEqual([
      { id: 'safe', label: 'BOM 结构树', path: '/rd/plm/bom' },
    ]);
  });

  const platform = [{
    id: 'platform',
    shortName: '数智底座',
    group: 'enabling' as const,
    basePath: '/platform',
    menus: [],
  }];

  it('probes the current PG schema once per database and never issues a missing-column SELECT', async () => {
    function database(present: boolean) {
      const query = vi.fn(async (sql: string, options: { bind?: readonly string[] }) => {
        if (sql.includes('information_schema.columns')) return present ? [{ column_name: 'assignee_user_id' }] : [];
        if (sql.includes('assignee_user_id')) {
          if (!present) throw { code: '42703' };
          return [{ count: options.bind?.[0] }];
        }
        return [{ count: '4' }];
      });
      return { sequelize: { query } };
    }
    const legacy = database(false);
    const current = database(true);
    for (const userId of ['1', '2']) {
      expect(await pendingTables(legacy, platform, ['root'], userId)).toMatchObject([{ count: 4 }]);
      expect(await pendingTables(current, platform, ['root'], userId)).toMatchObject([{ count: Number(userId) }]);
    }
    for (const db of [legacy, current]) {
      const calls = db.sequelize.query.mock.calls.map(([sql]) => sql);
      expect(calls).toHaveLength(3);
      expect(calls[0]).toContain('information_schema.columns');
      expect(calls[0]).toContain('table_schema = current_schema()');
      expect(calls[0]).toContain("table_name = 'ont_entity_conflict_queue'");
      expect(calls[0]).toContain("column_name = 'assignee_user_id' LIMIT 1");
      expect(calls.slice(1).every(sql => sql.includes('assignee_user_id') === (db === current))).toBe(true);
    }
  });

  it.each(['error', 'unexpected'])('pendingTables falls back on PG 42703 after a catalog %s', async mode => {
    const metadata = vi.fn(async () => {
      if (mode === 'error') throw new Error('Unsupported metadata');
      return [{ count: '4' }];
    });
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('assignee_user_id')) throw { code: '42703' };
      return [{ count: '4' }];
    });
    const db = { sequelize: { query: (sql: string) => sql.includes('information_schema.columns') ? metadata() : query(sql) } };
    const items = await pendingTables(db, platform, ['ontology_steward'], 'u-7');
    expect(query).toHaveBeenCalledTimes(2);
    expect(items).toEqual([
      expect.objectContaining({
        id: 'ontology-conflicts',
        count: 4,
        dedupeKey: 'platform:ontology-conflicts',
      }),
    ]);
    expect(await pendingTables(db, platform, ['ontology_steward'], 'u-8')).toEqual(items);
    expect(metadata).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[2]![0]).not.toContain('assignee_user_id');
  });

  it('adapterPending and adapterResults preserve AbortSignal in arg 2 and pass actor context in arg 3', async () => {
    const pendingSpy = vi.fn(async () => ({ count: 0, items: [] }));
    const searchSpy = vi.fn(async (_q: string, caller?: AbortSignal, context?: { userId?: string; roles?: readonly string[] }) => {
      const timer = AbortSignal.timeout(500);
      const signal = caller ? AbortSignal.any([caller, timer]) : timer;
      expect(signal.aborted).toBe(false);
      return [{ id: 'x', label: `Clean-${context?.userId ?? 'anon'}`, path: '/rd/biz/overview' }];
    });
    const reg: WorkbenchRegistration = { ...rd, pendingCountAdapter: pendingSpy, searchAdapter: searchSpy };
    const actor = { userId: 'u-1', roles: ['rd_member'] };
    await adapterPending([reg], actor);
    expect(pendingSpy).toHaveBeenCalledWith(actor);

    const hitsWithoutSignal = await adapterResults([reg], 'clean', { actor });
    expect(searchSpy).toHaveBeenLastCalledWith('clean', undefined, actor);
    expect(hitsWithoutSignal).toEqual([{ id: 'x', label: 'Clean-u-1', path: '/rd/biz/overview' }]);

    const controller = new AbortController();
    const hitsWithSignal = await adapterResults([reg], 'clean', { signal: controller.signal, actor });
    expect(searchSpy).toHaveBeenLastCalledWith('clean', controller.signal, actor);
    expect(hitsWithSignal).toEqual([{ id: 'x', label: 'Clean-u-1', path: '/rd/biz/overview' }]);
  });
});

describe('commercial financial KPI privacy guard', () => {
  it('screens all 11 commercial financial KPI markers in text snippets', () => {
    const sensitiveSnippets = [
      '净收入 ¥1,200万',
      '净收入(万元): 500',
      '净收入（万元）：880',
      '毛利率 42.5%',
      '毛利率：38%',
      '毛利额 320万',
      '净利润：85万元',
      '净利润 -120万',
      'ARR $120K',
      'ARR: 450万',
      'NPV = 2,500,000',
      'IRR 22.5%',
      '回本周期 14个月',
      '回本周期：1.5年',
      '回本周期 18 months',
      '年化经常性收入 ¥90万',
      '订阅收入：120万元',
      '研发投入 450万',
      '研发投入：USD 880,000',
    ];
    for (const snippet of sensitiveSnippets) {
      expect(hasSensitiveFinancialData(snippet), snippet).toBe(true);
    }

    const benignSnippets = [
      'ZX-4500 产品规格',
      'Array 123',
      'narrative 2026',
      'mirror 45%',
      '毛利率趋势分析',
      '净收入指标说明',
      '研发投入 2026年度规划',
      '回本周期 2026年度复盘',
      'ARR 看板',
      'NPV 评估模型',
    ];
    for (const snippet of benignSnippets) {
      expect(hasSensitiveFinancialData(snippet), snippet).toBe(false);
    }
    // Linear time guard against long separator runs
    expect(hasSensitiveFinancialData('毛利率' + ':'.repeat(32_000) + '分析')).toBe(false);
    expect(hasSensitiveFinancialData('净收入(万元)' + ':'.repeat(32_000) + '分析')).toBe(false);
  });

  it('blocks financial KPI search results for non-financial callers while preserving price blocks for everyone', async () => {
    const financialResult = {
      id: 'bc-1',
      label: 'A100 商业论证',
      detail: '毛利率 42.5% · 回本周期 14个月',
      path: '/rd/biz/overview',
    };
    const financialQueryResult = {
      id: 'bc-2',
      label: 'A100 复盘',
      path: '/rd/biz/growth?' + new URLSearchParams({ arr: '120000' }),
    };
    const financialHashResult = {
      id: 'bc-3',
      label: 'A100 复盘',
      path: '/rd/biz/growth#' + encodeURIComponent('净收入：500万'),
    };
    const priceResult = {
      id: 'p-1',
      label: '供应商采购实采底价￥128.50',
      path: '/rd/plm/parts',
    };

    // Default (no roles) and engineer roles are blocked from financial KPIs
    expect(isFinancialCaller(undefined)).toBe(false);
    expect(isFinancialCaller(['rd_member', 'rd_viewer'])).toBe(false);
    expect(isFinancialCaller(['finance_reader'])).toBe(true);

    for (const result of [financialResult, financialQueryResult, financialHashResult]) {
      expect(isPriceFreeSearchResult(result)).toBe(false);
      expect(isPriceFreeSearchResult(result, { roles: ['rd_member'] })).toBe(false);
      expect(isPriceFreeSearchResult(result, { roles: ['finance_reader'] })).toBe(true);
    }

    // Procurement bottom prices remain blocked even for financial roles
    expect(hasSensitivePriceData(priceResult.label)).toBe(true);
    expect(isPriceFreeSearchResult(priceResult, { roles: ['finance_reader'] })).toBe(false);
    expect(isPriceFreeSearchResult(priceResult, { allowFinancial: true })).toBe(false);

    // Table search also filters financial snippets for non-financial callers
    const db = {
      sequelize: {
        query: vi.fn(async (sql: string) =>
          sql.includes('ont_product_models')
            ? [
                { id: 'ok', entity_id: 'ok', label: 'A100', detail: '主推型号' },
                { id: 'fin', entity_id: 'fin', label: 'A100', detail: '净收入 ¥1,200万' },
              ]
            : [],
        ),
      },
    };
    const domains = [{ id: 'platform', shortName: '数智底座', group: 'enabling' as const, basePath: '/platform', menus: [] }];
    const nonFinHits = await searchTables(db, domains, ['ontology_reader'], 'A100');
    expect(nonFinHits.map((r) => r.id)).toEqual(['model:ok']);
    const finHits = await searchTables(db, domains, ['ontology_reader', 'finance_reader'], 'A100');
    expect(finHits.map((r) => r.id)).toEqual(['model:ok', 'model:fin']);
  });
});

import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { useDraft } from '../hooks/useDraft';
import { RdSelect } from '../ui/RdSelect';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Milestone,
  Plus,
  RefreshCw,
  Rocket,
} from 'lucide-react';
import {
  computeLaunchReadiness,
  createDefaultReadinessChecklist,
  GTM_IPD_GATE_ANCHORS,
  GTM_LAUNCH_PLAN_STATUS_LABELS,
  GTM_LAUNCH_PLAN_STATUSES,
  GTM_LAUNCH_TIER_LABELS,
  GTM_LAUNCH_TIERS,
  GTM_READINESS_DOMAIN_LABELS,
  GTM_READINESS_DOMAINS,
  GTM_READINESS_ITEM_STATUS_LABELS,
  GTM_READINESS_ITEM_STATUSES,
  type GtmIpdGateAnchor,
  type GtmLaunchPlanRecord,
  type GtmLaunchPlanStatus,
  type GtmLaunchTier,
  type GtmReadinessItemStatus,
} from '../../shared/gtm/index';
import type { GtmApiClient } from './gtmApi';
import { gtmStyles as styles, gtmButton, gtmChip, gtmGrid, gtmNotice, type GtmTone } from './gtmStyles';

export interface GtmLaunchPanelProps {
  api: GtmApiClient;
  canWrite?: boolean;
  productId?: string | number | null;
  onDataChanged?: () => void;
}

const STATUS_BADGE_TONES: Record<GtmLaunchPlanStatus, GtmTone> = {
  draft: 'neutral',
  active: 'accent',
  ready_for_ga: 'success',
  launched: 'accent',
  archived: 'neutral',
};

const ITEM_STATUS_TONES: Record<GtmReadinessItemStatus, GtmTone> = {
  not_started: 'neutral',
  in_progress: 'accent',
  ready: 'success',
  blocked: 'danger',
};

const LIST_ONLY_MODES = ['list'] as const;
const getLaunchPlanRowId = (plan: GtmLaunchPlanRecord) => String(plan.id);

interface GtmLaunchCellCtx {
  canWrite: boolean;
  busyId: number | null;
  activePlanId: number | null;
  onStatusChange: (plan: GtmLaunchPlanRecord, targetStatus: GtmLaunchPlanStatus) => void;
  onSelectPlan: (planId: number) => void;
}

const GtmLaunchCellContext = createContext<GtmLaunchCellCtx | null>(null);

function GtmLaunchActionsCell({ plan }: { plan: GtmLaunchPlanRecord }) {
  const ctx = useContext(GtmLaunchCellContext);
  if (!ctx) return null;
  const isActive = ctx.activePlanId === plan.id;
  return (
    <div style={{ display: 'inline-flex', gap: 6, whiteSpace: 'nowrap' }}>
      {ctx.canWrite && plan.status === 'draft' && (
        <button type="button" disabled={ctx.busyId === plan.id} onClick={() => ctx.onStatusChange(plan, 'active')} style={gtmButton('accent', ctx.busyId === plan.id)}>
          启动执行
        </button>
      )}
      {ctx.canWrite && plan.status === 'active' && (
        <button type="button" disabled={ctx.busyId === plan.id} onClick={() => ctx.onStatusChange(plan, 'ready_for_ga')} style={gtmButton('success', ctx.busyId === plan.id)}>
          提交 GA 就绪评审
        </button>
      )}
      {ctx.canWrite && plan.status === 'ready_for_ga' && (
        <button type="button" disabled={ctx.busyId === plan.id} onClick={() => ctx.onStatusChange(plan, 'launched')} style={gtmButton('primary', ctx.busyId === plan.id)}>
          确认正式上市
        </button>
      )}
      <button type="button" onClick={() => ctx.onSelectPlan(plan.id)} style={gtmButton(isActive ? 'accent' : 'neutral')}>
        {isActive ? '查看中' : '6 域就绪'}
      </button>
    </div>
  );
}

export const GtmLaunchPanel: React.FC<GtmLaunchPanelProps> = ({
  api,
  canWrite = true,
  productId,
  onDataChanged,
}) => {
  const productScopeId =
    productId !== undefined && productId !== null && String(productId).trim()
      ? String(productId).trim()
      : undefined;
  const viewer = useViewer();
  const warm = productScopeId ? undefined : pages.launch.get(viewer);
  const [plans, setPlans] = useState<GtmLaunchPlanRecord[]>(warm?.items ?? []);
  const [avgScore, setAvgScore] = useState(warm?.avg_readiness_score ?? 0);
  const [totalBlocking, setTotalBlocking] = useState(warm?.total_blocking_count ?? 0);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [gateFilter, setGateFilter] = useState<GtmIpdGateAnchor | ''>('');
  const [statusFilter, setStatusFilter] = useState<GtmLaunchPlanStatus | ''>('');
  const [searchQ, setSearchQ] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const draft = useDraft('gtm:launch', {
    planCode: '',
    title: '',
    productLine: '',
    launchTier: 'tier1_flagship' as GtmLaunchTier,
    ipdGateAnchor: 'PDCP' as GtmIpdGateAnchor,
    targetGaDate: '',
  });
  const { planCode, title, productLine, launchTier, ipdGateAnchor, targetGaDate } = draft.value;

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const filters = gateFilter || statusFilter || searchQ.trim() || productScopeId;
      const res = await pages.launch.refresh(filters ? undefined : viewer, () => api.listLaunchPlans({
        ipd_gate_anchor: gateFilter || undefined,
        status: statusFilter || undefined,
        q: searchQ.trim() || undefined,
        ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
      }));
      setPlans(res.items);
      setAvgScore(res.avg_readiness_score);
      setTotalBlocking(res.total_blocking_count);
    } catch (err) {
      setErrorMsg(errorText(err, '加载上市计划列表失败'));
    } finally {
      setLoading(false);
    }
  }, [api, gateFilter, statusFilter, searchQ, productScopeId, viewer]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planCode.trim() || !title.trim() || !productLine.trim()) {
      setErrorMsg('请填写上市计划编码、标题和所属产品线');
      return;
    }
    setBusyId(-1);
    setErrorMsg(null);
    try {
      await api.upsertLaunchPlan({
        ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
        plan_code: planCode.trim(),
        title: title.trim(),
        product_line: productLine.trim(),
        launch_tier: launchTier,
        ipd_gate_anchor: ipdGateAnchor,
        target_ga_date: targetGaDate.trim() || null,
        readiness_items_json: createDefaultReadinessChecklist(),
      });
      draft.clear({ ...draft.value, planCode: '', title: '' });
      setCreateOpen(false);
      await loadPlans();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '创建上市计划失败'));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleItemStatus = async (
    plan: GtmLaunchPlanRecord,
    itemId: string,
    nextStatus: GtmReadinessItemStatus,
  ) => {
    setBusyId(plan.id);
    setErrorMsg(null);
    try {
      const nextItems = plan.readiness_items_json.map((it) =>
        it.id === itemId ? { ...it, status: nextStatus } : it,
      );
      await api.upsertLaunchPlan({
        id: plan.id,
        expected_lock_version: plan.lock_version,
        project_id: plan.project_id,
        product_tree_node_id: plan.product_tree_node_id,
        plan_code: plan.plan_code,
        title: plan.title,
        product_line: plan.product_line,
        launch_tier: plan.launch_tier,
        target_ga_date: plan.target_ga_date,
        ipd_gate_anchor: plan.ipd_gate_anchor,
        readiness_items_json: nextItems,
        status: plan.status,
      });
      await loadPlans();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '更新就绪检查项失败'));
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (plan: GtmLaunchPlanRecord, targetStatus: GtmLaunchPlanStatus) => {
    setBusyId(plan.id);
    setErrorMsg(null);
    try {
      await api.updateLaunchPlanStatus({
        id: plan.id,
        expected_lock_version: plan.lock_version,
        status: targetStatus,
      });
      await loadPlans();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '变更上市计划状态失败'));
    } finally {
      setBusyId(null);
    }
  };

  const activePlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) ?? plans[0] ?? null,
    [plans, selectedPlanId],
  );

  const handleDelegatedRowClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="columnheader"], .ag-header')) return;
    const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
    if (!rowId) return;
    const parsed = Number(rowId);
    if (Number.isFinite(parsed)) setSelectedPlanId(parsed);
  }, []);

  const cellCtx: GtmLaunchCellCtx = {
    canWrite,
    busyId,
    activePlanId: activePlan?.id ?? null,
    onStatusChange: (plan, targetStatus) => { void handleStatusChange(plan, targetStatus); },
    onSelectPlan: setSelectedPlanId,
  };

  const launchFilters = useMemo<readonly CollectionFilterDef<GtmLaunchPlanRecord>[]>(() => [
    {
      key: 'ipd_gate_anchor',
      label: 'IPD 评审里程碑',
      pinned: true,
      options: GTM_IPD_GATE_ANCHORS.map((g) => ({ value: g, label: g })),
      getValue: (plan) => plan.ipd_gate_anchor,
    },
    {
      key: 'status',
      label: '计划状态',
      pinned: true,
      options: GTM_LAUNCH_PLAN_STATUSES.map((s) => ({ value: s, label: GTM_LAUNCH_PLAN_STATUS_LABELS[s] })),
      getValue: (plan) => plan.status,
    },
  ], []);

  const launchFilterValues = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (gateFilter) next.ipd_gate_anchor = [gateFilter];
    if (statusFilter) next.status = [statusFilter];
    return next;
  }, [gateFilter, statusFilter]);

  const handleLaunchFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    const nextGate = next.ipd_gate_anchor?.at(-1) ?? '';
    const nextStatus = next.status?.at(-1) ?? '';
    setGateFilter(nextGate as GtmIpdGateAnchor | '');
    setStatusFilter(nextStatus as GtmLaunchPlanStatus | '');
  }, []);

  const handleClearLaunchFilters = useCallback(() => {
    setSearchQ('');
    setGateFilter('');
    setStatusFilter('');
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<GtmLaunchPlanRecord>[]>(() => [
    {
      key: 'plan_code', label: '计划编码 / 标题', primary: true, minWidth: 220,
      filter: true,
      filterValueGetter: (plan) => `${plan.plan_code} ${plan.title} ${GTM_LAUNCH_TIER_LABELS[plan.launch_tier]}`,
      render: (plan) => (
        <div>
          <div style={styles.wrap}><span style={styles.code}>{plan.plan_code}</span><span style={{ fontWeight: 600 }}>{plan.title}</span></div>
          <div style={styles.meta}><span>{GTM_LAUNCH_TIER_LABELS[plan.launch_tier]}</span><span>v{plan.lock_version}</span></div>
        </div>
      ),
    },
    {
      key: 'product_line', label: '产品线', width: 130, minWidth: 110,
      filter: true, filterValueGetter: (plan) => plan.product_line,
      render: (plan) => <span>{plan.product_line}</span>,
    },
    {
      key: 'ipd_gate_anchor', label: 'IPD 里程碑', width: 112, minWidth: 96,
      filter: true, filterValueGetter: (plan) => plan.ipd_gate_anchor,
      render: (plan) => <span style={gtmChip('accent')}>{plan.ipd_gate_anchor}</span>,
    },
    {
      key: 'readiness_score', label: 'GA 就绪度', width: 136, minWidth: 120,
      filter: 'number', filterValueGetter: (plan) => plan.readiness_score,
      render: (plan) => (
        <div style={{ minWidth: 100 }}>
          <div style={styles.smallSplit}><span>就绪</span><span style={styles.terms}>{plan.readiness_score}%</span></div>
          <div style={styles.readinessTrack}><div style={{ ...styles.fill, width: `${plan.readiness_score}%` }} /></div>
        </div>
      ),
    },
    {
      key: 'blocking_count', label: '阻塞项', align: 'right', width: 96, minWidth: 84,
      filter: 'number', filterValueGetter: (plan) => plan.blocking_count,
      render: (plan) => <span style={gtmChip(plan.blocking_count > 0 ? 'danger' : 'success')}>{plan.blocking_count} 项</span>,
    },
    {
      key: 'target_ga_date', label: '目标 GA', width: 118, minWidth: 104,
      filter: 'date', filterValueGetter: (plan) => plan.target_ga_date ?? '',
      render: (plan) => <span style={styles.inline}><Calendar style={styles.icon} />{plan.target_ga_date ?? '待定'}</span>,
    },
    {
      key: 'status', label: '状态', width: 110, minWidth: 96,
      filter: true, filterValueGetter: (plan) => GTM_LAUNCH_PLAN_STATUS_LABELS[plan.status],
      render: (plan) => <span style={gtmChip(STATUS_BADGE_TONES[plan.status])}>{GTM_LAUNCH_PLAN_STATUS_LABELS[plan.status]}</span>,
    },
    { key: 'actions', label: '操作', align: 'right', width: 210, minWidth: 180, render: (plan) => <GtmLaunchActionsCell plan={plan} /> },
  ], []);

  return (
    <div style={styles.stack} data-gtm-panel="gtm-launch">
      <div style={styles.split}>
        <div>
          <h2 style={styles.panelTitle}>
            <Rocket style={styles.panelIcon} />
            上市计划与 6 域就绪矩阵（营销二级计划）
          </h2>
          <p style={styles.caption}>
            紧贴 IPD 评审里程碑（CDCP / PDCP / TR4A / TR5 / LDCP_GA），实时核验 6 域上市就绪度与阻塞护栏
          </p>
        </div>
        <div style={styles.wrap}>
          <span style={styles.pill}>平均就绪度 {avgScore}%</span>
          <span style={gtmChip('warning')}>未闭环阻塞项 {totalBlocking}</span>
          <button type="button" onClick={() => void loadPlans()} style={gtmButton()}>
            <RefreshCw style={styles.icon} />刷新
          </button>
          {canWrite && (
            <button type="button" data-gtm-launch-new-btn="true" onClick={() => setCreateOpen((v) => !v)} style={gtmButton('primary')}>
              <Plus style={styles.icon} />新建上市计划
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div role="alert" style={gtmNotice('danger')}>
          <AlertTriangle style={styles.alertIcon} />
          <span>{errorMsg}</span>
        </div>
      )}

      {canWrite && createOpen && (
        <form onSubmit={handleCreate} style={{ ...styles.form, ...gtmGrid(280) }}>
          <input type="text" value={planCode} onChange={(e) => draft.update({ planCode: e.target.value })} placeholder="计划编码" style={styles.control} />
          <input type="text" value={title} onChange={(e) => draft.update({ title: e.target.value })} placeholder="上市计划标题" style={styles.control} />
          <input type="text" value={productLine} onChange={(e) => draft.update({ productLine: e.target.value })} placeholder="所属产品线" style={styles.control} />
          <RdSelect aria-label="上市等级" value={launchTier} onValueChange={(nextValue) => draft.update({ launchTier: nextValue as GtmLaunchTier })} style={styles.control} options={GTM_LAUNCH_TIERS.map((t) => ({ value: t, label: GTM_LAUNCH_TIER_LABELS[t] }))} />
          <RdSelect aria-label="对齐里程碑" value={ipdGateAnchor} onValueChange={(nextValue) => draft.update({ ipdGateAnchor: nextValue as GtmIpdGateAnchor })} style={styles.control} options={GTM_IPD_GATE_ANCHORS.map((g) => ({ value: g, label: `对齐里程碑：${g}` }))} />
          <div style={styles.row}>
            <input type="date" aria-label="目标上市日期" value={targetGaDate} onChange={(e) => draft.update({ targetGaDate: e.target.value })} style={styles.flexibleInput} />
            <button type="submit" disabled={busyId === -1} style={gtmButton('primary', busyId === -1)}>保存计划</button>
          </div>
        </form>
      )}

      <div onClick={handleDelegatedRowClick}>
        <GtmLaunchCellContext.Provider value={cellCtx}>
          <CollectionView<GtmLaunchPlanRecord>
            label="上市计划列表"
            manual
            items={plans}
            getItemId={getLaunchPlanRowId}
            totalCount={plans.length}
            activeId={activePlan ? String(activePlan.id) : undefined}
            columns={columns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '上市计划列表.csv' }}
            searchable
            searchPlaceholder="搜索计划编码、标题或产品线…"
            search={searchQ}
            onSearchChange={setSearchQ}
            filters={launchFilters}
            filterValues={launchFilterValues}
            onFilterValuesChange={handleLaunchFilterValuesChange}
            onClearAllFilters={handleClearLaunchFilters}
            loading={loading && plans.length === 0}
            loadingMessage="正在加载上市计划与就绪数据..."
            emptyTitle="暂无上市计划记录，点击上方「新建上市计划」即可生成 6 域就绪检查矩阵。"
          />
        </GtmLaunchCellContext.Provider>
      </div>

      {activePlan && (() => {
        const plan = activePlan;
        const summary = computeLaunchReadiness(plan.readiness_items_json);
        const activeGateIndex = GTM_IPD_GATE_ANCHORS.indexOf(plan.ipd_gate_anchor);
        return (
          <section data-gtm-launch-card={plan.plan_code} style={styles.card}>
            <div style={styles.topSplit}>
              <div style={styles.wrap}>
                <span style={styles.code}>{plan.plan_code}</span>
                <h3 style={styles.itemTitle}>{plan.title} · 6 域就绪矩阵</h3>
                <span style={gtmChip(STATUS_BADGE_TONES[plan.status])}>
                  {GTM_LAUNCH_PLAN_STATUS_LABELS[plan.status]}
                </span>
              </div>
              <div style={styles.meta}>
                <span>产品线：{plan.product_line}</span>
                <span>版本锁 v{plan.lock_version}</span>
              </div>
            </div>

            <div style={{ ...styles.metric, ...styles.wrap, marginTop: 12 }}>
              <span style={styles.inlineMuted}>
                <Milestone style={styles.accentIcon} />
                IPD 评审对齐：
              </span>
              {GTM_IPD_GATE_ANCHORS.map((gate, idx) => {
                const isCurrent = gate === plan.ipd_gate_anchor;
                const isPassed = idx < activeGateIndex;
                return (
                  <span key={gate} style={gtmChip(isCurrent ? 'accent' : isPassed ? 'success' : 'neutral')}>
                    {gate}
                  </span>
                );
              })}
              {plan.blocking_count > 0 && (
                <span style={gtmChip('danger')}>
                  <AlertTriangle style={styles.icon} />
                  {plan.blocking_count} 项阻塞未闭环
                </span>
              )}
            </div>

            <div style={{ ...gtmGrid(240), marginTop: 12 }}>
              {GTM_READINESS_DOMAINS.map((domain) => {
                const domainItems = plan.readiness_items_json.filter((it) => it.domain === domain);
                const stat = summary.domainStats[domain];
                return (
                  <div key={domain} style={styles.metric}>
                    <div style={styles.split}>
                      <span style={styles.fieldLabel}>{GTM_READINESS_DOMAIN_LABELS[domain]}</span>
                      <span style={styles.small}>{stat.ready}/{stat.total} ({stat.pct}%)</span>
                    </div>
                    <div style={styles.details}>
                      {domainItems.length === 0 ? (
                        <p style={styles.small}>暂无该域检查项</p>
                      ) : (
                        domainItems.map((it) => (
                          <div key={it.id} style={styles.metric}>
                            <div style={styles.flexItem}>
                              <div style={styles.fieldLabel}>
                                {it.status === 'ready' && <CheckCircle2 style={styles.successIcon} />}
                                <span style={styles.truncate}>{it.title}</span>
                              </div>
                              <div style={styles.hint}>
                                责任角色：{it.owner_role}{it.is_blocking ? ' · 阻断项' : ''}
                              </div>
                            </div>
                            <RdSelect
                              aria-label={`检查项 ${it.title} 状态`}
                              disabled={busyId === plan.id}
                              value={it.status}
                              onValueChange={(nextValue) => void handleToggleItemStatus(
                                plan,
                                it.id,
                                nextValue as GtmReadinessItemStatus,
                              )}
                              style={gtmChip(ITEM_STATUS_TONES[it.status])}
                              options={GTM_READINESS_ITEM_STATUSES.map((st) => ({ value: st, label: GTM_READINESS_ITEM_STATUS_LABELS[st] }))}
                            />
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}
    </div>
  );
};

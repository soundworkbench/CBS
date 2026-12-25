import React, { useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  CollectionView,
  Input,
  StatusPill,
  WorkbenchEmpty,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { calculateBusinessCaseFinancials } from '../../shared/commercial-loop/financial-calc';
import { COMMERCIAL_FINANCIAL_WRITE_ROLES, type BusinessCaseRecord, type YearlyPlanInput } from '../../shared/commercial-loop/types';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { invalidateSwr } from '../api/routeCache';
import { deferPanel } from '../deferPanel';
import { RdSelect } from '../ui/RdSelect';
import { formatMoneyKOrGap, type ProductHubApiClient } from './productHubApi';
import { PlanningRead } from './PlanningSchedules';
import { BIZ_STATUS_LABELS, SCENARIO_LABELS, primaryBtnStyle } from '../commercial-loop/styles';

const CreateProjectWizard = deferPanel(() => import('../ipd/index').then(m => m.CreateProjectWizard));
const scenarios = [['保守', 0.7], ['基准', 1], ['乐观', 1.3]] as const;
const inputs = [['units', '销量'], ['asp', '单价（元）'], ['unitCost', '单位成本（元）'], ['opexK', '运营费用']] as const;
type PanelProps = { api: ProductHubApiClient; items: BusinessCaseRecord[] };

interface ForecastRow extends YearlyPlanInput {
  revenueK: number | null;
  grossProfitK: number | null;
  netCashflowK: number | null;
}

const getForecastRowId = (row: ForecastRow) => String(row.year);

export function scenarioModel(item: BusinessCaseRecord, plan: YearlyPlanInput[], factor: number) {
  return calculateBusinessCaseFinancials({
    discountRatePct: item.discount_rate_pct,
    rdCapexK: item.rd_capex_k,
    rdOpexK: item.rd_opex_k,
    yearlyPlan: plan.map(row => ({ ...row, units: row.units * factor })),
  });
}

function Forecast({ api, item, reload }: { api: ProductHubApiClient; item: BusinessCaseRecord; reload: () => Promise<void> }) {
  const [factor, setFactor] = useState(1);
  const [plan, setPlan] = useState(() => [1, 2, 3].map(year => {
    const row = item.yearly_plan_json?.find(r => r.year === year);
    return { year, units: row?.units ?? 0, asp: row?.asp ?? 0, unitCost: row?.unitCost ?? 0, opexK: row?.opexK ?? 0 };
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { roles } = useWorkbenchCapabilities();
  const writable = item.status === 'draft' && COMMERCIAL_FINANCIAL_WRITE_ROLES.some(r => roles.includes(r));
  let model: ReturnType<typeof scenarioModel> | null;
  try { model = scenarioModel(item, plan, factor); } catch { model = null; }

  async function saveDraft() {
    if (!writable || !model || factor !== 1) return;
    setBusy(true);
    setError('');
    try {
      await api.updateBusinessCase(item.id, {
        title: item.title.replace(/^【待测算】/, ''), lock_version: item.lock_version,
        yearly_plan_json: [...plan, ...item.yearly_plan_json.filter(row => row.year > 3)],
      });
      invalidateSwr('plan:');
      await reload();
    } catch (err) {
      setError(errorText(err, '更新测算草稿失败'));
    } finally { setBusy(false); }
  }
  const forecastRows = useMemo<ForecastRow[]>(
    () =>
      plan.map((row, i) => ({
        ...row,
        revenueK: model?.yearlyPlan[i]?.revenueK ?? null,
        grossProfitK: model?.yearlyPlan[i]?.grossProfitK ?? null,
        netCashflowK: model?.yearlyPlan[i]?.netCashflowK ?? null,
      })),
    [plan, model],
  );

  const forecastColumns = useMemo<CollectionColumnOption<ForecastRow>[]>(
    () => [
      {
        key: 'year',
        label: '年度',
        primary: true,
        width: 72,
        filter: 'text',
        filterValueGetter: (row) => 'Y' + row.year,
        render: (row) => <span className="rd-col-nowrap" style={{ fontWeight: 500 }}>Y{row.year}</span>,
      },
      ...inputs.map<CollectionColumnOption<ForecastRow>>(([key, label]) => ({
        key,
        label,
        minWidth: 112,
        filter: 'number',
        filterValueGetter: (row) => (Number.isNaN(row[key]) ? null : row[key]),
        render: (row) => (
          <Input
            aria-label={'Y' + row.year + label}
            type="number"
            min={0}
            step="any"
            style={{ minWidth: 80 }}
            value={Number.isNaN(row[key]) ? '' : row[key]}
            disabled={busy}
            onChange={(e) => {
              const value = e.target.valueAsNumber;
              setPlan((prev) => prev.map((r) => (r.year === row.year ? { ...r, [key]: value } : r)));
            }}
          />
        ),
      })),
      {
        key: 'revenueK',
        label: '核心收入',
        align: 'right',
        minWidth: 110,
        filter: 'number',
        filterValueGetter: (row) => row.revenueK,
        render: (row) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{row.revenueK ?? '—'}</span>,
      },
      {
        key: 'grossProfitK',
        label: '毛利',
        align: 'right',
        minWidth: 100,
        filter: 'number',
        filterValueGetter: (row) => row.grossProfitK,
        render: (row) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{row.grossProfitK ?? '—'}</span>,
      },
      {
        key: 'netCashflowK',
        label: '净现金流',
        align: 'right',
        minWidth: 110,
        filter: 'number',
        filterValueGetter: (row) => row.netCashflowK,
        render: (row) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{row.netCashflowK ?? '—'}</span>,
      },
    ],
    [busy],
  );

  return <>
    <div className="rd-ph-meta-chips" aria-label="销量情景">
      {scenarios.map(([name, n]) => <Button key={name} variant={factor === n ? 'default' : 'outline'}
        aria-pressed={factor === n} onClick={() => setFactor(n)}>{name} {n.toFixed(1)}×</Button>)}
    </div>
    <p className="rd-ph-card-sub">金额单位为千元。销量按所选倍数调整，未填年份从零试算。研发投入在期初扣除。</p>
    <CollectionView<ForecastRow>
      label="三年损益测算"
      items={forecastRows}
      getItemId={getForecastRowId}
      columns={forecastColumns}
      searchable={false}
      tableEngine="grid"
      density="compact"
      exportable={{ fileName: '三年损益测算.csv' }}
    />
    {model ? <strong>三年核心收入 {model.totalRevenueK} · 毛利 {model.totalGrossProfitK} · 研发投入 {model.totalInvestmentK} · 净现金流 {model.totalNetCashflowK}</strong>
      : <p role="alert">请检查销量、单价、成本及费用，输入完整且有效的非负数。</p>}
    {error && <p role="alert">{error}</p>}
    {writable && <Button style={primaryBtnStyle(busy)} disabled={busy || !model || factor !== 1} onClick={saveDraft}>保存基准测算</Button>}
  </>;
}

export function FinancialSandbox({ api, items, selectedCode, reload }: PanelProps & {
  selectedCode: string; reload: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<number>();
  const item = items.find(row => row.id === selected) ?? items.find(row => row.project_code === selectedCode && row.scenario === 'base') ?? items[0];
  return <section style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
    <h2 className="rd-ph-card-title">三年 P&amp;L 情景测算</h2>
    {item ? <>
      <RdSelect aria-label="测算方案" value={item.id} onValueChange={v => setSelected(Number(v))}
        options={items.map(row => ({ value: row.id, label: row.project_code + ' · ' + row.title + ' · ' + SCENARIO_LABELS[row.scenario] }))} />
      <Forecast key={item.id + '-' + item.lock_version} api={api} item={item} reload={reload} />
    </> : <WorkbenchEmpty message="请先在立项清单创建商业论证" />}
    <PlanningRead load={api.getBizOverviewSummary}>{overview =>
      <p>专业设备导流辅助收入（组合实绩，单列且不计入损益） · {overview.financialsRestricted ? '受限' : formatMoneyKOrGap(overview.proLeadAssistRevenueK) ?? '未接入'}</p>
    }</PlanningRead>
  </section>;
}

// Native PDP templates can encode the concept decision as a requirement review.
function isConceptGate(key: string, code: string, name: string) {
  return /^(gate_cdcp|cdcp|dcp1)$/i.test(key) || /^(cdcp|dcp1)$/i.test(code) ||
    /概念决策评审|需求.*评审|\bCDCP\b/i.test(name);
}

const gateLabels = { not_started: '未开始', in_progress: '进行中', pre_review: '预审中', done: '已完成', blocked: '受阻' };

interface CaseReviewRow {
  item: BusinessCaseRecord;
  gateStatusLabel: string;
  gateBlocked: boolean;
  gateNodeKey?: string;
  hasGate: boolean;
  linkedProjectId: string | null;
}

const getCaseReviewRowId = (row: CaseReviewRow) => String(row.item.id);

export function CaseReview({ api, items, apiClient, onOpenProjectReview }: PanelProps & {
  apiClient?: APIClientLike | null; onOpenProjectReview?: (id: string, nodeKey?: string) => void;
}) {
  const { capabilities } = useWorkbenchCapabilities();
  const [creating, setCreating] = useState<BusinessCaseRecord>();
  const [revision, setRevision] = useState(0);
  const cases = useMemo(
    () => items.filter(row => row.status !== 'superseded' && row.scenario === 'base'),
    [items],
  );
  const columns = useMemo<CollectionColumnOption<CaseReviewRow>[]>(
    () => [
      {
        key: 'caseTitle',
        label: '基准方案',
        primary: true,
        minWidth: 220,
        filter: 'text',
        filterValueGetter: (row) => `${row.item.project_code} · ${row.item.title}`,
        render: (row) => (
          <div className="rd-cell-clamp-2" style={{ fontWeight: 500 }} title={`${row.item.project_code} · ${row.item.title}`}>
            {row.item.project_code} · {row.item.title}
          </div>
        ),
      },
      {
        key: 'status',
        label: '论证状态',
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (row) => BIZ_STATUS_LABELS[row.item.status]?.label ?? row.item.status,
        render: (row) => BIZ_STATUS_LABELS[row.item.status]?.label,
      },
      {
        key: 'gateProgress',
        label: 'CDCP 进度',
        minWidth: 130,
        filter: 'text',
        filterValueGetter: (row) => row.gateStatusLabel,
        render: (row) => (
          <StatusPill tone={row.gateBlocked ? 'danger' : 'neutral'}>
            {row.gateStatusLabel}
          </StatusPill>
        ),
      },
      {
        key: 'projectAction',
        label: '研发项目',
        minWidth: 150,
        render: (row) =>
          row.linkedProjectId ? (
            <Button
              variant="outline"
              size="sm"
              disabled={!onOpenProjectReview}
              onClick={() => onOpenProjectReview?.(row.linkedProjectId!, row.gateNodeKey)}
            >
              {row.hasGate ? '打开 CDCP 评审' : '查看项目'}
            </Button>
          ) : row.item.project_id ? (
            '已有项目关联'
          ) : capabilities.canWriteWorkbench ? (
            <Button variant="outline" size="sm" onClick={() => setCreating(row.item)}>
              创建研发项目
            </Button>
          ) : (
            '待立项'
          ),
      },
    ],
    [capabilities.canWriteWorkbench, onOpenProjectReview],
  );
  if (!cases.length) return <WorkbenchEmpty message="暂无可评审的基准方案" />;
  return <section style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
    <h2 className="rd-ph-card-title">CDCP 概念决策评审</h2>
    <PlanningRead key={revision} load={api.reviewFlows}>{flows => {
      const rows: CaseReviewRow[] = cases.map(item => {
        const projectKey = item.project_work_item_id || item.project_code;
        const projectFlows = flows.items?.filter(flow => flow.projectId === projectKey ||
          (!item.project_id && flow.projectId === 'NAT-BC-' + item.id)) ?? [];
        const gate = projectFlows.find(flow => isConceptGate(flow.nodeKey, flow.nodeCode, flow.nodeName));
        const linked = gate?.projectId ?? projectFlows[0]?.projectId ?? item.project_work_item_id ?? null;
        return {
          item,
          gateStatusLabel: gate ? gateLabels[gate.status] : '未关联评审节点',
          gateBlocked: gate?.status === 'blocked',
          gateNodeKey: gate?.nodeKey,
          hasGate: Boolean(gate),
          linkedProjectId: linked,
        };
      });
      return (
        <CollectionView<CaseReviewRow>
          label="立项评审清单"
          items={rows}
          getItemId={getCaseReviewRowId}
          columns={columns}
          searchable={false}
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: '立项评审清单.csv' }}
          emptyTitle="暂无可评审的基准方案"
        />
      );
    }}</PlanningRead>
    {creating && <CreateProjectWizard open apiClient={apiClient} defaultName={creating.title.replace(/^【待测算】/, '').slice(0, 160)}
      onClose={() => setCreating(undefined)}
      onSubmit={async input => {
        const { createIpdProject } = await import('../ipd/index');
        return createIpdProject({ ...input, workItemId: 'NAT-BC-' + creating.id });
      }}
      onCreated={({ project, nodes }) => {
        invalidateSwr('plan:');
        setRevision(n => n + 1);
        const node = nodes.find(n => n.nodeType === 'gate' && (n.preReviewStage === '需求' || isConceptGate(n.nodeKey, n.code, n.name)));
        onOpenProjectReview?.(project.workItemId, node?.nodeKey);
      }} />}
  </section>;
}

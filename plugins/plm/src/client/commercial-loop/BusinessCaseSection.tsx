import {
  Button,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Lock, Plus, TrendingUp } from 'lucide-react';
import {
  BUSINESS_CASE_SCENARIOS,
  calculateBusinessCaseFinancials,
  type BusinessCaseCreateInput,
  type BusinessCaseRecord,
  type BusinessCaseScenario,
  type ScenarioComparisonResult,
  type YearlyPlanInput,
} from '../../shared/commercial-loop/index';
import {
  BIZ_STATUS_LABELS,
  CL_BORDER,
  CL_TOKENS,
  formatMoneyK,
  formatPct,
  inputStyle,
  mutedBoxStyle,
  SCENARIO_LABELS,
} from './styles';

const LIST_ONLY_MODES = ['list'] as const;
const getBizCaseRowId = (item: BusinessCaseRecord) => String(item.id);
const getPlanRowId = (row: YearlyPlanInput) => `year-${row.year}`;

interface PlanCalcGridCtx {
  planRows: YearlyPlanInput[];
  calcRows: ReadonlyArray<{ revenueK?: number; netCashflowK?: number }>;
  onUpdateField: (idx: number, field: keyof YearlyPlanInput, val: number) => void;
}

const PlanCalcGridContext = createContext<PlanCalcGridCtx>({
  planRows: [],
  calcRows: [],
  onUpdateField: () => {},
});

function PlanNumInputCell({
  year,
  field,
  label,
}: {
  year: number;
  field: 'units' | 'asp' | 'unitCost' | 'opexK';
  label: string;
}) {
  const { planRows, onUpdateField } = useContext(PlanCalcGridContext);
  const idx = planRows.findIndex((r) => r.year === year);
  const value = idx >= 0 ? planRows[idx]![field] : 0;
  return (
    <input
      aria-label={`Year ${year} ${label}`}
      type="number"
      min={0}
      style={{ ...inputStyle, width: 92, textAlign: 'right' }}
      value={value}
      onChange={(e) => {
        if (idx >= 0) onUpdateField(idx, field, Number(e.target.value));
      }}
    />
  );
}

function PlanCalcMoneyCell({ year, field }: { year: number; field: 'revenueK' | 'netCashflowK' }) {
  const { planRows, calcRows } = useContext(PlanCalcGridContext);
  const idx = planRows.findIndex((r) => r.year === year);
  return (
    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
      {formatMoneyK(idx >= 0 ? calcRows[idx]?.[field] : undefined)}
    </span>
  );
}

interface BizCaseGridCtx {
  busy: boolean;
  canFreeze: boolean;
  onFreeze: (record: BusinessCaseRecord) => void;
}

const BizCaseGridContext = createContext<BizCaseGridCtx>({
  busy: false,
  canFreeze: false,
  onFreeze: () => {},
});

function BizCaseActionsCell({ item }: { item: BusinessCaseRecord }) {
  const { busy, canFreeze, onFreeze } = useContext(BizCaseGridContext);
  if (item.status === 'baseline_frozen') {
    return (
      <span style={{ fontSize: 12, color: CL_TOKENS.textSecondary, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <Lock size={12} /> 不可篡改
      </span>
    );
  }
  if (!canFreeze || item.title.startsWith('【待测算】')) return <span>—</span>;
  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => onFreeze(item)}>
      <Lock size={12} /> 冻结基线
    </Button>
  );
}

export type BusinessCaseSubmitResult =
  | boolean
  | void
  | { ok: boolean; saved?: boolean; refreshed?: boolean };

function isBusinessCaseSaveSucceeded(res: BusinessCaseSubmitResult): boolean {
  if (typeof res === 'boolean') return res;
  if (res && typeof res === 'object') return res.ok || Boolean(res.saved);
  return true;
}

export interface BusinessCaseSectionProps {
  items: BusinessCaseRecord[];
  comparison: ScenarioComparisonResult | null;
  selectedProjectCode: string;
  busy: boolean;
  canCreate?: boolean;
  canFreeze?: boolean;
  onSelectProjectCode: (code: string) => void;
  onCreate: (input: BusinessCaseCreateInput) => Promise<BusinessCaseSubmitResult>;
  onFreeze: (record: BusinessCaseRecord) => Promise<void>;
}

const DEFAULT_PLAN: YearlyPlanInput[] = [
  { year: 1, units: 600, asp: 2200, unitCost: 900, opexK: 200 },
  { year: 2, units: 1200, asp: 2100, unitCost: 820, opexK: 320 },
  { year: 3, units: 1800, asp: 2000, unitCost: 780, opexK: 420 },
];

export const BusinessCaseSection: React.FC<BusinessCaseSectionProps> = ({
  items,
  comparison,
  selectedProjectCode,
  busy,
  canCreate = true,
  canFreeze = true,
  onSelectProjectCode,
  onCreate,
  onFreeze,
}) => {
  const [projectCode, setProjectCode] = useState(selectedProjectCode);
  const [productLine, setProductLine] = useState('');
  const [title, setTitle] = useState('');
  const [scenario, setScenario] = useState<BusinessCaseScenario>('base');
  const [discountRatePct, setDiscountRatePct] = useState(10);
  const [rdCapexK, setRdCapexK] = useState(600);
  const [rdOpexK, setRdOpexK] = useState(400);
  const [planRows, setPlanRows] = useState<YearlyPlanInput[]>(DEFAULT_PLAN);
  const [formOpen, setFormOpen] = useState(false);
  const projectCodeInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!busy && pendingFocusRef.current) {
      const target = pendingFocusRef.current;
      pendingFocusRef.current = null;
      if (target.isConnected && !target.hasAttribute('disabled')) {
        target.focus();
      } else {
        projectCodeInputRef.current?.focus();
      }
    }
  }, [busy]);

  const livePreview = useMemo(() => {
    try {
      return calculateBusinessCaseFinancials({
        discountRatePct,
        rdCapexK,
        rdOpexK,
        yearlyPlan: planRows,
      });
    } catch {
      return null;
    }
  }, [discountRatePct, rdCapexK, rdOpexK, planRows]);

  const updateYearField = useCallback((idx: number, field: keyof YearlyPlanInput, val: number) => {
    setPlanRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: Number.isFinite(val) ? val : 0 } : row)),
    );
  }, []);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    const activeBefore =
      document.activeElement instanceof HTMLElement && formEl.contains(document.activeElement)
        ? document.activeElement
        : null;
    const restoreFocus = () => {
      const target =
        activeBefore && activeBefore.isConnected && formEl.contains(activeBefore)
          ? activeBefore
          : projectCodeInputRef.current;
      if (!target) return;
      if (!target.hasAttribute('disabled')) {
        target.focus();
      } else {
        pendingFocusRef.current = target;
      }
    };
    try {
      const res = await onCreate({
        project_code: projectCode.trim(),
        product_line: productLine.trim(),
        title: title.trim(),
        scenario,
        discount_rate_pct: discountRatePct,
        rd_capex_k: rdCapexK,
        rd_opex_k: rdOpexK,
        yearly_plan_json: planRows,
      });
      if (!isBusinessCaseSaveSucceeded(res)) {
        restoreFocus();
        return;
      }
      setFormOpen(false);
    } catch {
      restoreFocus();
    }
  };

  const uniqueCodes = useMemo(
    () => Array.from(new Set(items.map((i) => i.project_code))).sort(),
    [items],
  );

  const planCalcCtx = useMemo<PlanCalcGridCtx>(
    () => ({ planRows, calcRows: livePreview?.yearlyPlan ?? [], onUpdateField: updateYearField }),
    [planRows, livePreview, updateYearField],
  );

  const planColumns = useMemo<readonly CollectionColumnOption<YearlyPlanInput>[]>(() => [
    { key: 'year', label: '年份', primary: true, width: 96, minWidth: 84, filter: 'number', filterValueGetter: (r) => r.year, render: (r) => <span>Year {r.year}</span> },
    { key: 'units', label: '销量 (台)', align: 'right', width: 120, minWidth: 112, filter: 'number', filterValueGetter: (r) => r.units, render: (r) => <PlanNumInputCell year={r.year} field="units" label="销量" /> },
    { key: 'asp', label: 'ASP (元)', align: 'right', width: 120, minWidth: 112, filter: 'number', filterValueGetter: (r) => r.asp, render: (r) => <PlanNumInputCell year={r.year} field="asp" label="ASP" /> },
    { key: 'unitCost', label: '单台成本 (元)', align: 'right', width: 124, minWidth: 112, filter: 'number', filterValueGetter: (r) => r.unitCost, render: (r) => <PlanNumInputCell year={r.year} field="unitCost" label="成本" /> },
    { key: 'opexK', label: '年度费用 (千元)', align: 'right', width: 128, minWidth: 116, filter: 'number', filterValueGetter: (r) => r.opexK, render: (r) => <PlanNumInputCell year={r.year} field="opexK" label="费用" /> },
    { key: 'revenueK', label: '营收 (千元)', align: 'right', minWidth: 112, filter: 'number', filterValueGetter: (r) => (r.units * r.asp) / 1000, render: (r) => <PlanCalcMoneyCell year={r.year} field="revenueK" /> },
    { key: 'netCashflowK', label: '净现金流 (千元)', align: 'right', minWidth: 124, filter: 'number', filterValueGetter: (r) => (r.units * (r.asp - r.unitCost)) / 1000 - r.opexK, render: (r) => <PlanCalcMoneyCell year={r.year} field="netCashflowK" /> },
  ], []);

  const bizCaseCtx = useMemo<BizCaseGridCtx>(
    () => ({ busy, canFreeze, onFreeze: (rec) => { void onFreeze(rec); } }),
    [busy, canFreeze, onFreeze],
  );

  const bizCaseColumns = useMemo<readonly CollectionColumnOption<BusinessCaseRecord>[]>(() => [
    {
      key: 'project_code', label: '项目代号 / 标题', primary: true, minWidth: 210, filter: true,
      filterValueGetter: (item) => `${item.project_code} ${item.title} ${item.product_line}`,
      render: (item) => (
        <div>
          <div style={{ fontWeight: 600 }}>{item.project_code}</div>
          <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary }}>{item.title} · {item.product_line}</div>
        </div>
      ),
    },
    {
      key: 'scenario', label: '情景', width: 132, minWidth: 116, filter: true,
      filterValueGetter: (item) => SCENARIO_LABELS[item.scenario],
      render: (item) => <StatusPill tone={item.scenario === 'bull' ? 'ok' : item.scenario === 'bear' ? 'warn' : 'info'}>{SCENARIO_LABELS[item.scenario]}</StatusPill>,
    },
    {
      key: 'rd_total', label: '研发总投入', align: 'right', width: 120, minWidth: 104, filter: 'number',
      filterValueGetter: (item) => item.rd_capex_k + item.rd_opex_k,
      render: (item) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoneyK(item.rd_capex_k + item.rd_opex_k)}</span>,
    },
    {
      key: 'npv_k', label: 'NPV (千元)', align: 'right', width: 120, minWidth: 104, filter: 'number',
      filterValueGetter: (item) => item.npv_k,
      render: (item) => (
        <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: item.npv_k >= 0 ? CL_TOKENS.success : CL_TOKENS.danger }}>
          {formatMoneyK(item.npv_k)}
        </span>
      ),
    },
    { key: 'irr_pct', label: 'IRR', align: 'right', width: 88, minWidth: 76, filter: 'number', filterValueGetter: (item) => item.irr_pct, render: (item) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatPct(item.irr_pct)}</span> },
    { key: 'payback_months', label: '回收期', align: 'right', width: 96, minWidth: 84, filter: 'number', filterValueGetter: (item) => item.payback_months, render: (item) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{item.payback_months !== null ? `${item.payback_months} 月` : '未收回'}</span> },
    { key: 'gross_margin_pct', label: '毛利率', align: 'right', width: 92, minWidth: 80, filter: 'number', filterValueGetter: (item) => item.gross_margin_pct, render: (item) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatPct(item.gross_margin_pct)}</span> },
    {
      key: 'status', label: '状态', width: 112, minWidth: 96, filter: true,
      filterValueGetter: (item) => (BIZ_STATUS_LABELS[item.status] ?? { label: item.status }).label,
      render: (item) => {
        const st = BIZ_STATUS_LABELS[item.status] ?? { label: item.status, tone: 'neutral' as const };
        return <StatusPill tone={st.tone}>{st.label}</StatusPill>;
      },
    },
    { key: 'actions', label: '操作', align: 'right', width: 120, minWidth: 108, render: (item) => <BizCaseActionsCell item={item} /> },
  ], []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Calculator size={16} color={CL_TOKENS.brand} />
            <strong style={{ fontSize: 14 }}>单页商业论证（Charter P&amp;L / NPV / IRR）</strong>
            <StatusPill tone="neutral">共 {items.length} 份情景方案</StatusPill>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {uniqueCodes.length > 0 && (
              <RdSelect
                aria-label="选择对比项目代号"
                style={inputStyle}
                value={selectedProjectCode}
                onValueChange={(nextValue) => onSelectProjectCode(nextValue)}
                options={uniqueCodes.map((code) => ({ value: code, label: `情景对比：${code}` }))}
              />
            )}
            {canCreate && (
              <Button variant="default" size="sm" disabled={busy} onClick={() => setFormOpen((v) => !v)}>
                <Plus size={14} />
                {formOpen ? '收起测算器' : '新建商业论证'}
              </Button>
            )}
          </div>
        </div>

        {canCreate && formOpen && (
          <form onSubmit={handleSubmit} style={{ ...mutedBoxStyle, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                项目代号
                <input ref={projectCodeInputRef} aria-label="项目代号" placeholder="请输入项目代号" style={inputStyle} value={projectCode} onChange={(e) => setProjectCode(e.target.value)} required />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                产品线
                <input aria-label="产品线" placeholder="请输入产品线" style={inputStyle} value={productLine} onChange={(e) => setProductLine(e.target.value)} required />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                商业论证标题
                <input aria-label="商业论证标题" placeholder="请输入商业论证标题" style={inputStyle} value={title} onChange={(e) => setTitle(e.target.value)} required />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                测算情景
                <RdSelect aria-label="测算情景" style={inputStyle} value={scenario} onValueChange={(nextValue) => setScenario(nextValue as BusinessCaseScenario)}
                  options={BUSINESS_CASE_SCENARIOS.map((s) => ({ value: s, label: SCENARIO_LABELS[s] }))}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                折现率 (%)
                <input aria-label="折现率" type="number" min={0} max={100} step="0.5" style={inputStyle} value={discountRatePct} onChange={(e) => setDiscountRatePct(Number(e.target.value))} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                研发资本化 CapEx (千元)
                <input aria-label="研发资本化投入" type="number" min={0} step="10" style={inputStyle} value={rdCapexK} onChange={(e) => setRdCapexK(Number(e.target.value))} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                研发费用化 OpEx (千元)
                <input aria-label="研发费用化投入" type="number" min={0} step="10" style={inputStyle} value={rdOpexK} onChange={(e) => setRdOpexK(Number(e.target.value))} />
              </label>
            </div>

            <PlanCalcGridContext.Provider value={planCalcCtx}>
              <CollectionView<YearlyPlanInput>
                label="年度 P&L 测算表"
                manual
                items={planRows}
                getItemId={getPlanRowId}
                totalCount={planRows.length}
                columns={planColumns}
                modes={LIST_ONLY_MODES}
                defaultDisplayMode="list"
                tableEngine="grid"
                density="compact"
                searchable={false}
                exportable={{ fileName: '商业论证测算表.csv' }}
              />
            </PlanCalcGridContext.Provider>

            {livePreview && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 6, borderTop: CL_BORDER }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
                  <span>实时 NPV：<strong>{formatMoneyK(livePreview.npvK)}</strong></span>
                  <span>IRR：<strong>{formatPct(livePreview.irrPct)}</strong></span>
                  <span>回收期：<strong>{livePreview.paybackMonths !== null ? `${livePreview.paybackMonths} 个月` : '周期内未收回'}</strong></span>
                  <span>综合毛利率：<strong>{formatPct(livePreview.grossMarginPct)}</strong></span>
                </div>
                <Button type="submit" variant="default" size="sm" disabled={busy}>
                  保存商业论证
                </Button>
              </div>
            )}
          </form>
        )}

        <BizCaseGridContext.Provider value={bizCaseCtx}>
          <CollectionView<BusinessCaseRecord>
            label="商业论证情景方案"
            manual
            items={items}
            getItemId={getBizCaseRowId}
            totalCount={items.length}
            columns={bizCaseColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            searchable={false}
            exportable={{ fileName: '商业论证台账.csv' }}
            emptyTitle="暂无商业论证记录，点击右上角「新建商业论证」开始 3 年 P&L / NPV 测算。"
          />
        </BizCaseGridContext.Provider>
      </section>

      {comparison && (comparison.base || comparison.bull || comparison.bear) && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <TrendingUp size={15} color={CL_TOKENS.brand} />
            <strong style={{ fontSize: 13.5 }}>多情景敏感性对比（{comparison.project_code}）</strong>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
            {(['bear', 'base', 'bull'] as const).map((sc) => {
              const rec = comparison[sc];
              const delta =
                sc === 'bull'
                  ? comparison.deltas.bullVsBase
                  : sc === 'bear'
                    ? comparison.deltas.bearVsBase
                    : null;
              return (
                <div key={sc} style={mutedBoxStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <strong>{SCENARIO_LABELS[sc]}</strong>
                    {delta && (
                      <StatusPill tone={delta.npvDeltaK >= 0 ? 'ok' : 'warn'}>
                        ΔNPV {formatMoneyK(delta.npvDeltaK)}
                      </StatusPill>
                    )}
                  </div>
                  {rec ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                      <div>NPV：<strong>{formatMoneyK(rec.npv_k)}</strong></div>
                      <div>IRR：<strong>{formatPct(rec.irr_pct)}</strong> · 毛利率：<strong>{formatPct(rec.gross_margin_pct)}</strong></div>
                      <div>回收期：{rec.payback_months !== null ? `${rec.payback_months} 个月` : '周期内未收回'}</div>
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary }}>尚未建立该情景方案</div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};

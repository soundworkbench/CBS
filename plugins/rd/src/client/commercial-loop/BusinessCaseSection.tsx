import { Button, StatusPill, Table, WorkbenchDataCard } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  numericTdStyle,
  numericThStyle,
  SCENARIO_LABELS,
  tableStyle,
  tdStyle,
  thStyle,
} from './styles';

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

  const updateYearField = (idx: number, field: keyof YearlyPlanInput, val: number) => {
    setPlanRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: Number.isFinite(val) ? val : 0 } : row)),
    );
  };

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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <WorkbenchDataCard
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Calculator size={16} color={CL_TOKENS.brand} />
            <strong style={{ fontSize: 14 }}>单页商业论证（Charter P&amp;L / NPV / IRR）</strong>
            <StatusPill tone="neutral">共 {items.length} 份情景方案</StatusPill>
          </div>
        }
        actions={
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
              <Button
                variant="default"
                size="sm"
                disabled={busy}
                onClick={() => setFormOpen((v) => !v)}
              >
                <Plus size={14} />
                {formOpen ? '收起测算器' : '新建商业论证'}
              </Button>
            )}
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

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

            <Table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>年份</th>
                  <th style={numericThStyle}>销量 (台)</th>
                  <th style={numericThStyle}>ASP (元)</th>
                  <th style={numericThStyle}>单台成本 (元)</th>
                  <th style={numericThStyle}>年度费用 (千元)</th>
                  <th style={numericThStyle}>营收 (千元)</th>
                  <th style={numericThStyle}>净现金流 (千元)</th>
                </tr>
              </thead>
              <tbody>
                {planRows.map((row, idx) => {
                  const calcRow = livePreview?.yearlyPlan[idx];
                  return (
                    <tr key={row.year}>
                      <td style={tdStyle}>Year {row.year}</td>
                      <td style={numericTdStyle}>
                        <input aria-label={`Year ${row.year} 销量`} type="number" min={0} style={{ ...inputStyle, width: 92, textAlign: 'right' }} value={row.units} onChange={(e) => updateYearField(idx, 'units', Number(e.target.value))} />
                      </td>
                      <td style={numericTdStyle}>
                        <input aria-label={`Year ${row.year} ASP`} type="number" min={0} style={{ ...inputStyle, width: 92, textAlign: 'right' }} value={row.asp} onChange={(e) => updateYearField(idx, 'asp', Number(e.target.value))} />
                      </td>
                      <td style={numericTdStyle}>
                        <input aria-label={`Year ${row.year} 成本`} type="number" min={0} style={{ ...inputStyle, width: 92, textAlign: 'right' }} value={row.unitCost} onChange={(e) => updateYearField(idx, 'unitCost', Number(e.target.value))} />
                      </td>
                      <td style={numericTdStyle}>
                        <input aria-label={`Year ${row.year} 费用`} type="number" min={0} style={{ ...inputStyle, width: 92, textAlign: 'right' }} value={row.opexK} onChange={(e) => updateYearField(idx, 'opexK', Number(e.target.value))} />
                      </td>
                      <td style={numericTdStyle}>{formatMoneyK(calcRow?.revenueK)}</td>
                      <td style={numericTdStyle}>{formatMoneyK(calcRow?.netCashflowK)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>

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

        <Table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>项目代号 / 标题</th>
              <th style={thStyle}>情景</th>
              <th style={numericThStyle}>研发总投入</th>
              <th style={numericThStyle}>NPV (千元)</th>
              <th style={numericThStyle}>IRR</th>
              <th style={numericThStyle}>回收期</th>
              <th style={numericThStyle}>毛利率</th>
              <th style={thStyle}>状态</th>
              <th style={thStyle}>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ ...tdStyle, textAlign: 'center', color: CL_TOKENS.textSecondary, padding: 20 }}>
                  暂无商业论证记录，点击右上角「新建商业论证」开始 3 年 P&amp;L / NPV 测算。
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const st = BIZ_STATUS_LABELS[item.status] ?? { label: item.status, tone: 'neutral' as const };
                const isFrozen = item.status === 'baseline_frozen';
                return (
                  <tr key={item.id}>
                    <td style={tdStyle}>
                      <div style={{ fontWeight: 600 }}>{item.project_code}</div>
                      <div style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary }}>
                        {item.title} · {item.product_line}
                      </div>
                    </td>
                    <td style={tdStyle}>
                      <StatusPill tone={item.scenario === 'bull' ? 'ok' : item.scenario === 'bear' ? 'warn' : 'info'}>
                        {SCENARIO_LABELS[item.scenario]}
                      </StatusPill>
                    </td>
                    <td style={numericTdStyle}>{formatMoneyK(item.rd_capex_k + item.rd_opex_k)}</td>
                    <td style={{ ...numericTdStyle, fontWeight: 600, color: item.npv_k >= 0 ? CL_TOKENS.success : CL_TOKENS.danger }}>
                      {formatMoneyK(item.npv_k)}
                    </td>
                    <td style={numericTdStyle}>{formatPct(item.irr_pct)}</td>
                    <td style={numericTdStyle}>
                      {item.payback_months !== null ? `${item.payback_months} 月` : '未收回'}
                    </td>
                    <td style={numericTdStyle}>{formatPct(item.gross_margin_pct)}</td>
                    <td style={tdStyle}>
                      <StatusPill tone={st.tone}>{st.label}</StatusPill>
                    </td>
                    <td style={tdStyle}>
                      {isFrozen ? (
                        <span style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Lock size={12} /> 不可篡改
                        </span>
                      ) : !canFreeze || item.title.startsWith('【待测算】') ? '—' : (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void onFreeze(item)}
                        >
                          <Lock size={12} /> 冻结基线
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
        </div>
      </WorkbenchDataCard>

      {comparison && (comparison.base || comparison.bull || comparison.bear) && (
        <WorkbenchDataCard
          title={
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <TrendingUp size={15} color={CL_TOKENS.brand} />
              <strong style={{ fontSize: 13.5 }}>多情景敏感性对比（{comparison.project_code}）</strong>
            </div>
          }
        >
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
        </WorkbenchDataCard>
      )}
    </div>
  );
};

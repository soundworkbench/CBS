import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import { ClipboardCheck, Plus } from 'lucide-react';
import {
  PLR_REVIEW_WINDOWS,
  type BusinessCaseRecord,
  type PlrReviewWindow,
  type PostLaunchReviewCreateInput,
  type PostLaunchReviewRecord,
} from '../../shared/commercial-loop/index';
import {
  badgeStyle,
  cardStyle,
  CL_TOKENS,
  formatMoneyK,
  formatPct,
  inputStyle,
  mutedBoxStyle,
  PLR_VERDICT_LABELS,
  PLR_WINDOW_LABELS,
  primaryBtnStyle,
  tableStyle,
  tdStyle,
  textareaStyle,
  thStyle,
} from './styles';

export interface PostLaunchReviewSectionProps {
  items: PostLaunchReviewRecord[];
  businessCases: BusinessCaseRecord[];
  busy: boolean;
  onCreate: (input: PostLaunchReviewCreateInput) => Promise<void>;
}

export const PostLaunchReviewSection: React.FC<PostLaunchReviewSectionProps> = ({
  items,
  businessCases,
  busy,
  onCreate,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [projectId, setProjectId] = useState(101);
  const [businessCaseId, setBusinessCaseId] = useState<string>('');
  const [reviewWindow, setReviewWindow] = useState<PlrReviewWindow>('day_90');
  const [plannedRevenueK, setPlannedRevenueK] = useState<string>('');
  const [actualRevenueK, setActualRevenueK] = useState(540);
  const [plannedMarginPct, setPlannedMarginPct] = useState<string>('');
  const [actualMarginPct, setActualMarginPct] = useState(56.5);
  const [lessons, setLessons] = useState('');
  const [actionTitle, setActionTitle] = useState('');
  const [actionOwnerRole, setActionOwnerRole] = useState('产品经理');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedBizId = businessCaseId.trim() ? Number(businessCaseId) : null;
    const parsedPlannedRev = plannedRevenueK.trim() ? Number(plannedRevenueK) : null;
    const parsedPlannedMargin = plannedMarginPct.trim() ? Number(plannedMarginPct) : null;

    await onCreate({
      project_id: projectId,
      business_case_id: parsedBizId,
      review_window: reviewWindow,
      planned_revenue_k: parsedPlannedRev,
      actual_revenue_k: actualRevenueK,
      planned_margin_pct: parsedPlannedMargin,
      actual_margin_pct: actualMarginPct,
      lessons_learned_md: lessons.trim(),
      action_items_json: actionTitle.trim()
        ? [
            {
              id: 'act-1',
              title: actionTitle.trim(),
              ownerRole: actionOwnerRole.trim() || 'PDT经理',
              status: 'open',
            },
          ]
        : [],
    });
    setFormOpen(false);
    setLessons('');
    setActionTitle('');
  };

  return (
    <div style={cardStyle}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ClipboardCheck size={16} color={CL_TOKENS.brand} />
          <strong style={{ fontSize: 14 }}>上市后商业复盘台账（90 / 180 / 365 天）</strong>
          <span style={badgeStyle('neutral')}>共 {items.length} 条复盘记录</span>
        </div>
        <button
          type="button"
          style={primaryBtnStyle(busy)}
          disabled={busy}
          onClick={() => setFormOpen((v) => !v)}
        >
          <Plus size={14} />
          {formOpen ? '收起复盘表单' : '录入上市后复盘'}
        </button>
      </div>

      {formOpen && (
        <form onSubmit={handleSubmit} style={{ ...mutedBoxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              项目 ID
              <input aria-label="复盘项目 ID" type="number" min={1} style={inputStyle} value={projectId} onChange={(e) => setProjectId(Number(e.target.value))} required />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              关联商业论证（留空自动匹配）
              <RdSelect aria-label="关联商业论证" style={inputStyle} value={businessCaseId} onValueChange={(nextValue) => setBusinessCaseId(nextValue)}
                options={[
                  { value: '', label: '自动匹配基线商业论证' },
                  ...businessCases.map((bc) => ({ value: bc.id, label: `#${bc.id} ${bc.project_code} (${bc.scenario})` })),
                ]}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              复盘窗口
              <RdSelect aria-label="复盘窗口" style={inputStyle} value={reviewWindow} onValueChange={(nextValue) => setReviewWindow(nextValue as PlrReviewWindow)}
                options={PLR_REVIEW_WINDOWS.map((w) => ({ value: w, label: PLR_WINDOW_LABELS[w] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              计划营收 (千元，可留空自动拉取)
              <input aria-label="计划营收" type="number" min={0} step="10" style={inputStyle} value={plannedRevenueK} onChange={(e) => setPlannedRevenueK(e.target.value)} placeholder="自动来自商业论证" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              实际营收 (千元)
              <input aria-label="实际营收" type="number" min={0} step="10" style={inputStyle} value={actualRevenueK} onChange={(e) => setActualRevenueK(Number(e.target.value))} required />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              计划毛利率 (%，可留空自动拉取)
              <input aria-label="计划毛利率" type="number" step="0.1" style={inputStyle} value={plannedMarginPct} onChange={(e) => setPlannedMarginPct(e.target.value)} placeholder="自动来自商业论证" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              实际毛利率 (%)
              <input aria-label="实际毛利率" type="number" step="0.1" style={inputStyle} value={actualMarginPct} onChange={(e) => setActualMarginPct(Number(e.target.value))} required />
            </label>
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            商业与研发经验复盘
            <Textarea aria-label="商业与研发经验复盘" rows={2} style={textareaStyle} value={lessons} onChange={(e) => setLessons(e.target.value)} placeholder="总结市场定价、BOM 成本、渠道交付与研发质量偏差原因..." />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, alignItems: 'end' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              首要闭环改进措施（可选）
              <input aria-label="改进措施" style={inputStyle} value={actionTitle} onChange={(e) => setActionTitle(e.target.value)} placeholder="如：优化传感器封装降本 8%" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              责任角色
              <input aria-label="责任角色" style={inputStyle} value={actionOwnerRole} onChange={(e) => setActionOwnerRole(e.target.value)} />
            </label>
            <button type="submit" style={primaryBtnStyle(busy)} disabled={busy}>
              保存复盘
            </button>
          </div>
        </form>
      )}

      <div style={{ overflowX: 'auto' }}>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>项目 / 窗口</th>
              <th style={thStyle}>计划 vs 实际营收</th>
              <th style={thStyle}>营收偏差率</th>
              <th style={thStyle}>计划 vs 实际毛利率</th>
              <th style={thStyle}>达成判定</th>
              <th style={thStyle}>复盘结论与改进行动</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', color: CL_TOKENS.textSecondary, padding: 20 }}>
                  暂无上市后复盘记录，点击右上角「录入上市后复盘」对比商业论证基线。
                </td>
              </tr>
            ) : (
              items.map((rec) => {
                const verdictMeta = PLR_VERDICT_LABELS[rec.verdict];
                const achieveRatio =
                  rec.planned_revenue_k > 0
                    ? Math.min(140, Math.max(0, (rec.actual_revenue_k / rec.planned_revenue_k) * 100))
                    : 0;
                return (
                  <tr key={rec.id}>
                    <td style={tdStyle}>
                      <div style={{ fontWeight: 600 }}>项目 #{rec.project_id}</div>
                      <div style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary }}>
                        {PLR_WINDOW_LABELS[rec.review_window]}
                        {rec.business_case_id ? ` · 论证 #${rec.business_case_id}` : ''}
                      </div>
                    </td>
                    <td style={tdStyle}>
                      <div style={{ fontSize: 12 }}>
                        计划 {formatMoneyK(rec.planned_revenue_k)} → <strong>实际 {formatMoneyK(rec.actual_revenue_k)}</strong>
                      </div>
                      <div style={{ marginTop: 4, height: 6, width: 140, background: CL_TOKENS.surfaceMuted, borderRadius: 999, overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${Math.min(100, achieveRatio)}%`,
                            height: '100%',
                            background: rec.variance_pct >= 0 ? CL_TOKENS.success : rec.variance_pct >= -10 ? CL_TOKENS.info : CL_TOKENS.warning,
                          }}
                        />
                      </div>
                    </td>
                    <td style={{ ...tdStyle, fontWeight: 600, color: rec.variance_pct >= 0 ? CL_TOKENS.success : CL_TOKENS.danger }}>
                      {formatPct(rec.variance_pct, true)}
                    </td>
                    <td style={tdStyle}>
                      {formatPct(rec.planned_margin_pct)} → <strong>{formatPct(rec.actual_margin_pct)}</strong>
                    </td>
                    <td style={tdStyle}>
                      <span style={badgeStyle(verdictMeta.tone)}>{verdictMeta.label}</span>
                    </td>
                    <td style={tdStyle}>
                      <div style={{ fontSize: 12, maxWidth: 280 }}>{rec.lessons_learned_md || '—'}</div>
                      {rec.action_items_json.length > 0 && (
                        <div style={{ fontSize: 11, color: CL_TOKENS.textSecondary, marginTop: 3 }}>
                          改进措施 {rec.action_items_json.length} 项：{rec.action_items_json[0]?.title}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

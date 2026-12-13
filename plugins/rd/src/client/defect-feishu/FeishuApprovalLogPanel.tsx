import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useState } from 'react';
import { Eye, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
  FEISHU_APPROVAL_CARD_STATUSES,
  FEISHU_APPROVAL_STATUS_LABELS,
  FEISHU_APPROVAL_TARGET_LABELS,
  FEISHU_APPROVAL_TARGET_TYPES,
  FEISHU_DELIVERY_MODE_LABELS,
  FEISHU_DELIVERY_MODES,
  type FeishuApprovalCardListFilter,
  type FeishuApprovalCardListResponse,
  type FeishuApprovalCardRecord,
  type FeishuApprovalCardStatus,
  type FeishuApprovalDispatchInput,
  type FeishuApprovalDispatchResponse,
  type FeishuApprovalTargetType,
  type FeishuDeliveryMode,
  type FeishuDuplexCardPreview,
} from '../../shared/defect-feishu/index';
import {
  dispatchFeishuApprovalCardApi,
  fetchFeishuApprovalCards,
  useDefectFeishuAuth,
} from './defectFeishuApi';
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD_BOX,
  CARD_STATUS_BADGE,
  ERROR_BANNER,
  INPUT_STYLE,
  KPI_BOX,
  SUCCESS_BANNER,
  TD_CELL,
  TH_CELL,
} from './styles';

export interface FeishuApprovalLogPanelProps {
  apiClient?: APIClientLike | null;
  initialData?: FeishuApprovalCardListResponse;
  onFetchCards?: (filter: FeishuApprovalCardListFilter) => Promise<FeishuApprovalCardListResponse>;
  onDispatchCard?: (input: FeishuApprovalDispatchInput) => Promise<FeishuApprovalDispatchResponse>;
}

function buildLocalPreviewForRow(card: FeishuApprovalCardRecord): FeishuDuplexCardPreview {
  const typeLabel = FEISHU_APPROVAL_TARGET_LABELS[card.targetType];
  return {
    schema: '2.0',
    config: { wide_screen_mode: true, update_multi: true },
    header: {
      template: card.status === 'approved' ? 'green' : card.status === 'rejected' ? 'red' : 'grey',
      title: { tag: 'plain_text', content: `[干跑预览] ${card.title}` },
      subtitle: { tag: 'plain_text', content: `${typeLabel} · ${card.targetId}` },
    },
    body: {
      elements: [
        {
          tag: 'markdown',
          content: `**目标单号**：\`${card.targetId}\`\n**卡片令牌**：\`${card.cardToken}\`\n**状态**：${FEISHU_APPROVAL_STATUS_LABELS[card.status]}`,
        },
      ],
    },
  };
}

export function FeishuApprovalLogPanel({
  apiClient,
  initialData,
  onFetchCards = fetchFeishuApprovalCards,
  onDispatchCard = dispatchFeishuApprovalCardApi,
}: FeishuApprovalLogPanelProps) {
  useDefectFeishuAuth(apiClient);

  const [data, setData] = useState<FeishuApprovalCardListResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [dispatching, setDispatching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ALL' | FeishuApprovalCardStatus>('ALL');
  const [targetTypeFilter, setTargetTypeFilter] = useState<'ALL' | FeishuApprovalTargetType>('ALL');
  const [deliveryFilter, setDeliveryFilter] = useState<'ALL' | FeishuDeliveryMode>('ALL');

  const [showTestForm, setShowTestForm] = useState(false);
  const [testTargetType, setTestTargetType] = useState<FeishuApprovalTargetType>('plm_ecr');
  const [testTargetId, setTestTargetId] = useState('ECR-2026-001');
  const [testTitle, setTestTitle] = useState('DVT 测量传感器壳体变更评估审批');
  const [testApproverId, setTestApproverId] = useState('202');

  const [previewCard, setPreviewCard] = useState<{
    record: FeishuApprovalCardRecord;
    preview: FeishuDuplexCardPreview;
    safetyGateReason?: string;
  } | null>(null);

  const loadCards = useCallback(
    async (overrides?: Partial<FeishuApprovalCardListFilter>) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await onFetchCards({
          status: overrides?.status ?? statusFilter,
          targetType: overrides?.targetType ?? targetTypeFilter,
          deliveryMode: overrides?.deliveryMode ?? deliveryFilter,
        });
        setData(res);
      } catch (err) {
        setErrorMsg(errorText(err, '加载飞书审批卡片账本失败'));
      } finally {
        setLoading(false);
      }
    },
    [deliveryFilter, onFetchCards, statusFilter, targetTypeFilter],
  );

  useEffect(() => {
    if (!initialData) void loadCards();
  }, [initialData, loadCards]);

  const handleDispatchTestCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatching(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const parsedApprover = testApproverId.trim() ? Number.parseInt(testApproverId.trim(), 10) : null;
      const res = await onDispatchCard({
        targetType: testTargetType,
        targetId: testTargetId.trim(),
        title: testTitle.trim(),
        approverUserId: Number.isInteger(parsedApprover) && (parsedApprover as number) > 0 ? parsedApprover : null,
        requestedMode: 'dry_run',
        summaryNote: '工作台防打扰干跑演练卡片（未向同事群发）',
      });
      setPreviewCard({ record: res.card, preview: res.cardPreview, safetyGateReason: res.safetyGateReason });
      setFeedbackMsg(`已生成干跑测试审批卡片 ${res.card.cardToken}（投递模式：${FEISHU_DELIVERY_MODE_LABELS[res.card.deliveryMode]}）`);
      setShowTestForm(false);
      await loadCards();
    } catch (err) {
      setErrorMsg(errorText(err, '发起测试审批卡片失败'));
    } finally {
      setDispatching(false);
    }
  };

  const items = data?.items ?? [];

  return (
    <div data-testid="feishu-approval-log-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14, color: 'var(--foreground)' }}>
      <div style={CARD_BOX}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>飞书双工交互审批卡片追踪</h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted-foreground)' }}>
              全链路记录免切屏审批卡片投递态、HMAC 验签回写与职责分离核验结论，默认启用防打扰干跑安全闸口
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" data-testid="feishu-toggle-test-form-btn" style={BTN_PRIMARY} onClick={() => setShowTestForm((p) => !p)}>
              <Send size={13} />
              发起测试卡片（干跑）
            </button>
            <button type="button" data-testid="feishu-refresh-btn" style={BTN_SECONDARY} onClick={() => void loadCards()} disabled={loading}>
              <RefreshCw size={13} />
              刷新
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 10 }}>
          {[
            { label: '卡片总数', value: data?.total ?? 0, testId: 'feishu-kpi-total' },
            { label: '待审批', value: data?.pendingCount ?? 0, testId: 'feishu-kpi-pending' },
            { label: '已同意回写', value: data?.approvedCount ?? 0, testId: 'feishu-kpi-approved' },
            { label: '已驳回退回', value: data?.rejectedCount ?? 0, testId: 'feishu-kpi-rejected' },
            { label: '干跑防打扰', value: data?.dryRunCount ?? 0, testId: 'feishu-kpi-dryrun' },
          ].map((kpi) => (
            <div key={kpi.testId} data-testid={kpi.testId} style={KPI_BOX}>
              <div style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>{kpi.label}</div>
              <div style={{ fontSize: 20, fontWeight: 600, marginTop: 2 }}>{kpi.value}</div>
            </div>
          ))}
        </div>
      </div>

      {showTestForm && (
        <form data-testid="feishu-dispatch-form" onSubmit={(e) => void handleDispatchTestCard(e)} style={{ ...CARD_BOX, background: 'var(--muted)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
            <ShieldCheck size={15} color="var(--cs-success-fg)" />
            发起双工测试卡片（强制 dry_run 干跑模式，绝不向同事群发消息）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <RdSelect aria-label="测试审批类型" data-testid="feishu-form-target-type" value={testTargetType} onValueChange={(nextValue) => setTestTargetType(nextValue as FeishuApprovalTargetType)} style={INPUT_STYLE}
              options={FEISHU_APPROVAL_TARGET_TYPES.map((t) => ({ value: t, label: FEISHU_APPROVAL_TARGET_LABELS[t] }))}
            />
            <input type="text" aria-label="目标单号" data-testid="feishu-form-target-id" value={testTargetId} onChange={(e) => setTestTargetId(e.target.value)} placeholder="目标单号（如 ECR-2026-001）" style={INPUT_STYLE} required />
            <input type="text" aria-label="卡片标题" data-testid="feishu-form-title" value={testTitle} onChange={(e) => setTestTitle(e.target.value)} placeholder="审批卡片标题（零 PII）" style={INPUT_STYLE} required />
            <input type="text" aria-label="指定审批人用户 ID" data-testid="feishu-form-approver-id" value={testApproverId} onChange={(e) => setTestApproverId(e.target.value)} placeholder="审批人用户 ID（数字，可选）" style={INPUT_STYLE} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={BTN_SECONDARY} onClick={() => setShowTestForm(false)}>取消</button>
            <button type="submit" data-testid="feishu-form-submit-btn" style={BTN_PRIMARY} disabled={dispatching}>
              {dispatching ? '生成中...' : '生成干跑审批卡片'}
            </button>
          </div>
        </form>
      )}

      <div style={{ ...CARD_BOX, padding: 12, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
          {(['ALL', ...FEISHU_APPROVAL_CARD_STATUSES] as const).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                data-testid={`feishu-status-${st}`}
                style={{
                  ...BTN_SECONDARY,
                  background: active ? 'var(--foreground)' : 'var(--card)',
                  color: active ? 'var(--primary-foreground)' : 'var(--foreground)',
                  borderColor: active ? 'var(--foreground)' : 'var(--border)',
                }}
                onClick={() => {
                  setStatusFilter(st);
                  void loadCards({ status: st });
                }}
              >
                {st === 'ALL' ? '全部状态' : FEISHU_APPROVAL_STATUS_LABELS[st]}
              </button>
            );
          })}
        </div>

        <RdSelect
          aria-label="业务类型筛选"
          data-testid="feishu-target-type-select"
          value={targetTypeFilter}
          onValueChange={(nextValue) => {
            const v = nextValue as 'ALL' | FeishuApprovalTargetType;
            setTargetTypeFilter(v);
            void loadCards({ targetType: v });
          }}
          style={{ ...INPUT_STYLE, marginLeft: 'auto' }}
          options={[
            { value: 'ALL', label: '全部业务类型' },
            ...FEISHU_APPROVAL_TARGET_TYPES.map((t) => ({ value: t, label: FEISHU_APPROVAL_TARGET_LABELS[t] })),
          ]}
        />

        <RdSelect
          aria-label="投递模式筛选"
          data-testid="feishu-delivery-select"
          value={deliveryFilter}
          onValueChange={(nextValue) => {
            const v = nextValue as 'ALL' | FeishuDeliveryMode;
            setDeliveryFilter(v);
            void loadCards({ deliveryMode: v });
          }}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部投递模式' },
            ...FEISHU_DELIVERY_MODES.map((m) => ({ value: m, label: FEISHU_DELIVERY_MODE_LABELS[m] })),
          ]}
        />
      </div>

      {errorMsg && <div role="alert" data-testid="feishu-error-banner" style={ERROR_BANNER}>{errorMsg}</div>}
      {feedbackMsg && <div data-testid="feishu-feedback-banner" style={SUCCESS_BANNER}>{feedbackMsg}</div>}

      {previewCard && (
        <div data-testid="feishu-dryrun-preview" style={{ ...CARD_BOX, background: 'var(--muted)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{previewCard.preview.header.title.content}</div>
              <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                {previewCard.preview.header.subtitle.content}
                {previewCard.safetyGateReason ? ` · 安全闸口：${previewCard.safetyGateReason}` : ''}
              </div>
            </div>
            <button type="button" style={BTN_SECONDARY} onClick={() => setPreviewCard(null)}>关闭预览</button>
          </div>
          <pre style={{ margin: 0, padding: 12, borderRadius: 6, background: 'var(--muted)', color: 'var(--foreground)', fontSize: 11, overflowX: 'auto' }}>
            {JSON.stringify(previewCard.preview, null, 2)}
          </pre>
        </div>
      )}

      <div style={{ ...CARD_BOX, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'var(--muted)', borderBottom: '1px solid var(--border)', textAlign: 'left' }}>
              <th style={TH_CELL}>卡片令牌 / 目标</th>
              <th style={TH_CELL}>标题与投递模式</th>
              <th style={TH_CELL}>审批状态</th>
              <th style={TH_CELL}>回写结论</th>
              <th style={TH_CELL}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 ? (
              <tr><td colSpan={5} style={{ padding: 26, textAlign: 'center', color: 'var(--muted-foreground)' }}>正在加载飞书双工审批账本...</td></tr>
            ) : items.length === 0 ? (
              <tr><td colSpan={5} style={{ padding: 26, textAlign: 'center', color: 'var(--muted-foreground)' }}>暂无飞书审批卡片记录</td></tr>
            ) : (
              items.map((card) => {
                const st = CARD_STATUS_BADGE[card.status];
                return (
                  <tr key={card.cardToken} data-testid={`feishu-card-row-${card.cardToken}`} style={{ borderBottom: '1px solid var(--muted)' }}>
                    <td style={TD_CELL}>
                      <div style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 600 }}>{card.cardToken}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted-foreground)', marginTop: 3 }}>
                        {FEISHU_APPROVAL_TARGET_LABELS[card.targetType]} · {card.targetId}
                      </div>
                    </td>
                    <td style={TD_CELL}>
                      <div style={{ fontWeight: 500 }}>{card.title}</div>
                      <span style={{ display: 'inline-block', marginTop: 4, fontSize: 11, padding: '1px 6px', borderRadius: 4, background: 'var(--muted)', color: 'var(--foreground)' }}>
                        {FEISHU_DELIVERY_MODE_LABELS[card.deliveryMode]}
                      </span>
                    </td>
                    <td style={TD_CELL}>
                      <span style={{ display: 'inline-block', fontSize: 11, fontWeight: 500, padding: '2px 8px', borderRadius: 999, background: st.bg, color: st.color, border: `1px solid ${st.border}` }}>
                        {FEISHU_APPROVAL_STATUS_LABELS[card.status]}
                      </span>
                    </td>
                    <td style={{ ...TD_CELL, fontSize: 12, color: 'var(--foreground)' }}>
                      {card.decidedByName ? (
                        <div>
                          <div>决策人：{card.decidedByName}</div>
                          {card.decisionComment && <div style={{ color: 'var(--muted-foreground)', marginTop: 2 }}>意见：{card.decisionComment}</div>}
                        </div>
                      ) : (
                        <span style={{ color: 'var(--muted-foreground)' }}>等待审批回写</span>
                      )}
                    </td>
                    <td style={TD_CELL}>
                      <button
                        type="button"
                        data-testid={`feishu-preview-btn-${card.cardToken}`}
                        style={BTN_SECONDARY}
                        onClick={() => setPreviewCard({ record: card, preview: buildLocalPreviewForRow(card) })}
                      >
                        <Eye size={12} />
                        干跑预览
                      </button>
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
}

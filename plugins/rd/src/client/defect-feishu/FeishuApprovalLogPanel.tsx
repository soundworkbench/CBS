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
  FEISHU_DELIVERY_MODES,
  type FeishuApprovalCardListFilter,
  type FeishuApprovalCardListResponse,
  type FeishuApprovalCardRecord,
  type FeishuApprovalCardStatus,
  type FeishuApprovalDispatchInput,
  type FeishuApprovalDispatchResponse,
  type FeishuApprovalTargetType,
  type FeishuDeliveryMode,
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

function displayRoles(text: string) {
  return text.replace(/\brd_builder\b/g, '系统管理员').replace(/\badmin\b/g, '平台管理员')
    .replace(/\bplm_admin\b/g, 'PLM 管理员').replace(/\bdoc_control\b/g, '文控管理员');
}

const deliveryLabels: Record<FeishuDeliveryMode, string> = {
  dry_run: '仅预览，未发送',
  allowlist_sent: '已发送给指定人员',
  live_sent: '已正式发送',
};

const deliveryReasons: Record<string, string> = {
  explicit_dry_run: '测试卡片仅供预览',
  anti_disturb_default_dry_run: '已开启免打扰保护',
  anti_disturb_non_allowlisted: '审批人不在指定接收范围内',
  direct_auth_missing: '尚未开通飞书私信权限',
  webhook_not_configured: '尚未设置飞书通知渠道',
  allowlist_matched: '审批人在指定接收范围内',
  live_enabled: '已开启正式发送',
};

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
        setErrorMsg(errorText(err, '加载飞书审批记录失败'));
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
      setPreviewCard({ record: res.card, safetyGateReason: res.safetyGateReason });
      setFeedbackMsg(`已生成测试审批卡片 ${res.card.cardToken}（发送方式：${deliveryLabels[res.card.deliveryMode]}）`);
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
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>飞书审批记录</h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted-foreground)' }}>
              查看审批卡片的发送情况、审批结果和意见。测试卡片仅供预览，不会发送通知。
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" data-testid="feishu-toggle-test-form-btn" style={BTN_PRIMARY} onClick={() => setShowTestForm((p) => !p)}>
              <Send size={13} />
              新建测试卡片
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
            { label: '已同意', value: data?.approvedCount ?? 0, testId: 'feishu-kpi-approved' },
            { label: '已驳回', value: data?.rejectedCount ?? 0, testId: 'feishu-kpi-rejected' },
            { label: '仅预览', value: data?.dryRunCount ?? 0, testId: 'feishu-kpi-dryrun' },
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
            新建测试审批卡片（仅预览，不会发送给审批人）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <RdSelect aria-label="测试审批类型" data-testid="feishu-form-target-type" value={testTargetType} onValueChange={(nextValue) => setTestTargetType(nextValue as FeishuApprovalTargetType)} style={INPUT_STYLE}
              options={FEISHU_APPROVAL_TARGET_TYPES.map((t) => ({ value: t, label: FEISHU_APPROVAL_TARGET_LABELS[t] }))}
            />
            <input type="text" aria-label="目标单号" data-testid="feishu-form-target-id" value={testTargetId} onChange={(e) => setTestTargetId(e.target.value)} placeholder="目标单号（如 ECR-2026-001）" style={INPUT_STYLE} required />
            <input type="text" aria-label="卡片标题" data-testid="feishu-form-title" value={testTitle} onChange={(e) => setTestTitle(e.target.value)} placeholder="审批卡片标题（请勿填写个人信息）" style={INPUT_STYLE} required />
            <input type="text" aria-label="指定审批人用户编号" data-testid="feishu-form-approver-id" value={testApproverId} onChange={(e) => setTestApproverId(e.target.value)} placeholder="审批人用户编号（数字，可选）" style={INPUT_STYLE} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={BTN_SECONDARY} onClick={() => setShowTestForm(false)}>取消</button>
            <button type="submit" data-testid="feishu-form-submit-btn" style={BTN_PRIMARY} disabled={dispatching}>
              {dispatching ? '生成中...' : '生成测试卡片'}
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
          aria-label="发送方式筛选"
          data-testid="feishu-delivery-select"
          value={deliveryFilter}
          onValueChange={(nextValue) => {
            const v = nextValue as 'ALL' | FeishuDeliveryMode;
            setDeliveryFilter(v);
            void loadCards({ deliveryMode: v });
          }}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部发送方式' },
            ...FEISHU_DELIVERY_MODES.map((m) => ({ value: m, label: deliveryLabels[m] })),
          ]}
        />
      </div>

      {errorMsg && <div role="alert" data-testid="feishu-error-banner" style={ERROR_BANNER}>{errorMsg}</div>}
      {feedbackMsg && <div data-testid="feishu-feedback-banner" style={SUCCESS_BANNER}>{feedbackMsg}</div>}

      {previewCard && (
        <div data-testid="feishu-dryrun-preview" style={{ ...CARD_BOX, background: 'var(--muted)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{previewCard.record.title}</div>
              <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                {FEISHU_APPROVAL_TARGET_LABELS[previewCard.record.targetType]} · {previewCard.record.targetId}
                {previewCard.safetyGateReason && deliveryReasons[previewCard.safetyGateReason] && (
                  <span> · {deliveryReasons[previewCard.safetyGateReason]}</span>
                )}
              </div>
            </div>
            <button type="button" style={BTN_SECONDARY} onClick={() => setPreviewCard(null)}>关闭预览</button>
          </div>
          <div>卡片编号：{previewCard.record.cardToken}</div>
          <div>发送情况：{deliveryLabels[previewCard.record.deliveryMode]}</div>
          <div>审批状态：{FEISHU_APPROVAL_STATUS_LABELS[previewCard.record.status]}</div>
          {previewCard.record.decisionComment && <div>审批意见：{previewCard.record.decisionComment}</div>}
        </div>
      )}

      <div style={{ ...CARD_BOX, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'var(--muted)', borderBottom: '1px solid var(--border)', textAlign: 'left' }}>
              <th style={TH_CELL}>卡片编号 / 关联单据</th>
              <th style={TH_CELL}>标题与发送方式</th>
              <th style={TH_CELL}>审批状态</th>
              <th style={TH_CELL}>审批结果</th>
              <th style={TH_CELL}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 ? (
              <tr><td colSpan={5} style={{ padding: 26, textAlign: 'center', color: 'var(--muted-foreground)' }}>正在加载飞书审批记录...</td></tr>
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
                        {deliveryLabels[card.deliveryMode]}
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
                          <div>审批人：{displayRoles(card.decidedByName)}</div>
                          {card.decisionComment && <div style={{ color: 'var(--muted-foreground)', marginTop: 2 }}>意见：{card.decisionComment}</div>}
                        </div>
                      ) : (
                        <span style={{ color: 'var(--muted-foreground)' }}>等待审批结果</span>
                      )}
                    </td>
                    <td style={TD_CELL}>
                      <button
                        type="button"
                        data-testid={`feishu-preview-btn-${card.cardToken}`}
                        style={BTN_SECONDARY}
                        onClick={() => setPreviewCard({ record: card })}
                      >
                        <Eye size={12} />
                        预览卡片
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

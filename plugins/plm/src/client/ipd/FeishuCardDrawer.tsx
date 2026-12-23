import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { requestOverlayDismiss } from '../ui/overlayStack';
/**
 * Preview & 1-click push drawer for Feishu Interactive Cards
 * (`tr_review` TR 签核卡 / `node_assignment` 节点指派卡 / `delay_alert` 延期催办卡).
 * Hard-blocks TR review card dispatch unless `trVerdict` is present and all red blockers/veto checks pass.
 * Keeps local dispatch receipts cleanly separated from verified server callback audit entries.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Send, X } from 'lucide-react';
import {
  formatIpdTimestamp,
  IPD_ROLE_OPTIONS,
  IPD_SOURCE_CHANNEL_LABELS,
  isTrVerdictBlocked,
  type IpdFeishuDispatchKind,
  type IpdNodeAuditLog,
  type IpdProjectSource,
  type IpdTrGateVerdict,
  type SendFeishuCardInput,
  type SendFeishuCardResult,
} from './ipdClientTypes.js';
import { sendIpdFeishuCard } from './ipdEngineApi.js';
import { useNocoBaseIpdAuth } from './useNocoBaseIpdAuth.js';
import {
  alertRowStyle,
  cardSurfaceStyle,
  compactButtonStyle,
  drawerBackdropStyle,
  drawerPanelStyle,
  fieldControlStyle,
  fieldGroupStyle,
  fieldLabelStyle,
  iconCloseButtonStyle,
  IPD_TOKENS,
  mutedPillStyle,
  panelBodyScrollStyle,
  panelHeaderStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  sectionCardStyle,
  sectionHeaderStyle,
  sectionTitleStyle,
  statusDotStyle,
  subtleCardStyle,
  twoColGridStyle,
  useIpdDialogLayer,
} from './ipdStyles.js';

export interface FeishuCardDrawerApi {
  sendFeishuCard?: (input: SendFeishuCardInput) => Promise<SendFeishuCardResult>;
}

export interface FeishuCardDrawerProps {
  open: boolean;
  apiClient?: APIClientLike | null;
  projectId: string;
  projectName: string;
  nodeKey: string;
  nodeName: string;
  ownerRole: string;
  source: IpdProjectSource;
  lockVersion: number;
  plannedEnd?: string | null;
  trVerdict?: IpdTrGateVerdict | null;
  initialCardKind?: IpdFeishuDispatchKind;
  auditLogs?: IpdNodeAuditLog[];
  api?: FeishuCardDrawerApi;
  onClose: () => void;
  onCardSent?: (result: SendFeishuCardResult) => void;
}

interface LocalPendingDispatch {
  messageId: string;
  cardLabel: string;
  targetRole: string;
  sentAt: string;
}

const CARD_KIND_TABS: ReadonlyArray<{
  key: IpdFeishuDispatchKind;
  label: string;
  cardTitleSuffix: string;
  dotColor: string;
  statusLabel: string;
  primaryPreviewAction: string;
  secondaryPreviewAction?: string;
}> = [
  {
    key: 'tr_review',
    label: 'TR 签核卡',
    cardTitleSuffix: '一键签核卡',
    dotColor: 'var(--cs-brand)',
    statusLabel: '待评审放行',
    primaryPreviewAction: '同意通过',
    secondaryPreviewAction: '退回整改',
  },
  {
    key: 'node_assignment',
    label: '节点指派卡',
    cardTitleSuffix: '节点指派通知',
    dotColor: 'var(--cs-success-fg)',
    statusLabel: '执行中',
    primaryPreviewAction: '更新进度为已完成',
  },
  {
    key: 'delay_alert',
    label: '延期催办卡',
    cardTitleSuffix: '延期预警催办',
    dotColor: 'var(--cs-danger-fg)',
    statusLabel: '存在延期风险',
    primaryPreviewAction: '确认闭环并更新进度',
  },
];

const EMPTY_AUDIT_LOGS: IpdNodeAuditLog[] = [];

export function FeishuCardDrawer({
  open,
  apiClient,
  projectId,
  projectName,
  nodeKey,
  nodeName,
  ownerRole,
  source,
  lockVersion,
  plannedEnd,
  trVerdict = null,
  initialCardKind = 'tr_review',
  auditLogs = EMPTY_AUDIT_LOGS,
  api,
  onClose,
  onCardSent,
}: FeishuCardDrawerProps) {
  useNocoBaseIpdAuth(apiClient);

  const [cardKind, setCardKind] = useState<IpdFeishuDispatchKind>(initialCardKind);
  const [targetRole, setTargetRole] = useState<string>(ownerRole || IPD_ROLE_OPTIONS[0]);
  const [targetUserId, setTargetUserId] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [serverLogs, setServerLogs] = useState<IpdNodeAuditLog[]>(auditLogs);
  const [pendingDispatches, setPendingDispatches] = useState<LocalPendingDispatch[]>([]);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const drawerRef = useRef<HTMLElement | null>(null);
  const sendingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset transient state cleanly on reopen or node switch
  useEffect(() => {
    setCardKind(initialCardKind);
    setTargetRole(ownerRole || IPD_ROLE_OPTIONS[0]);
    setTargetUserId('');
    setNote('');
    setFeedback(null);
    setPendingDispatches([]);
    setSending(false);
    sendingRef.current = false;
  }, [open, projectId, nodeKey, initialCardKind, ownerRole]);

  useEffect(() => {
    setServerLogs(auditLogs);
  }, [auditLogs]);

  useIpdDialogLayer(open, drawerRef, onClose);

  const activeTabMeta = useMemo(
    () => CARD_KIND_TABS.find((t) => t.key === cardKind) ?? CARD_KIND_TABS[0],
    [cardKind],
  );

  const isReadonly = source === 'meegle';
  const activeVerdict =
    trVerdict && trVerdict.projectId === projectId && trVerdict.nodeKey === nodeKey
      ? trVerdict
      : null;
  const trBlocked = isTrVerdictBlocked(activeVerdict);
  const isTrPushBlocked = cardKind === 'tr_review' && trBlocked;
  const canPush = !isReadonly && !sending && !isTrPushBlocked;

  const handlePushCard = useCallback(async () => {
    if (!canPush || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setFeedback(null);
    try {
      const cleanTargetUserId = targetUserId.trim();
      const res = await (api?.sendFeishuCard ?? sendIpdFeishuCard)({
        projectId,
        nodeKey,
        cardKind,
        targetRole,
        ...(cleanTargetUserId ? { targetUserId: cleanTargetUserId } : {}),
        note: note.trim() || undefined,
        expectedLockVersion: lockVersion,
      });
      if (!isMountedRef.current) return;
      if (res.auditLog) {
        setServerLogs((prev) => [res.auditLog!, ...prev]);
      } else {
        setPendingDispatches((prev) => [
          {
            messageId: res.messageId,
            cardLabel: activeTabMeta.label,
            targetRole,
            sentAt: res.sentAt,
          },
          ...prev,
        ]);
      }
      setNote('');
      setFeedback({
        kind: 'ok',
        text: `已推送「${activeTabMeta.label}」至飞书（消息 ${res.messageId}），等待接收角色在飞书卡片回写。`,
      });
      onCardSent?.(res);
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setFeedback({
          kind: 'err',
          text: errorText(err, '推送飞书交互卡片失败。'),
        });
      }
    } finally {
      sendingRef.current = false;
      if (isMountedRef.current) setSending(false);
    }
  }, [
    canPush, api, projectId, nodeKey, cardKind,
    targetRole, targetUserId, note, lockVersion, activeTabMeta.label, onCardSent,
  ]);

  if (!open) return null;

  const plmScoreText = activeVerdict
    ? `${activeVerdict.summary.passedChecks} / ${activeVerdict.summary.totalChecks} 项通过`
    : '未核验';

  const previewSummary =
    cardKind === 'tr_review'
      ? !activeVerdict
        ? '尚未拉取当前节点同库 PLM 阶段评审准出核验结果，请先完成准出核验后再推送 TR 签核卡。'
        : trBlocked
          ? `当前存在 ${Math.max(activeVerdict.blockers.length, activeVerdict.summary.failedChecks)} 项准出阻断或一票否决未通过，红灯清零前禁止发起 TR 签核卡推送。`
          : `同库 PLM 准出核验 ${activeVerdict.summary.passedChecks}/${activeVerdict.summary.totalChecks} 项全部通过，审批角色可在飞书直接签核并回写工作台。`
      : cardKind === 'node_assignment'
        ? `已将节点「${nodeName}」指派给 ${targetRole}，完成后可直接在卡片点击按钮回写进度。`
        : `系统检测到节点「${nodeName}」接近或超出目标完成日期（${plannedEnd || '未设置'}），请及时更新进展或解除阻塞。`;

  const feishuCallbackLogs = serverLogs.filter(
    (item) => item.sourceChannel === 'feishu_card' || item.action === 'feishu_callback',
  );

  return (
    <div
      className="cry-rd-root cry-ipd-root"
      data-rd-overlay-layer
      data-testid="feishu-card-drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestOverlayDismiss(e.currentTarget);
      }}
      style={drawerBackdropStyle}
    >
      <aside
        ref={drawerRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="feishu-drawer-title"
        data-testid="feishu-card-drawer"
        style={{ ...drawerPanelStyle, width: '496px' }}
      >
        <div style={panelHeaderStyle}>
          <div>
            <h2 id="feishu-drawer-title" style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>
              飞书交互卡片预览与推送
            </h2>
            <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted, marginTop: '2px' }}>
              {projectName} · {nodeKey} {nodeName} · 乐观锁 v{lockVersion}
            </div>
          </div>
          <button type="button" aria-label="关闭飞书卡片抽屉" onClick={onClose} style={iconCloseButtonStyle}>
            <X size={16} />
          </button>
        </div>

        <div style={panelBodyScrollStyle}>
          {isReadonly && (
            <div data-testid="feishu-readonly-banner" style={{ ...subtleCardStyle, padding: '8px 12px', fontSize: '12px', color: IPD_TOKENS.textSecondary, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={statusDotStyle(IPD_TOKENS.neutralDot)} />
              <span>飞书只读同步项目不支持工作台双向回写卡片推送。</span>
            </div>
          )}

          <div style={{ display: 'flex', gap: '6px' }}>
            {CARD_KIND_TABS.map((tab) => {
              const active = tab.key === cardKind;
              return (
                <button
                  key={tab.key}
                  type="button"
                  className="cry-ipd-btn-secondary"
                  data-testid={`feishu-scenario-${tab.key}`}
                  aria-pressed={active}
                  onClick={() => setCardKind(tab.key)}
                  style={{
                    ...compactButtonStyle,
                    flex: 1,
                    borderColor: active ? IPD_TOKENS.brand : IPD_TOKENS.border,
                    color: active ? IPD_TOKENS.brand : IPD_TOKENS.textSecondary,
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div data-testid="feishu-card-preview" style={{ ...subtleCardStyle, padding: '12px' }}>
            <div style={{ ...cardSurfaceStyle, overflow: 'hidden' }}>
              <div style={{ padding: '10px 14px', borderBottom: `1px solid ${IPD_TOKENS.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <span data-testid="feishu-preview-title" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {nodeName} · {activeTabMeta.cardTitleSuffix}
                </span>
                <span style={mutedPillStyle}>
                  <span style={statusDotStyle(isTrPushBlocked ? IPD_TOKENS.errDot : activeTabMeta.dotColor)} />
                  {isTrPushBlocked ? (activeVerdict ? '存在准出阻断' : '未核验') : activeTabMeta.statusLabel}
                </span>
              </div>

              <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ ...twoColGridStyle, fontSize: '12px' }}>
                  <div>
                    <div style={fieldLabelStyle}>所属项目</div>
                    <div style={{ fontWeight: 500 }}>{projectName}</div>
                  </div>
                  <div>
                    <div style={fieldLabelStyle}>目标角色</div>
                    <div style={{ fontWeight: 500 }}>{targetRole}</div>
                  </div>
                  <div>
                    <div style={fieldLabelStyle}>PLM 准出核验</div>
                    <div data-testid="feishu-plm-status" style={{ fontWeight: 500 }}>{plmScoreText}</div>
                  </div>
                  <div>
                    <div style={fieldLabelStyle}>计划完成日期</div>
                    <div style={{ fontWeight: 500 }}>{plannedEnd || '未设置'}</div>
                  </div>
                </div>
                <div style={{ ...subtleCardStyle, padding: '8px 10px', fontSize: '12px', color: IPD_TOKENS.textSecondary, lineHeight: 1.5 }}>
                  {note.trim() ? `${previewSummary} 补充说明：${note.trim()}` : previewSummary}
                </div>
              </div>

              <div style={{ padding: '9px 14px', borderTop: `1px solid ${IPD_TOKENS.border}`, backgroundColor: IPD_TOKENS.surfaceSubtle, display: 'flex', gap: '8px' }}>
                <span style={{ ...primaryButtonStyle, flex: 1, height: '26px', fontSize: '11.5px', cursor: 'default', opacity: isTrPushBlocked ? 0.5 : 1 }}>
                  {activeTabMeta.primaryPreviewAction}
                </span>
                {activeTabMeta.secondaryPreviewAction && (
                  <span style={{ ...secondaryButtonStyle, flex: 1, height: '26px', fontSize: '11.5px', cursor: 'default' }}>
                    {activeTabMeta.secondaryPreviewAction}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div style={{ ...sectionCardStyle, display: 'flex', flexDirection: 'column', gap: '9px' }}>
            <label style={fieldGroupStyle}>
              <span style={fieldLabelStyle}>接收角色（仅按组织角色路由，零个人隐私）</span>
              <RdSelect data-testid="feishu-target-role-select" value={targetRole} disabled={isReadonly || sending} onValueChange={(nextValue) => setTargetRole(nextValue)} style={fieldControlStyle}
                options={IPD_ROLE_OPTIONS.map((role) => ({ value: role, label: role }))}
              />
            </label>

            <label style={fieldGroupStyle}>
              <span style={fieldLabelStyle}>目标签核人内部用户 ID（填写后启用 HMAC 交互审批按钮）</span>
              <input
                type="text"
                data-testid="feishu-target-user-id-input"
                value={targetUserId}
                disabled={isReadonly || sending}
                placeholder="填写 NocoBase 内部用户 ID（可选，不填则发只读通知卡）"
                onChange={(e) => setTargetUserId(e.target.value)}
                style={fieldControlStyle}
              />
            </label>

            <label style={fieldGroupStyle}>
              <span style={fieldLabelStyle}>附言（可选）</span>
              <input type="text" data-testid="feishu-note-input" value={note} disabled={isReadonly || sending} placeholder="例如：请于今日 18:00 前完成阶段评审确认" onChange={(e) => setNote(e.target.value)} style={fieldControlStyle} />
            </label>

            {isTrPushBlocked && !isReadonly && (
              <div data-testid="feishu-tr-blocked-hint" style={{ ...alertRowStyle, color: IPD_TOKENS.errText }}>
                <span style={statusDotStyle(IPD_TOKENS.errDot)} />
                <span>
                  {activeVerdict
                    ? '当前阶段评审存在未清零的红灯阻断项，暂不可推送 TR 签核卡。'
                    : '缺少当前节点的同库 PLM 准出核验结果，请先在阶段评审面板完成核验后再推送 TR 签核卡。'}
                </span>
              </div>
            )}

            {feedback && (
              <div role="alert" data-testid="feishu-feedback-banner" style={{ ...alertRowStyle, color: feedback.kind === 'ok' ? IPD_TOKENS.okText : IPD_TOKENS.errText }}>
                <span style={statusDotStyle(feedback.kind === 'ok' ? IPD_TOKENS.okDot : IPD_TOKENS.errDot)} />
                <span>{feedback.text}</span>
              </div>
            )}

            <button
              type="button"
              className="cry-ipd-btn-primary"
              data-testid="feishu-btn-send"
              disabled={!canPush}
              onClick={() => void handlePushCard()}
              style={{ ...primaryButtonStyle, width: '100%', opacity: canPush ? 1 : 0.48, cursor: canPush ? 'pointer' : 'not-allowed' }}
            >
              <Send size={13} />
              {sending ? '推送中...' : `一键推送「${activeTabMeta.label}」`}
            </button>
          </div>

          {pendingDispatches.length > 0 && (
            <div style={sectionCardStyle} data-testid="feishu-pending-dispatches">
              <div style={sectionHeaderStyle}>
                <span style={sectionTitleStyle}>本次推送回执（待飞书回调）</span>
                <span style={{ fontSize: '11px', color: IPD_TOKENS.textMuted }}>本地状态</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {pendingDispatches.map((item) => (
                  <div key={item.messageId} style={{ ...subtleCardStyle, padding: '7px 9px', fontSize: '11.5px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: IPD_TOKENS.textMuted, fontSize: '11px' }}>
                      <span>目标角色：{item.targetRole} · {item.cardLabel}</span>
                      <span>{formatIpdTimestamp(item.sentAt)}</span>
                    </div>
                    <div style={{ color: IPD_TOKENS.textSecondary }}>消息 {item.messageId} 已投递，等待飞书侧验签回调落库。</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={sectionCardStyle}>
            <div style={sectionHeaderStyle}>
              <span style={sectionTitleStyle}>飞书双向回调审计轨迹</span>
              <span style={{ fontSize: '11px', color: IPD_TOKENS.textMuted }}>服务端不可变留痕</span>
            </div>
            <div data-testid="feishu-callback-audit-list" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {feishuCallbackLogs.length === 0 ? (
                <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>暂无已落库的飞书卡片回调记录。</div>
              ) : (
                feishuCallbackLogs.map((entry, idx) => (
                  <div key={String(entry.id ?? idx)} data-testid={`feishu-audit-row-${entry.id ?? idx}`} style={{ ...subtleCardStyle, padding: '7px 9px', fontSize: '11.5px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: IPD_TOKENS.textMuted, fontSize: '11px', marginBottom: '2px' }}>
                      <span>
                        <strong style={{ color: IPD_TOKENS.textPrimary }}>{entry.actorRole}</strong> · {IPD_SOURCE_CHANNEL_LABELS[entry.sourceChannel] ?? '飞书卡片'}
                      </span>
                      <span>{formatIpdTimestamp(entry.createdAt)}</span>
                    </div>
                    <div style={{ color: IPD_TOKENS.textSecondary }}>{entry.summary || entry.action}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}

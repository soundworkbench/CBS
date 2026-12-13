import { errorText } from '../api/feedback';
/**
 * Same-DB PLM Auto-Verification Panel for IPD Stage Reviews (TR4 / TR5 / TR5A / CDCP / PDCP / GA).
 * Consumes Track A canonical `IpdTrGateVerdict` (`canPass`, `blockers`, `vetoFailures`, `checks[].status: 'pass'|'fail'|'pending'`).
 * Guarded against stale out-of-order evaluations, double-submission, and ungrounded approvals.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { RefreshCw, Send, ShieldCheck } from 'lucide-react';
import {
  IPD_TR_CHECK_SOURCE_LABELS,
  IPD_TR_CHECK_STATUS_META,
  isTrVerdictBlocked,
  type ApproveTrGateRequest,
  type ApproveTrGateResult,
  type IpdNodeStatus,
  type IpdProjectSource,
  type IpdTrGateVerdict,
} from './ipdClientTypes.js';
import { decideIpdTr, evaluateIpdTr, IpdApiError } from './ipdEngineApi.js';
import { useNocoBaseIpdAuth } from './useNocoBaseIpdAuth.js';
import {
  alertRowStyle,
  cardSurfaceStyle,
  compactButtonStyle,
  fieldControlStyle,
  injectIpdScopedStyles,
  IPD_TOKENS,
  mutedPillStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  statusDotStyle,
  subtleCardStyle,
} from './ipdStyles.js';

export interface TrGatePanelApi {
  evaluateTr?: (
    params: { projectId: string; nodeKey: string },
    signal?: AbortSignal,
  ) => Promise<IpdTrGateVerdict>;
  decideTr?: (input: ApproveTrGateRequest) => Promise<ApproveTrGateResult>;
}

export interface TrGatePanelProps {
  projectId: string;
  nodeKey: string;
  apiClient?: APIClientLike | null;
  nodeStatus?: IpdNodeStatus;
  source?: IpdProjectSource;
  lockVersion?: number;
  verdict?: IpdTrGateVerdict | null;
  api?: TrGatePanelApi;
  onDecisionSubmitted?: (result: ApproveTrGateResult) => void;
  onOpenFlowNode?: (nodeKey: string) => void;
  onOpenFeishuCard?: (nodeKey: string) => void;
}

export function TrGatePanel({
  projectId,
  nodeKey,
  apiClient,
  nodeStatus: providedNodeStatus = 'pre_review',
  source = 'native',
  lockVersion: providedLockVersion = 1,
  verdict: providedVerdict,
  api,
  onDecisionSubmitted,
  onOpenFlowNode,
  onOpenFeishuCard,
}: TrGatePanelProps) {
  useNocoBaseIpdAuth(apiClient);

  const matchesPropVerdict = Boolean(
    providedVerdict &&
      providedVerdict.projectId === projectId &&
      providedVerdict.nodeKey === nodeKey,
  );

  const [verdict, setVerdict] = useState<IpdTrGateVerdict | null>(
    matchesPropVerdict ? (providedVerdict ?? null) : null,
  );
  const [nodeStatus, setNodeStatus] = useState<IpdNodeStatus>(providedNodeStatus);
  const [lockVersion, setLockVersion] = useState<number>(providedLockVersion);
  const [loading, setLoading] = useState(!matchesPropVerdict);
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    injectIpdScopedStyles();
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setNodeStatus(providedNodeStatus);
  }, [providedNodeStatus, projectId, nodeKey]);

  useEffect(() => {
    setLockVersion(providedLockVersion);
  }, [providedLockVersion, projectId, nodeKey]);

  const runEvaluate = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++reqSeqRef.current;

    setLoading(true);
    setFeedback(null);
    const evaluator = api?.evaluateTr ?? evaluateIpdTr;
    try {
      const next = await evaluator({ projectId, nodeKey }, controller.signal);
      if (!isMountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) {
        return;
      }
      setVerdict(next);
    } catch (err: unknown) {
      if (!isMountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) {
        return;
      }
      setFeedback({
        kind: 'err',
        text: errorText(err, '加载阶段评审准出核验结果失败。'),
      });
    } finally {
      if (isMountedRef.current && seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [projectId, nodeKey, api]);

  // Clear stale verdict whenever projectId or nodeKey switches, then sync or fetch
  useEffect(() => {
    setFeedback(null);
    setDecisionNote('');
    if (providedVerdict !== undefined) {
      reqSeqRef.current += 1;
      abortRef.current?.abort();
      if (
        providedVerdict &&
        providedVerdict.projectId === projectId &&
        providedVerdict.nodeKey === nodeKey
      ) {
        setVerdict(providedVerdict);
      } else {
        setVerdict(null);
      }
      setLoading(false);
      return;
    }
    setVerdict(null);
    void runEvaluate();
  }, [projectId, nodeKey, providedVerdict, runEvaluate]);

  const isVerdictCurrent = Boolean(
    verdict && verdict.projectId === projectId && verdict.nodeKey === nodeKey,
  );
  const activeVerdict = isVerdictCurrent ? verdict : null;
  const hasRedBlocker = isTrVerdictBlocked(activeVerdict);
  const isAlreadyApproved = nodeStatus === 'done';
  const isReadonly = source === 'meegle';

  const canSubmitApprove =
    Boolean(activeVerdict) &&
    !loading &&
    !submitting &&
    !isReadonly &&
    !isAlreadyApproved &&
    !hasRedBlocker;

  const canSubmitReject =
    Boolean(activeVerdict) &&
    !loading &&
    !submitting &&
    !isReadonly &&
    !isAlreadyApproved;

  const handleDecision = useCallback(
    async (decision: 'approve' | 'reject') => {
      if (!activeVerdict || submittingRef.current) return;
      if (decision === 'approve' && !canSubmitApprove) return;
      if (decision === 'reject' && !canSubmitReject) return;

      const trimmedNote = decisionNote.trim();
      if (decision === 'reject' && !trimmedNote) {
        setFeedback({
          kind: 'err',
          text: '退回整改时请填写明确的整改要求说明。',
        });
        return;
      }

      submittingRef.current = true;
      setSubmitting(decision);
      setFeedback(null);
      const decider = api?.decideTr ?? decideIpdTr;
      try {
        const result = await decider({
          projectId: activeVerdict.projectId,
          nodeKey: activeVerdict.nodeKey,
          decision,
          expectedLockVersion: lockVersion,
          comment: trimmedNote || undefined,
          sourceChannel: 'workbench',
        });
        if (!isMountedRef.current) return;
        setNodeStatus(result.node?.status ?? (decision === 'approve' ? 'done' : 'blocked'));
        if (typeof result.node?.lockVersion === 'number') {
          setLockVersion(result.node.lockVersion);
        }
        if (result.verdict) setVerdict(result.verdict);
        setDecisionNote('');
        setFeedback({
          kind: 'ok',
          text:
            decision === 'approve'
              ? `「${activeVerdict.nodeName}」已工作台签核通过并写入不可变审计日志。`
              : `「${activeVerdict.nodeName}」已退回整改并通知责任角色。`,
        });
        onDecisionSubmitted?.(result);
      } catch (err: unknown) {
        if (!isMountedRef.current) return;
        if (err instanceof IpdApiError && err.status === 409) {
          const blockerSummary = err.conflict?.blockers?.length
            ? `（阻断项：${err.conflict.blockers.map((b) => b.label).join('、')}）`
            : '';
          setFeedback({
            kind: 'err',
            text: `${err.message || '准出核验存在阻断或并发版本冲突（409）'}${blockerSummary}，请点击「重新核验」刷新。`,
          });
        } else {
          setFeedback({
            kind: 'err',
            text: errorText(err, '阶段评审签核提交失败。'),
          });
        }
      } finally {
        submittingRef.current = false;
        if (isMountedRef.current) setSubmitting(null);
      }
    },
    [
      activeVerdict,
      canSubmitApprove,
      canSubmitReject,
      decisionNote,
      api,
      lockVersion,
      onDecisionSubmitted,
    ],
  );

  if (loading && !activeVerdict) {
    return (
      <div
        className="cry-rd-root cry-ipd-root"
        data-testid="tr-gate-loading"
        style={{ ...cardSurfaceStyle, padding: '18px', fontSize: '12.5px', color: IPD_TOKENS.textMuted }}
      >
        正在实时联查同库 PLM 准出核验数据...
      </div>
    );
  }

  if (!activeVerdict) {
    return (
      <div
        className="cry-rd-root cry-ipd-root"
        data-testid="tr-gate-empty"
        style={{ ...cardSurfaceStyle, padding: '18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12.5px', color: IPD_TOKENS.textSecondary }}
      >
        <span>暂未获取到阶段评审准出数据。</span>
        <button type="button" className="cry-ipd-btn-secondary" onClick={runEvaluate} style={compactButtonStyle}>
          <RefreshCw size={12} />
          重新核验
        </button>
      </div>
    );
  }

  const blockerCount = Math.max(
    activeVerdict.blockers.length,
    activeVerdict.summary.failedChecks,
  );
  const vetoCount = Math.max(
    activeVerdict.vetoFailures.length,
    activeVerdict.summary.vetoFailureCount,
  );
  const verdictDotColor = isAlreadyApproved
    ? IPD_TOKENS.okDot
    : hasRedBlocker
      ? IPD_TOKENS.errDot
      : IPD_TOKENS.okDot;

  const verdictTitle = isAlreadyApproved
    ? `${activeVerdict.nodeName} 已签核放行`
    : hasRedBlocker
      ? `暂不可放行 · 存在 ${blockerCount} 项准出阻断${vetoCount > 0 ? `（含 ${vetoCount} 项一票否决）` : ''}`
      : '准出条件全部满足 · 可立即发起签核';

  const verdictSubtitle = isReadonly
    ? '当前项目为飞书只读同步镜像，仅展示同库核验视图。'
    : isAlreadyApproved
      ? '签核结果已落盘至不可变审计轨迹，下游阶段已自动激活。'
      : hasRedBlocker
        ? '实时读取同库 PLM 实数，红灯及一票否决项清零前自动锁定放行按钮，杜绝带病转阶段。'
        : '全部同库 PLM 自动核验与 PMO 预评审自检已通过，可在工作台一键签核或推送飞书签核卡。';

  return (
    <div
      className="cry-rd-root cry-ipd-root"
      data-testid="tr-gate-panel"
      style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
    >
      <div
        data-testid="tr-verdict-bar"
        style={{ ...cardSurfaceStyle, padding: '12px 15px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div data-testid="tr-verdict-title" style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13.5px', fontWeight: 600, color: IPD_TOKENS.textPrimary, flexWrap: 'wrap' }}>
            <span data-testid="tr-verdict-dot" style={statusDotStyle(verdictDotColor)} />
            <span>{verdictTitle}</span>
            <span style={mutedPillStyle}>{activeVerdict.stageName} · 乐观锁 v{lockVersion}</span>
          </div>
          <div style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary, marginTop: '3px' }}>
            {verdictSubtitle}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {onOpenFlowNode && (
            <button type="button" className="cry-ipd-btn-secondary" data-testid="tr-btn-open-flow" onClick={() => onOpenFlowNode(activeVerdict.nodeKey)} style={compactButtonStyle}>
              查看流程节点
            </button>
          )}
          {onOpenFeishuCard && !isReadonly && (
            <button type="button" className="cry-ipd-btn-secondary" data-testid="tr-btn-open-feishu" onClick={() => onOpenFeishuCard(activeVerdict.nodeKey)} style={compactButtonStyle}>
              <Send size={12} />
              推送飞书签核卡
            </button>
          )}
          <button type="button" className="cry-ipd-btn-secondary" data-testid="tr-btn-refresh" disabled={loading} onClick={runEvaluate} style={compactButtonStyle}>
            <RefreshCw size={12} />
            重新核验
          </button>
        </div>
      </div>

      {feedback && (
        <div role="alert" data-testid="tr-feedback-banner" style={{ ...alertRowStyle, color: feedback.kind === 'ok' ? IPD_TOKENS.okText : IPD_TOKENS.errText }}>
          <span style={statusDotStyle(feedback.kind === 'ok' ? IPD_TOKENS.okDot : IPD_TOKENS.errDot)} />
          <span>{feedback.text}</span>
        </div>
      )}

      <div style={cardSurfaceStyle}>
        <div style={{ padding: '10px 14px', borderBottom: `1px solid ${IPD_TOKENS.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: '13px', fontWeight: 600 }}>同库 PLM 准出自动核验项</span>
          <span data-testid="tr-score-badge" style={{ fontSize: '12px', fontWeight: 500, color: hasRedBlocker ? IPD_TOKENS.errText : IPD_TOKENS.okText }}>
            {activeVerdict.summary.passedChecks} / {activeVerdict.summary.totalChecks} 项通过
          </span>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            {activeVerdict.checks.map((check, idx) => {
              const stMeta =
                IPD_TR_CHECK_STATUS_META[check.status] ?? IPD_TR_CHECK_STATUS_META.pending;
              const isLast = idx === activeVerdict.checks.length - 1;
              const statusColor =
                check.status === 'pass'
                  ? IPD_TOKENS.okText
                  : check.status === 'fail'
                    ? IPD_TOKENS.errText
                    : IPD_TOKENS.warnText;
              return (
                <tr key={check.key} data-testid={`tr-check-row-${check.key}`} style={{ borderBottom: isLast ? 'none' : `1px solid ${IPD_TOKENS.border}` }}>
                  <td style={{ padding: '11px 14px', width: '48%', verticalAlign: 'middle' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600 }}>
                      <span>{check.label}</span>
                      {check.isVeto && <span style={mutedPillStyle}>一票否决</span>}
                    </div>
                    <div style={{ fontSize: '11.5px', color: IPD_TOKENS.textMuted, marginTop: '2px' }}>
                      {IPD_TR_CHECK_SOURCE_LABELS[check.source] ?? check.source}
                    </div>
                  </td>
                  <td style={{ padding: '11px 14px', width: '34%', fontSize: '12px', color: check.status === 'fail' ? IPD_TOKENS.errText : IPD_TOKENS.textSecondary, verticalAlign: 'middle' }}>
                    {check.detail}
                  </td>
                  <td style={{ padding: '11px 14px', width: '18%', textAlign: 'right', verticalAlign: 'middle' }}>
                    <span data-testid={`tr-check-status-${check.key}`} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '5px', fontSize: '12px', fontWeight: 500, color: statusColor }}>
                      <span style={statusDotStyle(stMeta.dotColor)} />
                      {stMeta.label}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={{ ...subtleCardStyle, padding: '10px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
        <input
          type="text"
          data-testid="tr-decision-comment"
          value={decisionNote}
          disabled={isReadonly || isAlreadyApproved || Boolean(submitting)}
          placeholder="填写阶段评审签核结论（退回整改时必填）..."
          onChange={(e) => setDecisionNote(e.target.value)}
          style={{ ...fieldControlStyle, flex: 1, minWidth: '220px' }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          <button
            type="button"
            className="cry-ipd-btn-secondary"
            data-testid="tr-btn-reject"
            disabled={!canSubmitReject}
            onClick={() => void handleDecision('reject')}
            style={{ ...secondaryButtonStyle, color: canSubmitReject ? IPD_TOKENS.errText : IPD_TOKENS.textMuted, opacity: canSubmitReject ? 1 : 0.5 }}
          >
            {submitting === 'reject' ? '退回中...' : '退回整改'}
          </button>
          <button
            type="button"
            className="cry-ipd-btn-primary"
            data-testid="tr-btn-approve"
            disabled={!canSubmitApprove}
            onClick={() => void handleDecision('approve')}
            style={{ ...primaryButtonStyle, opacity: canSubmitApprove ? 1 : 0.48, cursor: canSubmitApprove ? 'pointer' : 'not-allowed' }}
          >
            <ShieldCheck size={14} />
            {isAlreadyApproved ? '已签核通过' : submitting === 'approve' ? '签核提交中...' : '工作台签核通过'}
          </button>
        </div>
      </div>
    </div>
  );
}

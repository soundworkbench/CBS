import { useHasAccessControlProvider, useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { useDraft } from '../hooks/useDraft';
import { dismissOverlayFromButton, requestOverlayDismiss } from '../ui/overlayStack';
/**
 * Workflow node drawer with local deliverables for synchronized projects.
 * Hardened against stale closures, concurrent lock-version races, mid-flight node switches,
 * review-node bypass via status select, per-keystroke date writes, and IME double-submit.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { RefreshCw, X } from 'lucide-react';
import { isReviewNodeKey } from '../../shared/ai-prereview/index';
import { FormalReviewFlowPanel, type FormalReviewFlowApi } from './FormalReviewFlowPanel.js';
import {
  IPD_MENTION_CHIPS,
  IPD_SWIMLANE_LABELS,
  type AddNodeCommentInput,
  type AddNodeCommentResult,
  type BindNodeDeliverableInput,
  type BindNodeDeliverableResult,
  type IpdNodeStatus,
  type IpdPlmCandidateArtifact,
  type IpdPreReviewCriterion,
  type IpdWorkflowNodeDetail,
  type IpdWorkflowNodeRecord,
  type TogglePreReviewItemInput,
  type TogglePreReviewItemResult,
  type UpdateWorkflowNodeInput,
  type UpdateWorkflowNodeResult,
} from './ipdClientTypes.js';
import {
  bindIpdDeliverable,
  createIpdComment,
  IpdApiError,
  toggleIpdPreReview,
  updateIpdNode,
} from './ipdEngineApi.js';
import { useNocoBaseIpdAuth } from './useNocoBaseIpdAuth.js';
import { FlowNodeAiPrereviewBox } from '../components/FlowNodeAiPrereviewBox.js';
import { mapNodeDeliverablesToDisplayItems, NativeNodeDeliverablesCard } from './NativeNodeDeliverablesCard.js';
import type { NodeAgentSectionsApi, NodeAgentSectionsProps } from './NodeAgentSections.js';
import {
  buildNodeTimeline,
  NodeChecklistSection,
  NodeCommentsSection,
  NodePropertiesSection,
} from './EditableNodeSections.js';
import {
  alertRowStyle,
  compactButtonStyle,
  drawerBackdropStyle,
  drawerPanelStyle,
  iconCloseButtonStyle,
  IPD_TOKENS,
  mutedPillStyle,
  panelBodyScrollStyle,
  panelHeaderStyle,
  statusDotStyle,
  subtleCardStyle,
  useIpdDialogLayer,
} from './ipdStyles.js';

export interface EditableNodeDrawerApi extends NodeAgentSectionsApi, FormalReviewFlowApi {
  updateNode?: (input: UpdateWorkflowNodeInput) => Promise<UpdateWorkflowNodeResult>;
  bindDeliverable?: (input: BindNodeDeliverableInput) => Promise<BindNodeDeliverableResult>;
  togglePreReview?: (input: TogglePreReviewItemInput) => Promise<TogglePreReviewItemResult>;
  createComment?: (input: AddNodeCommentInput) => Promise<AddNodeCommentResult>;
}

export interface EditableNodeDrawerProps {
  canEditDeliverables?: boolean;
  embedded?: boolean;
  open: boolean;
  apiClient?: APIClientLike | null;
  node: IpdWorkflowNodeDetail | null;
  availableArtifacts?: IpdPlmCandidateArtifact[];
  api?: EditableNodeDrawerApi;
  onClose: () => void;
  onNodeUpdated?: (updated: IpdWorkflowNodeDetail) => void;
  onRefreshNode?: (projectId: string, nodeKey: string) => Promise<void> | void;
  onOpenTrGate?: (nodeKey: string) => void;
  onOpenFeishuCard?: (nodeKey: string) => void;
  onConvertFindingToIssue?: NodeAgentSectionsProps['onConvertFindingToIssue'];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const EMPTY_ARTIFACTS: IpdPlmCandidateArtifact[] = [];

export function EditableNodeDrawer({
  canEditDeliverables,
  embedded,
  open,
  apiClient,
  node,
  availableArtifacts = EMPTY_ARTIFACTS,
  api,
  onClose,
  onNodeUpdated,
  onRefreshNode,
  onOpenTrGate,
  onOpenFeishuCard,
}: EditableNodeDrawerProps) {
  useNocoBaseIpdAuth(apiClient);

  const [localNode, setLocalNode] = useState<IpdWorkflowNodeDetail | null>(node);
  const entity = JSON.stringify([node?.projectWorkItemId, node?.nodeKey]);
  const dates = useDraft(`ipd:dates:${entity}:${node?.lockVersion}`, {
    plannedEndDraft: node?.plannedEnd ?? '', actualEndDraft: node?.actualEnd ?? '',
  });
  const comment = useDraft(`ipd:comment:${entity}`, { commentText: '' });
  const { plannedEndDraft, actualEndDraft } = dates.value;
  const { commentText } = comment.value;
  const [isWritingNode, setIsWritingNode] = useState(false);
  const [isPostingComment, setIsPostingComment] = useState(false);
  const [conflictState, setConflictState] = useState<{
    message: string;
    latestNode?: Partial<IpdWorkflowNodeRecord>;
  } | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const drawerRef = useRef<HTMLElement | null>(null);
  const isMountedRef = useRef(true);
  const latestNodeRef = useRef<IpdWorkflowNodeDetail | null>(node);
  const writeInFlightRef = useRef(false);
  const postingCommentRef = useRef(false);
  latestNodeRef.current = localNode;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setLocalNode(node);
    latestNodeRef.current = node;
    setConflictState(null);
    setErrorBanner(null);
    writeInFlightRef.current = false;
    postingCommentRef.current = false;
    setIsWritingNode(false);
    setIsPostingComment(false);
  }, [node]);

  const { capabilities } = useWorkbenchCapabilities();
  const checklistReadonly = useHasAccessControlProvider() && !capabilities.canWriteWorkbench;
  const isReadonly = localNode?.source === 'meegle';
  const isCoreReview = Boolean(localNode && isReviewNodeKey(localNode.nodeKey));
  const docsReadonly = checklistReadonly || !(canEditDeliverables ?? (!isReadonly || isCoreReview)) ||
    localNode?.isTailoredOut || localNode?.status === 'done' || localNode?.status === 'skipped';
  useIpdDialogLayer(open && !embedded, drawerRef, onClose, undefined, !isReadonly);
  const isReviewGate = localNode?.nodeType === 'gate';

  const applyForSameNode = useCallback(
    (
      sentProjectId: string,
      sentNodeKey: string,
      updater: (prev: IpdWorkflowNodeDetail) => IpdWorkflowNodeDetail,
      syncDateDrafts = false,
    ) => {
      if (!isMountedRef.current) return;
      const current = latestNodeRef.current;
      if (
        !current ||
        current.projectWorkItemId !== sentProjectId ||
        current.nodeKey !== sentNodeKey
      ) {
        return;
      }
      const next = updater(current);
      latestNodeRef.current = next;
      setLocalNode(next);
      if (syncDateDrafts) {
        dates.clear({ plannedEndDraft: next.plannedEnd ?? '', actualEndDraft: next.actualEnd ?? '' });
      }
      onNodeUpdated?.(next);
    },
    [onNodeUpdated, dates.clear],
  );

  const handleMutationError = useCallback(
    (err: unknown, sentProjectId: string, sentNodeKey: string, fallbackMsg: string) => {
      if (!isMountedRef.current) return;
      const active = latestNodeRef.current;
      if (!active || active.projectWorkItemId !== sentProjectId || active.nodeKey !== sentNodeKey) {
        return;
      }
      if (err instanceof IpdApiError && (err.status === 409 || err.code === 'VERSION_CONFLICT')) {
        const verHint =
          typeof err.conflict?.currentLockVersion === 'number'
            ? `（当前版本 v${err.conflict.currentLockVersion}）`
            : '';
        setConflictState({
          message:
            err.message ||
            `节点已被其他成员更新${verHint}，请刷新最新状态后再编辑。`,
          latestNode: err.conflict?.latestNode,
        });
      } else {
        setErrorBanner(err instanceof Error ? err.message : fallbackMsg);
      }
    },
    [],
  );

  const handleRefresh = useCallback(async () => {
    const current = latestNodeRef.current;
    if (!current || !onRefreshNode) return;
    setIsRefreshing(true);
    setErrorBanner(null);
    try {
      await onRefreshNode(current.projectWorkItemId, current.nodeKey);
      if (isMountedRef.current) setConflictState(null);
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setErrorBanner(errorText(err, '刷新节点状态失败，请稍后重试。'));
      }
    } finally {
      if (isMountedRef.current) setIsRefreshing(false);
    }
  }, [onRefreshNode]);

  const handleFieldPatch = useCallback(
    async (
      patch: Omit<UpdateWorkflowNodeInput, 'projectId' | 'nodeKey' | 'expectedLockVersion'>,
    ) => {
      const current = latestNodeRef.current;
      if (!current || current.source === 'meegle' || writeInFlightRef.current) return;
      if (current.nodeType === 'gate' && patch.status === 'done') {
        setErrorBanner('阶段评审节点不可直接置为已完成，请点击「打开准出核验」完成签核。');
        return;
      }

      const sentProjectId = current.projectWorkItemId;
      const sentNodeKey = current.nodeKey;
      writeInFlightRef.current = true;
      setIsWritingNode(true);
      setErrorBanner(null);
      setConflictState(null);

      try {
        const res = await (api?.updateNode ?? updateIpdNode)({
          projectId: sentProjectId,
          nodeKey: sentNodeKey,
          expectedLockVersion: current.lockVersion,
          ...patch,
        });
        if (!isMountedRef.current) return;
        const returnedVersion = res.node?.lockVersion;
        if (typeof returnedVersion !== 'number') {
          if (onRefreshNode) await handleRefresh();
          return;
        }
        applyForSameNode(
          sentProjectId,
          sentNodeKey,
          (prev) => ({
            ...prev,
            ...patch,
            ...res.node,
            lockVersion: returnedVersion,
            auditLogs: res.auditLog ? [...prev.auditLogs, res.auditLog] : prev.auditLogs,
          }),
          true,
        );
      } catch (err: unknown) {
        handleMutationError(err, sentProjectId, sentNodeKey, '更新节点失败，请稍后重试。');
      } finally {
        writeInFlightRef.current = false;
        if (isMountedRef.current) setIsWritingNode(false);
      }
    },
    [api, applyForSameNode, handleMutationError, onRefreshNode, handleRefresh],
  );

  const commitDateDraft = useCallback(
    (field: 'plannedEnd' | 'actualEnd', draft: string) => {
      const current = latestNodeRef.current;
      if (!current || current.source === 'meegle') return;
      const trimmed = draft.trim();
      const nextVal = trimmed === '' ? null : trimmed;
      if (nextVal !== null && !ISO_DATE_RE.test(nextVal)) {
        setErrorBanner('日期格式须为 YYYY-MM-DD。');
        return;
      }
      const prevVal = current[field] ?? null;
      if (nextVal === prevVal) return;
      void handleFieldPatch({ [field]: nextVal });
    },
    [handleFieldPatch],
  );

  const handleBindArtifact = useCallback(
    async (artifactRefId: string) => {
      const current = latestNodeRef.current;
      if (!current || docsReadonly || !artifactRefId || writeInFlightRef.current) {
        return;
      }
      const candidate = availableArtifacts.find((item) => item.artifactRefId === artifactRefId);
      if (!candidate) return;
      const sentProjectId = current.projectWorkItemId;
      const sentNodeKey = current.nodeKey;
      writeInFlightRef.current = true;
      setIsWritingNode(true);
      setErrorBanner(null);
      setConflictState(null);
      try {
        const res = await (api?.bindDeliverable ?? bindIpdDeliverable)({
          projectId: sentProjectId,
          nodeKey: sentNodeKey,
          expectedLockVersion: current.lockVersion,
          deliverableName: candidate.deliverableName,
          artifactKind: candidate.artifactKind,
          artifactRefId: candidate.artifactRefId,
          isRequired: true,
          autoCheckRule: candidate.autoCheckRule ?? null,
          note: candidate.note ?? null,
        });
        applyForSameNode(sentProjectId, sentNodeKey, (prev) => ({
          ...prev,
          deliverables: [...prev.deliverables, res.deliverable],
          lockVersion:
            typeof res.nodeLockVersion === 'number' ? res.nodeLockVersion : prev.lockVersion,
          progressDone:
            typeof res.progressDone === 'number' ? res.progressDone : prev.progressDone,
          auditLogs: res.auditLog ? [...prev.auditLogs, res.auditLog] : prev.auditLogs,
        }));
      } catch (err: unknown) {
        handleMutationError(err, sentProjectId, sentNodeKey, '挂接 PLM 交付件失败。');
      } finally {
        writeInFlightRef.current = false;
        if (isMountedRef.current) setIsWritingNode(false);
      }
    },
    [availableArtifacts, api, applyForSameNode, handleMutationError, docsReadonly],
  );

  const handleToggleChecklist = useCallback(
    async (item: IpdPreReviewCriterion) => {
      const current = latestNodeRef.current;
      if (
        !current ||
        checklistReadonly ||
        item.checkMode === 'auto_plm' ||
        writeInFlightRef.current
      ) {
        return;
      }
      const sentProjectId = current.projectWorkItemId;
      const sentNodeKey = current.nodeKey;
      const nextChecked = !item.isChecked;
      writeInFlightRef.current = true;
      setIsWritingNode(true);
      setErrorBanner(null);
      setConflictState(null);
      try {
        const res = await (api?.togglePreReview ?? toggleIpdPreReview)({
          projectId: sentProjectId,
          nodeKey: sentNodeKey,
          itemKey: item.itemKey,
          expectedLockVersion: current.lockVersion,
          isChecked: nextChecked,
          verdict: nextChecked ? 'pass' : 'pending',
        });
        applyForSameNode(sentProjectId, sentNodeKey, (prev) => ({
          ...prev,
          criteria: prev.criteria.map((entry) =>
            entry.itemKey === item.itemKey ? res.criterion : entry,
          ),
          lockVersion:
            typeof res.nodeLockVersion === 'number' ? res.nodeLockVersion : prev.lockVersion,
          auditLogs: res.auditLog ? [...prev.auditLogs, res.auditLog] : prev.auditLogs,
        }));
      } catch (err: unknown) {
        handleMutationError(err, sentProjectId, sentNodeKey, '更新自检项失败。');
      } finally {
        writeInFlightRef.current = false;
        if (isMountedRef.current) setIsWritingNode(false);
      }
    },
    [api, applyForSameNode, handleMutationError, checklistReadonly],
  );

  const handlePostComment = useCallback(async () => {
    const current = latestNodeRef.current;
    if (!current || current.source === 'meegle' || postingCommentRef.current) return;
    const trimmed = commentText.trim();
    if (!trimmed) return;

    const sentProjectId = current.projectWorkItemId;
    const sentNodeKey = current.nodeKey;
    const mentionRoles = IPD_MENTION_CHIPS.filter(
      (chip) => trimmed.includes(chip.label) || trimmed.includes(`@${chip.role}`),
    ).map((chip) => chip.role);

    postingCommentRef.current = true;
    setIsPostingComment(true);
    setErrorBanner(null);
    try {
      const res = await (api?.createComment ?? createIpdComment)({
        projectId: sentProjectId,
        nodeKey: sentNodeKey,
        body: trimmed,
        mentionRoles,
        sourceChannel: 'workbench',
      });
      comment.clear({ commentText: '' });
      applyForSameNode(sentProjectId, sentNodeKey, (prev) => ({
        ...prev,
        comments: [...prev.comments, res.comment],
        auditLogs: res.auditLog ? [...prev.auditLogs, res.auditLog] : prev.auditLogs,
      }));
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setErrorBanner(errorText(err, '提交评论失败。'));
      }
    } finally {
      postingCommentRef.current = false;
      if (isMountedRef.current) setIsPostingComment(false);
    }
  }, [commentText, comment.clear, api, applyForSameNode]);

  const handleApplyConflictSnapshot = useCallback(() => {
    const latest = conflictState?.latestNode;
    const current = latestNodeRef.current;
    if (!latest || !current) return;
    applyForSameNode(
      current.projectWorkItemId,
      current.nodeKey,
      (prev) => ({ ...prev, ...latest }),
      true,
    );
    setConflictState(null);
  }, [conflictState, applyForSameNode]);

  const unboundArtifacts = useMemo(() => {
    if (!localNode) return [];
    const boundIds = new Set(localNode.deliverables.map((d) => d.artifactRefId));
    return availableArtifacts.filter((a) => !boundIds.has(a.artifactRefId));
  }, [localNode, availableArtifacts]);

  const timeline = useMemo(
    () => (localNode ? buildNodeTimeline(localNode.comments, localNode.auditLogs) : []),
    [localNode],
  );

  if (!open || !localNode) return null;

  const content = <>
        <div style={panelHeaderStyle}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2 id="ipd-drawer-title" style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>
                {localNode.name}
              </h2>
              <span data-testid="drawer-source-badge" style={mutedPillStyle}>
                <span style={statusDotStyle(isReadonly ? IPD_TOKENS.neutralDot : IPD_TOKENS.okDot)} />
                {isReadonly ? '飞书只读同步' : '原生运行'}
              </span>
            </div>
            <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted, marginTop: '3px' }}>
              {localNode.stageLabel} · {localNode.laneLabel ?? IPD_SWIMLANE_LABELS[localNode.laneKey] ?? localNode.laneKey}
              {isReviewGate ? ' · 阶段评审' : ''} · 乐观锁 v{localNode.lockVersion}
            </div>
          </div>
          {!embedded && <button type="button" aria-label="关闭抽屉" onClick={dismissOverlayFromButton} style={iconCloseButtonStyle}>
            <X size={16} />
          </button>}
        </div>

        <div style={panelBodyScrollStyle}>
          {isReadonly && (
            <div data-testid="drawer-readonly-banner" style={{ ...subtleCardStyle, padding: '9px 12px', fontSize: '12px', color: IPD_TOKENS.textSecondary, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={statusDotStyle(IPD_TOKENS.neutralDot)} />
              <span>飞书只读同步。交付件、评审清单和预审记录仅保存在工作台。</span>
            </div>
          )}

          {conflictState && (
            <div role="alert" data-testid="drawer-conflict-banner" style={{ ...alertRowStyle, justifyContent: 'space-between', color: IPD_TOKENS.errText }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                <span style={statusDotStyle(IPD_TOKENS.errDot)} />
                <span>{conflictState.message}</span>
              </span>
              <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                {conflictState.latestNode && (
                  <button type="button" data-testid="drawer-conflict-apply" onClick={handleApplyConflictSnapshot} style={compactButtonStyle}>
                    同步最新状态
                  </button>
                )}
                {onRefreshNode && (
                  <button type="button" data-testid="drawer-conflict-refresh" disabled={isRefreshing} onClick={handleRefresh} style={compactButtonStyle}>
                    <RefreshCw size={12} />
                    {isRefreshing ? '刷新中...' : '刷新最新节点'}
                  </button>
                )}
              </div>
            </div>
          )}

          {errorBanner && (
            <div role="alert" data-testid="drawer-error-banner" style={{ ...alertRowStyle, color: IPD_TOKENS.errText }}>
              <span style={statusDotStyle(IPD_TOKENS.errDot)} />
              <span>{errorBanner}</span>
            </div>
          )}

          <NodePropertiesSection
            nodeKey={localNode.nodeKey}
            status={localNode.status}
            ownerRole={localNode.ownerRole}
            isReviewGate={isReviewGate}
            isReadonly={isReadonly}
            isWritingField={isWritingNode}
            plannedEndDraft={plannedEndDraft}
            actualEndDraft={actualEndDraft}
            onChangeStatus={(nextStatus: IpdNodeStatus) =>
              void handleFieldPatch({ status: nextStatus })
            }
            onChangeRole={(nextRole) => void handleFieldPatch({ ownerRole: nextRole })}
            onChangePlannedEndDraft={plannedEndDraft => dates.update({ plannedEndDraft })}
            onChangeActualEndDraft={actualEndDraft => dates.update({ actualEndDraft })}
            onCommitDate={commitDateDraft}
            onOpenTrGate={onOpenTrGate}
            onOpenFeishuCard={onOpenFeishuCard}
          />

          {isCoreReview && isReviewNodeKey(localNode.nodeKey) && (
            <FormalReviewFlowPanel projectId={localNode.projectWorkItemId} nodeKey={localNode.nodeKey} nodeName={localNode.name}
              nodeStatus={localNode.status} lockVersion={localNode.lockVersion} criteria={localNode.criteria}
              isReadonly={checklistReadonly || localNode.isTailoredOut} apiClient={apiClient} api={api} onNodeChanged={handleRefresh} />
          )}

          {(isReviewGate || /TR|DCP|评审|试产|发布|CDCP|PDCP|GA/i.test(localNode.name)) && (
            <FlowNodeAiPrereviewBox projectCode={localNode.projectWorkItemId} projectName={localNode.projectName}
              nodeKey={localNode.nodeKey} nodeCode={localNode.code} rawNodeName={localNode.name}
              nodeTitle={localNode.name} nodeStage={localNode.stageLabel} apiClient={apiClient} />
          )}

          {!(isCoreReview && isReviewNodeKey(localNode.nodeKey)) && (
            <NativeNodeDeliverablesCard
              open={open}
              projectId={localNode.projectWorkItemId}
              nodeKey={localNode.nodeKey}
              initialItems={mapNodeDeliverablesToDisplayItems(localNode.deliverables)}
              docsEditable={!docsReadonly}
              api={api}
              onDeliverableSaved={handleRefresh}
              plmBind={{
                unboundArtifacts,
                disabled: isWritingNode,
                onBindArtifact: handleBindArtifact,
                testId: 'drawer-bind-plm-select',
              }}
            />
          )}

          <NodeChecklistSection criteria={localNode.criteria} foolproofTip={localNode.foolproofTip}
            isReadonly={checklistReadonly} isMutatingNode={isWritingNode} onToggleItem={handleToggleChecklist} />

          <NodeCommentsSection timeline={timeline} commentText={commentText} isReadonly={isReadonly}
            isPosting={isPostingComment} onChangeComment={commentText => comment.update({ commentText })}
            onInsertMention={(chipLabel) => comment.update({ commentText: `${chipLabel} ${commentText}`.trimStart() })}
            onPostComment={handlePostComment} />
        </div>
  </>;
  if (embedded) return <section className="cry-ipd-root">{content}</section>;
  return (
    <div
      className="cry-rd-root cry-ipd-root"
      data-rd-overlay-layer
      data-testid="ipd-node-drawer-backdrop"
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
        aria-labelledby="ipd-drawer-title"
        data-testid="ipd-node-drawer"
        style={drawerPanelStyle}
      >
        {content}
      </aside>
    </div>
  );
}

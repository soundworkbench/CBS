import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { isReviewNodeKey } from '../../shared/ai-prereview/index';
import { errorText } from '../api/feedback';
import { deferPanel } from '../deferPanel';
import { RdSelect } from '../ui/RdSelect';
import { readDeliverable } from './DeliverableActions';
import {
  NativeDeliverableRow,
  PrecheckFailureBanner,
  type NativeDeliverableRowModel,
} from './NativeDeliverableRow';
import type { PreviewModalItem } from './ProjectDocsWorkspace.js';

const DeliverablePreviewModal = deferPanel(() =>
  import('./index.js').then((m) => m.DeliverablePreviewModal),
);
import {
  IPD_ARTIFACT_KIND_LABELS,
  IPD_DELIVERABLE_STATUS_META,
  type IpdAgentDeliverableRecord,
  type IpdDeliverableStatus,
  type IpdNodeAgentDrawerResponse,
  type IpdNodeDeliverable,
  type IpdPlmCandidateArtifact,
  type SaveDeliverableContentInput,
} from './ipdClientTypes.js';

export function mapNodeDeliverablesToDisplayItems(
  deliverables: readonly IpdNodeDeliverable[],
): NativeDeliverableDisplayItem[] {
  return deliverables.map((item) => {
    const stMeta =
      IPD_DELIVERABLE_STATUS_META[item.lastVerifiedStatus] ??
      IPD_DELIVERABLE_STATUS_META.pending;
    return {
      name: item.deliverableName,
      status: stMeta.label,
      blocked: item.lastVerifiedStatus === 'block' || item.lastVerifiedStatus === 'fail',
      artifactRefId: item.artifactRefId,
      subtitle: [
        IPD_ARTIFACT_KIND_LABELS[item.artifactKind] ?? item.artifactKind,
        item.note,
      ].filter(Boolean).join(' · '),
    };
  });
}
import {
  downloadDeliverable,
  fetchIpdNodeAgentDrawer,
  IpdApiError,
  saveIpdDeliverableContent,
} from './ipdEngineApi.js';
import type { NodeAgentSectionsApi } from './NodeAgentSections.js';
import { fieldControlStyle, IPD_TOKENS } from './ipdStyles.js';

export interface NativeDeliverableDisplayItem {
  name: string;
  status: string;
  blocked: boolean;
  artifactRefId?: string;
  subtitle?: string | null;
}

export interface NativeNodeDeliverablesCardProps {
  open?: boolean;
  projectId: string;
  nodeKey: string;
  initialItems: readonly NativeDeliverableDisplayItem[];
  docsEditable: boolean;
  canSpotCheck?: boolean;
  api?: Pick<NodeAgentSectionsApi, 'loadAgentDrawer' | 'saveDeliverableContent'>;
  onDeliverableSaved?: () => Promise<void> | void;
  onOpenInDocsTab?: (target: { deliverableId?: number | string | null; nodeKey: string; deliverableName: string }) => void;
  onToast?: (msg: string) => void;
  plmBind?: {
    unboundArtifacts: readonly IpdPlmCandidateArtifact[];
    disabled: boolean;
    onBindArtifact: (artifactRefId: string) => void;
    testId?: string;
  };
}

function formatMergedStatus(
  baseStatus: string | undefined,
  agentItem: IpdAgentDeliverableRecord | undefined,
): { status: string; blocked: boolean } {
  if (!agentItem) {
    return { status: baseStatus || '待核验', blocked: false };
  }
  const verifiedStatus = agentItem.lastVerifiedStatus as IpdDeliverableStatus;
  if (verifiedStatus === 'pass' || verifiedStatus === 'fail' || verifiedStatus === 'block') {
    const label =
      verifiedStatus === 'pass' && agentItem.verificationSource === 'auto_precheck'
        ? '自动核验通过'
        : IPD_DELIVERABLE_STATUS_META[verifiedStatus]?.label ?? '待核验';
    return {
      status: baseStatus && baseStatus.includes('·') && verifiedStatus !== 'fail' && agentItem.verificationSource !== 'auto_precheck'
        ? baseStatus
        : label,
      blocked: verifiedStatus === 'fail' || verifiedStatus === 'block',
    };
  }
  if (agentItem.status === 'submitted') {
    return { status: '已提审', blocked: false };
  }
  return {
    status: baseStatus || IPD_DELIVERABLE_STATUS_META[verifiedStatus]?.label || '待核验',
    blocked: false,
  };
}

export function NativeNodeDeliverablesCard({
  open = true,
  projectId,
  nodeKey,
  initialItems,
  docsEditable,
  canSpotCheck = false,
  api,
  onDeliverableSaved,
  onOpenInDocsTab,
  onToast,
  plmBind,
}: NativeNodeDeliverablesCardProps) {
  const [drawerData, setDrawerData] = useState<IpdNodeAgentDrawerResponse | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [precheckFailure, setPrecheckFailure] = useState<{ name: string; summary: string; issues: string[] } | null>(null);
  const [rejectingKey, setRejectingKey] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);

  const activeScope = `${projectId}::${nodeKey}`;
  const activeScopeRef = useRef(activeScope);
  activeScopeRef.current = activeScope;
  const apiRef = useRef(api);
  apiRef.current = api;

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      if (!open || !projectId || !nodeKey) return;
      const scopeAtStart = `${projectId}::${nodeKey}`;
      setDrawerData(null);
      setErrorMsg(null);
      try {
        const res = apiRef.current?.loadAgentDrawer
          ? await apiRef.current.loadAgentDrawer({ projectId, nodeKey })
          : await fetchIpdNodeAgentDrawer({ projectId, nodeKey }, signal);
        if (signal?.aborted || activeScopeRef.current !== scopeAtStart) return;
        if (res && res.projectId === projectId && res.nodeKey === nodeKey) {
          setDrawerData(res);
        } else {
          setDrawerData(null);
        }
      } catch (err) {
        if (signal?.aborted || activeScopeRef.current !== scopeAtStart) return;
        setDrawerData(null);
        if (apiRef.current?.loadAgentDrawer) {
          setErrorMsg(errorText(err, '读取交付件状态失败。'));
        }
      }
    },
    [open, projectId, nodeKey],
  );

  useEffect(() => {
    setDrawerData(null);
    setSavingKey(null);
    setErrorMsg(null);
    setNoticeMsg(null);
    setPrecheckFailure(null);
    setRejectingKey(null);
    setRejectionReason('');
    if (!open || !projectId || !nodeKey) return;
    const ctrl = new AbortController();
    void loadData(ctrl.signal);
    return () => ctrl.abort();
  }, [open, projectId, nodeKey, loadData]);

  const scopedDrawerData =
    drawerData && drawerData.projectId === projectId && drawerData.nodeKey === nodeKey
      ? drawerData
      : null;

  const agentDeliverables = useMemo(
    () =>
      (scopedDrawerData?.deliverables ?? []).filter(
        (item) => item.projectId === projectId && item.nodeKey === nodeKey,
      ),
    [scopedDrawerData, projectId, nodeKey],
  );

  const rows = useMemo(() => {
    const byName = new Map<string, IpdAgentDeliverableRecord>();
    for (const item of agentDeliverables) {
      byName.set(item.deliverableName.trim(), item);
    }
    const merged: NativeDeliverableRowModel[] = [];
    const seen = new Set<string>();

    for (let idx = 0; idx < initialItems.length; idx += 1) {
      const base = initialItems[idx];
      const normName = base.name.trim();
      const agentItem = byName.get(normName);
      seen.add(normName);
      const statusInfo = agentItem
        ? formatMergedStatus(base.status, agentItem)
        : { status: base.status, blocked: base.blocked };
      merged.push({
        key: String(agentItem?.id ?? `${nodeKey}-dv-${idx}`),
        name: base.name,
        status: statusInfo.status,
        blocked: base.blocked || statusInfo.blocked,
        artifactRefId: base.artifactRefId || agentItem?.artifactRefId,
        subtitle: base.subtitle,
        agentItem,
      });
    }

    for (const item of agentDeliverables) {
      const normName = item.deliverableName.trim();
      if (seen.has(normName)) continue;
      const statusInfo = formatMergedStatus(undefined, item);
      merged.push({
        key: String(item.id ?? item.deliverableName),
        name: item.deliverableName,
        status: statusInfo.status,
        blocked: statusInfo.blocked,
        artifactRefId: item.artifactRefId,
        agentItem: item,
      });
    }
    return merged;
  }, [initialItems, agentDeliverables, nodeKey]);

  const effectiveReadonly = !docsEditable || !scopedDrawerData || scopedDrawerData.nodeReadonly;

  const previewItems = useMemo<PreviewModalItem[]>(() => {
    const out: PreviewModalItem[] = [];
    for (const row of rows) {
      const item = row.agentItem;
      if (!item) continue;
      if (item.attachments?.length) {
        for (const att of item.attachments) {
          out.push({
            key: `att:${att.id}`,
            deliverableId: item.id,
            deliverableName: item.deliverableName,
            nodeKey,
            status: item.status,
            lastVerifiedStatus: item.lastVerifiedStatus,
            hasContent: true,
            attachmentId: att.id,
            attachmentFilename: att.filename,
          });
        }
      } else if (item.contentMarkdown?.trim()) {
        out.push({
          key: `md:${String(item.id ?? item.deliverableName)}`,
          deliverableId: item.id,
          deliverableName: item.deliverableName,
          nodeKey,
          status: item.status,
          lastVerifiedStatus: item.lastVerifiedStatus,
          hasContent: true,
          inlineMarkdown: item.contentMarkdown,
        });
      }
    }
    return out;
  }, [rows, nodeKey]);

  const openPreviewByKey = (targetKey: string) => {
    const idx = previewItems.findIndex((item) => item.key === targetKey);
    if (idx >= 0) {
      setPreviewIndex(idx);
      setPreviewOpen(true);
    }
  };

  const handleAction = async (
    item: IpdAgentDeliverableRecord,
    action:
      | 'submitted'
      | 'verified'
      | 'blocked'
      | File
      | { deleteAttachmentId: string }
      | { status: 'blocked'; rejectionReason: string },
  ) => {
    const isSpotReject = typeof action === 'object' && 'rejectionReason' in action;
    if (
      (!isSpotReject && effectiveReadonly) ||
      (isSpotReject && !canSpotCheck && effectiveReadonly) ||
      savingKey ||
      !scopedDrawerData ||
      scopedDrawerData.projectId !== projectId ||
      scopedDrawerData.nodeKey !== nodeKey ||
      activeScopeRef.current !== activeScope
    ) {
      return;
    }
    const scopeAtStart = activeScope;
    const key = String(item.id ?? item.deliverableName);
    const deleting = Boolean(typeof action === 'object' && 'deleteAttachmentId' in action);
    const isFileUpload = typeof action === 'object' && !('deleteAttachmentId' in action) && !('rejectionReason' in action);
    if (deleting && !isReviewNodeKey(nodeKey)) return;
    setSavingKey(key);
    setErrorMsg(null);
    setNoticeMsg(null);
    setPrecheckFailure(null);
    try {
      let changes: Partial<SaveDeliverableContentInput>;
      if (typeof action === 'string') {
        changes = { status: action };
      } else if ('deleteAttachmentId' in action) {
        changes = action;
      } else if ('rejectionReason' in action) {
        changes = { status: 'blocked', rejectionReason: action.rejectionReason };
      } else {
        changes = await readDeliverable(action);
      }
      if (activeScopeRef.current !== scopeAtStart) return;
      const basePayload: SaveDeliverableContentInput = {
        projectId: scopedDrawerData.projectId,
        nodeKey: scopedDrawerData.nodeKey,
        ...(item.id != null ? { deliverableId: item.id } : { deliverableName: item.deliverableName }),
        ...changes,
        ...(item.lockVersion > 0 ? { expectedLockVersion: item.lockVersion } : {}),
      };
      const saveFn = apiRef.current?.saveDeliverableContent ?? saveIpdDeliverableContent;
      let res;
      let fallbackDraftMessage: string | null = null;
      try {
        res = await saveFn(basePayload);
      } catch (uploadErr) {
        const status =
          uploadErr instanceof IpdApiError
            ? uploadErr.status
            : Number((uploadErr as { status?: number; response?: { status?: number } })?.status ?? (uploadErr as { response?: { status?: number } })?.response?.status ?? 0);
        const code =
          uploadErr instanceof IpdApiError
            ? uploadErr.code
            : String((uploadErr as { code?: string })?.code ?? '');
        if (isFileUpload && status === 409 && code !== 'VERSION_CONFLICT') {
          const blockReason = errorText(uploadErr, '上游阶段评审尚未通过');
          res = await saveFn({ ...basePayload, status: 'draft' });
          fallbackDraftMessage = `文件已上传并保留为草稿；因上游评审未完成无法自动提审（${blockReason}），待上游通过后可点击「提审」。`;
        } else {
          throw uploadErr;
        }
      }
      if (activeScopeRef.current !== scopeAtStart) return;
      const nextDeliverables = scopedDrawerData.deliverables.map((entry) =>
        String(entry.id ?? entry.deliverableName) === key ? res.deliverable : entry,
      );
      setDrawerData((prev) =>
        prev && prev.projectId === scopedDrawerData.projectId && prev.nodeKey === scopedDrawerData.nodeKey
          ? {
              ...prev,
              deliverables: nextDeliverables,
            }
          : prev,
      );
      if (isSpotReject) {
        setRejectingKey(null);
        setRejectionReason('');
      }
      if (res.quickPrecheck) {
        if (res.quickPrecheck.passed) {
          const autoVerified =
            res.deliverable.status === 'verified' && res.deliverable.verificationSource === 'auto_precheck';
          const requiredItems = nextDeliverables.filter((entry) => entry.isRequired);
          const allRequiredPassed =
            requiredItems.length > 0 &&
            requiredItems.every((entry) => entry.status === 'verified' && entry.lastVerifiedStatus === 'pass');
          const msg = autoVerified
            ? allRequiredPassed
              ? '资料预检通过，交付件已自动核验，节点已自动完成'
              : '资料预检通过，交付件已自动核验'
            : '资料预检通过，等待人工核验';
          setNoticeMsg(msg);
          onToast?.(msg);
        } else {
          setPrecheckFailure({
            name: item.deliverableName,
            summary: res.quickPrecheck.summary,
            issues: res.quickPrecheck.issues,
          });
        }
      } else {
        const msg =
          fallbackDraftMessage ??
          (deleting
            ? '附件已删除。'
            : isSpotReject
              ? '交付件已抽查退回，节点已回退为进行中。'
              : res.eventEmitted
                ? '交付件已提审。'
                : action === 'verified'
                  ? '交付件已核验通过。'
                  : action === 'blocked'
                    ? '交付件已退回。'
                    : '交付件已更新。');
        setNoticeMsg(msg);
        if (isSpotReject) onToast?.(msg);
      }
      await onDeliverableSaved?.();
    } catch (err) {
      if (activeScopeRef.current === scopeAtStart) {
        setErrorMsg(errorText(err, deleting ? '删除附件失败，请刷新后重试。' : '更新交付件失败，请刷新后重试。'));
      }
    } finally {
      if (activeScopeRef.current === scopeAtStart) setSavingKey(null);
    }
  };

  return (
    <div
      data-testid="native-node-deliverables-section"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 12,
        borderRadius: 'var(--radius-md)',
        border: '1px solid var(--border)',
        background: 'var(--background)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
          <FileText size={14} aria-hidden="true" />
          <span>节点交付件（{rows.length}）</span>
        </div>
        {plmBind && docsEditable && plmBind.unboundArtifacts.length > 0 && (
          <RdSelect
            data-testid={plmBind.testId ?? 'drawer-bind-plm-select'}
            aria-label="挂接 PLM 交付件"
            value=""
            disabled={plmBind.disabled}
            onValueChange={(nextValue) => plmBind.onBindArtifact(nextValue)}
            style={{ ...fieldControlStyle, width: 'auto', maxWidth: '220px', height: '26px', fontSize: '12px' }}
            options={[
              { value: '', label: '+ 一键挂接 PLM 交付件...' },
              ...plmBind.unboundArtifacts.map((item) => ({
                value: item.artifactRefId,
                label: `${IPD_ARTIFACT_KIND_LABELS[item.artifactKind] ?? item.artifactKind} · ${item.deliverableName}`,
              })),
            ]}
          />
        )}
      </div>

      {errorMsg && (
        <div role="alert" data-testid="native-deliverable-error" style={{ fontSize: 12, color: IPD_TOKENS.errText }}>
          {errorMsg}
        </div>
      )}
      {precheckFailure && <PrecheckFailureBanner failure={precheckFailure} />}
      {noticeMsg && (
        <div role="status" data-testid="native-deliverable-notice" style={{ fontSize: 12, color: IPD_TOKENS.okText }}>
          {noticeMsg}
        </div>
      )}

      {rows.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
          当前节点暂无配置交付件清单。
        </div>
      ) : (
        rows.map((row, idx) => (
          <NativeDeliverableRow
            key={row.key}
            row={row}
            index={idx}
            nodeKey={nodeKey}
            hasPlmBind={Boolean(plmBind)}
            effectiveReadonly={effectiveReadonly}
            canSpotCheck={canSpotCheck}
            saving={savingKey !== null}
            isRejecting={rejectingKey === row.key}
            rejectionReason={rejectionReason}
            onRejectionReasonChange={setRejectionReason}
            onStartReject={() => {
              setRejectingKey(row.key);
              setRejectionReason('');
            }}
            onCancelReject={() => {
              setRejectingKey(null);
              setRejectionReason('');
            }}
            onUpload={(item, file) => void handleAction(item, file)}
            onSubmit={(item) => void handleAction(item, 'submitted')}
            onVerify={(item, status) => void handleAction(item, status)}
            onConfirmReject={(item, reason) =>
              void handleAction(item, { status: 'blocked', rejectionReason: reason })
            }
            onPreviewByKey={openPreviewByKey}
            onDownloadAttachment={(id, filename) =>
              void downloadDeliverable(id, filename, projectId, row.agentItem?.id).catch(() => {
                if (activeScopeRef.current === activeScope) setErrorMsg('下载附件失败。');
              })
            }
            onDeleteAttachment={(item, id) => void handleAction(item, { deleteAttachmentId: id })}
          />
        ))
      )}

      {previewOpen && previewItems.length > 0 && (
        <DeliverablePreviewModal
          open={previewOpen}
          projectId={projectId}
          items={previewItems}
          initialIndex={previewIndex}
          canEdit={!effectiveReadonly}
          onClose={() => setPreviewOpen(false)}
          onOpenInDocsTab={
            onOpenInDocsTab
              ? (item) =>
                  onOpenInDocsTab({
                    deliverableId: item.deliverableId,
                    nodeKey: item.nodeKey,
                    deliverableName: item.deliverableName,
                  })
              : undefined
          }
          onVerify={
            !effectiveReadonly
              ? async (item, nextStatus) => {
                  const target = agentDeliverables.find(
                    (d) =>
                      (item.deliverableId != null && String(d.id) === String(item.deliverableId)) ||
                      d.deliverableName === item.deliverableName,
                  );
                  if (target) await handleAction(target, nextStatus);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

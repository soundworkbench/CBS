import { deliverableProgress } from '../../shared/ipd/deliverableProgress';
import { reviewNodeCommentId } from '../../shared/collab-ops/reviewNode';
import { isReviewNodeKey } from '../../shared/ai-prereview/index';
import React, { useState } from 'react';
import { DetailDrawer, Input } from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { AtSign, Calendar, CheckCircle2, Clock, Lock } from 'lucide-react';
import type { RdProject, WorkflowNode } from '../../shared/types';
import {
  IPD_DELIVERABLE_STATUS_META,
  type IpdNodeStatus,
  type IpdPlmCandidateArtifact,
  type IpdWorkflowNodeDetail,
} from '../ipd/ipdClientTypes';
import { bindIpdDeliverable, updateIpdNode } from '../ipd/ipdEngineApi';
import { NativeNodeDeliverablesCard } from '../ipd/NativeNodeDeliverablesCard';
import type { NodeAgentSectionsApi } from '../ipd/NodeAgentSections';
import type { FormalReviewFlowApi } from '../ipd/FormalReviewFlowPanel';
import { errorText } from '../api/feedback';
import { deferPanel } from '../deferPanel';
import { RdSelect } from '../ui/RdSelect';

const EntityCommentThread = deferPanel(() =>
  import('../collab-ops/index').then((m) => m.EntityCommentThread),
);

const FormalReviewFlowPanel = deferPanel(() =>
  import('../ipd/index').then((m) => m.FormalReviewFlowPanel),
);

export interface ProjectDetailNodeSheetProps {
  open: boolean;
  project: RdProject;
  node: WorkflowNode | null;
  nodeDetail?: IpdWorkflowNodeDetail | null;
  isReadOnly: boolean;
  canEditNode?: boolean;
  canEditSchedule?: boolean;
  canEditDeliverables?: boolean;
  availableArtifacts?: IpdPlmCandidateArtifact[];
  agentApi?: NodeAgentSectionsApi & FormalReviewFlowApi;
  onClose: () => void;
  onUpdated?: () => void | Promise<void>;
  onOpenInDocsTab?: (target: { deliverableId?: number | string | null; nodeKey: string; deliverableName: string }) => void;
  onToast?: (msg: string) => void;
}

const NODE_STATUS_LABELS: Record<WorkflowNode['s'], { label: string; tone: 'ok' | 'warn' | 'quiet' | 'danger' }> = {
  finished: { label: '已完成', tone: 'ok' },
  doing: { label: '进行中', tone: 'warn' },
  not_started: { label: '未开始', tone: 'quiet' },
  skipped: { label: '不适用（跳过）', tone: 'quiet' },
};

const syncLabels = {
  synced: '已同步', local: '仅保存在本地', queued: '等待回写', awaiting_echo: '已回写，等待同步确认', failed: '回写失败',
};

function SyncedNodeEditor({ detail, onUpdated, onToast }: {
  detail: IpdWorkflowNodeDetail;
} & Pick<ProjectDetailNodeSheetProps, 'onToast' | 'onUpdated'>) {
  const [start, setStart] = useState(detail.plannedStart ?? '');
  const [end, setEnd] = useState(detail.plannedEnd ?? '');
  const [status, setStatus] = useState(detail.status);
  const [note, setNote] = useState(detail.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const invalid = !!start && !!end && start > end;
  const changes = {
    ...((start || null) !== detail.plannedStart && { plannedStart: start || null }),
    ...((end || null) !== detail.plannedEnd && { plannedEnd: end || null }),
    ...(status !== detail.status && { status }),
    ...(note.trim() !== (detail.note ?? '') && { note: note.trim() }),
  };
  const disabled = invalid || saving || !Object.keys(changes).length;

  async function save() {
    if (disabled) return;
    setSaving(true);
    setError('');
    try {
      await updateIpdNode({ projectId: detail.projectWorkItemId, nodeKey: detail.nodeKey,
        expectedLockVersion: detail.lockVersion, ...changes });
      onToast?.('节点进展已保存');
      await onUpdated?.();
    } catch (err) {
      setError(errorText(err, '更新节点失败，请刷新后重试'));
    } finally {
      setSaving(false);
    }
  }
  return (
    <fieldset className="rd-pd-sync-editor" disabled={saving}>
      <legend>节点进展</legend>
      <label>计划开始<input type="date" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label>计划结束<input type="date" value={end} onChange={e => setEnd(e.target.value)} /></label>
      <label>节点状态
        <RdSelect aria-label="节点状态" value={status} onValueChange={value => setStatus(value as IpdNodeStatus)}
          disabled={saving || (detail.nodeType === 'gate' && detail.status === 'done')}
          options={[
            ...(detail.status === 'not_started' ? [{ value: 'not_started', label: '未开始' }] : []),
            { value: 'in_progress', label: '进行中' },
            ...(detail.nodeType !== 'gate' || detail.status === 'done'
              ? [{ value: 'done', label: '已完成', disabled: detail.status === 'not_started' }] : []),
          ]} />
      </label>
      <label>进展备注<textarea rows={3} maxLength={500} value={note}
        placeholder="记录业务进展，请勿填写个人信息" onChange={e => setNote(e.target.value)} /></label>
      {invalid && <span role="alert">计划结束不能早于计划开始</span>}
      {error && <span role="alert">{error}</span>}
      <Button size="sm" disabled={disabled} onClick={() => void save()}>{saving ? '保存中…' : '保存节点'}</Button>
    </fieldset>
  );
}

function diffScheduleDays(start?: string | null, end?: string | null): number | null {
  if (!start || !end) return null;
  const s = Date.parse(start);
  const e = Date.parse(end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.max(0, Math.round((e - s) / 86_400_000));
}

function NodeScheduleEditor({
  projectId,
  nodeKey,
  lockVersion,
  initialPlannedStart,
  initialPlannedEnd,
  initialActualEnd,
  initialOwnerRole,
  initialOwnerName,
  onUpdated,
  onToast,
}: {
  projectId: string;
  nodeKey: string;
  lockVersion: number;
  initialPlannedStart: string;
  initialPlannedEnd: string;
  initialActualEnd: string;
  initialOwnerRole: string;
  initialOwnerName: string;
} & Pick<ProjectDetailNodeSheetProps, 'onToast' | 'onUpdated'>) {
  const [plannedStart, setPlannedStart] = useState(initialPlannedStart);
  const [plannedEnd, setPlannedEnd] = useState(initialPlannedEnd);
  const [actualEnd, setActualEnd] = useState(initialActualEnd);
  const [ownerRole, setOwnerRole] = useState(initialOwnerRole);
  const [ownerName, setOwnerName] = useState(initialOwnerName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const invalid = Boolean(plannedStart && plannedEnd && plannedStart > plannedEnd);
  const durationDays = diffScheduleDays(plannedStart, plannedEnd || actualEnd);

  const trimmedRole = ownerRole.trim();
  const trimmedName = ownerName.trim();
  const changes: Record<string, string | null> = {};
  if ((plannedStart || null) !== (initialPlannedStart || null)) changes.plannedStart = plannedStart || null;
  if ((plannedEnd || null) !== (initialPlannedEnd || null)) changes.plannedEnd = plannedEnd || null;
  if ((actualEnd || null) !== (initialActualEnd || null)) changes.actualEnd = actualEnd || null;
  if (trimmedRole && trimmedRole !== initialOwnerRole.trim()) changes.ownerRole = trimmedRole;
  if (trimmedName !== initialOwnerName.trim()) changes.ownerName = trimmedName || null;

  const hasChanges = Object.keys(changes).length > 0;
  const disabled = invalid || saving || !hasChanges;

  async function handleSave() {
    if (disabled) return;
    setSaving(true);
    setError('');
    try {
      await updateIpdNode({
        projectId,
        nodeKey,
        expectedLockVersion: lockVersion,
        ...changes,
      });
      onToast?.('节点排期已保存');
      await onUpdated?.();
    } catch (err) {
      setError(errorText(err, '保存节点排期失败，请刷新后重试'));
    } finally {
      setSaving(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    height: 30,
    fontSize: 12,
  };

  return (
    <fieldset
      data-node-schedule-editor="true"
      disabled={saving}
      style={{
        margin: 0,
        padding: 12,
        borderRadius: 'var(--radius-md)',
        border: '1px solid var(--border)',
        background: 'var(--card)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <legend style={{ padding: 0, margin: 0, fontSize: 12.5, fontWeight: 600, color: 'var(--foreground)' }}>
          节点排期与负责人
        </legend>
        <span
          data-node-schedule-duration="true"
          style={{ fontSize: 12, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}
        >
          工期：{durationDays != null ? `${durationDays} 天` : '—'}
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          <span style={{ color: 'var(--muted-foreground)' }}>计划开始日期</span>
          <Input
            type="date"
            aria-label="计划开始日期"
            value={plannedStart}
            onChange={(e) => setPlannedStart(e.target.value)}
            style={inputStyle}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          <span style={{ color: 'var(--muted-foreground)' }}>计划完成日期</span>
          <Input
            type="date"
            aria-label="计划完成日期"
            value={plannedEnd}
            onChange={(e) => setPlannedEnd(e.target.value)}
            style={inputStyle}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          <span style={{ color: 'var(--muted-foreground)' }}>实际完成日期</span>
          <Input
            type="date"
            aria-label="实际完成日期"
            value={actualEnd}
            onChange={(e) => setActualEnd(e.target.value)}
            style={inputStyle}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          <span style={{ color: 'var(--muted-foreground)' }}>负责角色</span>
          <Input
            type="text"
            aria-label="负责角色"
            maxLength={80}
            value={ownerRole}
            placeholder="如 研发经理"
            onChange={(e) => setOwnerRole(e.target.value)}
            style={inputStyle}
          />
        </label>
      </div>

      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
        <span style={{ color: 'var(--muted-foreground)' }}>负责人</span>
        <Input
          type="text"
          aria-label="负责人"
          maxLength={120}
          value={ownerName}
          placeholder="填写负责岗位或成员"
          onChange={(e) => setOwnerName(e.target.value)}
          style={inputStyle}
        />
      </label>

      {invalid && (
        <span role="alert" style={{ fontSize: 12, color: 'var(--destructive)' }}>
          计划完成日期不能早于计划开始日期
        </span>
      )}
      {error && (
        <span role="alert" style={{ fontSize: 12, color: 'var(--destructive)' }}>
          {error}
        </span>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button
          size="sm"
          disabled={disabled}
          data-save-node-schedule="true"
          onClick={() => void handleSave()}
        >
          {saving ? '保存中…' : '保存排期'}
        </Button>
      </div>
    </fieldset>
  );
}

export function ProjectDetailNodeSheet({
  open,
  project,
  node,
  nodeDetail,
  isReadOnly,
  canEditNode,
  canEditSchedule,
  canEditDeliverables = !isReadOnly,
  availableArtifacts = [],
  agentApi,
  onClose,
  onUpdated,
  onOpenInDocsTab,
  onToast,
}: ProjectDetailNodeSheetProps) {
  const [saving, setSaving] = useState(false);
  const nodeEditable = canEditNode ?? !isReadOnly;

  if (!node) return null;

  const synced = project.source === 'meegle' && nodeDetail?.source !== 'native';
  const effectiveNodeKey = nodeDetail?.nodeKey ?? node.k;
  const isCoreReview = isReviewNodeKey(effectiveNodeKey);
  const records = nodeDetail?.deliverables?.length ? nodeDetail.deliverables : undefined;
  const docsEditable = (canEditDeliverables || (isCoreReview && !isReadOnly)) && (nodeDetail
    ? !nodeDetail.isTailoredOut && nodeDetail.status !== 'done' && nodeDetail.status !== 'skipped'
    : node.s !== 'finished' && node.s !== 'skipped');
  const candidates = availableArtifacts.filter(item => !records?.some(record =>
    record.artifactKind === item.artifactKind && record.artifactRefId === item.artifactRefId));
  const bindArtifact = async (value: string) => {
    const item = candidates.find(candidate => candidate.artifactRefId === value);
    if (!docsEditable || !nodeDetail || !item || saving) return;
    setSaving(true);
    try {
      await bindIpdDeliverable({
        projectId: project.id, nodeKey: nodeDetail.nodeKey, expectedLockVersion: nodeDetail.lockVersion,
        artifactKind: item.artifactKind, artifactRefId: item.artifactRefId, deliverableName: item.deliverableName,
        isRequired: true, autoCheckRule: item.autoCheckRule ?? null, note: item.note ?? null,
      });
      await onUpdated?.();
    } catch (error) {
      onToast?.(errorText(error, '挂接 PLM 交付件失败'));
    } finally {
      setSaving(false);
    }
  };
  const progress = records && deliverableProgress(records);
  const deliverables = records?.map(d => ({
    name: d.deliverableName,
    status: [d.artifactRefId, IPD_DELIVERABLE_STATUS_META[d.lastVerifiedStatus]?.label ?? '待核验'].filter(Boolean).join(' · '),
    blocked: d.lastVerifiedStatus === 'block' || d.lastVerifiedStatus === 'fail',
  })) ?? node.dv.map(d => ({
    name: d.n,
    status: d.lastVerifiedStatus
      ? [d.artifactRefId, IPD_DELIVERABLE_STATUS_META[d.lastVerifiedStatus].label].filter(Boolean).join(' · ')
      : d.f[0]?.name || (d.r === 1 ? '待上传（必需）' : '选填'),
    blocked: d.lastVerifiedStatus === 'block' || d.lastVerifiedStatus === 'fail' || (d.r === 1 && !d.f.length && d.lastVerifiedStatus !== 'pass'),
  }));

  const current = synced && nodeDetail
    ? nodeDetail.status === 'done' ? 'finished' : nodeDetail.status === 'not_started' ? 'not_started' : 'doing'
    : node.s;
  const statusMeta =
    current !== 'finished' && node.dl > 0
      ? { label: `延期 ${node.dl} 天`, tone: 'danger' as const }
      : NODE_STATUS_LABELS[current];
  const owners =
    (typeof nodeDetail?.ownerName === 'string' && nodeDetail.ownerName.trim() ? nodeDetail.ownerName.trim() : '') ||
    (node.ow.length > 0 ? node.ow.join('、') : nodeDetail?.ownerRole || node.rl || '待分配');
  const start = nodeDetail?.plannedStart ?? node.es;
  const end = nodeDetail?.plannedEnd ?? node.ef;
  const actualEndValue = nodeDetail?.actualEnd ?? node.af ?? '';
  const ownerRoleValue = nodeDetail?.ownerRole ?? node.rl ?? '';
  const ownerNameValue =
    typeof nodeDetail?.ownerName === 'string'
      ? nodeDetail.ownerName
      : node.ow.length > 0
        ? node.ow.join('、')
        : '';
  const schedule = start || end ? `${start || '待定'} 至 ${end || '待定'}` : '未排期';
  const showSyncedEditor = synced && !isReadOnly && Boolean(nodeDetail?.syncedEditable) && open;
  const scheduleEditable = canEditSchedule ?? (nodeEditable || (!isReadOnly && (!synced || isCoreReview)));
  const showScheduleEditor = open && !showSyncedEditor && scheduleEditable;

  const isGateNode = isCoreReview || nodeDetail?.nodeType === 'gate';
  const requiredDeliverableRecords = records?.filter((d) => d.isRequired);
  const hasRequiredDeliverables = requiredDeliverableRecords
    ? requiredDeliverableRecords.length > 0
    : node.dv.some((d) => d.r === 1) || node.rc > 0;
  const hasUnverifiedRequiredDeliverables = requiredDeliverableRecords
    ? requiredDeliverableRecords.some((d) => d.lastVerifiedStatus !== 'pass')
    : node.dv.some((d) => d.r === 1)
      ? node.dv.some((d) => d.r === 1 && d.lastVerifiedStatus !== 'pass')
      : node.rf < node.rc;
  const blockOrdinaryComplete =
    !isGateNode &&
    hasRequiredDeliverables &&
    hasUnverifiedRequiredDeliverables &&
    nodeDetail?.status !== 'done';
  const canSpotCheck = Boolean(
    canEditDeliverables && !isGateNode && !synced && nodeDetail?.status !== 'skipped',
  );

  const handleStatusChange = async (nextStatus: IpdNodeStatus) => {
    if (!nodeEditable || !nodeDetail || saving) return;
    setSaving(true);
    try {
      await updateIpdNode({
        projectId: project.id,
        nodeKey: nodeDetail.nodeKey,
        expectedLockVersion: nodeDetail.lockVersion,
        status: nextStatus,
      });
      onToast?.(`节点「${node.n}」状态已更新`);
      await onUpdated?.();
    } catch (err) {
      onToast?.(errorText(err, '更新节点状态失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DetailDrawer
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      size="lg"
      code={`${node.st} · ${node.t || node.rl || '流程任务'}`}
      status={<StatusPill tone={statusMeta.tone}>{statusMeta.label}</StatusPill>}
      title={node.n}
      description={`${project.n} · ${isReadOnly || synced ? '节点明细与讨论记录' : '节点明细与 @同事 协同讨论'}`}
    >
      <div
        data-project-detail-node-sheet="true"
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      >

          {isReadOnly && !nodeEditable && !docsEditable && !scheduleEditable && (
            <div className="rd-pd-readonly-box" data-node-sheet-readonly="true">
              <Lock size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>当前项目只读，仅可查看节点进度与讨论记录。</span>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 10,
              padding: 12,
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              background: 'var(--muted)',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AtSign size={13} aria-hidden="true" />
              <span style={{ color: 'var(--muted-foreground)' }}>责任人：</span>
              <strong style={{ color: 'var(--foreground)' }}>{owners}</strong>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Calendar size={13} aria-hidden="true" />
              <span style={{ color: 'var(--muted-foreground)' }}>计划周期：</span>
              <strong style={{ color: 'var(--foreground)' }}>{schedule}</strong>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Clock size={13} aria-hidden="true" />
              <span style={{ color: 'var(--muted-foreground)' }}>角色职责：</span>
              <strong style={{ color: 'var(--foreground)' }}>{node.rl || '研发团队'}</strong>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={13} aria-hidden="true" />
              <span style={{ color: 'var(--muted-foreground)' }}>必交交付件：</span>
              <strong style={{ color: 'var(--foreground)' }}>
                {progress?.progressDone ?? node.rf}/{progress?.progressTotal ?? node.rc}
              </strong>
            </div>
          </div>

          {synced && nodeDetail?.syncState && (
            <div role="status">飞书同步状态 · {syncLabels[nodeDetail.syncState]}</div>
          )}
          {synced && isReadOnly && nodeDetail?.note && <p>进展备注 · {nodeDetail.note}</p>}
          {showSyncedEditor && nodeDetail && (
            <SyncedNodeEditor key={JSON.stringify([project.id, node.k, nodeDetail.lockVersion])}
              detail={nodeDetail} onUpdated={onUpdated} onToast={onToast} />
          )}
          {showScheduleEditor && (
            <NodeScheduleEditor
              key={JSON.stringify([
                project.id,
                effectiveNodeKey,
                nodeDetail?.lockVersion ?? 0,
                start ?? '',
                end ?? '',
                actualEndValue,
                ownerRoleValue,
                ownerNameValue,
              ])}
              projectId={project.id}
              nodeKey={effectiveNodeKey}
              lockVersion={nodeDetail?.lockVersion ?? 1}
              initialPlannedStart={start ?? ''}
              initialPlannedEnd={end ?? ''}
              initialActualEnd={actualEndValue}
              initialOwnerRole={ownerRoleValue}
              initialOwnerName={ownerNameValue}
              onUpdated={onUpdated}
              onToast={onToast}
            />
          )}
          {nodeEditable && nodeDetail && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Button
                  size="sm"
                  variant={nodeDetail.status === 'in_progress' ? 'default' : 'outline'}
                  disabled={saving}
                  onClick={() => void handleStatusChange('in_progress')}
                >
                  标记进行中
                </Button>
                <Button
                  size="sm"
                  variant={nodeDetail.status === 'done' ? 'default' : 'outline'}
                  disabled={saving || blockOrdinaryComplete}
                  title={blockOrdinaryComplete ? '尚有必交交付件未上传或未通过核验' : undefined}
                  aria-describedby={blockOrdinaryComplete ? 'node-complete-deliverable-hint' : undefined}
                  onClick={() => void handleStatusChange('done')}
                >
                  标记已完成
                </Button>
                {!node.isSummary && nodeDetail.status !== 'done' && current !== 'finished' && (
                  <Button
                    size="sm"
                    variant={nodeDetail.status === 'skipped' ? 'default' : 'outline'}
                    data-node-sheet-skip="true"
                    disabled={saving}
                    onClick={() => void handleStatusChange(nodeDetail.status === 'skipped' ? 'not_started' : 'skipped')}
                  >
                    {nodeDetail.status === 'skipped' ? '恢复待开始' : '不适用（跳过）'}
                  </Button>
                )}
              </div>
              {blockOrdinaryComplete && (
                <div
                  id="node-complete-deliverable-hint"
                  data-testid="node-complete-deliverable-hint"
                  style={{ fontSize: 12, color: 'var(--muted-foreground)' }}
                >
                  尚有必交交付件未上传或未通过核验
                </div>
              )}
            </div>
          )}

          {!(open && isCoreReview && isReviewNodeKey(effectiveNodeKey)) && (
            <NativeNodeDeliverablesCard
              open={open}
              projectId={project.id}
              nodeKey={effectiveNodeKey}
              initialItems={deliverables}
              docsEditable={docsEditable}
              canSpotCheck={canSpotCheck}
              api={agentApi}
              onDeliverableSaved={onUpdated}
              onToast={onToast}
              onOpenInDocsTab={
                onOpenInDocsTab
                  ? (target) => {
                      onClose();
                      onOpenInDocsTab(target);
                    }
                  : undefined
              }
            />
          )}

          {docsEditable && nodeDetail && candidates.length > 0 && (
            <RdSelect aria-label="挂接 PLM 交付件" value="" disabled={saving}
              onValueChange={value => void bindArtifact(value)}
              options={[{ value: '', label: '挂接 PLM 交付件' }, ...candidates.map(item => ({
                value: item.artifactRefId, label: item.deliverableName,
              }))]} />
          )}
          {open && isCoreReview && isReviewNodeKey(effectiveNodeKey) && (
            <FormalReviewFlowPanel
              projectId={project.id}
              nodeKey={effectiveNodeKey}
              nodeName={node.n}
              nodeStatus={
                nodeDetail?.status ??
                (node.s === 'finished'
                  ? 'done'
                  : node.s === 'skipped'
                    ? 'skipped'
                    : node.s === 'doing'
                      ? 'in_progress'
                      : 'not_started')
              }
              lockVersion={
                Number.isInteger(nodeDetail?.lockVersion) && (nodeDetail?.lockVersion ?? 0) > 0
                  ? nodeDetail!.lockVersion
                  : undefined
              }
              criteria={nodeDetail?.criteria ?? []}
              isReadonly={!docsEditable && (nodeDetail?.status === 'done' || nodeDetail?.status === 'skipped' || isReadOnly)}
              api={agentApi}
              onNodeChanged={onUpdated}
            />
          )}

          <div data-drawer-comments="review_node">
            <EntityCommentThread
              readOnly={isReadOnly || synced}
              entityType="review_node"
              key={reviewNodeCommentId(project.id, node.k)}
              entityId={reviewNodeCommentId(project.id, node.k)}
              entityTitle={node.n}
              projectId={project.id}
            />
          </div>
      </div>
    </DetailDrawer>
  );
}

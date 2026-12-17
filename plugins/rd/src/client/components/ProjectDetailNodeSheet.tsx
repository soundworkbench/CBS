import { reviewNodeCommentId } from '../../shared/collab-ops/reviewNode';
import React, { useState } from 'react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { AtSign, Calendar, CheckCircle2, Clock, FileText, Lock } from 'lucide-react';
import type { RdProject, WorkflowNode } from '../../shared/types';
import {
  IPD_DELIVERABLE_STATUS_META,
  updateIpdNode,
  type IpdNodeStatus,
  type IpdWorkflowNodeDetail,
} from '../ipd/index';
import { errorText } from '../api/feedback';
import { deferPanel } from '../deferPanel';

const EntityCommentThread = deferPanel(() =>
  import('../collab-ops/index').then((m) => m.EntityCommentThread),
);

export interface ProjectDetailNodeSheetProps {
  open: boolean;
  project: RdProject;
  node: WorkflowNode | null;
  nodeDetail?: IpdWorkflowNodeDetail | null;
  isReadOnly: boolean;
  canEditNode?: boolean;
  onClose: () => void;
  onUpdated?: () => void | Promise<void>;
  onToast?: (msg: string) => void;
}

const NODE_STATUS_LABELS: Record<WorkflowNode['s'], { label: string; tone: 'ok' | 'warn' | 'quiet' | 'danger' }> = {
  finished: { label: '已完成', tone: 'ok' },
  doing: { label: '进行中', tone: 'warn' },
  not_started: { label: '未开始', tone: 'quiet' },
  skipped: { label: '不适用（跳过）', tone: 'quiet' },
};

export function ProjectDetailNodeSheet({
  open,
  project,
  node,
  nodeDetail,
  isReadOnly,
  canEditNode,
  onClose,
  onUpdated,
  onToast,
}: ProjectDetailNodeSheetProps) {
  const [saving, setSaving] = useState(false);
  const nodeEditable = canEditNode ?? !isReadOnly;

  if (!node) return null;

  const records = nodeDetail?.deliverables;
  const required = records?.filter(d => d.isRequired);
  const deliverables = records?.map(d => ({
    name: d.deliverableName,
    status: [d.artifactRefId, IPD_DELIVERABLE_STATUS_META[d.lastVerifiedStatus]?.label ?? '待核验'].filter(Boolean).join(' · '),
    blocked: d.lastVerifiedStatus === 'block',
  })) ?? node.dv.map(d => ({
    name: d.n,
    status: d.f[0]?.name || (d.r === 1 ? '待上传（必需）' : '选填'),
    blocked: d.r === 1 && !d.f.length,
  }));

  const statusMeta =
    node.s !== 'finished' && node.dl > 0
      ? { label: `延期 ${node.dl} 天`, tone: 'danger' as const }
      : NODE_STATUS_LABELS[node.s];
  const owners = node.ow.length > 0 ? node.ow.join('、') : nodeDetail?.ownerRole || node.rl || '待分配';
  const schedule = node.es || node.ef ? `${node.es || '待定'} 至 ${node.ef || '待定'}` : '未排期';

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
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent
        side="right"
        className="rd-pd-node-sheet"
        data-project-detail-node-sheet="true"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <StatusPill tone={statusMeta.tone}>
                {statusMeta.label}
              </StatusPill>
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                {node.st} · {node.t || node.rl || '流程任务'}
              </span>
            </div>
            <SheetTitle>{node.n}</SheetTitle>
            <SheetDescription>
              {project.n} · {isReadOnly ? '节点明细与讨论记录' : '节点明细与 @同事 协同讨论'}
            </SheetDescription>
          </div>

          {isReadOnly && !nodeEditable && (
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
                {required?.filter(d => d.lastVerifiedStatus === 'pass').length ?? node.rf}/{required?.length ?? node.rc}
              </strong>
            </div>
          </div>

          {nodeEditable && nodeDetail && (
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
                disabled={saving}
                onClick={() => void handleStatusChange('done')}
              >
                标记已完成
              </Button>
              {!node.isSummary && (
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
          )}

          <div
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <FileText size={14} aria-hidden="true" />
              <span>节点交付件（{deliverables.length}）</span>
            </div>
            {deliverables.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                当前节点暂无配置交付件清单。
              </div>
            ) : (
              deliverables.map((d, idx) => (
                <div
                  key={`${node.k}-dv-${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 0',
                    borderTop: idx > 0 ? '1px solid var(--border)' : undefined,
                    fontSize: 12,
                  }}
                >
                  <span>{d.name}</span>
                  <span style={{ color: d.blocked ? 'var(--destructive)' : 'var(--foreground)' }}>
                    {d.status}
                  </span>
                </div>
              ))
            )}
          </div>

          <div data-drawer-comments="review_node">
            <EntityCommentThread
              readOnly={isReadOnly}
              entityType="review_node"
              key={reviewNodeCommentId(project.id, node.k)}
              entityId={reviewNodeCommentId(project.id, node.k)}
              entityTitle={node.n}
              projectId={project.id}
            />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

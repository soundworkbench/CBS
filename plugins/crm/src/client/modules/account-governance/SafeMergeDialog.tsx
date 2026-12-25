import React, { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldDiffList,
  type FieldDiffEntry,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  ConfirmDangerDialog,
  Input,
  Select,
  StatusPill,
} from '@soundworkbench/workbench-kit/patterns';
import { CrmApiError, isAuthError } from '../../api';
import {
  commitSafeMerge,
  describeGovernanceError,
  previewSafeMerge,
  type SafeMergePreviewResponse,
} from './api';

const FIELD_LABELS: Record<string, string> = {
  name: '客户名称',
  ownerId: '主责负责人',
  creditCode: '统一社会信用代码',
  erpBpCode: 'ERP 客商编码',
  bgName: '事业群 (BG)',
  bgRegionFocus: '区域聚焦',
  buName: '业务单元 (BU)',
  lastFollowAt: '最近跟进时间',
  lastDealAt: '最近成交时间',
  activeDealCount: '在途商机数',
  historicalDealAmount: '历史成交额',
  hasOverseasDeal: '海外成交标记',
};

const KEEP_LABELS: Record<'target' | 'source' | 'combined', string> = {
  target: '保留目标值',
  source: '补齐来源值',
  combined: '合并累计',
};

const TEAM_LEVEL_LABELS: Record<'readonly' | 'collaborate', string> = {
  readonly: '只读查看',
  collaborate: '协作跟进',
};

export interface MergeCandidateOption {
  id: string;
  label: string;
}

export interface SafeMergeDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  sourceAccountId: string;
  sourceAccountName: string;
  candidates?: readonly MergeCandidateOption[];
  readOnly: boolean;
  canMerge: boolean;
  onMerged(result: { mergedId: string; targetId: string }): void;
  onRevoked?(): void;
}

export function SafeMergeDialog({
  open,
  onOpenChange,
  sourceAccountId,
  sourceAccountName,
  candidates = [],
  readOnly,
  canMerge,
  onMerged,
  onRevoked,
}: SafeMergeDialogProps) {
  const [targetId, setTargetId] = useState('');
  const [preview, setPreview] = useState<SafeMergePreviewResponse | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setTargetId('');
      setPreview(null);
      setConfirmOpen(false);
      setError(null);
    }
  }, [open, sourceAccountId]);

  const candidateOptions = useMemo(
    () => [
      { value: '', label: '选择目标保留客户' },
      ...candidates
        .filter(item => item.id !== sourceAccountId)
        .map(item => ({ value: item.id, label: item.label })),
    ],
    [candidates, sourceAccountId],
  );

  const diffEntries = useMemo<FieldDiffEntry[]>(() => {
    if (!preview) return [];
    return preview.differences.map(diff => ({
      id: diff.field,
      field: FIELD_LABELS[diff.field] ?? diff.field,
      before: diff.sourceFilled ? '来源已填' : '来源空值',
      after: `${diff.targetFilled ? '目标已填' : '目标空值'} · ${KEEP_LABELS[diff.keep]}`,
      kind: diff.keep === 'source' ? 'added' : 'changed',
    }));
  }, [preview]);

  if (readOnly || !canMerge) return null;

  async function handlePreview() {
    if (busy) return;
    const trimmed = targetId.trim();
    if (!trimmed) {
      setError('请先指定目标保留客户');
      return;
    }
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      const result = await previewSafeMerge({
        sourceId: sourceAccountId,
        targetId: trimmed,
      });
      setPreview(result);
    } catch (err) {
      setError(describeGovernanceError(err, '生成合并差异预览失败'));
      if (isAuthError(err)) onRevoked?.();
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    if (!preview || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await commitSafeMerge({
        sourceId: preview.source.id,
        targetId: preview.target.id,
        sourceVersion: preview.sourceVersion,
        targetVersion: preview.targetVersion,
        confirmed: true,
        previewDigest: preview.previewDigest,
        expiresAt: preview.expiresAt,
      });
      setConfirmOpen(false);
      setPreview(null);
      onOpenChange(false);
      onMerged({ mergedId: result.mergedId, targetId: result.account.id });
    } catch (err) {
      setConfirmOpen(false);
      if (err instanceof CrmApiError && err.status === 409) {
        setPreview(null);
      }
      setError(describeGovernanceError(err, '执行安全合并失败，请重新预览后重试'));
      if (isAuthError(err)) onRevoked?.();
    } finally {
      setBusy(false);
    }
  }

  const migrationStats = preview
    ? [
        { label: '联系人', count: preview.migration.contacts },
        { label: '商机', count: preview.migration.deals },
        { label: '线索', count: preview.migration.leads },
        { label: '录音引用', count: preview.migration.recordings },
        { label: '附件引用', count: preview.migration.attachments },
        { label: '协作成员', count: preview.migration.collaborators },
      ].filter(item => item.count > 0)
    : [];

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={next => {
          if (!next && !busy) onOpenChange(false);
        }}
      >
        <DialogContent aria-label="安全合并重复档案">
          <DialogHeader>
            <DialogTitle>安全合并重复档案 · {sourceAccountName}</DialogTitle>
          </DialogHeader>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '13px' }}>
            {error && <Alert variant="destructive" role="alert">{error}</Alert>}

            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px' }}>
              <div style={{ flex: '1 1 auto' }}>
                {candidates.length > 0 ? (
                  <Select
                    label="目标保留客户"
                    value={targetId}
                    onValueChange={val => {
                      setTargetId(val);
                      setPreview(null);
                      setError(null);
                    }}
                    options={candidateOptions}
                  />
                ) : (
                  <div>
                    <label
                      htmlFor={`safe-merge-target-${sourceAccountId}`}
                      style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
                    >
                      目标保留客户编号 *
                    </label>
                    <Input
                      id={`safe-merge-target-${sourceAccountId}`}
                      placeholder="输入目标客户编号"
                      value={targetId}
                      disabled={busy}
                      onChange={event => {
                        setTargetId(event.target.value);
                        setPreview(null);
                        setError(null);
                      }}
                    />
                  </div>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !targetId.trim()}
                onClick={() => void handlePreview()}
              >
                {busy ? '校验中…' : '预览差异'}
              </Button>
            </div>

            {preview && (
              <div
                data-slot="safe-merge-preview"
                style={{
                  border: '1px solid var(--sw-border, var(--border))',
                  borderRadius: '8px',
                  padding: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <Alert variant="destructive" role="status">
                  合并确认后，来源档案「{sourceAccountName}」将停用并指向目标档案，原件与事件键保持不可变。
                </Alert>

                <FieldDiffList
                  title="字段取舍（默认保留目标已填值）"
                  entries={diffEntries}
                  emptyText="来源与目标基础字段一致，无需覆盖目标值。"
                />

                {migrationStats.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }} data-slot="safe-merge-migration">
                    {migrationStats.map(item => (
                      <span
                        key={item.label}
                        style={{
                          border: '1px solid var(--sw-border, var(--border))',
                          borderRadius: '6px',
                          padding: '4px 8px',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {item.label} {item.count}
                      </span>
                    ))}
                  </div>
                )}

                {preview.teamChanges.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                    <span>团队权限迁入：</span>
                    {preview.teamChanges.map(change => (
                      <StatusPill key={change.member} tone="info">
                        {change.member} · {TEAM_LEVEL_LABELS[change.accessLevel]}
                      </StatusPill>
                    ))}
                  </div>
                )}

                <div
                  style={{
                    color: 'var(--sw-muted-text, var(--muted-foreground))',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  已绑定双端版本：来源 v{preview.sourceVersion} / 目标 v{preview.targetVersion}
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            {preview && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => setConfirmOpen(true)}
              >
                进入二次确认
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDangerDialog
        open={confirmOpen}
        onOpenChange={next => {
          if (!next && !busy) setConfirmOpen(false);
        }}
        title="二次确认：执行客户安全合并"
        impactSummary={
          preview
            ? `来源档案「${sourceAccountName}」（v${preview.sourceVersion}）将停用，关联联系人（${preview.migration.contacts}）、商机（${preview.migration.deals}）、线索（${preview.migration.leads}）及协作团队将原子迁移至目标档案（v${preview.targetVersion}），并写入不可变合并快照与审计日志。`
            : ''
        }
        confirmLabel="确认执行合并"
        cancelLabel="取消"
        loading={busy}
        onConfirm={() => {
          void handleCommit();
        }}
      />
    </>
  );
}

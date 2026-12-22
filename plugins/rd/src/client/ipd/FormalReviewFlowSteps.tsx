import React, { useRef } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, Download, FileText, Play, Send, Trash2, Upload, Users } from 'lucide-react';
import {
  AI_PREREVIEW_VERDICT_LABELS,
  type AiPrereviewFinding,
  type AiPrereviewRunRecord,
  type AiPrereviewVerdict,
} from '../../shared/ai-prereview/index';
import { deliverableAccept } from '../../shared/ipd/deliverableFiles';
import { RdSelect } from '../ui/RdSelect';
import type {
  FormalReviewNotificationsReceipt,
  FormalReviewSnapshotCriterion,
  IpdAgentDeliverableRecord,
  IpdEmployeeDirectoryItem,
} from './ipdClientTypes.js';
import { downloadDeliverable } from './ipdEngineApi.js';
import { cardSurfaceStyle, IPD_TOKENS, subtleCardStyle } from './ipdStyles.js';

function UploadDeliverableButton({
  name,
  disabled,
  onUpload,
}: {
  name: string;
  disabled: boolean;
  onUpload: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        hidden
        type="file"
        ref={inputRef}
        accept={deliverableAccept}
        aria-label={`${name} 上传或覆盖附件`}
        disabled={disabled}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) onUpload(file);
        }}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        data-testid={`step1-upload-${name}`}
        onClick={() => inputRef.current?.click()}
      >
        <Upload size={12} aria-hidden="true" />
        上传/覆盖
      </Button>
    </>
  );
}

export function Step1DeliverablesView({
  deliverables,
  readonly,
  savingKey,
  onUpload,
  onDeleteAttachment,
  onDownloadError,
  onNext,
}: {
  deliverables: ReadonlyArray<IpdAgentDeliverableRecord>;
  readonly: boolean;
  savingKey: string | null;
  onUpload: (item: IpdAgentDeliverableRecord, file: File) => void;
  onDeleteAttachment: (item: IpdAgentDeliverableRecord, attachmentId: string) => void;
  onDownloadError: (msg: string) => void;
  onNext: () => void;
}) {
  return (
    <div data-testid="formal-review-step-deliverables" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary }}>
        {readonly
          ? '当前节点已完成或正在正式会签中，交付件仅支持只读查看与下载。'
          : '支持删除单个附件或直接同名重传覆盖（自动递增版本）；飞书同步项目在未完成的核心评审节点同样支持本地上传与删除。'}
      </div>

      {deliverables.length === 0 ? (
        <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>当前节点暂无交付件清单。</div>
      ) : (
        deliverables.map((item) => {
          const key = String(item.id ?? item.deliverableName);
          const busy = savingKey === key;
          return (
            <div
              key={key}
              data-testid={`step1-deliverable-${key}`}
              style={{ ...cardSurfaceStyle, padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: '7px' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <FileText size={13} style={{ color: IPD_TOKENS.textMuted }} aria-hidden="true" />
                  <span style={{ fontSize: '12.5px', fontWeight: 600 }}>{item.deliverableName}</span>
                  <StatusPill tone="quiet">v{item.lockVersion}</StatusPill>
                </div>
                {!readonly && (
                  <UploadDeliverableButton
                    name={item.deliverableName}
                    disabled={busy || savingKey !== null}
                    onUpload={(file) => onUpload(item, file)}
                  />
                )}
              </div>

              {(item.attachments?.length ?? 0) === 0 ? (
                <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>暂未上传附件</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  {item.attachments!.map((att) => (
                    <div
                      key={att.id}
                      data-testid={`step1-attachment-${att.id}`}
                      style={{ ...subtleCardStyle, padding: '6px 8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}
                    >
                      <span style={{ fontSize: '12px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {att.filename}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void downloadDeliverable(att.id, att.filename).catch(() => onDownloadError('下载附件失败。'))}
                        >
                          <Download size={12} aria-hidden="true" />
                          下载
                        </Button>
                        {!readonly && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy || savingKey !== null}
                            data-testid={`step1-delete-attachment-${att.id}`}
                            onClick={() => onDeleteAttachment(item, att.id)}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            删除
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '4px' }}>
        <Button size="sm" variant="default" data-testid="step1-next-prereview" onClick={onNext}>
          下一步：实时预审
        </Button>
      </div>
    </div>
  );
}

export function Step2PrereviewView({
  latestRun,
  hasRisk,
  riskFindings,
  running,
  disabled,
  onRun,
  onPrev,
  onNext,
}: {
  latestRun: AiPrereviewRunRecord | null;
  hasRisk: boolean;
  riskFindings: ReadonlyArray<AiPrereviewFinding>;
  running: boolean;
  disabled: boolean;
  onRun: () => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div data-testid="formal-review-step-prereview" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ ...subtleCardStyle, padding: '10px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
        {latestRun ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <strong data-testid="step2-prereview-score" style={{ fontSize: '13px' }}>
              预审得分：{latestRun.readiness_score} 分
            </strong>
            <StatusPill
              tone={
                latestRun.overall_verdict === 'ready'
                  ? 'ok'
                  : latestRun.overall_verdict === 'veto_blocked' || latestRun.overall_verdict === 'failed'
                    ? 'danger'
                    : 'warn'
              }
              data-testid="step2-prereview-verdict"
            >
              {AI_PREREVIEW_VERDICT_LABELS[latestRun.overall_verdict as AiPrereviewVerdict] ?? latestRun.overall_verdict}
            </StatusPill>
            <span style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
              否决项失败：{latestRun.veto_fail_count} · 缺漏必交件：{latestRun.mandatory_missing_count}
            </span>
          </div>
        ) : (
          <span style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
            尚未运行该节点的 AI 预审，发起正式评审前需至少完成一次预审。
          </span>
        )}
        <Button size="sm" variant="outline" disabled={running || disabled} data-testid="step2-run-prereview" onClick={onRun}>
          <Play size={12} aria-hidden="true" />
          {running ? '预审运行中…' : latestRun ? '重新运行 AI 预审' : '运行 AI 预审'}
        </Button>
      </div>

      {hasRisk && (
        <div role="alert" data-testid="step2-risk-warning" style={{ ...cardSurfaceStyle, padding: '9px 12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600, color: IPD_TOKENS.warnText }}>
            <AlertTriangle size={14} aria-hidden="true" />
            <span>检测到预审风险项，可继续进入第 3 步发起正式评审（风险将同步展示给审核人）</span>
          </div>
          {riskFindings.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12px', color: IPD_TOKENS.textSecondary }}>
              {riskFindings.slice(0, 5).map((f, idx) => (
                <li key={f.findingId || idx}>
                  {f.title}：{f.evidenceSummary || f.status}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
        <Button size="sm" variant="outline" onClick={onPrev}>
          上一步：交付件
        </Button>
        <Button size="sm" variant="default" data-testid="step2-next-start" onClick={onNext}>
          {hasRisk ? '确认风险并继续第 3 步' : '下一步：发起正式评审'}
        </Button>
      </div>
    </div>
  );
}

export function Step3StartReviewView({
  criteria,
  assignments,
  selectableReviewers,
  filteredReviewers,
  departmentOptions,
  batchDept,
  batchMemberId,
  reviewerSearch,
  uniqueReviewerCount,
  allAssigned,
  disabled,
  starting,
  lastReceipt,
  onBatchDeptChange,
  onBatchMemberChange,
  onReviewerSearchChange,
  onApplyBatchAssign,
  onToggleReviewer,
  onStart,
  onPrev,
  onGoSignoff,
}: {
  criteria: ReadonlyArray<FormalReviewSnapshotCriterion>;
  assignments: Record<string, string[]>;
  selectableReviewers: ReadonlyArray<IpdEmployeeDirectoryItem>;
  filteredReviewers: ReadonlyArray<IpdEmployeeDirectoryItem>;
  departmentOptions: ReadonlyArray<string>;
  batchDept: string;
  batchMemberId: string;
  reviewerSearch: string;
  uniqueReviewerCount: number;
  allAssigned: boolean;
  disabled: boolean;
  starting: boolean;
  lastReceipt: FormalReviewNotificationsReceipt | null;
  onBatchDeptChange: (v: string) => void;
  onBatchMemberChange: (v: string) => void;
  onReviewerSearchChange: (v: string) => void;
  onApplyBatchAssign: (userIds: string[], onlyUnassigned: boolean) => void;
  onToggleReviewer: (itemKey: string, userId: string) => void;
  onStart: () => void;
  onPrev: () => void;
  onGoSignoff: () => void;
}) {
  return (
    <div data-testid="formal-review-step-start" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ ...subtleCardStyle, padding: '9px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 600 }}>
            <Users size={13} aria-hidden="true" />
            批量与快捷分配审核人
          </span>
          <span data-testid="formal-review-notify-count" style={{ fontSize: '12px', fontWeight: 600, color: IPD_TOKENS.brand }}>
            按人聚合将发送 {uniqueReviewerCount} 条飞书通知
          </span>
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
          {departmentOptions.length > 0 && (
            <>
              <RdSelect
                aria-label="按部门批量选择审核人"
                data-testid="step3-batch-dept-select"
                value={batchDept}
                onValueChange={onBatchDeptChange}
                options={[{ value: '', label: '按部门/角色快捷分配…' }, ...departmentOptions.map((dept) => ({ value: dept, label: dept }))]}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!batchDept || disabled}
                data-testid="step3-batch-dept-apply"
                onClick={() => {
                  const ids = selectableReviewers.filter((e) => e.departmentName === batchDept && e.userId).map((e) => e.userId!);
                  onApplyBatchAssign(ids, false);
                }}
              >
                按部门分配全部要素
              </Button>
            </>
          )}

          {selectableReviewers.length > 0 && (
            <>
              <RdSelect
                aria-label="快捷分配指定审核人"
                data-testid="step3-batch-member-select"
                value={batchMemberId}
                onValueChange={onBatchMemberChange}
                options={[
                  { value: '', label: '选择审核人快捷分配…' },
                  ...selectableReviewers.map((emp) => ({
                    value: emp.userId!,
                    label: emp.departmentName ? `${emp.name}（${emp.departmentName}）` : emp.name,
                  })),
                ]}
              />
              <Button size="sm" variant="outline" disabled={!batchMemberId || disabled} data-testid="step3-batch-member-apply" onClick={() => onApplyBatchAssign([batchMemberId], false)}>
                分配全部要素
              </Button>
              <Button size="sm" variant="outline" disabled={!batchMemberId || disabled} data-testid="step3-batch-member-unassigned" onClick={() => onApplyBatchAssign([batchMemberId], true)}>
                补齐未选要素
              </Button>
            </>
          )}

          <input
            type="search"
            aria-label="筛选可选审核人"
            placeholder="筛选成员姓名或部门…"
            value={reviewerSearch}
            onChange={(e) => onReviewerSearchChange(e.target.value)}
            style={{
              height: '28px',
              padding: '0 8px',
              border: `1px solid ${IPD_TOKENS.border}`,
              borderRadius: IPD_TOKENS.radius,
              backgroundColor: IPD_TOKENS.surface,
              color: IPD_TOKENS.textPrimary,
              fontSize: '12px',
              minWidth: '140px',
            }}
          />
        </div>
      </div>

      {criteria.length === 0 ? (
        <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>当前节点暂无评审要素，请先同步或配置评审要素清单。</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {criteria.map((criterion) => {
            const selected = assignments[criterion.itemKey] ?? [];
            return (
              <div
                key={criterion.itemKey}
                data-testid={`step3-criterion-${criterion.itemKey}`}
                style={{ ...cardSurfaceStyle, padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: '6px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '12.5px', fontWeight: 600 }}>{criterion.title}</span>
                    <StatusPill tone={criterion.isVeto ? 'danger' : 'quiet'}>
                      {criterion.isVeto ? '一票否决' : '常规要素'}
                    </StatusPill>
                  </div>
                  <StatusPill tone={selected.length > 0 ? 'ok' : 'warn'}>已选 {selected.length} 人</StatusPill>
                </div>

                {filteredReviewers.length === 0 ? (
                  <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>暂无可选审核人</div>
                ) : (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {filteredReviewers.map((emp) => {
                      const uid = emp.userId!;
                      const active = selected.includes(uid);
                      return (
                        <Button
                          key={uid}
                          size="sm"
                          variant={active ? 'default' : 'outline'}
                          aria-pressed={active}
                          disabled={disabled}
                          data-testid={`step3-assign-${criterion.itemKey}-${uid}`}
                          onClick={() => onToggleReviewer(criterion.itemKey, uid)}
                        >
                          {emp.name}
                          {emp.departmentName ? ` · ${emp.departmentName}` : ''}
                        </Button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {lastReceipt && (
        <div role="status" data-testid="step3-notify-receipt" style={{ ...subtleCardStyle, padding: '9px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '12px', color: IPD_TOKENS.textPrimary }}>
            飞书通知回执：已发送 {lastReceipt.sent} · 排队 {lastReceipt.queued} · 失败 {lastReceipt.failed}
            {lastReceipt.suppressed > 0 ? ` · 抑制 ${lastReceipt.suppressed}` : ''}
          </span>
          <Button size="sm" variant="outline" data-testid="step3-goto-signoff" onClick={onGoSignoff}>
            进入第 4 步会签
          </Button>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
        <Button size="sm" variant="outline" onClick={onPrev}>
          上一步：实时预审
        </Button>
        <Button size="sm" variant="default" disabled={starting || disabled || !allAssigned} data-testid="step3-start-review" onClick={onStart}>
          <Send size={12} aria-hidden="true" />
          {starting ? '发起中…' : '发起正式评审'}
        </Button>
      </div>
    </div>
  );
}

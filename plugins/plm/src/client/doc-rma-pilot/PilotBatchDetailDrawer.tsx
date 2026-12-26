import React from 'react';
import { DetailDrawer } from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { Pencil } from 'lucide-react';
import type { PilotFieldPermissions } from '../../shared/doc-rma-pilot/field-policy';
import {
  PILOT_BATCH_STATUS_LABELS,
  PILOT_PHASE_LABELS,
  type PilotBatchRecord,
  type PilotProjectOption,
} from '../../shared/doc-rma-pilot/index';
import type { DocRmaPilotApiClient } from './docRmaPilotApi';
import { SURFACE_MUTED } from './docRmaPilotStyles';
import { PilotBatchForm, type PilotBatchDraft } from './PilotBatchForm';
import { PilotBatchIssuesSection } from './PilotBatchIssuesSection';
import { PilotBatchShortagesSection, type PilotShortageApi } from './PilotBatchShortagesSection';
import { PilotBatchVoidDialog } from './PilotBatchVoidDialog';
import { PilotRuns, type PilotRunApi } from './PilotRuns';

export interface PilotBatchEdit {
  session: number;
  /** Version the edit started from. Its lock version detects concurrent changes. */
  record: PilotBatchRecord;
  draft: PilotBatchDraft;
  error: string | null;
}

export interface PilotBatchDetailDrawerProps {
  selected: PilotBatchRecord;
  access: PilotFieldPermissions | null;
  canWrite: boolean;
  edit: PilotBatchEdit | null;
  busy: boolean;
  projects?: PilotProjectOption[];
  hasUpdateHandler: boolean;
  runApi: PilotRunApi &
    Partial<PilotShortageApi> &
    Pick<DocRmaPilotApiClient, 'getPilotFieldPolicy' | 'voidPilotBatch' | 'listPilotIssues' | 'createPilotIssue'>;
  issuesRefreshKey: number;
  onClose: () => void;
  onStartEdit: () => void;
  onEditDraftChange: (draft: PilotBatchDraft) => void;
  onUpdate: () => void;
  onCancelEdit: () => void;
  onVoidSaved: (saved: PilotBatchRecord) => void;
  onShortageLockVersionChange: (lockVersion: number) => void;
  onRunsSaved: (totals: { built_qty: number; passed_qty: number; first_pass_yield: number; run_count: number; remaining_qty: number; lock_version: number }) => void;
  onRefreshRuns: () => Promise<void>;
  onIssueCreated: () => void;
}

export function PilotBatchDetailDrawer({
  selected,
  access,
  canWrite,
  edit,
  busy,
  projects,
  hasUpdateHandler,
  runApi,
  issuesRefreshKey,
  onClose,
  onStartEdit,
  onEditDraftChange,
  onUpdate,
  onCancelEdit,
  onVoidSaved,
  onShortageLockVersionChange,
  onRunsSaved,
  onRefreshRuns,
  onIssueCreated,
}: PilotBatchDetailDrawerProps) {
  return (
    <DetailDrawer
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      recordKey={`batch_code-${selected.id}${edit ? `-edit-${edit.session}` : ''}`}
      title={selected.batch_code}
      description={`试制批次 · ${PILOT_PHASE_LABELS[selected.phase]} · ${PILOT_BATCH_STATUS_LABELS[selected.status]}`}
      size="sm"
      nonModal
      headerExtra={
        <>
          {access?.void_batch && !selected.voided_at && !edit && (
            <PilotBatchVoidDialog
              key={selected.id + '-' + selected.lock_version}
              batch={selected}
              api={runApi}
              onSaved={onVoidSaved}
              onRefresh={onRefreshRuns}
            />
          )}
          {canWrite && hasUpdateHandler && !edit && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="cs-sheet-ghost-action"
              onClick={onStartEdit}
            >
              <Pencil size={14} aria-hidden="true" />
              <span>编辑</span>
            </Button>
          )}
        </>
      }
      footer={<span className="cs-node-meta">试制责任角色 · {selected.owner_name}</span>}
    >
      {selected.voided_at && (
        <div role="status" style={{ padding: 10, background: SURFACE_MUTED, overflowWrap: 'anywhere' }}>
          <strong>已作废</strong> · {selected.void_reason}
        </div>
      )}
      {access && canWrite && edit ? (
        <PilotBatchForm
          access={access}
          testId="pilot-batch-edit-form"
          autoFocus
          aggregated={edit.record.run_count > 0}
          draft={edit.draft}
          projects={projects}
          currentProjectName={edit.record.project_name}
          error={edit.error}
          busy={busy}
          onChange={onEditDraftChange}
          onSubmit={onUpdate}
          onCancel={onCancelEdit}
        />
      ) : (
        <dl style={{ margin: 0, overflowWrap: 'anywhere' }}>
          {[
            ['产品 SAP 料号', selected.product_sap_code],
            ['关联研发项目', selected.project_name || (selected.project_id ? `#${selected.project_id}` : null)],
            ['计划 / 实制 / 通过', `${selected.planned_qty} / ${selected.built_qty} / ${selected.passed_qty}`],
            ['一次直通率', `${selected.first_pass_yield.toFixed(1)}%`],
            ['硬件版本', selected.hw_rev],
            ['固件版本', selected.fw_version],
            ['镜像版本', selected.image_version],
            ['结构版本', selected.mech_rev],
            ['生产订单编码', selected.production_order_code],
            ['试制总结', selected.summary_notes],
          ].map(([label, value]) =>
            value ? (
              <div key={label} className="cs-node-row">
                <dt className="cs-node-meta">{label}</dt>
                <dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
      )}
      {(!edit || selected.voided_at) && (
        <>
          {runApi.listPilotShortages &&
            runApi.upsertPilotShortage &&
            runApi.listPilotShortageSubstitutes &&
            runApi.applyPilotShortageSubstitute &&
            runApi.urgePilotShortage &&
            runApi.convertPilotShortageToIssue && (
              <PilotBatchShortagesSection
                key={`shortages-${selected.id}`}
                batch={selected}
                api={runApi as PilotShortageApi}
                access={access}
                onLockVersionChange={onShortageLockVersionChange}
                onRefresh={onRefreshRuns}
                onIssueCreated={onIssueCreated}
              />
            )}
          <PilotRuns
            key={`${selected.id}-${selected.lock_version}`}
            batch={selected}
            api={runApi}
            access={access}
            onSaved={onRunsSaved}
            onRefresh={onRefreshRuns}
          />
          <PilotBatchIssuesSection
            key={`${selected.id}-${issuesRefreshKey}`}
            batchId={selected.id}
            api={runApi}
            canCreate={!selected.voided_at && !!access?.manage_issues}
          />
        </>
      )}
    </DetailDrawer>
  );
}

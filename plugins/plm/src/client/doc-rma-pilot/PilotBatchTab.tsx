import {
  CollectionView,
  DetailDrawer,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import type { PilotFieldPermissions } from '../../shared/doc-rma-pilot/field-policy';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import type { DocRmaPilotApiClient } from './docRmaPilotApi';
import { PilotBatchIssuesSection } from './PilotBatchIssuesSection';
import { PilotBatchShortagesSection, type PilotShortageApi } from './PilotBatchShortagesSection';
import { PilotBatchVoidDialog } from './PilotBatchVoidDialog';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { errorText } from '../api/feedback';
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PilotRuns, type PilotRunApi } from './PilotRuns';
import { Pencil, Plus, TrendingUp } from 'lucide-react';
import {
  PILOT_BATCH_STATUS_LABELS,
  PILOT_PHASE_LABELS,
  PILOT_BATCH_FIELDS,
  type PilotBatchRecord,
  type PilotBatchStatus,
  type PilotBatchSummary,
  type PilotBatchUpsertInput,
  type PilotPhase,
  type PilotProjectOption,
  type PilotYieldTrendResponse,
} from '../../shared/doc-rma-pilot/index';
import {
  BORDER_SUBTLE,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './docRmaPilotStyles';
import {
  buildPilotBatchColumns,
  buildPilotBatchFilterValues,
  PILOT_FILTERS,
  type PilotShortageStatus,
} from './pilotBatchGridColumns';
import {
  NEW_PILOT_BATCH_DRAFT,
  parsePilotBatchDraft,
  PilotBatchForm,
  toPilotBatchDraft,
  type PilotBatchDraft,
} from './PilotBatchForm';

export interface PilotBatchTabProps {
  rows: PilotBatchRecord[];
  projects?: PilotProjectOption[];
  summary: PilotBatchSummary;
  trend: PilotYieldTrendResponse | null;
  loading: boolean;
  busy: boolean;
  searchQ: string;
  phaseFilter: PilotPhase | 'ALL';
  statusFilter: PilotBatchStatus | 'ALL';
  shortageStatusFilter?: PilotShortageStatus | 'ALL';
  onSearchChange: (val: string) => void;
  onPhaseChange: (val: PilotPhase | 'ALL') => void;
  onStatusChange: (val: PilotBatchStatus | 'ALL') => void;
  onShortageStatusChange?: (val: PilotShortageStatus | 'ALL') => void;
  /** Both save callbacks reject on failure, so the form keeps its input. */
  onCreateBatch: (input: PilotBatchUpsertInput) => Promise<unknown>;
  runApi: PilotRunApi &
    Partial<PilotShortageApi> &
    Pick<DocRmaPilotApiClient, 'getPilotFieldPolicy' | 'voidPilotBatch' | 'listPilotIssues' | 'createPilotIssue'>;
  includeVoided: boolean;
  voidedCount: number;
  onIncludeVoided: (value: boolean) => void;
  onRefreshRuns: () => Promise<void>;
  onUpdateBatch?: (input: PilotBatchUpsertInput) => Promise<PilotBatchRecord>;
}

interface PilotBatchEdit {
  session: number;
  /** Version the edit started from. Its lock version detects concurrent changes. */
  record: PilotBatchRecord;
  draft: PilotBatchDraft;
  error: string | null;
}

const LIST_ONLY_MODES = ['list'] as const;
const getPilotRowId = (row: PilotBatchRecord) => String(row.id);

const KPI_ITEM_STYLE: React.CSSProperties = {
  backgroundColor: SURFACE_BASE,
  border: BORDER_SUBTLE,
  borderRadius: 8,
  padding: 12,
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};

export function PilotBatchTab({
  rows,
  projects,
  summary,
  trend,
  loading,
  busy,
  searchQ,
  phaseFilter,
  statusFilter,
  shortageStatusFilter,
  onSearchChange,
  onPhaseChange,
  onStatusChange,
  onShortageStatusChange,
  onCreateBatch,
  onUpdateBatch,
  runApi, includeVoided, voidedCount, onIncludeVoided,
  onRefreshRuns,
}: PilotBatchTabProps) {
  const { userId, roles } = useWorkbenchCapabilities();
  const roleKey = [...roles].sort().join(',');
  const [access, setAccess] = useState<PilotFieldPermissions | null>(null);
  const [policyError, setPolicyError] = useState('');
  React.useEffect(() => {
    let active = true;
    setAccess(null);
    setPolicyError('');
    runApi.getPilotFieldPolicy().then(
      result => { if (active) setAccess(result.effective); },
      err => { if (active) setPolicyError(errorText(err, '加载字段权限失败，当前仅可查看')); },
    );
    return () => { active = false; };
  }, [runApi, userId, roleKey]);
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);
  const [opened, setOpened] = useState<PilotBatchRecord | null>(null);
  const [issuesRefreshKey, setIssuesRefreshKey] = useState(0);
  const [localShortageFilter, setLocalShortageFilter] = useState<PilotShortageStatus | 'ALL'>('ALL');
  const activeShortageFilter = shortageStatusFilter ?? localShortageFilter;
  const setShortageFilter = useCallback(
    (val: PilotShortageStatus | 'ALL') => {
      if (onShortageStatusChange) onShortageStatusChange(val);
      else setLocalShortageFilter(val);
    },
    [onShortageStatusChange],
  );
  const filteredRows = useMemo(() => {
    if (activeShortageFilter === 'ALL') return rows;
    return rows.filter((row) => (row.shortage_status ?? 'kitted') === activeShortageFilter);
  }, [rows, activeShortageFilter]);
  const showBaseline = useMemo(
    () =>
      rows.some(
        (item) =>
          item.hw_rev?.trim() ||
          item.fw_version?.trim() ||
          item.image_version?.trim() ||
          item.mech_rev?.trim() ||
          item.production_order_code?.trim(),
      ),
    [rows],
  );
  const [showCreate, setShowCreate] = useState(false);
  const [createDraft, setCreateDraft] = useState(NEW_PILOT_BATCH_DRAFT);
  const [createError, setCreateError] = useState<string | null>(null);
  const [edit, setEdit] = useState<PilotBatchEdit | null>(null);
  const editSession = useRef(0);

  // A saved record can leave the filtered list. Keep the drawer on its newest known version.
  const live = rows.find((item) => item.id === opened?.id);
  const selected = live && opened && live.lock_version >= opened.lock_version ? live : opened;

  const canWrite = access && !selected?.voided_at && Object.values(PILOT_BATCH_FIELDS).some(field => access[field]);

  const openRow = useCallback(
    (row: PilotBatchRecord) => {
      if (edit) {
        if (edit.record.id === row.id) return;
        const dirty = JSON.stringify(edit.draft) !== JSON.stringify(toPilotBatchDraft(edit.record));
        if (dirty) {
          setEdit({ ...edit, error: '当前批次有未保存的修改，请先保存或取消' });
          return;
        }
      }
      setEdit(null);
      setOpened(row);
    },
    [edit],
  );

  const openRowRef = useRef(openRow);
  openRowRef.current = openRow;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const handleActiveIdChange = useCallback((id: string | null) => {
    if (!id) {
      setEdit(null);
      setOpened(null);
      return;
    }
    const found = rowsRef.current.find((item) => String(item.id) === id);
    if (found) openRowRef.current(found);
  }, []);

  const handleCreate = async () => {
    if (!access?.create_and_base) return;
    const parsed = parsePilotBatchDraft(createDraft);
    setCreateError(parsed.error);
    if (!parsed.input) return;
    try {
      await onCreateBatch(parsed.input);
      setShowCreate(false);
      setCreateDraft((draft) => ({ ...draft, batchCode: '', passedQty: '', notes: '' }));
    } catch (err) {
      setCreateError(errorText(err, '保存试制批次失败'));
    }
  };

  const handleUpdate = async () => {
    if (!canWrite || !edit || !onUpdateBatch) return;
    const { record, session } = edit;
    // Ignore results that arrive after the user has moved on to another edit.
    const patchEdit = (next: (current: PilotBatchEdit) => PilotBatchEdit | null) =>
      setEdit((current) => (current?.session === session ? next(current) : current));
    const parsed = parsePilotBatchDraft(edit.draft);
    patchEdit((current) => ({ ...current, error: parsed.error }));
    if (!parsed.input) return;
    try {
      if (record.run_count > 0) {
        delete parsed.input.built_qty;
        delete parsed.input.passed_qty;
      }
      const saved = await onUpdateBatch({
        ...parsed.input,
        id: record.id,
        expected_lock_version: record.lock_version,
      });
      setOpened((current) => (current?.id === saved.id ? saved : current));
      patchEdit(() => null);
    } catch (err) {
      patchEdit((current) => ({ ...current, error: errorText(err, '保存试制批次失败') }));
    }
  };

  const filterValues = useMemo(
    () => buildPilotBatchFilterValues(phaseFilter, statusFilter, activeShortageFilter),
    [phaseFilter, statusFilter, activeShortageFilter],
  );

  const handleFilterValuesChange = useCallback(
    (next: CollectionFilterValues) => {
      const nextPhase = (next.phase?.[0] as PilotPhase | undefined) ?? 'ALL';
      const nextStatus = (next.status?.[0] as PilotBatchStatus | undefined) ?? 'ALL';
      const nextShortage = (next.shortage_status?.[0] as PilotShortageStatus | undefined) ?? 'ALL';
      if (nextPhase !== phaseFilter) onPhaseChange(nextPhase);
      if (nextStatus !== statusFilter) onStatusChange(nextStatus);
      if (nextShortage !== activeShortageFilter) setShortageFilter(nextShortage);
    },
    [phaseFilter, statusFilter, activeShortageFilter, onPhaseChange, onStatusChange, setShortageFilter],
  );

  const handleClearAllFilters = useCallback(() => {
    onSearchChange('');
    onPhaseChange('ALL');
    onStatusChange('ALL');
    setShortageFilter('ALL');
  }, [onSearchChange, onPhaseChange, onStatusChange, setShortageFilter]);

  const columns = useMemo(() => buildPilotBatchColumns(showBaseline), [showBaseline]);

  const visibleColumns = useMemo(() => columns.map((c) => c.key), [columns]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10 }}>
        <div style={KPI_ITEM_STYLE}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>累计计划 / 实制</span>
          <strong style={{ fontSize: 19, color: TEXT_PRIMARY }}>
            {summary.totalBuilt} / {summary.totalPlanned}
          </strong>
        </div>
        <div style={KPI_ITEM_STYLE}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>累计一次通过</span>
          <strong style={{ fontSize: 19, color: TEXT_PRIMARY }}>{summary.totalPassed}</strong>
        </div>
        <div style={KPI_ITEM_STYLE}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>加权一次直通率 (FPY)</span>
          <strong
            data-testid="pilot-avg-fpy"
            style={{
              fontSize: 19,
              color:
                summary.avgFirstPassYield >= 95
                  ? 'var(--cs-success-fg)'
                  : summary.avgFirstPassYield >= 85
                    ? 'var(--cs-warning-fg)'
                    : TEXT_PRIMARY,
            }}
          >
            {summary.avgFirstPassYield.toFixed(1)}%
          </strong>
        </div>
        <div style={KPI_ITEM_STYLE}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>通过 / 挂起批次</span>
          <strong style={{ fontSize: 19, color: TEXT_PRIMARY }}>
            {summary.passedBatchCount} /{' '}
            <span style={{ color: summary.holdBatchCount > 0 ? 'var(--cs-danger-fg)' : TEXT_MUTED }}>
              {summary.holdBatchCount}
            </span>
          </strong>
        </div>
        <div style={KPI_ITEM_STYLE}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>缺料阻塞批次</span>
          <strong
            data-testid="pilot-blocking-shortage-count"
            style={{
              fontSize: 19,
              fontVariantNumeric: 'tabular-nums',
              color: (summary.blockingShortageBatchCount ?? 0) > 0 ? 'var(--destructive)' : TEXT_MUTED,
            }}
          >
            {summary.blockingShortageBatchCount ?? 0}
          </strong>
        </div>
      </div>

      {trend && trend.points.length > 0 && (
        <div
          data-testid="pilot-yield-trend-card"
          style={{
            backgroundColor: SURFACE_BASE,
            border: BORDER_SUBTLE,
            borderRadius: 8,
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <TrendingUp size={15} />
              EVT → DVT → PVT → MP 试制良率爬坡趋势
            </div>
            {trend.deltaFromFirst !== null && (
              <span style={{ fontSize: 12, color: trend.deltaFromFirst >= 0 ? 'var(--cs-success-fg)' : 'var(--cs-danger-fg)' }}>
                较首批次变化：{trend.deltaFromFirst >= 0 ? '+' : ''}
                {trend.deltaFromFirst.toFixed(1)}%
              </span>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
            {trend.byPhase.map((item) => (
              <div
                key={item.phase}
                style={{
                  border: BORDER_SUBTLE,
                  borderRadius: 8,
                  padding: 10,
                  backgroundColor: SURFACE_MUTED,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <strong>{item.phase}</strong>
                  <span style={{ color: TEXT_SECONDARY }}>{item.batchCount} 批</span>
                </div>
                <div style={{ height: 6, borderRadius: 99, backgroundColor: 'var(--border)', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.min(100, Math.max(0, item.weightedYield))}%`,
                      height: '100%',
                      backgroundColor: item.weightedYield >= 95 ? 'var(--cs-success-fg)' : 'var(--primary)',
                    }}
                  />
                </div>
                <div style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                  良率 <strong>{item.weightedYield.toFixed(1)}%</strong>（{item.totalPassed}/{item.totalBuilt}）
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {policyError && <div role="alert">{policyError}</div>}
      {access?.create_and_base && showCreate && (
        <PilotBatchForm
          access={access}
          testId="pilot-batch-create-form"
          draft={createDraft}
          projects={projects}
          error={createError}
          busy={busy}
          onChange={setCreateDraft}
          onSubmit={() => void handleCreate()}
          onCancel={() => setShowCreate(false)}
        />
      )}

      <CollectionView<PilotBatchRecord>
        label="试制批次"
        manual
        items={filteredRows}
        getItemId={getPilotRowId}
        totalCount={filteredRows.length}
        columns={columns}
        visibleColumns={visibleColumns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        exportable
        searchable
        search={searchQ}
        onSearchChange={onSearchChange}
        searchPlaceholder="搜索批次号、SAP 料号、生产订单编码、软硬件版本..."
        filters={PILOT_FILTERS}
        filterValues={filterValues}
        onFilterValuesChange={handleFilterValuesChange}
        onClearAllFilters={handleClearAllFilters}
        actions={
          <>
            <Button type="button" size="sm" variant="ghost" aria-pressed={includeVoided}
              onClick={() => onIncludeVoided(!includeVoided)}>
              {includeVoided ? '隐藏已作废' : '显示已作废'}（{voidedCount}）
            </Button>
            {access?.create_and_base && (
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={() => {
                  setShowCreate((prev) => !prev);
                  setCreateError(null);
                }}
              >
                <Plus size={13} />
                {showCreate ? '收起新建' : '新建试制批次'}
              </Button>
            )}
          </>
        }
        loading={loading}
        loadingMessage="正在加载样机试制批次台账..."
        emptyTitle="暂无样机试制批次记录"
        emptyDescription={access?.create_and_base ? '可点击上方「新建试制批次」登记 EVT/DVT/PVT 试制数据。' : undefined}
        activeId={selected ? String(selected.id) : null}
        onActiveIdChange={handleActiveIdChange}
      />

      {selected && (
        <DetailDrawer
          open
          onOpenChange={(next) => {
            if (!next) {
              setEdit(null);
              setOpened(null);
            }
          }}
          recordKey={`batch_code-${selected.id}${edit ? `-edit-${edit.session}` : ''}`}
          title={selected.batch_code}
          description={`试制批次 · ${PILOT_PHASE_LABELS[selected.phase]} · ${PILOT_BATCH_STATUS_LABELS[selected.status]}`}
          size="sm"
          nonModal
          headerExtra={
            <>
              {access?.void_batch && !selected.voided_at && !edit && (
                <PilotBatchVoidDialog key={selected.id + '-' + selected.lock_version} batch={selected} api={runApi}
                  onSaved={saved => setOpened(current => current?.id === saved.id ? { ...saved, project_name: selected.project_name } : current)}
                  onRefresh={onRefreshRuns} />
              )}
              {canWrite && onUpdateBatch && !edit && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="cs-sheet-ghost-action"
                  onClick={() =>
                    setEdit({
                      session: ++editSession.current,
                      record: selected,
                      draft: toPilotBatchDraft(selected),
                      error: null,
                    })
                  }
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
              onChange={(draft) => setEdit((current) => current && { ...current, draft })}
              onSubmit={() => void handleUpdate()}
              onCancel={() => setEdit(null)}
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
                    onLockVersionChange={(lockVersion) =>
                      setOpened((current) =>
                        current?.id === selected.id && current.lock_version < lockVersion
                          ? { ...selected, lock_version: lockVersion }
                          : current,
                      )
                    }
                    onRefresh={onRefreshRuns}
                    onIssueCreated={() => setIssuesRefreshKey((n) => n + 1)}
                  />
                )}
              <PilotRuns
                key={`${selected.id}-${selected.lock_version}`}
                batch={selected}
                api={runApi}
                access={access}
                onSaved={(totals) => setOpened((current) =>
                  current?.id === selected.id && current.lock_version < totals.lock_version
                    ? { ...selected, ...totals } : current)}
                onRefresh={onRefreshRuns}
              />
              <PilotBatchIssuesSection key={`${selected.id}-${issuesRefreshKey}`} batchId={selected.id} api={runApi}
                canCreate={!selected.voided_at && !!access?.manage_issues} />
            </>
          )}
        </DetailDrawer>
      )}
    </div>
  );
}

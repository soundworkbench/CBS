import {
  CollectionView,
  DetailDrawer,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { errorText } from '../api/feedback';
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Plus, TrendingUp } from 'lucide-react';
import {
  DOC_RMA_PILOT_WRITE_ROLES,
  PILOT_BATCH_STATUSES,
  PILOT_BATCH_STATUS_LABELS,
  PILOT_PHASE_LABELS,
  PILOT_PHASES,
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
  PILOT_STATUS_DOT_COLOR,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './docRmaPilotStyles';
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
  onSearchChange: (val: string) => void;
  onPhaseChange: (val: PilotPhase | 'ALL') => void;
  onStatusChange: (val: PilotBatchStatus | 'ALL') => void;
  /** Both save callbacks reject on failure, so the form keeps its input. */
  onCreateBatch: (input: PilotBatchUpsertInput) => Promise<unknown>;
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

const PILOT_FILTERS: readonly CollectionFilterDef<PilotBatchRecord>[] = [
  {
    key: 'phase',
    label: '试制阶段',
    pinned: true,
    options: PILOT_PHASES.map((p) => ({ value: p, label: PILOT_PHASE_LABELS[p] })),
  },
  {
    key: 'status',
    label: '试制状态',
    pinned: true,
    options: PILOT_BATCH_STATUSES.map((s) => ({ value: s, label: PILOT_BATCH_STATUS_LABELS[s] })),
  },
];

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
  onSearchChange,
  onPhaseChange,
  onStatusChange,
  onCreateBatch,
  onUpdateBatch,
}: PilotBatchTabProps) {
  const canWrite = useWorkbenchRoleAccess(DOC_RMA_PILOT_WRITE_ROLES);
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);
  const [opened, setOpened] = useState<PilotBatchRecord | null>(null);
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
    if (!canWrite) return;
    const parsed = parsePilotBatchDraft(createDraft);
    setCreateError(parsed.error);
    if (!parsed.input) return;
    try {
      await onCreateBatch(parsed.input);
      setShowCreate(false);
      setCreateDraft((draft) => ({ ...draft, batchCode: '', notes: '' }));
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

  const filterValues = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (phaseFilter !== 'ALL') next.phase = [phaseFilter];
    if (statusFilter !== 'ALL') next.status = [statusFilter];
    return next;
  }, [phaseFilter, statusFilter]);

  const handleFilterValuesChange = useCallback(
    (next: CollectionFilterValues) => {
      const nextPhase = (next.phase?.[0] as PilotPhase | undefined) ?? 'ALL';
      const nextStatus = (next.status?.[0] as PilotBatchStatus | undefined) ?? 'ALL';
      if (nextPhase !== phaseFilter) onPhaseChange(nextPhase);
      if (nextStatus !== statusFilter) onStatusChange(nextStatus);
    },
    [phaseFilter, statusFilter, onPhaseChange, onStatusChange],
  );

  const handleClearAllFilters = useCallback(() => {
    onSearchChange('');
    onPhaseChange('ALL');
    onStatusChange('ALL');
  }, [onSearchChange, onPhaseChange, onStatusChange]);

  const columns = useMemo<readonly CollectionColumnOption<PilotBatchRecord>[]>(() => {
    const cols: CollectionColumnOption<PilotBatchRecord>[] = [
      {
        key: 'batch_code',
        label: '批次号 / 阶段',
        primary: true,
        pinned: 'left',
        width: 176,
        minWidth: 148,
        filter: true,
        filterValueGetter: (row) => `${row.batch_code} ${PILOT_PHASE_LABELS[row.phase]}`,
        render: (row) => (
          <div style={{ lineHeight: 1.35, textAlign: 'left' }}>
            <span
              style={{
                color: TEXT_PRIMARY,
                fontFamily: 'ui-monospace, monospace',
                fontWeight: 600,
              }}
            >
              {row.batch_code}
            </span>
            <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>{PILOT_PHASE_LABELS[row.phase]}</div>
          </div>
        ),
      },
      {
        key: 'product_sap_code',
        label: '产品 SAP 料号',
        width: 184,
        minWidth: 150,
        filter: true,
        filterValueGetter: (row) => `${row.product_sap_code} ${row.project_name || ''}`,
        render: (row) => (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ fontFamily: 'ui-monospace, monospace' }}>{row.product_sap_code}</div>
            {(row.project_name || row.project_id) && (
              <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
                {row.project_name || `#${row.project_id}`}
              </div>
            )}
          </div>
        ),
      },
      {
        key: 'qty',
        label: '计划 / 实制 / 通过',
        width: 144,
        minWidth: 124,
        render: (row) => (
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {row.planned_qty} / {row.built_qty} / <strong>{row.passed_qty}</strong>
          </span>
        ),
      },
      {
        key: 'first_pass_yield',
        label: '一次直通率',
        width: 112,
        minWidth: 96,
        filter: true,
        filterValueGetter: (row) => row.first_pass_yield,
        render: (row) => (
          <strong
            style={{
              fontVariantNumeric: 'tabular-nums',
              color:
                row.first_pass_yield >= 95
                  ? 'var(--cs-success-fg)'
                  : row.first_pass_yield >= 85
                    ? 'var(--cs-warning-fg)'
                    : 'var(--cs-danger-fg)',
            }}
          >
            {row.first_pass_yield.toFixed(1)}%
          </strong>
        ),
      },
    ];

    if (showBaseline) {
      cols.push({
        key: 'baseline',
        label: '软硬件基线',
        minWidth: 180,
        filter: true,
        filterValueGetter: (row) =>
          [row.hw_rev, row.fw_version, row.image_version, row.mech_rev, row.production_order_code]
            .filter(Boolean)
            .join(' '),
        render: (row) => (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ fontSize: 12 }}>HW: {row.hw_rev || '—'}</div>
            <div style={{ fontSize: 12, color: TEXT_MUTED }}>FW: {row.fw_version || '—'}</div>
            {row.image_version && <div style={{ fontSize: 12, color: TEXT_MUTED }}>镜像: {row.image_version}</div>}
            {row.mech_rev && <div style={{ fontSize: 12, color: TEXT_MUTED }}>结构: {row.mech_rev}</div>}
            {row.production_order_code && (
              <div style={{ fontSize: 12, color: TEXT_MUTED, fontFamily: 'ui-monospace, monospace' }}>
                工单: {row.production_order_code}
              </div>
            )}
          </div>
        ),
      });
    }

    cols.push({
      key: 'status',
      label: '状态 / 责任角色',
      width: 156,
      minWidth: 132,
      filter: true,
      filterValueGetter: (row) => `${PILOT_BATCH_STATUS_LABELS[row.status]} ${row.owner_name}`,
      render: (row) => (
        <div style={{ lineHeight: 1.35 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <StatusDot color={PILOT_STATUS_DOT_COLOR[row.status]} />
            <span>{PILOT_BATCH_STATUS_LABELS[row.status]}</span>
          </div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>{row.owner_name}</div>
        </div>
      ),
    });

    return cols;
  }, [showBaseline]);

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

      {canWrite && showCreate && (
        <PilotBatchForm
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
        items={rows}
        getItemId={getPilotRowId}
        totalCount={rows.length}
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
          canWrite ? (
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
          ) : undefined
        }
        loading={loading}
        loadingMessage="正在加载样机试制批次台账..."
        emptyTitle="暂无样机试制批次记录"
        emptyDescription={canWrite ? '可点击上方「新建试制批次」登记 EVT/DVT/PVT 试制数据。' : undefined}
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
            canWrite && onUpdateBatch && !edit ? (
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
            ) : undefined
          }
          footer={<span className="cs-node-meta">试制责任角色 · {selected.owner_name}</span>}
        >
          {canWrite && edit ? (
            <PilotBatchForm
              testId="pilot-batch-edit-form"
              autoFocus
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
        </DetailDrawer>
      )}
    </div>
  );
}

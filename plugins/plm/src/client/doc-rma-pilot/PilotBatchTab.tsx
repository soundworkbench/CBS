import { DetailDrawer, WorkbenchFacetFilterBar } from '@soundworkbench/workbench-kit';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { Table } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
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
  BTN_PRIMARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  PILOT_STATUS_DOT_COLOR,
  StatusDot,
  SURFACE_MUTED,
  TD_STYLE,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TH_STYLE,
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
  React.useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);
  const [opened, setOpened] = useState<PilotBatchRecord | null>(null);
  const showBaseline = rows.some(
    item =>
      item.hw_rev?.trim() ||
      item.fw_version?.trim() ||
      item.image_version?.trim() ||
      item.mech_rev?.trim() ||
      item.production_order_code?.trim(),
  );
  const [showCreate, setShowCreate] = useState(false);
  const [createDraft, setCreateDraft] = useState(NEW_PILOT_BATCH_DRAFT);
  const [createError, setCreateError] = useState<string | null>(null);
  const [edit, setEdit] = useState<PilotBatchEdit | null>(null);
  const editSession = React.useRef(0);

  // A saved record can leave the filtered list. Keep the drawer on its newest known version.
  const live = rows.find(item => item.id === opened?.id);
  const selected = live && opened && live.lock_version >= opened.lock_version ? live : opened;

  const openRow = (row: PilotBatchRecord) => {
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
  };

  const handleCreate = async () => {
    if (!canWrite) return;
    const parsed = parsePilotBatchDraft(createDraft);
    setCreateError(parsed.error);
    if (!parsed.input) return;
    try {
      await onCreateBatch(parsed.input);
      setShowCreate(false);
      setCreateDraft(draft => ({ ...draft, batchCode: '', notes: '' }));
    } catch (err) {
      setCreateError(errorText(err, '保存试制批次失败'));
    }
  };

  const handleUpdate = async () => {
    if (!canWrite || !edit || !onUpdateBatch) return;
    const { record, session } = edit;
    // Ignore results that arrive after the user has moved on to another edit.
    const patchEdit = (next: (current: PilotBatchEdit) => PilotBatchEdit | null) =>
      setEdit(current => (current?.session === session ? next(current) : current));
    const parsed = parsePilotBatchDraft(edit.draft);
    patchEdit(current => ({ ...current, error: parsed.error }));
    if (!parsed.input) return;
    try {
      const saved = await onUpdateBatch({
        ...parsed.input,
        id: record.id,
        expected_lock_version: record.lock_version,
      });
      setOpened(current => (current?.id === saved.id ? saved : current));
      patchEdit(() => null);
    } catch (err) {
      patchEdit(current => ({ ...current, error: errorText(err, '保存试制批次失败') }));
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10 }}>
        <div style={{ ...CARD_STYLE, gap: 4, padding: 12 }}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>累计计划 / 实制</span>
          <strong style={{ fontSize: 19, color: TEXT_PRIMARY }}>
            {summary.totalBuilt} / {summary.totalPlanned}
          </strong>
        </div>
        <div style={{ ...CARD_STYLE, gap: 4, padding: 12 }}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>累计一次通过</span>
          <strong style={{ fontSize: 19, color: TEXT_PRIMARY }}>{summary.totalPassed}</strong>
        </div>
        <div style={{ ...CARD_STYLE, gap: 4, padding: 12 }}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>加权一次直通率 (FPY)</span>
          <strong
            data-testid="pilot-avg-fpy"
            style={{
              fontSize: 19,
              color: summary.avgFirstPassYield >= 95 ? 'var(--cs-success-fg)' : summary.avgFirstPassYield >= 85 ? 'var(--cs-warning-fg)' : TEXT_PRIMARY,
            }}
          >
            {summary.avgFirstPassYield.toFixed(1)}%
          </strong>
        </div>
        <div style={{ ...CARD_STYLE, gap: 4, padding: 12 }}>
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
        <div data-testid="pilot-yield-trend-card" style={CARD_STYLE}>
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

      <div style={CARD_STYLE}>
        <WorkbenchFacetFilterBar
          aria-label="试制批次筛选"
          search={{
            'aria-label': '搜索试制批次',
            placeholder: '搜索批次号、SAP 料号、生产订单编码、软硬件版本...',
            value: searchQ,
            onChange: (e) => onSearchChange(e.target.value),
            style: { ...INPUT_STYLE, maxWidth: 310 },
          }}
          actions={canWrite ? (
            <button
              type="button"
              style={BTN_PRIMARY_STYLE}
              onClick={() => {
                setShowCreate((prev) => !prev);
                setCreateError(null);
              }}
            >
              <Plus size={13} />
              {showCreate ? '收起新建' : '新建试制批次'}
            </button>
          ) : undefined}
        >
          <RdSelect
            aria-label="试制阶段筛选"
            value={phaseFilter}
            onValueChange={(nextValue) => onPhaseChange(nextValue as PilotPhase | 'ALL')}
            style={{ ...INPUT_STYLE, width: 'auto', minWidth: 130 }}
            options={[
              { value: 'ALL', label: '全部阶段' },
              ...PILOT_PHASES.map((p) => ({ value: p, label: PILOT_PHASE_LABELS[p] })),
            ]}
          />
          <RdSelect
            aria-label="试制状态筛选"
            value={statusFilter}
            onValueChange={(nextValue) => onStatusChange(nextValue as PilotBatchStatus | 'ALL')}
            style={{ ...INPUT_STYLE, width: 'auto', minWidth: 130 }}
            options={[
              { value: 'ALL', label: '全部状态' },
              ...PILOT_BATCH_STATUSES.map((s) => ({ value: s, label: PILOT_BATCH_STATUS_LABELS[s] })),
            ]}
          />
        </WorkbenchFacetFilterBar>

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

        <Table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ backgroundColor: SURFACE_MUTED }}>
              <th style={TH_STYLE}>批次号 / 阶段</th>
              <th style={TH_STYLE}>产品 SAP 料号</th>
              <th style={TH_STYLE}>计划 / 实制 / 通过</th>
              <th style={TH_STYLE}>一次直通率</th>
              {showBaseline && <th style={TH_STYLE}>软硬件基线</th>}
              <th style={TH_STYLE}>状态 / 责任角色</th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              <tr>
                <td colSpan={showBaseline ? 6 : 5} style={{ ...TD_STYLE, textAlign: 'center', color: TEXT_MUTED }}>
                  正在加载样机试制批次台账...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={showBaseline ? 6 : 5} style={{ ...TD_STYLE, textAlign: 'center', color: TEXT_MUTED }}>
                  暂无样机试制批次记录。{canWrite && '可点击上方「新建试制批次」登记 EVT/DVT/PVT 试制数据。'}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} style={{ cursor: 'pointer' }} onClick={() => openRow(row)}>
                  <td style={TD_STYLE}>
                    <button type="button" aria-haspopup="dialog"
                      style={{ background: 'none', border: 0, padding: 0, color: TEXT_PRIMARY, cursor: 'pointer',
                        fontFamily: 'ui-monospace, monospace', fontWeight: 600, textAlign: 'left' }}>
                      {row.batch_code}
                    </button>
                    <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                      {PILOT_PHASE_LABELS[row.phase]}
                    </div>
                  </td>
                  <td style={TD_STYLE}>
                    <div style={{ fontFamily: 'ui-monospace, monospace' }}>{row.product_sap_code}</div>
                    {(row.project_name || row.project_id) && (
                      <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
                        {row.project_name || `#${row.project_id}`}
                      </div>
                    )}
                  </td>
                  <td style={TD_STYLE}>
                    {row.planned_qty} / {row.built_qty} / <strong>{row.passed_qty}</strong>
                  </td>
                  <td style={TD_STYLE}>
                    <strong
                      style={{
                        color: row.first_pass_yield >= 95 ? 'var(--cs-success-fg)' : row.first_pass_yield >= 85 ? 'var(--cs-warning-fg)' : 'var(--cs-danger-fg)',
                      }}
                    >
                      {row.first_pass_yield.toFixed(1)}%
                    </strong>
                  </td>
                  {showBaseline && (
                    <td style={TD_STYLE}>
                      <div style={{ fontSize: 12 }}>HW: {row.hw_rev || '—'}</div>
                      <div style={{ fontSize: 12, color: TEXT_MUTED }}>FW: {row.fw_version || '—'}</div>
                      {row.image_version && (
                        <div style={{ fontSize: 12, color: TEXT_MUTED }}>镜像: {row.image_version}</div>
                      )}
                      {row.mech_rev && (
                        <div style={{ fontSize: 12, color: TEXT_MUTED }}>结构: {row.mech_rev}</div>
                      )}
                      {row.production_order_code && (
                        <div style={{ fontSize: 12, color: TEXT_MUTED, fontFamily: 'ui-monospace, monospace' }}>
                          工单: {row.production_order_code}
                        </div>
                      )}
                    </td>
                  )}
                  <td style={TD_STYLE}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <StatusDot color={PILOT_STATUS_DOT_COLOR[row.status]} />
                      <span>{PILOT_BATCH_STATUS_LABELS[row.status]}</span>
                    </div>
                    <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>{row.owner_name}</div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </div>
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
          headerExtra={canWrite && onUpdateBatch && !edit ? (
            <button
              type="button"
              className="cs-sheet-ghost-action"
              onClick={() => setEdit({
                session: ++editSession.current, record: selected, draft: toPilotBatchDraft(selected), error: null,
              })}
            >
              <Pencil size={14} aria-hidden="true" />
              <span>编辑</span>
            </button>
          ) : undefined}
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
              ].map(([label, value]) => value ? (
                <div key={label} className="cs-node-row">
                  <dt className="cs-node-meta">{label}</dt>
                  <dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{value}</dd>
                </div>
              ) : null)}
            </dl>
          )}
        </DetailDrawer>
      )}
    </div>
  );
}

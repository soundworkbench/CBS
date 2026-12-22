import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { DetailSheet } from '../components/DetailSheet';
import { Table } from '@soundworkbench/workbench-kit/patterns';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import { Plus, TrendingUp } from 'lucide-react';
import {
  calculateFirstPassYield,
  DOC_RMA_PILOT_WRITE_ROLES,
  PILOT_BATCH_STATUSES,
  PILOT_BATCH_STATUS_LABELS,
  PILOT_PHASE_LABELS,
  PILOT_PHASES,
  validatePilotQuantities,
  type PilotBatchRecord,
  type PilotBatchStatus,
  type PilotBatchSummary,
  type PilotBatchUpsertInput,
  type PilotPhase,
  type PilotYieldTrendResponse,
} from '../../shared/doc-rma-pilot/index';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  PILOT_STATUS_DOT_COLOR,
  StatusDot,
  SURFACE_MUTED,
  TD_STYLE,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TH_STYLE,
} from './docRmaPilotStyles';

export interface PilotBatchTabProps {
  rows: PilotBatchRecord[];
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
  onCreateBatch: (input: PilotBatchUpsertInput) => Promise<void>;
}

export function PilotBatchTab({
  rows,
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
}: PilotBatchTabProps) {
  const canWrite = useWorkbenchRoleAccess(DOC_RMA_PILOT_WRITE_ROLES);
  const [selectedId, setSelectedId] = React.useState<number | null>(null);
  const selected = rows.find(item => item.id === selectedId);
  const showBaseline = rows.some(item => item.hw_rev?.trim() || item.fw_version?.trim());
  const [showCreate, setShowCreate] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const [batchCode, setBatchCode] = useState('');
  const [productSap, setProductSap] = useState('');
  const [projectIdStr, setProjectIdStr] = useState('');
  const [phase, setPhase] = useState<PilotPhase>('EVT');
  const [plannedQty, setPlannedQty] = useState('20');
  const [builtQty, setBuiltQty] = useState('20');
  const [passedQty, setPassedQty] = useState('18');
  const [hwRev, setHwRev] = useState('V1.0');
  const [fwVersion, setFwVersion] = useState('v1.0.0');
  const [status, setStatus] = useState<PilotBatchStatus>('testing');
  const [ownerName, setOwnerName] = useState('试产负责人');
  const [notes, setNotes] = useState('');

  const parsedPlanned = Number.parseInt(plannedQty, 10);
  const parsedBuilt = Number.parseInt(builtQty, 10);
  const parsedPassed = Number.parseInt(passedQty, 10);
  const previewYield = calculateFirstPassYield(
    Number.isFinite(parsedPassed) ? parsedPassed : 0,
    Number.isFinite(parsedBuilt) ? parsedBuilt : 0,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    setLocalError(null);
    const qtyErr = validatePilotQuantities(parsedPlanned, parsedBuilt, parsedPassed);
    if (qtyErr) {
      setLocalError(qtyErr);
      return;
    }
    const parsedProj = projectIdStr.trim() ? Number.parseInt(projectIdStr.trim(), 10) : null;
    await onCreateBatch({
      batch_code: batchCode.trim().toUpperCase(),
      project_id: parsedProj && Number.isInteger(parsedProj) && parsedProj > 0 ? parsedProj : null,
      product_sap_code: productSap.trim(),
      phase,
      planned_qty: parsedPlanned,
      built_qty: parsedBuilt,
      passed_qty: parsedPassed,
      hw_rev: hwRev.trim(),
      fw_version: fwVersion.trim(),
      status,
      owner_name: ownerName.trim() || '试产负责人',
      summary_notes: notes.trim(),
    });
    setShowCreate(false);
    setBatchCode('');
    setNotes('');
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
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1 }}>
            <input
              aria-label="搜索试制批次"
              placeholder="搜索批次号、SAP 料号、硬件 Rev 或固件版本..."
              value={searchQ}
              onChange={(e) => onSearchChange(e.target.value)}
              style={{ ...INPUT_STYLE, maxWidth: 270 }}
            />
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
          </div>
          {canWrite && (
            <button
              type="button"
              style={BTN_PRIMARY_STYLE}
              onClick={() => {
                setShowCreate((prev) => !prev);
                setLocalError(null);
              }}
            >
              <Plus size={13} />
              {showCreate ? '收起新建' : '新建试制批次'}
            </button>
          )}
        </div>

        {canWrite && showCreate && (
          <form
            data-testid="pilot-batch-create-form"
            onSubmit={(e) => void handleSubmit(e)}
            style={{
              border: BORDER_SUBTLE,
              borderRadius: 8,
              backgroundColor: SURFACE_MUTED,
              padding: 12,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 10,
            }}
          >
            {localError && (
              <div
                data-testid="pilot-form-error"
                style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--cs-danger-fg)', fontWeight: 500 }}
              >
                {localError}
              </div>
            )}
            <div>
              <label style={LABEL_STYLE}>试制批次号 *</label>
              <input
                aria-label="试制批次号"
                required
                placeholder="例如 DVT-1500-2026-01"
                value={batchCode}
                onChange={(e) => setBatchCode(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>产品 SAP 料号 *</label>
              <input
                aria-label="试制产品 SAP 料号"
                required
                placeholder="例如 7019991500"
                value={productSap}
                onChange={(e) => setProductSap(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>关联项目 ID</label>
              <input
                aria-label="关联项目 ID"
                type="number"
                min={1}
                placeholder="可选"
                value={projectIdStr}
                onChange={(e) => setProjectIdStr(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>试制阶段 *</label>
              <RdSelect
                aria-label="试制阶段"
                value={phase}
                onValueChange={(nextValue) => setPhase(nextValue as PilotPhase)}
                style={INPUT_STYLE}
                options={PILOT_PHASES.map((p) => ({ value: p, label: PILOT_PHASE_LABELS[p] }))}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>计划试制数 *</label>
              <input
                aria-label="计划试制数"
                type="number"
                min={1}
                required
                value={plannedQty}
                onChange={(e) => setPlannedQty(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>实际试制数 *</label>
              <input
                aria-label="实际试制数"
                type="number"
                min={0}
                required
                value={builtQty}
                onChange={(e) => setBuiltQty(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>一次通过数 *</label>
              <input
                aria-label="一次通过数"
                type="number"
                min={0}
                required
                value={passedQty}
                onChange={(e) => setPassedQty(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>实时直通率预估</label>
              <div style={{ ...INPUT_STYLE, backgroundColor: 'var(--card)', fontWeight: 600 }}>
                {previewYield.toFixed(1)}%
              </div>
            </div>
            <div>
              <label style={LABEL_STYLE}>硬件版本 (Rev)</label>
              <input
                aria-label="硬件版本"
                value={hwRev}
                onChange={(e) => setHwRev(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>固件版本</label>
              <input
                aria-label="固件版本"
                value={fwVersion}
                onChange={(e) => setFwVersion(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>批次状态</label>
              <RdSelect
                aria-label="批次状态"
                value={status}
                onValueChange={(nextValue) => setStatus(nextValue as PilotBatchStatus)}
                style={INPUT_STYLE}
                options={PILOT_BATCH_STATUSES.map((s) => ({ value: s, label: PILOT_BATCH_STATUS_LABELS[s] }))}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>试制责任角色</label>
              <input
                aria-label="试制责任角色"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={LABEL_STYLE}>试制总结与良率异常备注</label>
              <Textarea
                aria-label="试制总结备注"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" style={BTN_SECONDARY_STYLE} onClick={() => setShowCreate(false)}>
                取消
              </button>
              <button type="submit" style={BTN_PRIMARY_STYLE} disabled={busy}>
                保存试制批次
              </button>
            </div>
          </form>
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
                <tr key={row.id} style={{ cursor: 'pointer' }} onClick={() => setSelectedId(row.id)}>
                  <td style={TD_STYLE}>
                    <button type="button" aria-haspopup="dialog"
                      style={{ background: 'none', border: 0, padding: 0, color: TEXT_PRIMARY, cursor: 'pointer',
                        fontFamily: 'ui-monospace, monospace', fontWeight: 600, textAlign: 'left' }}>
                      {row.batch_code}
                    </button>
                    <div style={{ fontSize: 11, color: TEXT_SECONDARY }}>
                      {PILOT_PHASE_LABELS[row.phase]}
                    </div>
                  </td>
                  <td style={{ ...TD_STYLE, fontFamily: 'ui-monospace, monospace' }}>
                    {row.product_sap_code}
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
                      <div style={{ fontSize: 11, color: TEXT_MUTED }}>FW: {row.fw_version || '—'}</div>
                    </td>
                  )}
                  <td style={TD_STYLE}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <StatusDot color={PILOT_STATUS_DOT_COLOR[row.status]} />
                      <span>{PILOT_BATCH_STATUS_LABELS[row.status]}</span>
                    </div>
                    <div style={{ fontSize: 11, color: TEXT_MUTED, marginTop: 2 }}>{row.owner_name}</div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </div>
      {selected && (
        <DetailSheet
          open
          swapKey={`batch_code-${selected.id}`}
          title={selected.batch_code}
          subtitle={`试制批次 · ${PILOT_PHASE_LABELS[selected.phase]} · ${PILOT_BATCH_STATUS_LABELS[selected.status]}`}
          onRequestClose={() => setSelectedId(null)}
          body={
            <dl style={{ margin: 0, overflowWrap: 'anywhere' }}>
              {[
                ['产品 SAP 料号', selected.product_sap_code],
                ['关联项目', selected.project_id ? `#${selected.project_id}` : null],
                ['计划 / 实制 / 通过', `${selected.planned_qty} / ${selected.built_qty} / ${selected.passed_qty}`],
                ['一次直通率', `${selected.first_pass_yield.toFixed(1)}%`],
                ['硬件版本', selected.hw_rev],
                ['固件版本', selected.fw_version],
                ['试制总结', selected.summary_notes],
              ].map(([label, value]) => value ? (
                <div key={label} className="cs-node-row">
                  <dt className="cs-node-meta">{label}</dt>
                  <dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{value}</dd>
                </div>
              ) : null)}
            </dl>
          }
          footer={<span className="cs-node-meta">试制责任角色 · {selected.owner_name}</span>}
        />
      )}
    </div>
  );
}

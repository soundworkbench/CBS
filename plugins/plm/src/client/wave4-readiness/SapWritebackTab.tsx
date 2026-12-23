import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { SapWritebackDetailCard } from './SapWritebackDetailCard';
import {
  SAP_WRITEBACK_OPERATION_LABELS,
  SAP_WRITEBACK_OPERATION_TYPES,
  SAP_WRITEBACK_STATUS_LABELS,
  SAP_WRITEBACK_STATUSES,
  type SapWritebackCreateInput,
  type SapWritebackListResponse,
  type SapWritebackOperationType,
  type SapWritebackStagingRecord,
  type SapWritebackStatus,
} from '../../shared/wave4-readiness/index';
import {
  BORDER_SUBTLE,
  BRAND_BLUE_BG,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  SAP_STATUS_DOT_COLOR,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TEXTAREA_STYLE,
} from './wave4ReadinessStyles';

function displayRoles(text: string) {
  return text.replace(/\brd_builder\b/g, '系统管理员').replace(/\badmin\b/g, '平台管理员')
    .replace(/\bplm_admin\b/g, 'PLM 管理员').replace(/\bdoc_control\b/g, '文控管理员');
}

const PAYLOAD_TEMPLATES: Record<SapWritebackOperationType, Record<string, unknown>> = {
  create_material: {
    product_type: 'HALB',
    name: '阵列采集主控板 PCBA',
    product_group: 'PCBA-A1',
    base_unit: 'PCS',
    plants: ['1000'],
    rev: 'A.1',
  },
  update_bom: {
    plant: '1000',
    items: [
      { child_sap_code: '5014000188', action: 'update', qty: 2, unit: 'PCS' },
    ],
  },
  release_ecn: {
    ecn_no: 'ECN-2026-0108',
    effective_date: '2026-12-20',
    change_summary: '优化主控板电源滤波网络并升版至 A.2',
    affected_parts: [{ sap_code: '5016000210', action: 'update' }],
  },
};

export interface SapWritebackTabProps {
  data: SapWritebackListResponse | null;
  loading: boolean;
  error: string | null;
  searchQ: string;
  statusFilter: SapWritebackStatus | 'ALL';
  opFilter: SapWritebackOperationType | 'ALL';
  onSearchQChange: (v: string) => void;
  onStatusFilterChange: (v: SapWritebackStatus | 'ALL') => void;
  onOpFilterChange: (v: SapWritebackOperationType | 'ALL') => void;
  onRefresh: () => void;
  onCreate: (input: SapWritebackCreateInput) => Promise<void>;
  onRevalidate: (record: SapWritebackStagingRecord) => Promise<void>;
  onApprove: (record: SapWritebackStagingRecord) => Promise<void>;
  onDryRun: (record: SapWritebackStagingRecord) => Promise<void>;
}

export function SapWritebackTab({
  data,
  loading,
  error,
  searchQ,
  statusFilter,
  opFilter,
  onSearchQChange,
  onStatusFilterChange,
  onOpFilterChange,
  onRefresh,
  onCreate,
  onRevalidate,
  onApprove,
  onDryRun,
}: SapWritebackTabProps) {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [opType, setOpType] = useState<SapWritebackOperationType>('create_material');
  const [targetSapCode, setTargetSapCode] = useState('5016000210');
  const [payloadText, setPayloadText] = useState(
    JSON.stringify(PAYLOAD_TEMPLATES.create_material, null, 2),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const rows = data?.rows ?? [];
  const selectedRecord = rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;

  const handleOpTypeSwitch = (nextOp: SapWritebackOperationType) => {
    setOpType(nextOp);
    setPayloadText(JSON.stringify(PAYLOAD_TEMPLATES[nextOp], null, 2));
    if (nextOp === 'create_material') setTargetSapCode('5016000210');
    if (nextOp === 'update_bom') setTargetSapCode('5011000850');
    if (nextOp === 'release_ecn') setTargetSapCode('5016000210');
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    let parsedPayload: Record<string, unknown>;
    try {
      const obj = JSON.parse(payloadText);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        setFormError('请按示例填写一组预演数据，最外层使用大括号');
        return;
      }
      parsedPayload = obj as Record<string, unknown>;
    } catch {
      setFormError('预演数据格式有误，请检查引号、逗号和括号');
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({
        operation_type: opType,
        target_sap_code: targetSapCode.trim(),
        payload_json: parsedPayload,
      });
      setShowCreateForm(false);
    } catch (err) {
      setFormError(errorText(err, '提交预演单失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const runRowAction = async (
    record: SapWritebackStagingRecord,
    fn: (rec: SapWritebackStagingRecord) => Promise<void>,
  ) => {
    setBusyId(record.id);
    try {
      await fn(record);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Prominent Read-Only Guard Banner (NO left colored stripe) */}
      <div
        data-testid="sap-readonly-guard-badge"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '12px 16px',
          borderRadius: 10,
          border: '1px solid var(--border)',
          background: BRAND_BLUE_BG,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ShieldCheck size={18} color="var(--primary)" />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary)' }}>
              SAP 现网只读保护模式
            </div>
            <div style={{ fontSize: 12, color: 'var(--primary)', marginTop: 2 }}>
              仅在工作台检查数据、进行双签审批并预览变更，不会修改 SAP 正式数据。
            </div>
          </div>
        </div>
        <span
          style={{
            padding: '4px 10px',
            borderRadius: 999,
            border: '1px solid var(--border)',
            background: 'var(--cs-success-bg)',
            color: 'var(--cs-success-fg)',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          写入 SAP：0 次
        </span>
      </div>

      {/* Status Summary KPI Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
        {SAP_WRITEBACK_STATUSES.map((st) => (
          <div key={st} style={{ ...CARD_STYLE, padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: TEXT_SECONDARY }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: SAP_STATUS_DOT_COLOR[st],
                  display: 'inline-block',
                }}
              />
              {SAP_WRITEBACK_STATUS_LABELS[st]}
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, color: TEXT_PRIMARY, marginTop: 4 }}>
              {data?.countsByStatus[st] ?? 0}
            </div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div
        style={{
          ...CARD_STYLE,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          padding: '12px 14px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <input
            aria-label="搜索预演单号或料号"
            placeholder="搜索预演单号 / SAP 料号..."
            value={searchQ}
            onChange={(e) => onSearchQChange(e.target.value)}
            style={{ ...INPUT_STYLE, width: 220 }}
          />
          <RdSelect
            aria-label="按操作类型筛选"
            value={opFilter}
            onValueChange={(nextValue) => onOpFilterChange(nextValue as SapWritebackOperationType | 'ALL')}
            style={INPUT_STYLE}
            options={[
              { value: 'ALL', label: '全部操作类型' },
              ...SAP_WRITEBACK_OPERATION_TYPES.map((op) => ({ value: op, label: SAP_WRITEBACK_OPERATION_LABELS[op] })),
            ]}
          />
          <RdSelect
            aria-label="按状态筛选"
            value={statusFilter}
            onValueChange={(nextValue) => onStatusFilterChange(nextValue as SapWritebackStatus | 'ALL')}
            style={INPUT_STYLE}
            options={[
              { value: 'ALL', label: '全部状态' },
              ...SAP_WRITEBACK_STATUSES.map((st) => ({ value: st, label: SAP_WRITEBACK_STATUS_LABELS[st] })),
            ]}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" onClick={onRefresh} style={BTN_SECONDARY_STYLE} disabled={loading}>
            <RefreshCw size={14} /> 刷新队列
          </button>
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            style={BTN_PRIMARY_STYLE}
          >
            <Plus size={14} /> 新建只读预演单
          </button>
        </div>
      </div>

      {/* Create Form */}
      {showCreateForm && (
        <form onSubmit={handleCreateSubmit} style={{ ...CARD_STYLE, background: SURFACE_MUTED }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 10 }}>
            提交 SAP 预演单（仅检查数据，不写入 SAP）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
              预演操作类型
              <RdSelect
                aria-label="新建预演操作类型"
                value={opType}
                onValueChange={(nextValue) => handleOpTypeSwitch(nextValue as SapWritebackOperationType)}
                style={INPUT_STYLE}
                options={SAP_WRITEBACK_OPERATION_TYPES.map((op) => ({ value: op, label: SAP_WRITEBACK_OPERATION_LABELS[op] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
              目标 SAP 料号
              <input
                aria-label="目标 SAP 料号"
                value={targetSapCode}
                onChange={(e) => setTargetSapCode(e.target.value)}
                required
                style={INPUT_STYLE}
              />
            </label>
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
            预演数据（请按示例填写 JSON）
            <Textarea
              aria-label="预演数据（请按示例填写 JSON）"
              rows={6}
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              style={TEXTAREA_STYLE}
            />
          </label>
          {formError && (
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--cs-danger-fg)' }}>{displayRoles(formError)}</div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              style={BTN_SECONDARY_STYLE}
            >
              取消
            </button>
            <button type="submit" style={BTN_PRIMARY_STYLE} disabled={submitting}>
              {submitting ? '正在预检...' : '预检并提交'}
            </button>
          </div>
        </form>
      )}

      {error && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            border: '1px solid var(--border)',
            background: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            fontSize: 13,
          }}
        >
          {displayRoles(error)}
        </div>
      )}

      {/* Staging Queue Table */}
      <div style={{ ...CARD_STYLE, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: SURFACE_MUTED, borderBottom: `1px solid ${BORDER_SUBTLE}`, textAlign: 'left' }}>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>预演单号</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>操作类型</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>目标料号</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>状态</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>校验结果</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>提交人 / 双签审批</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: TEXT_MUTED }}>
                  {loading ? '正在加载 SAP 预演单...' : '暂无预演队列记录，可点击上方按钮新建本地只读预演单。'}
                </td>
              </tr>
            ) : (
              rows.map((rec) => {
                const errCount = rec.validation_errors_json.filter((e) => e.severity === 'error').length;
                const isSelected = selectedRecord?.id === rec.id;
                return (
                  <tr
                    key={rec.id}
                    style={{
                      borderBottom: `1px solid ${BORDER_SUBTLE}`,
                      background: isSelected ? 'var(--muted)' : SURFACE_BASE,
                    }}
                  >
                    <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontWeight: 600, color: TEXT_PRIMARY }}>
                      {rec.staging_code}
                    </td>
                    <td style={{ padding: '10px 12px', color: TEXT_PRIMARY }}>
                      {SAP_WRITEBACK_OPERATION_LABELS[rec.operation_type] ?? '其他操作'}
                    </td>
                    <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: TEXT_PRIMARY }}>
                      {rec.target_sap_code}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: SAP_STATUS_DOT_COLOR[rec.status],
                          }}
                        />
                        {SAP_WRITEBACK_STATUS_LABELS[rec.status] ?? '状态未知'}
                      </span>
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: 12 }}>
                      {errCount > 0 ? (
                        <span style={{ color: 'var(--cs-danger-fg)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <AlertTriangle size={13} /> {errCount} 项阻断
                        </span>
                      ) : (
                        <span style={{ color: 'var(--cs-success-fg)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <CheckCircle2 size={13} /> 0 项阻断
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: 12, color: TEXT_SECONDARY }}>
                      <div>提交：{displayRoles(rec.submitted_by_name)}</div>
                      <div>审批：{displayRoles(rec.approved_by_name ?? '待其他审批人复核')}</div>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(rec.id)}
                          style={BTN_SECONDARY_STYLE}
                        >
                          <Eye size={13} /> 差异详情
                        </button>
                        {rec.status !== 'dryrun_passed' && (
                          <button
                            type="button"
                            disabled={busyId === rec.id}
                            onClick={() => void runRowAction(rec, onRevalidate)}
                            style={BTN_SECONDARY_STYLE}
                          >
                            重新预检
                          </button>
                        )}
                        {rec.status === 'validated' &&
                          (data?.permissions?.canApproveSapWriteback &&
                          rec.submitted_by_user_id !== data.permissions.currentUserId ? (
                            <button
                              type="button"
                              disabled={busyId === rec.id}
                              onClick={() => void runRowAction(rec, onApprove)}
                              style={BTN_PRIMARY_STYLE}
                            >
                              <ShieldCheck size={13} /> 双签审批
                            </button>
                          ) : (
                            <span
                              data-testid={`sap-approve-locked-${rec.id}`}
                              style={{ fontSize: 11, color: TEXT_MUTED, alignSelf: 'center' }}
                            >
                              {rec.submitted_by_user_id === data?.permissions?.currentUserId
                                ? '提交人不能审批自己的预演单'
                                : '仅系统管理员或平台管理员可审批'}
                            </span>
                          ))}
                        {rec.status === 'approved_for_dryrun' &&
                          (data?.permissions?.canExecuteDryRun ? (
                            <button
                              type="button"
                              disabled={busyId === rec.id}
                              onClick={() => void runRowAction(rec, onDryRun)}
                              style={BTN_PRIMARY_STYLE}
                            >
                              <Play size={13} /> 执行只读预演
                            </button>
                          ) : (
                            <span
                              data-testid={`sap-dryrun-locked-${rec.id}`}
                              style={{ fontSize: 11, color: TEXT_MUTED, alignSelf: 'center' }}
                            >
                              仅系统管理员或平台管理员可执行预演
                            </span>
                          ))}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Selected Staging Diff & Validation Detail Panel */}
      {selectedRecord && <SapWritebackDetailCard record={selectedRecord} />}
    </div>
  );
}

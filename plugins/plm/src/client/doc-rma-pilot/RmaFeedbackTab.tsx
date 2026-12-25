import { DetailDrawer } from '@soundworkbench/workbench-kit';
import { Table } from '@soundworkbench/workbench-kit/patterns';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import { ArrowUpRight, Link2, Plus, ShieldAlert } from 'lucide-react';
import {
  RMA_ROOT_CAUSE_CATEGORIES,
  RMA_ROOT_CAUSE_LABELS,
  RMA_SEVERITIES,
  RMA_SEVERITY_LABELS,
  RMA_STATUSES,
  RMA_STATUS_LABELS,
  type RmaFeedbackRecord,
  type RmaRootCauseCategory,
  type RmaSeverity,
  type RmaStatus,
  type RmaUpsertInput,
} from '../../shared/doc-rma-pilot/index';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  formatShortDate,
  INPUT_STYLE,
  LABEL_STYLE,
  RMA_SEVERITY_DOT_COLOR,
  RMA_STATUS_DOT_COLOR,
  StatusDot,
  SURFACE_MUTED,
  TD_STYLE,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TH_STYLE,
} from './docRmaPilotStyles';

export interface RmaFeedbackTabProps {
  rows: RmaFeedbackRecord[];
  countsByStatus: Record<RmaStatus, number>;
  countsBySeverity: Record<RmaSeverity, number>;
  loading: boolean;
  busy: boolean;
  searchQ: string;
  statusFilter: RmaStatus | 'ALL';
  severityFilter: RmaSeverity | 'ALL';
  onSearchChange: (val: string) => void;
  onStatusChange: (val: RmaStatus | 'ALL') => void;
  onSeverityChange: (val: RmaSeverity | 'ALL') => void;
  onCreateRma: (input: RmaUpsertInput) => Promise<void>;
  onConvertToIssue: (row: RmaFeedbackRecord) => Promise<void>;
  onLinkEcr: (row: RmaFeedbackRecord, ecrId: number) => Promise<void>;
}

export function RmaFeedbackTab({
  rows,
  countsByStatus,
  countsBySeverity,
  loading,
  busy,
  searchQ,
  statusFilter,
  severityFilter,
  onSearchChange,
  onStatusChange,
  onSeverityChange,
  onCreateRma,
  onConvertToIssue,
  onLinkEcr,
}: RmaFeedbackTabProps) {
  const [selectedId, setSelectedId] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);
  const selected = rows.find(item => item.id === selectedId);
  const showLinks = rows.some(item => item.linked_issue_id || item.linked_ecr_id);
  const [showCreate, setShowCreate] = useState(false);
  const [linkingId, setLinkingId] = useState<number | null>(null);
  const [ecrIdInput, setEcrIdInput] = useState('');

  const [productSap, setProductSap] = useState('');
  const [productModel, setProductModel] = useState('');
  const [serialNo, setSerialNo] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [rootCause, setRootCause] = useState<RmaRootCauseCategory>('hardware');
  const [severity, setSeverity] = useState<RmaSeverity>('major');
  const [ownerName, setOwnerName] = useState('硬件工程师');
  const [symptom, setSymptom] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productSap.trim() || !productModel.trim() || !symptom.trim()) return;
    await onCreateRma({
      product_sap_code: productSap.trim(),
      product_model: productModel.trim(),
      serial_no: serialNo.trim(),
      batch_code: batchCode.trim(),
      failure_symptom: symptom.trim(),
      root_cause_category: rootCause,
      severity,
      owner_name: ownerName.trim() || '质量工程师',
    });
    setShowCreate(false);
    setProductSap('');
    setProductModel('');
    setSerialNo('');
    setBatchCode('');
    setSymptom('');
  };

  const handleConfirmLinkEcr = async (row: RmaFeedbackRecord) => {
    const parsed = Number.parseInt(ecrIdInput.trim(), 10);
    if (!Number.isInteger(parsed) || parsed <= 0) return;
    await onLinkEcr(row, parsed);
    setLinkingId(null);
    setEcrIdInput('');
  };

  const openTotal = (countsByStatus.open ?? 0) + (countsByStatus.analyzing ?? 0);
  const criticalTotal = (countsBySeverity.critical ?? 0) + (countsBySeverity.safety ?? 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        <div style={{ ...CARD_STYLE, gap: 4, padding: 12 }}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>待处理 / 分析中</span>
          <strong style={{ fontSize: 20, color: TEXT_PRIMARY }}>{openTotal}</strong>
        </div>
        <div style={{ ...CARD_STYLE, gap: 4, padding: 12 }}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>致命 / 安规安全</span>
          <strong style={{ fontSize: 20, color: criticalTotal > 0 ? 'var(--cs-danger-fg)' : TEXT_PRIMARY }}>
            {criticalTotal}
          </strong>
        </div>
        <div style={{ ...CARD_STYLE, gap: 4, padding: 12 }}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>已派发研发整改</span>
          <strong style={{ fontSize: 20, color: TEXT_PRIMARY }}>{countsByStatus.action_assigned ?? 0}</strong>
        </div>
        <div style={{ ...CARD_STYLE, gap: 4, padding: 12 }}>
          <span style={{ fontSize: 12, color: TEXT_MUTED }}>已验证 / 闭环</span>
          <strong style={{ fontSize: 20, color: 'var(--cs-success-fg)' }}>
            {(countsByStatus.verified ?? 0) + (countsByStatus.closed ?? 0)}
          </strong>
        </div>
      </div>

      <div style={CARD_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1 }}>
            <input
              aria-label="搜索客诉 RMA"
              placeholder="搜索 RMA 编号、型号、SAP 料号、SN、批次或现象..."
              value={searchQ}
              onChange={(e) => onSearchChange(e.target.value)}
              style={{ ...INPUT_STYLE, maxWidth: 290 }}
            />
            <RdSelect
              aria-label="RMA 状态筛选"
              value={statusFilter}
              onValueChange={(nextValue) => onStatusChange(nextValue as RmaStatus | 'ALL')}
              style={{ ...INPUT_STYLE, width: 'auto', minWidth: 130 }}
              options={[
                { value: 'ALL', label: '全部状态' },
                ...RMA_STATUSES.map((s) => ({ value: s, label: RMA_STATUS_LABELS[s] })),
              ]}
            />
            <RdSelect
              aria-label="RMA 严重等级筛选"
              value={severityFilter}
              onValueChange={(nextValue) => onSeverityChange(nextValue as RmaSeverity | 'ALL')}
              style={{ ...INPUT_STYLE, width: 'auto', minWidth: 130 }}
              options={[
                { value: 'ALL', label: '全部等级' },
                ...RMA_SEVERITIES.map((s) => ({ value: s, label: RMA_SEVERITY_LABELS[s] })),
              ]}
            />
          </div>
          <button
            type="button"
            style={BTN_PRIMARY_STYLE}
            onClick={() => setShowCreate((prev) => !prev)}
          >
            <Plus size={13} />
            {showCreate ? '收起登记' : '登记客诉 / RMA'}
          </button>
        </div>

        {showCreate && (
          <form
            data-testid="rma-create-form"
            onSubmit={(e) => void handleSubmit(e)}
            style={{
              border: BORDER_SUBTLE,
              borderRadius: 8,
              backgroundColor: SURFACE_MUTED,
              padding: 12,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
            }}
          >
            <div style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--cs-warning-fg)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <ShieldAlert size={14} />
              零 PII 护栏：请仅录入设备技术故障现象，严禁填写客户手机号、固话、个人邮箱或姓名。
            </div>
            <div>
              <label style={LABEL_STYLE}>整机 SAP 料号 *</label>
              <input
                aria-label="整机 SAP 料号"
                required
                placeholder="例如 7019991500"
                value={productSap}
                onChange={(e) => setProductSap(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>产品型号 *</label>
              <input
                aria-label="产品型号"
                required
                placeholder="例如 LAB1500-Ex"
                value={productModel}
                onChange={(e) => setProductModel(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>机身序列号 (SN)</label>
              <input
                aria-label="机身序列号"
                placeholder="例如 SN-2026-0891"
                value={serialNo}
                onChange={(e) => setSerialNo(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>关联试制/生产批次</label>
              <input
                aria-label="生产批次"
                placeholder="例如 PVT-1500-01"
                value={batchCode}
                onChange={(e) => setBatchCode(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>根因分类 *</label>
              <RdSelect
                aria-label="根因分类"
                value={rootCause}
                onValueChange={(nextValue) => setRootCause(nextValue as RmaRootCauseCategory)}
                style={INPUT_STYLE}
                options={RMA_ROOT_CAUSE_CATEGORIES.map((c) => ({ value: c, label: RMA_ROOT_CAUSE_LABELS[c] }))}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>严重等级 *</label>
              <RdSelect
                aria-label="严重等级"
                value={severity}
                onValueChange={(nextValue) => setSeverity(nextValue as RmaSeverity)}
                style={INPUT_STYLE}
                options={RMA_SEVERITIES.map((s) => ({ value: s, label: RMA_SEVERITY_LABELS[s] }))}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>跟进责任角色</label>
              <input
                aria-label="跟进责任角色"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={LABEL_STYLE}>故障现象描述 *</label>
              <Textarea
                aria-label="故障现象描述"
                required
                rows={3}
                placeholder="例如：零下 20℃ 冷启动后传感阵列表现增益漂移 4dB"
                value={symptom}
                onChange={(e) => setSymptom(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" style={BTN_SECONDARY_STYLE} onClick={() => setShowCreate(false)}>
                取消
              </button>
              <button type="submit" style={BTN_PRIMARY_STYLE} disabled={busy}>
                提交 RMA 质量回流
              </button>
            </div>
          </form>
        )}

        <Table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ backgroundColor: SURFACE_MUTED }}>
              <th style={TH_STYLE}>RMA 编号 / 上报时间</th>
              <th style={TH_STYLE}>整机与批次</th>
              <th style={TH_STYLE}>故障现象与根因</th>
              <th style={TH_STYLE}>等级 / 状态</th>
              {showLinks && <th style={TH_STYLE}>研发闭环关联</th>}
              <th style={TH_STYLE}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              <tr>
                <td colSpan={showLinks ? 6 : 5} style={{ ...TD_STYLE, textAlign: 'center', color: TEXT_MUTED }}>
                  正在加载客诉 / RMA 回流台账...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={showLinks ? 6 : 5} style={{ ...TD_STYLE, textAlign: 'center', color: TEXT_MUTED }}>
                  当前筛选条件下暂无客诉或售后退货回流记录。
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} style={{ cursor: 'pointer' }} onClick={() => setSelectedId(row.id)}>
                  <td style={TD_STYLE}>
                    <button type="button" aria-haspopup="dialog"
                      style={{ background: 'none', border: 0, padding: 0, color: TEXT_PRIMARY, cursor: 'pointer',
                        fontFamily: 'ui-monospace, monospace', fontWeight: 600, textAlign: 'left' }}>
                      {row.rma_code}
                    </button>
                    <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
                      {formatShortDate(row.reported_at)}
                    </div>
                  </td>
                  <td style={TD_STYLE}>
                    <div style={{ fontWeight: 500 }}>{row.product_model}</div>
                    <div style={{ fontSize: 12, color: TEXT_MUTED, fontFamily: 'ui-monospace, monospace' }}>
                      SAP {row.product_sap_code}
                      {row.batch_code ? ` · ${row.batch_code}` : ''}
                    </div>
                  </td>
                  <td style={{ ...TD_STYLE, maxWidth: 280 }}>
                    <div>{row.failure_symptom}</div>
                    <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 2 }}>
                      根因：{RMA_ROOT_CAUSE_LABELS[row.root_cause_category]} · 责任：{row.owner_name}
                    </div>
                  </td>
                  <td style={TD_STYLE}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <StatusDot color={RMA_SEVERITY_DOT_COLOR[row.severity]} />
                      <span>{RMA_SEVERITY_LABELS[row.severity]}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: TEXT_SECONDARY }}>
                      <StatusDot color={RMA_STATUS_DOT_COLOR[row.status]} />
                      <span>{RMA_STATUS_LABELS[row.status]}</span>
                    </div>
                  </td>
                  {showLinks && (
                    <td style={TD_STYLE}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {row.linked_issue_id ? (
                          <span
                            data-testid={`rma-linked-issue-${row.id}`}
                            style={{
                              fontSize: 12,
                              padding: '2px 7px',
                              borderRadius: 6,
                              border: BORDER_SUBTLE,
                              backgroundColor: 'var(--accent)',
                              color: 'var(--primary)',
                              width: 'fit-content',
                            }}
                          >
                            已转研发问题 #{row.linked_issue_id}
                          </span>
                        ) : (
                          <span style={{ fontSize: 12, color: TEXT_MUTED }}>未转研发问题</span>
                        )}
                        {row.linked_ecr_id && (
                          <span
                            data-testid={`rma-linked-ecr-${row.id}`}
                            style={{
                              fontSize: 12,
                              padding: '2px 7px',
                              borderRadius: 6,
                              border: BORDER_SUBTLE,
                              backgroundColor: 'var(--accent)',
                              color: 'var(--cs-brand)',
                              width: 'fit-content',
                            }}
                          >
                            已关联 ECR #{row.linked_ecr_id}
                          </span>
                        )}
                      </div>
                    </td>
                  )}
                  <td style={TD_STYLE} onClick={event => event.stopPropagation()}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <button
                        type="button"
                        data-testid={`rma-convert-btn-${row.id}`}
                        style={BTN_PRIMARY_STYLE}
                        disabled={busy || row.linked_issue_id !== null}
                        onClick={() => void onConvertToIssue(row)}
                      >
                        <ArrowUpRight size={12} />
                        {row.linked_issue_id !== null ? '已转缺陷单' : '一键转研发问题'}
                      </button>
                      {row.linked_ecr_id === null && (
                        linkingId === row.id ? (
                          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                            <input
                              aria-label="关联 ECR ID"
                              type="number"
                              min={1}
                              placeholder="ECR ID"
                              value={ecrIdInput}
                              onChange={(e) => setEcrIdInput(e.target.value)}
                              style={{ ...INPUT_STYLE, width: 76, padding: '4px 6px', fontSize: 12 }}
                            />
                            <button
                              type="button"
                              style={BTN_SECONDARY_STYLE}
                              disabled={busy}
                              onClick={() => void handleConfirmLinkEcr(row)}
                            >
                              确认
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            style={BTN_SECONDARY_STYLE}
                            disabled={busy}
                            onClick={() => {
                              setLinkingId(row.id);
                              setEcrIdInput('');
                            }}
                          >
                            <Link2 size={12} />
                            关联 ECR
                          </button>
                        )
                      )}
                    </div>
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
            if (!next) setSelectedId(null);
          }}
          recordKey={`rma_code-${selected.id}`}
          title={selected.rma_code}
          description={`客诉回流 · ${RMA_SEVERITY_LABELS[selected.severity]} · ${RMA_STATUS_LABELS[selected.status]}`}
          size="sm"
          nonModal
          footer={<span className="cs-node-meta">跟进责任角色 · {selected.owner_name}</span>}
        >
          <dl style={{ margin: 0, overflowWrap: 'anywhere' }}>
            {[
              ['产品型号', selected.product_model],
              ['整机 SAP 料号', selected.product_sap_code],
              ['机身序列号', selected.serial_no],
              ['生产批次', selected.batch_code],
              ['上报时间', formatShortDate(selected.reported_at)],
              ['故障现象', selected.failure_symptom],
              ['根因分类', RMA_ROOT_CAUSE_LABELS[selected.root_cause_category]],
              ['研发问题', selected.linked_issue_id ? `#${selected.linked_issue_id}` : null],
              ['关联 ECR', selected.linked_ecr_id ? `#${selected.linked_ecr_id}` : null],
            ].map(([label, value]) => value ? (
              <div key={label} className="cs-node-row">
                <dt className="cs-node-meta">{label}</dt>
                <dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{value}</dd>
              </div>
            ) : null)}
          </dl>
        </DetailDrawer>
      )}
    </div>
  );
}

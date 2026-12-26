import React, { useCallback, useLayoutEffect, useMemo } from 'react';
import {
  Button,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../../ui/WorkbenchDensity';
import type { PlmComplianceCert, PlmRequirementRecord } from '../../../shared/plm/index.js';
import { CertResources, renderCertExpiryBadge, TEST_RESULT_LABELS } from './qualityShared.js';

export interface AvlGovernancePromptState {
  rec: PlmRequirementRecord;
  code: 'SOD_VIOLATION' | 'LIFECYCLE_LOCKED';
  message: string;
}

export interface CertsAvlTabProps {
  readOnly?: boolean;
  filteredCerts: PlmComplianceCert[];
  filteredAvl: PlmRequirementRecord[];
  certStatusFilter: 'ALL' | 'expiring_soon' | 'expired' | 'valid';
  certStats: { expiringSoonCount: number; expiredCount: number };
  certAlertTotal: number;
  busyKey: string | null;
  avlGovernancePrompt: AvlGovernancePromptState | null;
  avlEcnNo: string;
  avlOverrideReason: string;
  onCertStatusFilterChange: (next: 'ALL' | 'expiring_soon' | 'expired' | 'valid') => void;
  onOpenCertDrawer: (existing: PlmComplianceCert | null) => void;
  onOpenAvlDrawer: (existing: PlmRequirementRecord | null) => void;
  onAvlEcnNoChange: (val: string) => void;
  onAvlOverrideReasonChange: (val: string) => void;
  onApproveAvl: (
    rec: PlmRequirementRecord,
    opts?: { ecnNo?: string; overrideReason?: string },
  ) => void;
  onCancelAvlPrompt: () => void;
}

const getCertId = (c: PlmComplianceCert) => String(c.id);
const getAvlId = (r: PlmRequirementRecord) => r.reqNo;

const CERT_FILTERS: readonly CollectionFilterDef<PlmComplianceCert>[] = [
  {
    key: 'status',
    label: '证书状态',
    pinned: true,
    options: [
      { value: 'expiring_soon', label: '90 天临期预警' },
      { value: 'expired', label: '已过期' },
      { value: 'valid', label: '有效' },
    ],
    getValue: (c) => c.status,
  },
];

function getCertExpiryText(cert: PlmComplianceCert): string {
  const days = cert.daysRemaining;
  if (!cert.expiresAt || days == null) {
    return cert.sourceSystem ? '长期有效（无到期日）' : '未登记到期日';
  }
  if (days < 0) return `已过期 ${Math.abs(days)} 天`;
  if (days === 0) return '今日到期 · 剩 0 天';
  if (days <= 90) return `临期 · 剩 ${days} 天`;
  return `有效 · 剩 ${days} 天`;
}

export function CertsAvlTab({
  readOnly,
  filteredCerts,
  filteredAvl,
  certStatusFilter,
  certStats,
  certAlertTotal,
  busyKey,
  avlGovernancePrompt,
  avlEcnNo,
  avlOverrideReason,
  onCertStatusFilterChange,
  onOpenCertDrawer,
  onOpenAvlDrawer,
  onAvlEcnNoChange,
  onAvlOverrideReasonChange,
  onApproveAvl,
  onCancelAvlPrompt,
}: CertsAvlTabProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const handleCertActiveIdChange = useCallback(
    (id: string | null) => {
      if (!id) return;
      const found = filteredCerts.find((c) => String(c.id) === id);
      if (found) onOpenCertDrawer(found);
    },
    [filteredCerts, onOpenCertDrawer],
  );

  const handleAvlActiveIdChange = useCallback(
    (id: string | null) => {
      if (!id) return;
      const found = filteredAvl.find((r) => r.reqNo === id);
      if (found) onOpenAvlDrawer(found);
    },
    [filteredAvl, onOpenAvlDrawer],
  );

  const certFilterValues = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (certStatusFilter !== 'ALL') next.status = [certStatusFilter];
    return next;
  }, [certStatusFilter]);

  const handleCertFilterChange = useCallback(
    (next: CollectionFilterValues) => {
      const vals = next.status ?? [];
      const latest = (vals[vals.length - 1] ?? 'ALL') as
        | 'ALL'
        | 'expiring_soon'
        | 'expired'
        | 'valid';
      onCertStatusFilterChange(latest);
    },
    [onCertStatusFilterChange],
  );

  const certColumns = useMemo<readonly CollectionColumnOption<PlmComplianceCert>[]>(
    () => [
      {
        key: 'reportName',
        label: '报告名称',
        primary: true,
        locked: true,
        pinned: 'left',
        width: 240,
        minWidth: 180,
        maxWidth: 320,
        filter: true,
        filterValueGetter: (c) => c.reportName || c.certNo || c.certType,
        render: (c) => {
          const text = c.reportName || c.certNo || c.certType;
          return (
            <span
              className="rd-cell-clamp-2"
              data-plm-cert-row={c.sourceSystem ? String(c.id) : c.certNo}
              title={text}
            >
              {text}
            </span>
          );
        },
      },
      {
        key: 'certNo',
        label: '证书编号',
        defaultHidden: true,
        width: 140,
        minWidth: 116,
        filter: true,
        filterValueGetter: (c) => c.certNo || '',
        render: (c) => <span className="plm-code rd-col-nowrap">{c.certNo || '—'}</span>,
      },
      {
        key: 'certType',
        label: '报告类型',
        width: 112,
        minWidth: 92,
        maxWidth: 152,
        filter: true,
        filterValueGetter: (c) => c.certType || '',
        render: (c) => <span className="rd-col-nowrap">{c.certType || '—'}</span>,
      },
      {
        key: 'reportSubtype',
        label: '细分类型',
        defaultHidden: true,
        width: 128,
        minWidth: 100,
        filter: true,
        filterValueGetter: (c) => c.reportSubtype || '',
        render: (c) => (
          <span className="rd-cell-clamp-2" title={c.reportSubtype || undefined}>
            {c.reportSubtype || '—'}
          </span>
        ),
      },
      {
        key: 'productName',
        label: '产品名称',
        width: 164,
        minWidth: 128,
        maxWidth: 240,
        filter: true,
        filterValueGetter: (c) => c.productName || c.objectCategory || '',
        render: (c) => (
          <span className="rd-cell-clamp-2" title={c.productName || c.objectCategory || undefined}>
            {c.productName || c.objectCategory || '—'}
          </span>
        ),
      },
      {
        key: 'material',
        label: '料号',
        defaultHidden: true,
        width: 132,
        minWidth: 108,
        filter: true,
        filterValueGetter: (c) => c.material || '',
        render: (c) => <span className="plm-code rd-col-nowrap">{c.material || '—'}</span>,
      },
      {
        key: 'supplierOrClient',
        label: '供应商或委托方',
        width: 164,
        minWidth: 128,
        maxWidth: 240,
        filter: true,
        filterValueGetter: (c) => c.supplierOrClient || c.authority || '',
        render: (c) => (
          <span className="rd-cell-clamp-2" title={c.supplierOrClient || c.authority || undefined}>
            {c.supplierOrClient || c.authority || '—'}
          </span>
        ),
      },
      {
        key: 'authority',
        label: '发证机构',
        defaultHidden: true,
        width: 140,
        minWidth: 112,
        filter: true,
        filterValueGetter: (c) => c.authority || '',
        render: (c) => (
          <span className="rd-cell-clamp-2" title={c.authority || undefined}>
            {c.authority || '—'}
          </span>
        ),
      },
      {
        key: 'issuedAt',
        label: '签发日期',
        defaultHidden: true,
        width: 112,
        minWidth: 96,
        filter: 'date',
        filterValueGetter: (c) => c.issuedAt?.slice(0, 10) || '',
        render: (c) => (
          <span className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {c.issuedAt?.slice(0, 10) || '—'}
          </span>
        ),
      },
      {
        key: 'expiresAt',
        label: '到期日期',
        width: 112,
        minWidth: 96,
        maxWidth: 140,
        filter: 'date',
        filterValueGetter: (c) => c.expiresAt?.slice(0, 10) || '',
        render: (c) => (
          <span className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {c.expiresAt?.slice(0, 10) || '—'}
          </span>
        ),
      },
      {
        key: 'expiryBadge',
        label: '有效期预警',
        locked: true,
        width: 196,
        minWidth: 156,
        maxWidth: 260,
        filter: true,
        filterValueGetter: (c) =>
          `${getCertExpiryText(c)}${c.safetyCritical ? ' 安规关键件' : ''}`,
        render: (c) => (
          <div className="rd-cell-inline">
            {renderCertExpiryBadge(c)}
            {c.safetyCritical && <StatusPill tone="danger">安规关键件</StatusPill>}
          </div>
        ),
      },
      {
        key: 'resources',
        label: '原报告与附件',
        width: 232,
        minWidth: 212,
        maxWidth: 280,
        render: (c) => (
          <span className="rd-col-nowrap">
            <CertResources cert={c} compact />
          </span>
        ),
      },
    ],
    [],
  );

  const avlColumns = useMemo<readonly CollectionColumnOption<PlmRequirementRecord>[]>(
    () => [
      {
        key: 'reqNo',
        label: '认证单号',
        primary: true,
        locked: true,
        pinned: 'left',
        width: 136,
        minWidth: 116,
        maxWidth: 180,
        filter: true,
        filterValueGetter: (r) => r.reqNo,
        render: (r) => (
          <span className="plm-code rd-col-nowrap" data-plm-req-row={r.reqNo}>
            {r.reqNo}
          </span>
        ),
      },
      {
        key: 'title',
        label: '认证项目',
        minWidth: 200,
        filter: true,
        filterValueGetter: (r) => r.title,
        render: (r) => (
          <span className="rd-cell-clamp-2" title={r.title} style={{ fontWeight: 500 }}>
            {r.title}
          </span>
        ),
      },
      {
        key: 'material',
        label: '目标料号',
        width: 132,
        minWidth: 108,
        maxWidth: 180,
        filter: true,
        filterValueGetter: (r) => r.material || '',
        render: (r) => <span className="plm-code rd-col-nowrap">{r.material || '—'}</span>,
      },
      {
        key: 'supplierName',
        label: '二供厂商',
        width: 148,
        minWidth: 116,
        maxWidth: 220,
        filter: true,
        filterValueGetter: (r) => r.supplierName || '',
        render: (r) => <span className="rd-col-nowrap">{r.supplierName || '—'}</span>,
      },
      {
        key: 'mpn',
        label: 'MPN',
        width: 136,
        minWidth: 108,
        maxWidth: 188,
        filter: true,
        filterValueGetter: (r) => r.mpn || '',
        render: (r) => <span className="plm-code rd-col-nowrap">{r.mpn || '—'}</span>,
      },
      {
        key: 'status',
        label: '验证状态',
        width: 116,
        minWidth: 96,
        maxWidth: 152,
        filter: true,
        filterValueGetter: (r) =>
          r.status === 'approved' || r.status === '已入库 AVL'
            ? '已入库 AVL'
            : TEST_RESULT_LABELS[r.testResult] ?? r.status,
        render: (r) => {
          const isApproved = r.status === 'approved' || r.status === '已入库 AVL';
          return (
            <StatusPill
              tone={
                isApproved
                  ? 'ok'
                  : r.testResult === 'pass'
                    ? 'info'
                    : r.testResult === 'fail'
                      ? 'danger'
                      : 'warn'
              }
            >
              {isApproved ? '已入库 AVL' : TEST_RESULT_LABELS[r.testResult] ?? r.status}
            </StatusPill>
          );
        },
      },
      {
        key: 'actions',
        label: '操作',
        width: 136,
        minWidth: 120,
        maxWidth: 168,
        render: (r) => {
          const isApproved = r.status === 'approved' || r.status === '已入库 AVL';
          const isBusy = busyKey === r.reqNo;
          return (
            <div className="rd-col-nowrap" onClick={(e) => e.stopPropagation()}>
              {isApproved ? (
                <span className="plm-muted">已同步至物料 AVL</span>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-plm-avl-approve={r.reqNo}
                  disabled={readOnly || isBusy || r.testResult !== 'pass'}
                  title={
                    r.testResult !== 'pass'
                      ? '需先完成二供测试并将验证结果置为「通过」'
                      : '批准写入正式 AVL 清单'
                  }
                  onClick={() => onApproveAvl(r)}
                >
                  {isBusy ? '入库中…' : '批准入库 AVL'}
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [busyKey, onApproveAvl, readOnly],
  );

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      data-plm-certs-avl-section="true"
    >
      {/* Certs Section */}
      <div data-plm-table="certs">
        <CollectionView<PlmComplianceCert>
          label="产品与关键件合规认证"
          items={filteredCerts}
          getItemId={getCertId}
          columns={certColumns}
          searchable={false}
          filters={CERT_FILTERS}
          filterValues={certFilterValues}
          onFilterValuesChange={handleCertFilterChange}
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: 'compliance-certs' }}
          onActiveIdChange={handleCertActiveIdChange}
          emptyTitle="暂无合规认证记录"
          contextBar={
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13.5 }}>产品与关键件合规认证</strong>
              {certAlertTotal > 0 && (
                <StatusPill tone="warn">
                  {certStats.expiringSoonCount} 临期 · {certStats.expiredCount} 过期
                </StatusPill>
              )}
            </div>
          }
          actions={
            !readOnly ? (
              <Button
                type="button"
                size="sm"
                data-plm-drawer-trigger="true"
                onClick={() => onOpenCertDrawer(null)}
              >
                + 登记认证
              </Button>
            ) : undefined
          }
        />
      </div>

      {/* 2nd-Source AVL Qualification Section */}
      {avlGovernancePrompt && (
        <div className="cs-alert cs-alert--warning" style={{ margin: '0 0 4px' }}>
          <div>{avlGovernancePrompt.message}</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="plm-input"
              style={{ flex: '1 1 180px' }}
              placeholder="关联活动 ECN 编号（已发布物料必填，如 ECN-2026-041）"
              value={avlEcnNo}
              onChange={(e) => onAvlEcnNoChange(e.target.value)}
            />
            {avlGovernancePrompt.code === 'SOD_VIOLATION' && (
              <input
                type="text"
                className="plm-input"
                style={{ flex: '1 1 200px' }}
                placeholder="试点自审特批原因（至少 4 个字）"
                value={avlOverrideReason}
                onChange={(e) => onAvlOverrideReasonChange(e.target.value)}
              />
            )}
            <Button
              type="button"
              size="sm"
              disabled={
                busyKey === avlGovernancePrompt.rec.reqNo ||
                (avlGovernancePrompt.code === 'LIFECYCLE_LOCKED' && !avlEcnNo.trim()) ||
                (avlGovernancePrompt.code === 'SOD_VIOLATION' &&
                  avlOverrideReason.trim().length < 4)
              }
              onClick={() =>
                onApproveAvl(avlGovernancePrompt.rec, {
                  ecnNo: avlEcnNo,
                  overrideReason: avlOverrideReason,
                })
              }
            >
              确认提交入库
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCancelAvlPrompt}
            >
              取消
            </Button>
          </div>
        </div>
      )}

      <div data-plm-table="avl-qual">
        <CollectionView<PlmRequirementRecord>
          label="二供替代料认证队列"
          items={filteredAvl}
          getItemId={getAvlId}
          columns={avlColumns}
          searchable={false}
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: 'avl-qualification' }}
          onActiveIdChange={readOnly ? undefined : handleAvlActiveIdChange}
          emptyTitle="暂无二供认证记录，点击右上角「+ 登记二供认证」发起替代料验证队列"
          contextBar={
            <strong style={{ fontSize: 13.5 }}>二供替代料认证队列（AVL Qualification）</strong>
          }
          actions={
            !readOnly ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-plm-drawer-trigger="true"
                onClick={() => onOpenAvlDrawer(null)}
              >
                + 登记二供认证
              </Button>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}

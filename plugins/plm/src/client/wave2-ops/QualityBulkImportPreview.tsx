import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/table';
import React from 'react';
import type {
  BulkAvlImportResponse,
  BulkCertImportResponse,
} from '../../shared/wave2-ops/index';

export const WAVE2_TOKENS = {
  brand: 'var(--cs-brand)',
  border: 'var(--border)',
  surface: 'var(--card)',
  surfaceMuted: 'var(--muted)',
  textPrimary: 'var(--foreground)',
  textSecondary: 'var(--muted-foreground)',
  danger: 'var(--cs-danger-fg)',
  warning: 'var(--cs-warning-fg)',
  success: 'var(--cs-success-fg)',
  info: 'var(--primary)',
  neutral: 'var(--muted-foreground)',
} as const;

export const WAVE2_BORDER_1PX = `1px solid ${WAVE2_TOKENS.border}`;

const ACTION_BADGE_META: Record<
  'insert' | 'update' | 'error',
  { label: string; dot: string }
> = {
  insert: { label: '新增', dot: WAVE2_TOKENS.success },
  update: { label: '更新', dot: WAVE2_TOKENS.info },
  error: { label: '报错', dot: WAVE2_TOKENS.danger },
};

function StatusChip({ label, dotColor }: { label: string; dotColor: string }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '2px 8px',
        border: WAVE2_BORDER_1PX,
        borderRadius: 999,
        background: WAVE2_TOKENS.surface,
        fontSize: 12,
        fontWeight: 500,
        whiteSpace: 'nowrap',
      }}
    >
      <span
        aria-hidden="true"
        style={{ width: 6, height: 6, borderRadius: 999, background: dotColor }}
      />
      <span>{label}</span>
    </span>
  );
}

function MetricCard({
  label,
  value,
  dotColor,
  testId,
}: {
  label: string;
  value: number;
  dotColor: string;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: '8px 12px',
        border: WAVE2_BORDER_1PX,
        borderRadius: 8,
        background: WAVE2_TOKENS.surfaceMuted,
        minWidth: 96,
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          fontSize: 11.5,
          color: WAVE2_TOKENS.textSecondary,
        }}
      >
        <span
          aria-hidden="true"
          style={{ width: 6, height: 6, borderRadius: 999, background: dotColor }}
        />
        <span>{label}</span>
      </span>
      <strong style={{ fontSize: 16, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </strong>
    </div>
  );
}

type CertImportRow = BulkCertImportResponse['rows'][number];
type AvlImportRow = BulkAvlImportResponse['rows'][number];

const CERT_PREVIEW_COLUMNS: readonly WorkbenchColumn<CertImportRow>[] = [
  {
    key: 'rowIndex',
    header: '行号',
    cell: (r) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>#{r.rowIndex}</span>,
  },
  {
    key: 'certNo',
    header: '证书编号',
    cell: (r) => <span style={{ fontWeight: 500 }}>{r.certNo || '—'}</span>,
  },
  {
    key: 'certType',
    header: '类型',
    cell: (r) => <span style={{ color: WAVE2_TOKENS.textSecondary }}>{r.certType || '—'}</span>,
  },
  {
    key: 'material',
    header: '关联料号与到期状态',
    cell: (r) => (
      <div>
        <div>
          {r.material || '—'}
          {r.productName ? ` · ${r.productName}` : ''}
        </div>
        {r.expiryStatus ? (
          <div style={{ color: WAVE2_TOKENS.textSecondary }}>
            {r.expiryStatus === 'expired'
              ? `已过期 ${Math.abs(r.daysRemaining ?? 0)} 天`
              : r.expiryStatus === 'expiring_soon'
                ? `90 天临期预警（剩余 ${r.daysRemaining ?? 0} 天）`
                : `有效（剩余 ${r.daysRemaining ?? 0} 天）`}
          </div>
        ) : null}
      </div>
    ),
  },
  {
    key: 'action',
    header: '预检结果',
    cell: (r) => {
      const meta = ACTION_BADGE_META[r.action];
      return <StatusChip label={meta.label} dotColor={meta.dot} />;
    },
  },
  {
    key: 'errors',
    header: '说明',
    cell: (r) => (
      <span
        style={{
          color: r.errors.length > 0 ? WAVE2_TOKENS.danger : WAVE2_TOKENS.textSecondary,
        }}
      >
        {r.errors.length > 0 ? r.errors.join('；') : '通过'}
      </span>
    ),
  },
];

const AVL_PREVIEW_COLUMNS: readonly WorkbenchColumn<AvlImportRow>[] = [
  {
    key: 'rowIndex',
    header: '行号',
    cell: (r) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>#{r.rowIndex}</span>,
  },
  {
    key: 'sapCode',
    header: 'SAP 料号',
    cell: (r) => <span style={{ fontWeight: 500 }}>{r.sapCode || '—'}</span>,
  },
  {
    key: 'vendor',
    header: '供应商',
    cell: (r) => <span style={{ color: WAVE2_TOKENS.textSecondary }}>{r.vendor || '—'}</span>,
  },
  {
    key: 'role',
    header: '等级',
    cell: (r) => <span>{r.role ? `${r.role}供` : '—'}</span>,
  },
  {
    key: 'mpn',
    header: 'MPN',
    cell: (r) => <span>{r.mpn || '无 MPN'}</span>,
  },
  {
    key: 'status',
    header: '状态',
    cell: (r) => <span>{r.status || '—'}</span>,
  },
  {
    key: 'action',
    header: '预检结果',
    cell: (r) => {
      const meta = ACTION_BADGE_META[r.action];
      return <StatusChip label={meta.label} dotColor={meta.dot} />;
    },
  },
  {
    key: 'errors',
    header: '说明',
    cell: (r) => (
      <span
        style={{
          color: r.errors.length > 0 ? WAVE2_TOKENS.danger : WAVE2_TOKENS.textSecondary,
        }}
      >
        {r.errors.length > 0 ? r.errors.join('；') : '通过'}
      </span>
    ),
  },
];

export function QualityBulkImportPreview({
  preview,
}: {
  preview: BulkCertImportResponse | BulkAvlImportResponse;
}) {
  return (
    <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <MetricCard
          testId="preview-total"
          label="总行数"
          value={preview.totalRows}
          dotColor={WAVE2_TOKENS.neutral}
        />
        <MetricCard
          testId="preview-insert"
          label="预计新增"
          value={preview.insertCount}
          dotColor={WAVE2_TOKENS.success}
        />
        <MetricCard
          testId="preview-update"
          label="预计更新"
          value={preview.updateCount}
          dotColor={WAVE2_TOKENS.info}
        />
        <MetricCard
          testId="preview-error"
          label="报错行"
          value={preview.errorCount}
          dotColor={preview.errorCount > 0 ? WAVE2_TOKENS.danger : WAVE2_TOKENS.neutral}
        />
        {preview.kind === 'compliance_certs' ? (
          <>
            <MetricCard
              testId="preview-expiring"
              label="90 天临期"
              value={preview.expiringSoonCount}
              dotColor={preview.expiringSoonCount > 0 ? WAVE2_TOKENS.warning : WAVE2_TOKENS.neutral}
            />
            <MetricCard
              testId="preview-expired"
              label="已过期"
              value={preview.expiredCount}
              dotColor={preview.expiredCount > 0 ? WAVE2_TOKENS.danger : WAVE2_TOKENS.neutral}
            />
          </>
        ) : (
          <MetricCard
            testId="preview-affected-parts"
            label="涉及物料数"
            value={preview.affectedPartsCount}
            dotColor={WAVE2_TOKENS.info}
          />
        )}
      </div>

      <div
        data-testid="bulk-import-preview-table"
        style={{
          border: WAVE2_BORDER_1PX,
          borderRadius: 8,
          overflowX: 'auto',
          maxHeight: 300,
        }}
      >
        {preview.kind === 'compliance_certs' ? (
          <WorkbenchDataTable<CertImportRow>
            label="合规证书批量导入预检结果"
            rows={preview.rows}
            rowKey={(r) => r.rowIndex}
            columns={CERT_PREVIEW_COLUMNS}
            pagination={null}
            stickyHeader
            empty="暂无导入预检行"
          />
        ) : (
          <WorkbenchDataTable<AvlImportRow>
            label="AVL 批量导入预检结果"
            rows={preview.rows}
            rowKey={(r) => r.rowIndex}
            columns={AVL_PREVIEW_COLUMNS}
            pagination={null}
            stickyHeader
            empty="暂无导入预检行"
          />
        )}
      </div>
    </>
  );
}

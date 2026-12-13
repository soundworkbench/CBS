import React from 'react';
import type {
  BulkAvlImportResponse,
  BulkCertImportResponse,
} from '../../shared/wave2-ops/index';

export const WAVE2_TOKENS = {
  brand: 'var(--cs-brand)',
  border: 'var(--cs-border-subtle)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  danger: 'var(--cs-danger-fg)',
  warning: 'var(--cs-warning-fg)',
  success: 'var(--cs-success-fg)',
  info: 'var(--cs-info-fg)',
  neutral: 'var(--cs-muted)',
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

const TH_CELL: React.CSSProperties = {
  padding: '8px 10px',
  textAlign: 'left',
  borderBottom: WAVE2_BORDER_1PX,
  color: WAVE2_TOKENS.textSecondary,
  fontWeight: 600,
  whiteSpace: 'nowrap',
};

const TD_CELL: React.CSSProperties = {
  padding: '8px 10px',
  borderBottom: WAVE2_BORDER_1PX,
  verticalAlign: 'top',
};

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
        style={{
          border: WAVE2_BORDER_1PX,
          borderRadius: 8,
          overflowX: 'auto',
          maxHeight: 300,
        }}
      >
        <table
          data-testid="bulk-import-preview-table"
          style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}
        >
          <thead>
            <tr style={{ background: WAVE2_TOKENS.surfaceMuted }}>
              <th style={TH_CELL}>行号</th>
              <th style={TH_CELL}>
                {preview.kind === 'compliance_certs' ? '证书编号 / 类型' : 'SAP 料号 / 供应商'}
              </th>
              <th style={TH_CELL}>
                {preview.kind === 'compliance_certs' ? '关联料号与到期状态' : '等级 / MPN / 状态'}
              </th>
              <th style={TH_CELL}>预检结果</th>
              <th style={TH_CELL}>说明</th>
            </tr>
          </thead>
          <tbody>
            {preview.kind === 'compliance_certs'
              ? preview.rows.map((r) => {
                  const meta = ACTION_BADGE_META[r.action];
                  return (
                    <tr key={r.rowIndex}>
                      <td style={{ ...TD_CELL, fontVariantNumeric: 'tabular-nums' }}>
                        #{r.rowIndex}
                      </td>
                      <td style={TD_CELL}>
                        <div style={{ fontWeight: 500 }}>{r.certNo || '—'}</div>
                        <div style={{ color: WAVE2_TOKENS.textSecondary }}>
                          {r.certType || '—'}
                        </div>
                      </td>
                      <td style={TD_CELL}>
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
                      </td>
                      <td style={TD_CELL}>
                        <StatusChip label={meta.label} dotColor={meta.dot} />
                      </td>
                      <td
                        style={{
                          ...TD_CELL,
                          color:
                            r.errors.length > 0
                              ? WAVE2_TOKENS.danger
                              : WAVE2_TOKENS.textSecondary,
                        }}
                      >
                        {r.errors.length > 0 ? r.errors.join('；') : '通过'}
                      </td>
                    </tr>
                  );
                })
              : preview.rows.map((r) => {
                  const meta = ACTION_BADGE_META[r.action];
                  return (
                    <tr key={r.rowIndex}>
                      <td style={{ ...TD_CELL, fontVariantNumeric: 'tabular-nums' }}>
                        #{r.rowIndex}
                      </td>
                      <td style={TD_CELL}>
                        <div style={{ fontWeight: 500 }}>{r.sapCode || '—'}</div>
                        <div style={{ color: WAVE2_TOKENS.textSecondary }}>{r.vendor || '—'}</div>
                      </td>
                      <td style={TD_CELL}>
                        {r.role ? `${r.role}供` : '—'} · {r.mpn || '无 MPN'} · {r.status || '—'}
                      </td>
                      <td style={TD_CELL}>
                        <StatusChip label={meta.label} dotColor={meta.dot} />
                      </td>
                      <td
                        style={{
                          ...TD_CELL,
                          color:
                            r.errors.length > 0
                              ? WAVE2_TOKENS.danger
                              : WAVE2_TOKENS.textSecondary,
                        }}
                      >
                        {r.errors.length > 0 ? r.errors.join('；') : '通过'}
                      </td>
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>
    </>
  );
}

import React from 'react';
import { ShieldAlert } from 'lucide-react';
import type { SapWritebackStagingRecord } from '../../shared/wave4-readiness/index';
import {
  BORDER_SUBTLE,
  CARD_STYLE,
  formatShortDateTime,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './wave4ReadinessStyles';

export interface SapWritebackDetailCardProps {
  record: SapWritebackStagingRecord;
}

export function SapWritebackDetailCard({ record }: SapWritebackDetailCardProps) {
  return (
    <div style={CARD_STYLE} data-testid="sap-dryrun-detail-card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 10,
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>
          预演单详情：{record.staging_code}（{record.target_sap_code}）
        </div>
        <div style={{ fontSize: 12, color: TEXT_MUTED }}>
          预演时间：{formatShortDateTime(record.dry_run_diff_json.simulatedAt)} · 乐观锁 v
          {record.lock_version}
        </div>
      </div>

      <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginBottom: 10 }}>
        {record.dry_run_diff_json.summary}
      </div>

      {record.validation_errors_json.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <div
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--cs-danger-fg)',
              marginBottom: 6,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <ShieldAlert size={14} /> 字段级合规阻断项（{record.validation_errors_json.length}）
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {record.validation_errors_json.map((errItem, idx) => (
              <div
                key={`${errItem.code}-${idx}`}
                style={{
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--cs-border)',
                  background: 'var(--cs-danger-bg)',
                  fontSize: 12,
                  color: 'var(--cs-danger-fg)',
                }}
              >
                <strong>[{errItem.code}]</strong> {errItem.field} — {errItem.message}
              </div>
            ))}
          </div>
        </div>
      )}

      {record.dry_run_diff_json.fieldDiffs.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 6 }}>
            本地 PLM 主数据字段对比（仅对比，未写 SAP）
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 8,
            }}
          >
            {record.dry_run_diff_json.fieldDiffs.map((d) => (
              <div
                key={d.field}
                style={{
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: `1px solid ${BORDER_SUBTLE}`,
                  background: SURFACE_MUTED,
                  fontSize: 12,
                }}
              >
                <div style={{ fontWeight: 600, color: TEXT_PRIMARY }}>{d.field}</div>
                <div style={{ color: TEXT_MUTED, marginTop: 2 }}>
                  本地：{d.localPlmValue === null ? '无' : String(d.localPlmValue)} → 预演：
                  {d.proposedSapValue === null ? '无' : String(d.proposedSapValue)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {record.dry_run_diff_json.bomDiffs.length > 0 && (
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 6 }}>
            BOM 明细差异对比（{record.dry_run_diff_json.bomDiffs.length} 行）
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {record.dry_run_diff_json.bomDiffs.map((b, idx) => (
              <div
                key={`${b.childSapCode}-${idx}`}
                style={{
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: `1px solid ${BORDER_SUBTLE}`,
                  background: SURFACE_MUTED,
                  fontSize: 12,
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>
                  <strong>{b.childSapCode}</strong>
                  {b.substituteSapCode ? ` → 替代 ${b.substituteSapCode}` : ''} [{b.plant || '—'}
                  {b.itemNo ? ` #${b.itemNo}` : ''}] ({b.action}) 用量：{b.localQty ?? '无'} →{' '}
                  {b.proposedQty ?? '无'} {b.unit}
                </span>
                {b.riskFlags.length > 0 && (
                  <span style={{ color: 'var(--cs-danger-fg)', fontWeight: 600 }}>
                    {b.riskFlags.join(', ')}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

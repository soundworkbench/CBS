import React from 'react';
import { ChevronDown, ChevronRight, History } from 'lucide-react';
import {
  PART_AUDIT_SOURCE_LABELS,
  PLM_ENGINEERING_FIELD_LABELS,
  type PartAuditLogEntry,
  type PlmEngineeringFieldKey,
} from '../../shared/part-master/index.js';
import {
  BORDER_SUBTLE,
  CARD_STYLE,
  formatAuditTimestamp,
  formatDiffValue,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './partMasterShared.js';

export interface PartAuditHistorySectionProps {
  open: boolean;
  loading: boolean;
  loaded: boolean;
  logs: PartAuditLogEntry[];
  onToggle: () => void;
}

export function PartAuditHistorySection({
  open,
  loading,
  loaded,
  logs,
  onToggle,
}: PartAuditHistorySectionProps) {
  return (
    <section
      aria-label="工程修改审计历史"
      data-part-audit-section="true"
      style={CARD_STYLE}
    >
      <button
        type="button"
        data-part-audit-toggle="true"
        aria-expanded={open}
        onClick={onToggle}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
          border: 'none',
          background: 'transparent',
          padding: 0,
          cursor: 'pointer',
          color: TEXT_PRIMARY,
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <History size={14} color={TEXT_MUTED} />
          工程修改审计历史{loaded ? `（${logs.length}）` : ''}
        </span>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
      </button>

      {open && (
        <div
          data-part-audit-list="true"
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          {loading && <div style={{ fontSize: 12, color: TEXT_MUTED }}>正在加载审计记录…</div>}
          {!loading && logs.length === 0 && (
            <div style={{ fontSize: 12, color: TEXT_MUTED }}>暂无工程属性修改记录</div>
          )}
          {!loading &&
            logs.map((log, idx) => (
              <div
                key={log.id ?? `${log.changed_at}-${idx}`}
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: BORDER_SUBTLE,
                  backgroundColor: SURFACE_MUTED,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  fontSize: 12,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontWeight: 500, color: TEXT_PRIMARY }}>
                    {log.actor_name} · {PART_AUDIT_SOURCE_LABELS[log.source] ?? log.source}
                  </span>
                  <span style={{ fontSize: 11, color: TEXT_MUTED }}>
                    v{log.lock_version_before} → v{log.lock_version_after} ·{' '}
                    {formatAuditTimestamp(log.changed_at)}
                  </span>
                </div>
                {log.reason && (
                  <div style={{ fontSize: 11, color: TEXT_SECONDARY }}>说明：{log.reason}</div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {log.diff_json.map((d) => (
                    <div key={d.field} style={{ fontSize: 11, color: TEXT_SECONDARY }}>
                      <strong style={{ color: TEXT_PRIMARY }}>
                        {PLM_ENGINEERING_FIELD_LABELS[d.field as PlmEngineeringFieldKey] ?? d.field}
                      </strong>
                      ：{formatDiffValue(d.before)} → {formatDiffValue(d.after)}
                    </div>
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}
    </section>
  );
}

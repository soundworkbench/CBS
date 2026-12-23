import React from 'react';
import { ALLOWLIST_IDENTIFIER_TYPE_LABELS, getStandardRoleLabel, type AccessAllowlistRecord } from '../../shared/access-control/index';
import { AC_TOKENS, pillStyle, roleBadgeTone, secondaryBtnStyle, subtleDangerBtnStyle, tdStyle } from './accessControlStyles';

function formatTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  return dt.toISOString().replace('T', ' ').slice(0, 16);
}

export function TrialAllowlistRow({
  entry, busy, onEdit, onToggle,
}: {
  entry: AccessAllowlistRecord;
  busy: boolean;
  onEdit: (entry: AccessAllowlistRecord) => void;
  onToggle: (entry: AccessAllowlistRecord) => void;
}) {
  return (
    <tr aria-busy={busy}>
      <td style={tdStyle}>
        <span style={pillStyle('neutral')}>
          {ALLOWLIST_IDENTIFIER_TYPE_LABELS[entry.identifierType]}
        </span>
      </td>
      <td style={{ ...tdStyle, fontFamily: 'monospace', fontWeight: 500 }}>
        {entry.identifierValue}
      </td>
      <td style={tdStyle}>{entry.displayLabel || '—'}</td>
      <td style={tdStyle}>
        <span style={pillStyle(roleBadgeTone(entry.defaultRole))}>
          {getStandardRoleLabel(entry.defaultRole)}
        </span>
      </td>
      <td style={tdStyle}>
        <span style={pillStyle(entry.status === 'active' ? 'success' : 'danger')}>
          {entry.status === 'active' ? '已启用' : '已停用'}
        </span>
      </td>
      <td style={{ ...tdStyle, fontSize: '12px', color: AC_TOKENS.textSecondary }}>
        <div>{entry.updatedByName}</div>
        <div>{formatTime(entry.updatedAt)}</div>
      </td>
      <td style={tdStyle}>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            style={secondaryBtnStyle}
            disabled={busy}
            onClick={() => onEdit(entry)}
          >
            编辑
          </button>
          <button
            type="button"
            style={entry.status === 'active' ? subtleDangerBtnStyle : secondaryBtnStyle}
            disabled={busy}
            onClick={() => onToggle(entry)}
          >
            {busy ? '提交中…' : entry.status === 'active' ? '停用' : '启用'}
          </button>
        </div>
      </td>
    </tr>
  );
}

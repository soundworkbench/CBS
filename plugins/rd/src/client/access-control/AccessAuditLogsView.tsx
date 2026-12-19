import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { ScrollableTable } from '../ui/WorkbenchDensity';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ACCESS_AUDIT_EVENT_LABELS,
  ACCESS_AUDIT_EVENT_TYPES,
  type AccessAuditLogRecord,
} from '../../shared/access-control/index';
import { formatAccessRoles } from './MembersRolesView';
import { fetchAccessAuditLogsApi } from './accessControlApi';
import {
  AC_TOKENS,
  auditEventTone,
  bannerStyle,
  cardStyle,
  inputStyle,
  pillStyle,
  secondaryBtnStyle,
  tdStyle,
  thStyle,
} from './accessControlStyles';

export interface AccessAuditLogsViewProps {
  canManageAccess: boolean;
  refreshSignal?: number;
}

function formatDateTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  return dt.toISOString().replace('T', ' ').slice(0, 19);
}

function summarizeSnapshot(snap: Record<string, unknown> | null): string {
  if (!snap) return '—';
  const parts: string[] = [];
  if (Array.isArray(snap.roles)) {
    parts.push(`角色：${snap.roles.map(role => formatAccessRoles(String(role))).join('、') || '无'}`);
  }
  if (typeof snap.defaultRole === 'string') {
    parts.push(`初始角色：${formatAccessRoles(snap.defaultRole)}`);
  }
  if (typeof snap.status === 'string') {
    parts.push(`状态：${snap.status === 'active' ? '启用' : '停用'}`);
  }
  if (typeof snap.displayLabel === 'string' && snap.displayLabel) {
    parts.push(`标签：${snap.displayLabel}`);
  }
  if (parts.length > 0) return parts.join(' · ');
  const entries = Object.entries(snap)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`);
  return entries.length > 0 ? formatAccessRoles(entries.join(' · ')).slice(0, 120) : '—';
}

export const AccessAuditLogsView: React.FC<AccessAuditLogsViewProps> = ({
  canManageAccess,
  refreshSignal = 0,
}) => {
  const [items, setItems] = useState<AccessAuditLogRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [eventType, setEventType] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pageSize = 20;

  const loadLogs = useCallback(async () => {
    if (!canManageAccess) return;
    setLoading(true);
    setError(null);
    try {
      const resp = await fetchAccessAuditLogsApi({
        eventType: eventType || undefined,
        search: search.trim() || undefined,
        page,
        pageSize,
      });
      setItems(resp.items);
      setTotal(resp.total);
    } catch (err) {
      setError(errorText(err, '加载权限审计台账失败'));
    } finally {
      setLoading(false);
    }
  }, [canManageAccess, eventType, search, page, refreshSignal]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  if (!canManageAccess) {
    return (
      <div style={bannerStyle('warning')} data-testid="audit-readonly-notice">
        仅系统管理员和宿主管理员可查阅权限与敏感操作记录。
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={bannerStyle('info')}>
        系统会自动记录角色分配、角色回收和白名单变更。审计记录无法修改或删除。
      </div>

      {error && <div style={bannerStyle('error')}>{formatAccessRoles(error)}</div>}

      <div style={{ ...cardStyle, display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
        <RdSelect
          aria-label="筛选审计事件类型"
          value={eventType}
          onValueChange={(nextValue) => {
            setEventType(nextValue);
            setPage(1);
          }}
          style={inputStyle}
          options={[
            { value: '', label: '全部审计事件' },
            ...ACCESS_AUDIT_EVENT_TYPES.map((evt) => ({ value: evt, label: ACCESS_AUDIT_EVENT_LABELS[evt] })),
          ]}
        />

        <input
          type="text"
          aria-label="搜索审计日志"
          placeholder="搜索目标标识、操作角色或变更原因..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          style={{ ...inputStyle, minWidth: '240px', flex: '1 1 240px' }}
        />

        <button type="button" style={secondaryBtnStyle} onClick={() => void loadLogs()}>
          刷新台账
        </button>
      </div>

      <ScrollableTable label="权限审计记录" style={{ ...cardStyle, padding: 0 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={thStyle}>留痕时间</th>
              <th style={thStyle}>事件类型</th>
              <th style={thStyle}>操作角色</th>
              <th style={thStyle}>目标标识</th>
              <th style={thStyle}>变更前</th>
              <th style={thStyle}>变更后</th>
              <th style={thStyle}>变更原因</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} style={{ ...tdStyle, textAlign: 'center', color: AC_TOKENS.textMuted }}>
                  正在加载审计留痕...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ ...tdStyle, textAlign: 'center', color: AC_TOKENS.textMuted }}>
                  暂无匹配的权限变更审计记录
                </td>
              </tr>
            ) : (
              items.map((log) => {
                const beforeText = summarizeSnapshot(log.beforeJson);
                const afterText = summarizeSnapshot(log.afterJson);
                const reasonText = log.reason || '—';
                return (
                <tr key={log.id}>
                  <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: '12px', whiteSpace: 'nowrap' }}>
                    {formatDateTime(log.createdAt)}
                  </td>
                  <td className="rd-col-nowrap" style={tdStyle}>
                    <span style={pillStyle(auditEventTone(log.eventType))}>
                      {ACCESS_AUDIT_EVENT_LABELS[log.eventType]}
                    </span>
                  </td>
                  <td className="rd-col-nowrap" style={tdStyle}>
                    <div>{formatAccessRoles(log.actorRoleLabel)}</div>
                    {log.actorUserId && (
                      <div style={{ fontSize: '11px', color: AC_TOKENS.textMuted }}>
                        ID #{log.actorUserId}
                      </div>
                    )}
                  </td>
                  <td className="rd-col-nowrap" style={{ ...tdStyle, fontFamily: 'monospace', fontSize: '12px' }}>
                    {log.targetIdentifier || (log.targetUserId ? `user:${log.targetUserId}` : '—')}
                  </td>
                  <td style={{ ...tdStyle, fontSize: '12px', color: AC_TOKENS.textSecondary, maxWidth: '220px' }}>
                    <div className="rd-cell-clamp-2" title={beforeText}>{beforeText}</div>
                  </td>
                  <td style={{ ...tdStyle, fontSize: '12px', color: AC_TOKENS.textPrimary, maxWidth: '220px' }}>
                    <div className="rd-cell-clamp-2" title={afterText}>{afterText}</div>
                  </td>
                  <td style={{ ...tdStyle, fontSize: '12px', color: AC_TOKENS.textSecondary, maxWidth: '240px' }}>
                    <div className="rd-cell-clamp-2" title={reasonText}>{reasonText}</div>
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '10px 14px',
            fontSize: '12px',
            color: AC_TOKENS.textSecondary,
          }}
        >
          <span>
            共 {total} 条审计记录 · 第 {page} / {totalPages} 页
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              style={secondaryBtnStyle}
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </button>
            <button
              type="button"
              style={secondaryBtnStyle}
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              下一页
            </button>
          </div>
        </div>
      </ScrollableTable>
    </div>
  );
};

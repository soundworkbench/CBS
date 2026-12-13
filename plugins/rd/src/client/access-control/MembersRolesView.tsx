import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { ScrollableTable } from '../ui/WorkbenchDensity';
import { Overlay } from '../ui/Overlay';
import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  STANDARD_ROLE_DEFINITIONS,
  getStandardRoleLabel,
  type AccessMemberRecord,
  type StandardWorkbenchRole,
} from '../../shared/access-control/index';
import {
  fetchAccessMembersApi,
  updateAccessMemberRolesApi,
} from './accessControlApi';
import {
  AC_TOKENS,
  bannerStyle,
  cardStyle,
  inputStyle,
  modalBackdropStyle,
  modalCardStyle,
  pillStyle,
  primaryBtnStyle,
  roleBadgeTone,
  secondaryBtnStyle,
  tdStyle,
  thStyle,
} from './accessControlStyles';

export interface MembersRolesViewProps {
  currentUserId: string | null;
  canManageAccess: boolean;
  onMutated?: () => void;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  return dt.toISOString().replace('T', ' ').slice(0, 16);
}

export const MembersRolesView: React.FC<MembersRolesViewProps> = ({
  currentUserId,
  canManageAccess,
  onMutated,
}) => {
  const [members, setMembers] = useState<AccessMemberRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [roleCounts, setRoleCounts] = useState<Record<StandardWorkbenchRole, number>>({
    rd_builder: 0,
    rd_pmo: 0,
    plm_admin: 0,
    doc_control: 0,
    rd_member: 0,
    rd_viewer: 0,
  });
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [editingMember, setEditingMember] = useState<AccessMemberRecord | null>(null);
  const [draftRoles, setDraftRoles] = useState<StandardWorkbenchRole[]>([]);
  const [changeReason, setChangeReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const pageSize = 20;
  const keyword = search.trim();

  const [refreshVersion, setRefreshVersion] = useState(0);
  const loadedSearch = useRef('');
  const requestSeq = useRef(0);
  const roleDialogTitle = useId();
  const refreshMembers = () => setRefreshVersion((version) => version + 1);

  useLayoutEffect(() => {
    if (!canManageAccess) return;
    const seq = ++requestSeq.current;
    const current = () => seq === requestSeq.current;
    setLoading(true);
    setError(null);
    const load = async () => {
      loadedSearch.current = keyword;
      try {
        const resp = await fetchAccessMembersApi({
          role: roleFilter || undefined,
          search: keyword || undefined,
          page,
          pageSize,
        });
        if (!current()) return;
        setMembers(resp.items);
        setTotal(resp.total);
        setRoleCounts(resp.roleCounts);
      } catch (err) {
        if (current()) setError(errorText(err, '加载成员列表失败'));
      } finally {
        if (current()) setLoading(false);
      }
    };
    const timer = loadedSearch.current === keyword ? undefined : window.setTimeout(load, 180);
    if (timer === undefined) void load();
    return () => {
      requestSeq.current++;
      window.clearTimeout(timer);
    };
  }, [canManageAccess, roleFilter, keyword, page, refreshVersion]);

  const openRoleDrawer = (member: AccessMemberRecord) => {
    setEditingMember(member);
    setDraftRoles([...member.roles]);
    setChangeReason('');
    setModalError(null);
  };

  const toggleDraftRole = (code: StandardWorkbenchRole) => {
    setDraftRoles((prev) =>
      prev.includes(code) ? prev.filter((r) => r !== code) : [...prev, code],
    );
  };

  const isRemovingLastBuilder =
    Boolean(editingMember?.roles.includes('rd_builder')) &&
    !draftRoles.includes('rd_builder') &&
    roleCounts.rd_builder <= 1;

  const handleSaveRoles = async () => {
    if (!editingMember) return;
    setSaving(true);
    setModalError(null);
    try {
      await updateAccessMemberRolesApi({
        userId: editingMember.userId,
        roles: draftRoles,
        reason: changeReason.trim() || undefined,
      });
      setEditingMember(null);
      setFeedback(`已更新成员 #${editingMember.userId} 的标准角色并写入审计台账`);
      refreshMembers();
      onMutated?.();
    } catch (err) {
      setModalError(errorText(err, '保存角色变更失败'));
    } finally {
      setSaving(false);
    }
  };

  if (!canManageAccess) {
    return (
      <div style={bannerStyle('warning')} data-testid="members-readonly-notice">
        当前账号为只读或非系统管理员角色（仅限 rd_builder / admin 角色管理成员与分配权限）。可切换至「6 角色权限矩阵」查看各角色职责边界。
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {feedback && <div style={bannerStyle('success')}>{feedback}</div>}
      {error && <div style={bannerStyle('error')}>{error}</div>}

      <div style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
          <button
            type="button"
            style={{
              ...secondaryBtnStyle,
              backgroundColor: roleFilter === '' ? AC_TOKENS.primarySoft : AC_TOKENS.bgCard,
              color: roleFilter === '' ? AC_TOKENS.primary : AC_TOKENS.textPrimary,
              borderColor: roleFilter === '' ? AC_TOKENS.primaryBorder : AC_TOKENS.borderStrong,
            }}
            onClick={() => {
              setRoleFilter('');
              setPage(1);
            }}
          >
            全部角色
          </button>
          {STANDARD_ROLE_DEFINITIONS.map((roleDef) => {
            const active = roleFilter === roleDef.code;
            return (
              <button
                key={roleDef.code}
                type="button"
                style={{
                  ...secondaryBtnStyle,
                  backgroundColor: active ? AC_TOKENS.primarySoft : AC_TOKENS.bgCard,
                  color: active ? AC_TOKENS.primary : AC_TOKENS.textSecondary,
                  borderColor: active ? AC_TOKENS.primaryBorder : AC_TOKENS.borderStrong,
                }}
                onClick={() => {
                  setRoleFilter(roleDef.code);
                  setPage(1);
                }}
              >
                {roleDef.label} ({roleCounts[roleDef.code] ?? 0})
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            aria-label="搜索成员"
            placeholder="按真实姓名、用户 ID 或账号检索..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            style={{ ...inputStyle, minWidth: '260px', flex: '1 1 260px' }}
          />
          <button type="button" style={secondaryBtnStyle} onClick={refreshMembers}>
            刷新列表
          </button>
        </div>
      </div>

      <ScrollableTable label="成员台账" style={{ ...cardStyle, padding: 0 }}>
        <table aria-busy={loading} style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={thStyle}>用户 ID</th>
              <th style={thStyle}>成员姓名 / 账号</th>
              <th style={thStyle}>已分配标准角色</th>
              <th style={thStyle}>账号状态</th>
              <th style={thStyle}>最近登录</th>
              <th style={thStyle}>操作</th>
            </tr>
          </thead>
          <tbody>
            {members.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', color: AC_TOKENS.textMuted }}>
                  {loading ? '正在加载成员台账…' : '暂无匹配的研发成员记录'}
                </td>
              </tr>
            ) : (
              members.map((member) => (
                <tr key={member.userId}>
                  <td style={{ ...tdStyle, fontFamily: 'monospace' }}>
                    #{member.userId}
                    {currentUserId === member.userId && (
                      <span style={{ ...pillStyle('primary'), marginLeft: '6px' }}>当前本人</span>
                    )}
                  </td>
                  <td style={{ ...tdStyle, overflowWrap: 'anywhere' }}>
                    <div style={{ fontWeight: 600 }}>{member.displayName || member.username}</div>
                    {member.displayName && member.displayName !== member.username && (
                      <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted }}>{member.username}</div>
                    )}
                    {member.employeeNo && (
                      <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted }}>
                        工号：{member.employeeNo}
                      </div>
                    )}
                  </td>
                  <td style={tdStyle}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {member.roles.length === 0 ? (
                        <span style={pillStyle('neutral')}>未分配标准角色</span>
                      ) : (
                        member.roles.map((r) => (
                          <span key={r} style={pillStyle(roleBadgeTone(r))}>
                            {getStandardRoleLabel(r)}
                          </span>
                        ))
                      )}
                      {member.hasProtectedHostRole && (
                        <span style={pillStyle('neutral')} title="宿主特权角色受底层保护不可在此变更">
                          宿主特权受保护
                        </span>
                      )}
                    </div>
                  </td>
                  <td style={tdStyle}>
                    <span style={pillStyle(member.status === 'active' ? 'success' : 'danger')}>
                      {member.status === 'active' ? '正常' : '已停用'}
                    </span>
                  </td>
                  <td style={{ ...tdStyle, color: AC_TOKENS.textSecondary }}>
                    {formatDateTime(member.lastLoginAt)}
                  </td>
                  <td style={tdStyle}>
                    <button
                      type="button"
                      style={secondaryBtnStyle}
                      onClick={() => openRoleDrawer(member)}
                    >
                      调整角色
                    </button>
                  </td>
                </tr>
              ))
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
            共 {total} 名成员 · 第 {page} / {totalPages} 页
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

      {editingMember && (
        <Overlay style={modalBackdropStyle} onRequestClose={() => setEditingMember(null)} canClose={() => !(saving)} protectChanges aria-labelledby={roleDialogTitle}>
          <div style={modalCardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 id={roleDialogTitle} style={{ fontSize: '16px', fontWeight: 600, margin: 0 }}>
                  调整成员角色 · {editingMember.displayName?.trim() || editingMember.username || `#${editingMember.userId}`}
                </h2>
                <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted }}>
                  {editingMember.username && `账号 ${editingMember.username} · `}用户 ID #{editingMember.userId}
                </div>
                <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted, marginTop: '2px' }}>
                  仅可分配标准 6 角色；宿主特权角色 root / admin 受安全护栏隔离，禁止在此授予或移除。
                </div>
              </div>
              <button
                type="button"
                style={secondaryBtnStyle}
                onClick={dismissOverlayFromButton}
              >
                关闭
              </button>
            </div>

            {isRemovingLastBuilder && (
              <div style={bannerStyle('warning')} data-testid="last-builder-lockout-hint">
                防自锁护栏提示：当前系统仅剩最后一名系统管理员（rd_builder），取消勾选将被服务端拦截（409），请先为其他成员授予系统管理员角色后再降权。
              </div>
            )}

            {modalError && <div style={bannerStyle('error')}>{modalError}</div>}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {STANDARD_ROLE_DEFINITIONS.map((roleDef) => {
                const checked = draftRoles.includes(roleDef.code);
                return (
                  <label
                    key={roleDef.code}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '10px',
                      padding: '10px 12px',
                      borderRadius: AC_TOKENS.radiusControl,
                      border: `1px solid ${checked ? AC_TOKENS.primaryBorder : AC_TOKENS.border}`,
                      backgroundColor: checked ? AC_TOKENS.primarySoft : AC_TOKENS.bgCard,
                      cursor: 'pointer',
                    }}
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleDraftRole(roleDef.code)}
                      style={{ marginTop: '3px' }}
                    />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '13px', fontWeight: 600 }}>
                        {roleDef.label}{' '}
                        <span style={{ fontWeight: 400, color: AC_TOKENS.textMuted }}>
                          ({roleDef.code})
                        </span>
                      </div>
                      <div style={{ fontSize: '12px', color: AC_TOKENS.textSecondary, marginTop: '2px' }}>
                        {roleDef.summary}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '12px', fontWeight: 600, color: AC_TOKENS.textSecondary }}>
                变更原因（记入不可变审计台账）
              </label>
              <input
                type="text"
                placeholder="例如：项目推广试用开通研发成员权限"
                value={changeReason}
                onChange={(e) => setChangeReason(e.target.value)}
                style={inputStyle}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                style={secondaryBtnStyle}
                onClick={dismissOverlayFromButton}
              >
                取消
              </button>
              <button
                type="button"
                style={primaryBtnStyle}
                disabled={saving}
                onClick={() => void handleSaveRoles()}
              >
                {saving ? '保存中...' : '保存角色变更'}
              </button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
};

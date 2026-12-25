import { errorText } from '../api/feedback';
import { X } from 'lucide-react';
import { Button, Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { Overlay } from '../ui/Overlay';
import React, { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  STANDARD_ROLE_DEFINITIONS,
  getStandardRoleLabel,
  normalizeStandardRole,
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
} from './accessControlStyles';

export interface MembersRolesViewProps {
  currentUserId: string | null;
  canManageAccess: boolean;
  onMutated?: () => void;
}

// Older responses may include role codes in audit details and error messages.
export function formatAccessRoles(text: string): string {
  return text.replace(/\b[a-z_]+\b/g, (code) => {
    if (code === 'root') return '超级管理员';
    if (code === 'admin') return getStandardRoleLabel(code);
    const role = normalizeStandardRole(code);
    return role ? getStandardRoleLabel(role) : code;
  });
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
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const roleDialogTitle = useId();
  const refreshMembers = () => setRefreshVersion((version) => version + 1);

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  useLayoutEffect(() => {
    const grid = tableWrapRef.current?.querySelector('table, [role="grid"], [role="treegrid"]');
    if (grid) grid.setAttribute('aria-busy', String(loading));
  }, [loading, members.length]);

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

  const openRoleDrawer = useCallback((member: AccessMemberRecord) => {
    setEditingMember(member);
    setDraftRoles([...member.roles]);
    setChangeReason('');
    setModalError(null);
  }, []);

  const memberById = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);

  const handleDelegatedRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="columnheader"], .ag-header, .ag-selection-checkbox, .sw-cv-toolbar',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const matched = memberById.get(rowId);
      if (matched) openRoleDrawer(matched);
    },
    [memberById, openRoleDrawer],
  );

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

  const columns = useMemo<readonly CollectionColumnOption<AccessMemberRecord>[]>(() => [
    {
      key: 'userId',
      label: '用户 ID',
      width: 132,
      minWidth: 112,
      render: (member) => (
        <span style={{ fontFamily: 'monospace' }}>
          #{member.userId}
          {currentUserId === member.userId && (
            <span style={{ ...pillStyle('primary'), marginLeft: '6px' }}>当前本人</span>
          )}
        </span>
      ),
    },
    {
      key: 'member',
      label: '成员姓名 / 账号',
      primary: true,
      minWidth: 200,
      render: (member) => (
        <>
          <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
            {member.displayName || member.username}
          </div>
          {member.displayName && member.displayName !== member.username && (
            <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted, overflowWrap: 'anywhere' }}>
              {member.username}
            </div>
          )}
          {member.employeeNo && (
            <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted }}>
              工号：{member.employeeNo}
            </div>
          )}
        </>
      ),
    },
    {
      key: 'roles',
      label: '已分配标准角色',
      minWidth: 180,
      render: (member) => (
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
            <span style={pillStyle('neutral')} title="请在平台管理中调整此账号的管理员权限">
              平台权限受保护
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      label: '账号状态',
      width: 100,
      minWidth: 90,
      render: (member) => (
        <span style={pillStyle(member.status === 'active' ? 'success' : 'danger')}>
          {member.status === 'active' ? '正常' : '已停用'}
        </span>
      ),
    },
    {
      key: 'lastLoginAt',
      label: '最近登录',
      width: 148,
      minWidth: 132,
      render: (member) => (
        <span style={{ color: AC_TOKENS.textSecondary }}>{formatDateTime(member.lastLoginAt)}</span>
      ),
    },
    {
      key: 'actions',
      label: '操作',
      width: 112,
      minWidth: 104,
      render: (member) => (
        <button type="button" style={secondaryBtnStyle} onClick={() => openRoleDrawer(member)}>
          调整角色
        </button>
      ),
    },
  ], [currentUserId, openRoleDrawer]);

  if (!canManageAccess) {
    return (
      <div style={bannerStyle('warning')} data-testid="members-readonly-notice">
        仅系统管理员和宿主管理员可管理成员和分配权限。你可以在「权限矩阵」查看各角色的权限。
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {feedback && <div style={bannerStyle('success')}>{feedback}</div>}
      {error && <div style={bannerStyle('error')}>{formatAccessRoles(error)}</div>}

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

      <div ref={tableWrapRef} aria-busy={loading} onClick={handleDelegatedRowClick} style={{ ...cardStyle, padding: 0 }}>
        <CollectionView<AccessMemberRecord>
          label="成员台账"
          manual
          items={members}
          getItemId={(member) => member.userId}
          totalCount={total}
          columns={columns}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          loading={loading && members.length === 0}
          emptyTitle="暂无匹配的研发成员记录"
          footer={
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
          }
        />
      </div>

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
                  此处只能调整 6 种工作台角色，无法授予或移除超级管理员和宿主管理员权限。
                </div>
              </div>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭" onClick={dismissOverlayFromButton}>
                <X size={16} aria-hidden="true" />
              </Button>
            </div>

            {isRemovingLastBuilder && (
              <div style={bannerStyle('warning')} data-testid="last-builder-lockout-hint">
                这是最后一名系统管理员。请先将其他成员设为系统管理员，再移除此角色。
              </div>
            )}

            {modalError && <div style={bannerStyle('error')}>{formatAccessRoles(modalError)}</div>}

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
                        {roleDef.label}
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
                变更原因（记入操作审计）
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

import { errorText } from '../api/feedback';
import { X } from 'lucide-react';
import { Button, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { RdSelect } from '../ui/RdSelect';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { Overlay } from '../ui/Overlay';
import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ALLOWLIST_IDENTIFIER_TYPES,
  ALLOWLIST_IDENTIFIER_TYPE_LABELS,
  STANDARD_ROLE_DEFINITIONS,
  getStandardRoleLabel,
  type AccessAllowlistEntryInput,
  type AccessAllowlistRecord,
  type AllowlistIdentifierType,
  type StandardWorkbenchRole,
} from '../../shared/access-control/index';
import {
  fetchAccessAllowlistApi,
  toggleAccessAllowlistApi,
  upsertAccessAllowlistApi,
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
  subtleDangerBtnStyle,
} from './accessControlStyles';
import { formatAccessRoles } from './MembersRolesView';

function formatAllowlistTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  return dt.toISOString().replace('T', ' ').slice(0, 16);
}

interface AllowlistActionsCtx {
  busyRows: ReadonlySet<string>;
  onEdit: (entry: AccessAllowlistRecord) => void;
  onToggle: (entry: AccessAllowlistRecord) => void;
}
const AllowlistActionsContext = createContext<AllowlistActionsCtx | null>(null);

const AllowlistActionsCell: React.FC<{ entry: AccessAllowlistRecord }> = ({ entry }) => {
  const ctx = useContext(AllowlistActionsContext);
  const busy = ctx?.busyRows.has(entry.id) ?? false;
  return (
    <div style={{ display: 'flex', gap: '6px' }}>
      <button type="button" style={secondaryBtnStyle} disabled={busy} onClick={() => ctx?.onEdit(entry)}>编辑</button>
      <button
        type="button"
        style={entry.status === 'active' ? subtleDangerBtnStyle : secondaryBtnStyle}
        disabled={busy}
        onClick={() => ctx?.onToggle(entry)}
      >
        {busy ? '提交中…' : entry.status === 'active' ? '停用' : '启用'}
      </button>
    </div>
  );
};

export interface TrialAllowlistViewProps {
  canManageAccess: boolean;
  onMutated?: () => void;
}

type ModalMode = 'single' | 'batch';

export const TrialAllowlistView: React.FC<TrialAllowlistViewProps> = ({
  canManageAccess,
  onMutated,
}) => {
  const [items, setItems] = useState<AccessAllowlistRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({ total: 0, activeCount: 0, disabledCount: 0 });
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const pendingRows = useRef(new Set<string>());
  const [busyRows, setBusyRows] = useState<ReadonlySet<string>>(new Set());
  const loadSequence = useRef(0);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const refreshAllowlist = () => setRefreshVersion((n) => n + 1);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<ModalMode>('single');
  const [editingEntry, setEditingEntry] = useState<AccessAllowlistRecord | null>(null);
  const [identifierType, setIdentifierType] = useState<AllowlistIdentifierType>('email');
  const [identifierValue, setIdentifierValue] = useState('');
  const [batchText, setBatchText] = useState('');
  const [displayLabel, setDisplayLabel] = useState('');
  const [defaultRole, setDefaultRole] = useState<StandardWorkbenchRole>('rd_member');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const pageSize = 20;

  const loadAllowlist = useCallback(async () => {
    if (!canManageAccess) return;
    const seq = ++loadSequence.current;
    setLoading(true);
    setError(null);
    try {
      const resp = await fetchAccessAllowlistApi({
        identifierType: typeFilter || undefined,
        status: statusFilter || undefined,
        search: search.trim() || undefined,
        page,
        pageSize,
      });
      if (seq !== loadSequence.current) return;
      setItems(resp.items);
      setTotal(resp.total);
      setSummary(resp.summary);
    } catch (err) {
      if (seq === loadSequence.current) setError(errorText(err, '加载试用白名单失败'));
    } finally {
      if (seq === loadSequence.current) setLoading(false);
    }
  }, [canManageAccess, typeFilter, statusFilter, search, page]);
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);
  useLayoutEffect(() => {
    void loadAllowlist();
    return () => { loadSequence.current++; };
  }, [loadAllowlist, refreshVersion]);
  useLayoutEffect(() => {
    const grid = tableWrapRef.current?.querySelector('table, [role="grid"], [role="treegrid"]');
    if (grid) grid.setAttribute('aria-busy', String(loading));
  }, [loading, items.length]);
  const openCreateModal = () => {
    setEditingEntry(null);
    setModalMode('single');
    setIdentifierType('email');
    setIdentifierValue('');
    setBatchText('');
    setDisplayLabel('');
    setDefaultRole('rd_member');
    setNote('');
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = useCallback((entry: AccessAllowlistRecord) => {
    setEditingEntry(entry);
    setModalMode('single');
    setIdentifierType(entry.identifierType);
    setIdentifierValue(entry.identifierValue);
    setBatchText('');
    setDisplayLabel(entry.displayLabel);
    setDefaultRole(entry.defaultRole);
    setNote(entry.note);
    setModalError(null);
    setModalOpen(true);
  }, []);

  const itemById = useMemo(() => new Map(items.map((row) => [row.id, row])), [items]);
  const handleDelegatedRowClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target || target.closest('button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="columnheader"], .ag-header, .ag-selection-checkbox, .sw-cv-toolbar')) return;
    const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
    const matched = rowId ? itemById.get(rowId) : undefined;
    if (matched) openEditModal(matched);
  }, [itemById, openEditModal]);

  const handleSave = async () => {
    setSaving(true);
    setModalError(null);
    try {
      if (modalMode === 'batch' && !editingEntry) {
        const tokens = batchText
          .split(/[\r\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (tokens.length === 0) {
          setModalError('请至少粘贴一条有效准入标识（每行一条或逗号分隔）');
          setSaving(false);
          return;
        }
        const entries: AccessAllowlistEntryInput[] = tokens.map((val) => ({
          identifierType,
          identifierValue: val,
          displayLabel: displayLabel.trim() || undefined,
          defaultRole,
          status: 'active',
          note: note.trim() || undefined,
        }));
        const res = await upsertAccessAllowlistApi({
          entries,
          reason: note.trim() || '批量开通飞书试用准入白名单',
        });
        setFeedback(`批量导入完成：新增 ${res.createdCount} 条、更新 ${res.updatedCount} 条，立即生效`);
      } else {
        await upsertAccessAllowlistApi({
          id: editingEntry?.id,
          identifierType,
          identifierValue: identifierValue.trim(),
          displayLabel: displayLabel.trim() || undefined,
          defaultRole,
          status: editingEntry?.status ?? 'active',
          note: note.trim(),
          expectedLockVersion: editingEntry?.lockVersion,
          reason: editingEntry ? '更新试用白名单配置' : '开通飞书试用准入白名单',
        });
        setFeedback(editingEntry ? '白名单条目已更新并记录审计留痕' : '已开通试用白名单，立即生效');
      }
      setModalOpen(false);
      refreshAllowlist();
      onMutated?.();
    } catch (err) {
      setModalError(errorText(err, '保存白名单条目失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (entry: AccessAllowlistRecord) => {
    if (!canManageAccess || pendingRows.current.has(entry.id)) return;
    const nextStatus = entry.status === 'active' ? 'disabled' : 'active';
    if (nextStatus === 'disabled' && !window.confirm(
      `停用 ${ALLOWLIST_IDENTIFIER_TYPE_LABELS[entry.identifierType]} ${entry.identifierValue} 的试用准入？\n停用后，飞书登录将拦截命中此条目的账号。`,
    )) return;
    pendingRows.current.add(entry.id);
    setBusyRows(new Set(pendingRows.current));
    setError(null);
    try {
      const updated = await toggleAccessAllowlistApi({
        id: entry.id,
        status: nextStatus,
        expectedLockVersion: entry.lockVersion,
        reason: nextStatus === 'disabled' ? '管理员停用准入' : '管理员重新启用准入',
      });
      ++loadSequence.current;
      setItems((previous) => previous.map((row) => row.id === updated.id ? updated : row));
      setFeedback(nextStatus === 'disabled' ? '已停用该条试用准入' : '已重新启用该条试用准入');
      refreshAllowlist();
      onMutated?.();
    } catch (err) {
      setError(errorText(err, '切换白名单状态失败'));
    } finally {
      pendingRows.current.delete(entry.id);
      setBusyRows(new Set(pendingRows.current));
    }
  };

  const columns = useMemo<readonly CollectionColumnOption<AccessAllowlistRecord>[]>(() => [
    { key: 'identifierType', label: '标识类型', width: 120, minWidth: 104, render: (entry) => <span style={pillStyle('neutral')}>{ALLOWLIST_IDENTIFIER_TYPE_LABELS[entry.identifierType]}</span> },
    { key: 'identifierValue', label: '准入标识值', primary: true, minWidth: 180, render: (entry) => <span style={{ fontFamily: 'monospace', fontWeight: 500 }}>{entry.identifierValue}</span> },
    { key: 'displayLabel', label: '脱敏标签 / 部门', minWidth: 130, render: (entry) => entry.displayLabel || '—' },
    { key: 'defaultRole', label: '初始角色', width: 124, minWidth: 112, render: (entry) => <span style={pillStyle(roleBadgeTone(entry.defaultRole))}>{getStandardRoleLabel(entry.defaultRole)}</span> },
    {
      key: 'status',
      label: '状态',
      width: 96,
      minWidth: 88,
      render: (entry) => <span style={pillStyle(entry.status === 'active' ? 'success' : 'danger')}>{entry.status === 'active' ? '已启用' : '已停用'}</span>,
    },
    {
      key: 'updatedAt',
      label: '最近维护',
      width: 152,
      minWidth: 136,
      render: (entry) => (
        <div style={{ fontSize: '12px', color: AC_TOKENS.textSecondary }}>
          <div>{entry.updatedByName}</div>
          <div>{formatAllowlistTime(entry.updatedAt)}</div>
        </div>
      ),
    },
    { key: 'actions', label: '操作', width: 136, minWidth: 128, render: (entry) => <AllowlistActionsCell entry={entry} /> },
  ], []);

  const actionsCtxValue = useMemo<AllowlistActionsCtx>(
    () => ({ busyRows, onEdit: openEditModal, onToggle: (entry) => void handleToggle(entry) }),
    [busyRows, canManageAccess],
  );

  if (!canManageAccess) {
    return (
      <div style={bannerStyle('warning')} data-testid="allowlist-readonly-notice">
        仅系统管理员和宿主管理员可查看或编辑试用白名单。
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {feedback && <div style={bannerStyle('success')}>{feedback}</div>}
      {error && <div style={bannerStyle('error')}>{formatAccessRoles(error)}</div>}

      <div
        style={{
          ...cardStyle,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', flex: 1 }}>
          <span style={pillStyle('neutral')}>共 {summary.total} 条</span>
          <span style={pillStyle('success')}>已启用 {summary.activeCount}</span>
          <span style={pillStyle('danger')}>已停用 {summary.disabledCount}</span>

          <RdSelect
            aria-label="筛选标识类型"
            value={typeFilter}
            onValueChange={(nextValue) => {
              setTypeFilter(nextValue);
              setPage(1);
            }}
            style={inputStyle}
            options={[
              { value: '', label: '全部标识类型' },
              ...ALLOWLIST_IDENTIFIER_TYPES.map((t) => ({ value: t, label: ALLOWLIST_IDENTIFIER_TYPE_LABELS[t] })),
            ]}
          />

          <RdSelect
            aria-label="筛选状态"
            value={statusFilter}
            onValueChange={(nextValue) => {
              setStatusFilter(nextValue);
              setPage(1);
            }}
            style={inputStyle}
            options={[
              { value: '', label: '全部状态' },
              { value: 'active', label: '已启用' },
              { value: 'disabled', label: '已停用' },
            ]}
          />

          <input
            type="text"
            aria-label="搜索白名单"
            placeholder="搜索邮箱、飞书 ID、工号、部门或备注..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            style={{ ...inputStyle, minWidth: '220px', flex: '1 1 220px' }}
          />
        </div>

        <button
          type="button"
          style={modalOpen ? secondaryBtnStyle : primaryBtnStyle}
          onClick={openCreateModal}
        >
          开通试用准入
        </button>
      </div>

      <div ref={tableWrapRef} aria-busy={loading} onClick={handleDelegatedRowClick} style={{ ...cardStyle, padding: 0 }}>
        <AllowlistActionsContext.Provider value={actionsCtxValue}>
          <CollectionView<AccessAllowlistRecord>
            label="试用白名单"
            manual
            items={items}
            getItemId={(entry) => entry.id}
            totalCount={total}
            columns={columns}
            modes={['list']}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            searchable={false}
            loading={loading && items.length === 0}
            emptyTitle="暂无白名单条目。点击「开通试用准入」可单条添加或批量导入。"
            footer={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', fontSize: '12px', color: AC_TOKENS.textSecondary }}>
                <span>共 {total} 条 · 第 {page} / {totalPages} 页</span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" style={secondaryBtnStyle} disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>上一页</button>
                  <button type="button" style={secondaryBtnStyle} disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>下一页</button>
                </div>
              </div>
            }
          />
        </AllowlistActionsContext.Provider>
      </div>

      {modalOpen && (
        <Overlay style={modalBackdropStyle} onRequestClose={() => setModalOpen(false)} canClose={() => !(saving)} protectChanges aria-label="开通试用白名单">
          <div style={modalCardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: '16px', fontWeight: 600 }}>
                {editingEntry ? '编辑试用白名单条目' : '开通飞书试用准入白名单'}
              </div>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭" onClick={dismissOverlayFromButton}>
                <X size={16} aria-hidden="true" />
              </Button>
            </div>

            {!editingEntry && (
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  style={{
                    ...secondaryBtnStyle,
                    backgroundColor: modalMode === 'single' ? AC_TOKENS.primarySoft : AC_TOKENS.bgCard,
                    color: modalMode === 'single' ? AC_TOKENS.primary : AC_TOKENS.textSecondary,
                  }}
                  onClick={() => setModalMode('single')}
                >
                  单条开通
                </button>
                <button
                  type="button"
                  style={{
                    ...secondaryBtnStyle,
                    backgroundColor: modalMode === 'batch' ? AC_TOKENS.primarySoft : AC_TOKENS.bgCard,
                    color: modalMode === 'batch' ? AC_TOKENS.primary : AC_TOKENS.textSecondary,
                  }}
                  onClick={() => setModalMode('batch')}
                >
                  批量粘贴开通
                </button>
              </div>
            )}

            {modalError && <div style={bannerStyle('error')}>{formatAccessRoles(modalError)}</div>}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
                <span style={{ fontWeight: 600, color: AC_TOKENS.textSecondary }}>准入标识类型</span>
                <RdSelect
                  aria-label="准入标识类型"
                  value={identifierType}
                  onValueChange={(nextValue) => setIdentifierType(nextValue as AllowlistIdentifierType)}
                  style={inputStyle}
                  options={ALLOWLIST_IDENTIFIER_TYPES.map((t) => ({ value: t, label: ALLOWLIST_IDENTIFIER_TYPE_LABELS[t] }))}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
                <span style={{ fontWeight: 600, color: AC_TOKENS.textSecondary }}>首次登录初始角色</span>
                <RdSelect
                  aria-label="初始角色"
                  value={defaultRole}
                  onValueChange={(nextValue) => setDefaultRole(nextValue as StandardWorkbenchRole)}
                  style={inputStyle}
                  options={STANDARD_ROLE_DEFINITIONS.map((roleDef) => ({ value: roleDef.code, label: roleDef.label }))}
                />
              </label>
            </div>

            {modalMode === 'single' ? (
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
                <span style={{ fontWeight: 600, color: AC_TOKENS.textSecondary }}>准入标识值</span>
                <input
                  type="text"
                  aria-label="准入标识值"
                  placeholder={
                    identifierType === 'email'
                      ? '例如：user@example.com'
                      : identifierType === 'feishu_open_id'
                        ? '请输入飞书 Open ID 或 Union ID'
                        : identifierType === 'employee_no'
                          ? '例如：RD-1008'
                          : '例如：硬件研发一部'
                  }
                  value={identifierValue}
                  onChange={(e) => setIdentifierValue(e.target.value)}
                  style={inputStyle}
                />
              </label>
            ) : (
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
                <span style={{ fontWeight: 600, color: AC_TOKENS.textSecondary }}>
                  批量标识清单（每行一条或英文逗号分隔，单次最多 100 条）
                </span>
                <Textarea
                  aria-label="批量标识清单"
                  rows={5}
                  placeholder="每行输入一条企业邮箱、飞书 ID、受控工号或部门名称..."
                  value={batchText}
                  onChange={(e) => setBatchText(e.target.value)}
                  style={{ ...inputStyle, resize: 'vertical', fontFamily: 'monospace' }}
                />
              </label>
            )}

            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
              <span style={{ fontWeight: 600, color: AC_TOKENS.textSecondary }}>
                脱敏部门/岗位标签（不填个人隐私）
              </span>
              <input
                type="text"
                aria-label="脱敏标签"
                placeholder="例如：光学硬件组 / 外部联调观察员"
                value={displayLabel}
                onChange={(e) => setDisplayLabel(e.target.value)}
                style={inputStyle}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
              <span style={{ fontWeight: 600, color: AC_TOKENS.textSecondary }}>开通说明 / 备注</span>
              <input
                type="text"
                aria-label="白名单备注"
                placeholder="例如：2026 Q2 研发试用批次"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                style={inputStyle}
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" style={secondaryBtnStyle} onClick={dismissOverlayFromButton}>
                取消
              </button>
              <button
                type="button"
                style={primaryBtnStyle}
                disabled={saving}
                onClick={() => void handleSave()}
              >
                {saving ? '提交中...' : editingEntry ? '保存修改' : '确认开通'}
              </button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
};

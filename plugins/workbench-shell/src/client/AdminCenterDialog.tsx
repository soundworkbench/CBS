import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import {
  Badge, Button, Dialog, DialogClose, DialogContent, DialogDescription,
  DialogHeader, DialogTitle, Input, Label, Table, TableBody, TableCell, TableHead,
  TableHeader, TableRow, WorkbenchEmpty, WorkbenchError, WorkbenchLoading,
  WorkbenchTabs, buttonVariants, isRequestCancellation,
} from '@soundworkbench/workbench-kit';
import type { AdminDriftAudit } from '../shared/admin-drift';
import type { AdminPlatformOverview } from '../shared/admin-platform';
import type { WorkbenchDomain } from '../shared/registration';
import { FilterMenu, ToggleGroup, type Opt } from './AdminControls';
import { AdminFeedbackTab } from './AdminFeedbackTab';
import { AdminPlatformConfigTab, type PlatformConfigApi } from './AdminPlatformConfigTab';
import { errorStatus, formatDateTime, shellFallbackFetch } from './shell-fetch';

export interface AdminRoleItem {
  name: string; title: string; domain: string; securityLevel: 'privileged' | 'standard';
}
export interface AdminRolesResponse { items: AdminRoleItem[]; groups: Record<string, AdminRoleItem[]>; }
export interface AdminMemberItem {
  id: string; username: string; nickname: string; active: boolean; roles: string[]; domains: string[];
}
export interface AdminMembersResponse { items: AdminMemberItem[]; total: number; }
export type AllowlistIdentifierType = 'email' | 'feishu_open_id' | 'employee_no' | 'department';
export type AllowlistStatus = 'active' | 'disabled';
export interface AdminAllowlistEntry {
  id: string; identifierType: AllowlistIdentifierType; identifierValue: string;
  defaultRole: string; status: AllowlistStatus; lockVersion: number;
}
export interface AdminAllowlistResponse { available: boolean; items: AdminAllowlistEntry[]; total: number; }
export interface AdminAuditMetrics {
  activeMembers: number; activeAllowlist: number; allowlistAvailable: boolean;
  activeMcpKeys: number; incidents24h: number; registeredDomains: number; mcpTools: number;
}
export interface AdminAuditItem {
  category: 'governance' | 'mcp'; id: number | string; actor_user_id: string | number;
  action: string; target_type: string; target_id: string; status: 'ok' | 'denied' | 'error'; created_at: string;
}
export interface AdminAuditOverviewResponse { metrics: AdminAuditMetrics; items: AdminAuditItem[]; total: number; }

export interface ShellAdminApi extends PlatformConfigApi {
  adminDriftAudit?(signal?: AbortSignal): Promise<AdminDriftAudit>;
  adminPlatformOverview?(signal?: AbortSignal): Promise<AdminPlatformOverview>;
  adminListRoles?(signal?: AbortSignal): Promise<AdminRolesResponse>;
  adminListMembers?(params?: { keyword?: string; role?: string; domain?: string; limit?: number; offset?: number }, signal?: AbortSignal): Promise<AdminMembersResponse>;
  adminSetMemberRoles?(data: { userId: string; roles: string[]; expectedRoles?: string[] }, signal?: AbortSignal): Promise<{ userId: string; roles: string[] }>;
  adminListAllowlist?(params?: { keyword?: string; identifierType?: string; status?: string; limit?: number; offset?: number }, signal?: AbortSignal): Promise<AdminAllowlistResponse>;
  adminUpsertAllowlist?(data: { id?: string; identifierType: AllowlistIdentifierType; identifierValue: string; defaultRole?: string; status?: AllowlistStatus; lockVersion?: number }, signal?: AbortSignal): Promise<AdminAllowlistEntry>;
  adminToggleAllowlist?(data: { id: string; status: AllowlistStatus; lockVersion: number }, signal?: AbortSignal): Promise<AdminAllowlistEntry>;
  adminAuditOverview?(params?: { category?: 'governance' | 'mcp'; status?: 'ok' | 'denied' | 'error'; limit?: number; offset?: number }, signal?: AbortSignal): Promise<AdminAuditOverviewResponse>;
}

type AdminTab = 'members' | 'allowlist' | 'audit' | 'feedback' | 'config' | 'platform';
type Load<T> = { s: 'idle' | 'loading' | 'ready' | 'error'; d?: T };
const DOMAINS = ['platform', 'rd', 'qms', 'planning', 'insights', 'hub', 'crm', 'system'] as const;
const SAFE_ROLES: readonly Opt[] = ['rd_member', 'rd_viewer', 'rd_builder', 'rd_pmo', 'plm_admin', 'doc_control'].map(r => [r, r]);

function Metrics({ slot, items }: { slot: string; items: [string, string | number][] }) {
  return <div className="sw-admin-kpis" data-slot={slot}>
    {items.map(([label, val]) => (
      <div key={label} className="sw-admin-kpi"><span className="sw-mcp-label">{label}</span><strong>{val}</strong></div>
    ))}
  </div>;
}

function DataView({ state, empty, loading, error, retryLabel, onRetry, heads, rows }: {
  state: Load<unknown>; empty: string; loading: string; error: string; retryLabel: string;
  onRetry: () => void; heads: readonly string[]; rows: readonly { key: string; mid?: string; cells: readonly React.ReactNode[] }[];
}) {
  if (state.s === 'loading' && !state.d) return <WorkbenchLoading message={loading} />;
  if (state.s === 'error') return <WorkbenchError message={error} retryLabel={retryLabel} onRetry={onRetry} />;
  if (!rows.length) return <WorkbenchEmpty message={empty} />;
  return (
    <Table>
      <TableHeader><TableRow>{heads.map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
      <TableBody>
        {rows.map(r => <TableRow key={r.key} data-member-id={r.mid}>{r.cells.map((c, i) => <TableCell key={i}>{c}</TableCell>)}</TableRow>)}
      </TableBody>
    </Table>
  );
}

function conflictSnapshot(err: unknown): string[] | null {
  if (!err || typeof err !== 'object') return null;
  const raw = (err as { data?: unknown; response?: { data?: unknown } }).data ?? (err as { response?: { data?: unknown } }).response?.data;
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { roles?: unknown; member?: { roles?: unknown }; data?: { roles?: unknown } };
  const list = r.roles ?? r.member?.roles ?? r.data?.roles;
  return Array.isArray(list) && list.every(x => typeof x === 'string') ? [...list].sort() : null;
}

export interface AdminCenterDialogProps {
  api: ShellAdminApi; domains: readonly WorkbenchDomain[]; roles?: readonly string[];
  chinese: boolean; close: () => void; trigger: React.RefObject<HTMLButtonElement>;
  readOnly?: boolean; perspective?: boolean;
}

export function AdminCenterDialog({ api, domains, roles: viewerRoles, chinese, close, trigger, readOnly, perspective }: AdminCenterDialogProps) {
  const t = useCallback((zh: string, en: string) => (chinese ? zh : en), [chinese]);
  const isRoot = (viewerRoles ?? []).includes('root');
  const domainLabels = useMemo(() => {
    const m = new Map<string, string>([
      ['platform', t('底座平台', 'Platform')], ['rd', t('产品研发', 'R&D')], ['qms', t('质量管理', 'QMS')],
      ['planning', t('规划管理', 'Planning')], ['insights', t('经营洞察', 'Insights')],
      ['hub', t('经营总览', 'Hub')], ['crm', t('销售管理', 'CRM')], ['system', t('系统基础', 'System')],
    ]);
    for (const d of domains) m.set(d.id, d.shortName || d.displayTitle || d.id);
    return m;
  }, [domains, t]);
  const typeLabels: Record<AllowlistIdentifierType, string> = useMemo(() => ({
    email: t('邮箱', 'Email'), feishu_open_id: t('飞书 OpenID', 'OpenID'),
    employee_no: t('工号', 'ID'), department: t('部门', 'Dept'),
  }), [t]);

  const [tab, setTab] = useState<AdminTab>('members');
  const [rolesList, setRolesList] = useState<AdminRoleItem[]>([]);
  const [mf, setMf] = useState({ kw: '', dom: '', role: '' });
  const [mState, setMState] = useState<Load<AdminMembersResponse>>({ s: 'loading' });
  const [edit, setEdit] = useState<{ id: string; base: string[]; draft: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [rErr, setRErr] = useState<{ msg: string; conflict?: boolean } | null>(null);
  const editRef = useRef(edit);
  editRef.current = edit;

  const [af, setAf] = useState<{ kw: string; st: '' | AllowlistStatus }>({ kw: '', st: '' });
  const [aState, setAState] = useState<Load<AdminAllowlistResponse>>({ s: 'idle' });
  const [aForm, setAForm] = useState<{ type: AllowlistIdentifierType; val: string; role: string }>({ type: 'email', val: '', role: 'rd_member' });
  const [aBusy, setABusy] = useState(false);
  const [aErr, setAErr] = useState<string | null>(null);

  const [uf, setUf] = useState<{ cat: '' | 'governance' | 'mcp'; st: '' | 'ok' | 'denied' | 'error' }>({ cat: '', st: '' });
  const [uState, setUState] = useState<Load<AdminAuditOverviewResponse>>({ s: 'idle' });
  const [drift, setDrift] = useState<Load<AdminDriftAudit>>({ s: 'loading' });
  const [platform, setPlatform] = useState<Load<AdminPlatformOverview>>({ s: 'loading' });

  const call = useCallback(<T,>(action: keyof ShellAdminApi, method: 'GET' | 'POST', payload?: Record<string, unknown>, signal?: AbortSignal): Promise<T> => {
    const fn = api[action] as ((...args: unknown[]) => Promise<T>) | undefined;
    if (fn) return action === 'adminListRoles' || action === 'adminPlatformOverview' || action === 'adminDriftAudit' ? fn(signal) : fn(payload, signal);
    return shellFallbackFetch<T>(action, method, payload, signal);
  }, [api]);

  const read = useCallback(async <T,>(
    set: React.Dispatch<React.SetStateAction<Load<T>>>, action: keyof ShellAdminApi,
    params: Record<string, unknown>, signal?: AbortSignal, onDone?: (d: T) => void,
  ) => {
    set(p => ({ s: 'loading', d: p.d }));
    try {
      const d = await call<T>(action, 'GET', params, signal);
      if (signal?.aborted) return;
      set({ s: 'ready', d });
      onDone?.(d);
    } catch (e) {
      if (!isRequestCancellation(e) && !signal?.aborted) set({ s: 'error' });
    }
  }, [call]);

  const loadMembers = useCallback((f: typeof mf, signal?: AbortSignal, sync = false) => read<AdminMembersResponse>(
    setMState, 'adminListMembers',
    { ...(f.kw.trim() ? { keyword: f.kw.trim() } : {}), ...(f.dom ? { domain: f.dom } : {}), ...(f.role ? { role: f.role } : {}), limit: 50, offset: 0 },
    signal,
    d => {
      const cur = editRef.current;
      if (!sync || !cur) return;
      const fresh = d.items.find(m => m.id === cur.id);
      if (fresh) {
        const s = [...fresh.roles].sort();
        setEdit({ id: cur.id, base: s, draft: s });
      } else setEdit(null);
    },
  ), [read]);

  const loadAllowlist = useCallback((f: typeof af, signal?: AbortSignal) => read<AdminAllowlistResponse>(
    setAState, 'adminListAllowlist',
    { ...(f.kw.trim() ? { keyword: f.kw.trim() } : {}), ...(f.st ? { status: f.st } : {}), limit: 50, offset: 0 },
    signal,
  ), [read]);

  const loadAudit = useCallback((f: typeof uf, signal?: AbortSignal) => read<AdminAuditOverviewResponse>(
    setUState, 'adminAuditOverview',
    { ...(f.cat ? { category: f.cat } : {}), ...(f.st ? { status: f.st } : {}), limit: 50, offset: 0 },
    signal,
  ), [read]);

  useEffect(() => {
    const c = new AbortController();
    void call<AdminRolesResponse>('adminListRoles', 'GET', undefined, c.signal)
      .then(d => { if (!c.signal.aborted) setRolesList(d.items ?? []); }).catch(() => undefined);
    return () => c.abort();
  }, [call]);

  useEffect(() => {
    const c = new AbortController();
    if (tab === 'members') void loadMembers(mf, c.signal);
    else if (tab === 'allowlist') void loadAllowlist(af, c.signal);
    else if (tab === 'audit') void loadAudit(uf, c.signal);
    else if (tab === 'platform') {
      void read(setPlatform, 'adminPlatformOverview', {}, c.signal);
      void read(setDrift, 'adminDriftAudit', {}, c.signal);
    }
    return () => c.abort();
  }, [tab, mf, af, uf, loadMembers, loadAllowlist, loadAudit, read]);

  const editingMember = edit ? mState.d?.items.find(m => m.id === edit.id) ?? null : null;

  const saveRoles = async () => {
    if (!edit) return;
    if (!edit.draft.length) { setRErr({ msg: t('请至少保留一个角色。', 'Select a role.') }); return; }
    setSaving(true); setRErr(null);
    try {
      await call('adminSetMemberRoles', 'POST', { userId: edit.id, roles: [...edit.draft].sort(), expectedRoles: [...edit.base].sort() });
      setEdit(null);
      await loadMembers(mf);
    } catch (e) {
      const code = errorStatus(e);
      if (code === 409) {
        setRErr({ msg: t('成员角色已被其他管理员更新，已自动同步最新权限，请确认后重新保存。', 'Roles changed. Synced latest; retry.'), conflict: true });
        const snap = conflictSnapshot(e);
        if (snap) setEdit(p => p ? { id: p.id, base: snap, draft: snap } : null);
        await loadMembers(mf, undefined, true);
      } else setRErr({ msg: code === 403 ? t('无权变更该角色或移除自己的管理员权限。', 'Forbidden.') : t('保存失败，请稍后重试。', 'Save failed.') });
    } finally { setSaving(false); }
  };

  const refreshMembers = () => { setRErr(null); void loadMembers(mf, undefined, true); };

  const addAllowlist = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = aForm.val.trim();
    if (!v || v.includes('*')) { setAErr(t('请输入有效的标识值（不支持通配符）。', 'Invalid value.')); return; }
    setABusy(true); setAErr(null);
    try {
      await call('adminUpsertAllowlist', 'POST', { identifierType: aForm.type, identifierValue: v, defaultRole: aForm.role, status: 'active' });
      setAForm(p => ({ ...p, val: '' }));
      await loadAllowlist(af);
    } catch (err) {
      const c = errorStatus(err);
      setAErr(c === 409 ? t('该白名单标识已存在。', 'Duplicate.') : c === 400 ? t('标识格式无效。', 'Invalid.') : t('保存失败，请稍后重试。', 'Save failed.'));
    } finally { setABusy(false); }
  };

  const toggleAllowlist = async (entry: AdminAllowlistEntry) => {
    setABusy(true); setAErr(null);
    try {
      await call('adminToggleAllowlist', 'POST', { id: entry.id, status: entry.status === 'active' ? 'disabled' : 'active', lockVersion: entry.lockVersion });
      await loadAllowlist(af);
    } catch (err) {
      if (errorStatus(err) === 409) { setAErr(t('白名单记录已被更新，已刷新最新状态。', 'Refreshed.')); await loadAllowlist(af); }
      else setAErr(t('保存失败，请稍后重试。', 'Save failed.'));
    } finally { setABusy(false); }
  };

  const domainOpts: Opt[] = useMemo(() => [['', t('全部工作台', 'All')], ...DOMAINS.map(id => [id, domainLabels.get(id) ?? id] as Opt)], [domainLabels, t]);
  const roleOpts: Opt[] = useMemo(() => [['', t('全部角色', 'All')], ...rolesList.map(r => [r.name, r.title || r.name] as Opt)], [rolesList, t]);
  const typeOpts: Opt[] = useMemo(() => (Object.entries(typeLabels) as Opt[]), [typeLabels]);
  const retry = t('重试', 'Retry');
  const refresh = t('刷新', 'Refresh');
  const stats = drift.d?.metrics;
  const risks = { high: t('高风险', 'High'), medium: t('中风险', 'Medium'), low: t('低风险', 'Low') };
  const findings = {
    departed_with_access: [t('离职或停用仍有权限', 'Inactive account'), t('撤销访问', 'Revoke access')],
    service_overprivileged: [t('服务账号权限过高', 'Elevated service'), t('缩减权限', 'Reduce access')],
    ghost_or_unnamed: [t('孤立或未命名账号', 'Unknown account'), t('核实身份', 'Verify owner')],
    cross_dept_drift: [t('超出部门基线', 'Outside baseline'), t('回收或特批', 'Revoke or approve')],
    mcp_denied_spike: [t('MCP 拒绝激增', 'MCP denials'), t('检查调用记录', 'Review logs')],
    exception_expiring: [t('特批即将到期', 'Expiring'), t('复核续期', 'Review renewal')],
  };
  const statuses = {
    active: t('运行中', 'Active'), installed_unused: t('已安装待复用', 'Installed, inactive'),
    custom_supplement: t('托管增强', 'Managed extension'),
  };

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="sw-modal sw-mcp-dialog sw-admin-dialog" showCloseButton={false}
        onCloseAutoFocus={e => { e.preventDefault(); trigger.current?.focus(); }}>
        <DialogHeader className="sw-mcp-header">
          <div className="sw-mcp-title-row"><ShieldCheck size={18} strokeWidth={1.8} aria-hidden /><DialogTitle>{t('系统管理', 'System admin')}</DialogTitle></div>
          <DialogDescription>{t('管理成员权限、登录白名单与问题反馈，查看安全审计和底座能力。', 'Manage roles, allowlist and feedback. Review audits and platform capabilities.')}</DialogDescription>
        </DialogHeader>
        <DialogClose className="sw-modal-close" aria-label={t('关闭', 'Close')}><X size={16} aria-hidden /></DialogClose>
        <div className="sw-mcp-tabs">
          <WorkbenchTabs<AdminTab> value={tab} onChange={setTab} label={t('管理中心页签', 'Tabs')}
            items={[
              { key: 'members', label: t('成员与权限', 'Members') }, { key: 'allowlist', label: t('登录白名单', 'Allowlist') },
              { key: 'audit', label: t('安全审计', 'Audit') }, { key: 'feedback', label: t('问题反馈', 'Feedback') },
              { key: 'config', label: t('平台配置', 'Config') }, { key: 'platform', label: t('底座能力', 'Platform') },
            ]} />
        </div>

        <div className="sw-mcp-body">
          {tab === 'feedback' && <AdminFeedbackTab domains={domains} chinese={chinese} />}
          {tab === 'config' && <AdminPlatformConfigTab api={api} roles={viewerRoles} chinese={chinese} readOnly={readOnly} perspective={perspective} />}
          {tab === 'platform' && (
            <div className="sw-mcp-section" data-slot="admin-panel-platform">
              {platform.d && <Metrics slot="admin-platform-metrics" items={[
                [t('原生插件运行中', 'Active native plugins'), platform.d.metrics.nativeActive ?? '—'],
                [statuses.installed_unused, platform.d.metrics.nativeUnused ?? '—'],
                [t('业务工作台数', 'Workbenches'), platform.d.metrics.workbenches],
                [t('数据表总数', 'Collections'), platform.d.tables?.total ?? '—'],
              ]} />}
              <DataView state={platform} loading={t('正在加载底座能力…', 'Loading…')} error={t('底座能力加载失败。', 'Failed to load capabilities.')}
                empty={t('暂无能力信息。', 'No capabilities.')} retryLabel={retry}
                onRetry={() => void read(setPlatform, 'adminPlatformOverview', {})}
                heads={[t('能力域', 'Capability'), t('底座对应模块', 'Module'), t('当前状态', 'Status'), t('复用说明', 'Usage')]}
                rows={(platform.d?.capabilities ?? []).map(c => ({
                  key: c.titleEn, cells: [
                    t(c.title, c.titleEn), <code className="sw-mcp-code">{c.module}</code>,
                    <Badge variant={c.status === 'active' ? 'default' : c.status === 'installed_unused' ? 'outline' : 'secondary'}>{statuses[c.status]}</Badge>,
                    t(c.description, c.descriptionEn),
                  ],
                }))} />
              {platform.d?.nativeAdminPath === '/admin' && <div className="sw-admin-bar">
                <a className={buttonVariants({ size: 'sm' })} href="/admin?manage=1" target="_blank" rel="noopener noreferrer">
                  {t('打开 NocoBase 原生后台 ↗', 'Open NocoBase admin ↗')}
                </a>
                <span className="sw-mcp-muted">{t('用于底层数据表结构、细粒度权限、工作流编排与系统备份恢复',
                  'Manage schemas, permissions, workflows, backups and recovery.')}</span>
              </div>}
              <strong>{t('权限偏离雷达', 'Role drift')}</strong>
              {stats && <Metrics slot="admin-drift-metrics" items={[
                [t('合规率', 'Compliance'), stats.complianceRate + '%'],
                [risks.high, stats.highCount], [risks.medium, stats.mediumCount], [risks.low, stats.lowCount],
              ]} />}
              <DataView state={drift} loading={t('正在核对权限…', 'Checking…')} error={t('权限核对失败', 'Audit failed')}
                onRetry={() => void read(setDrift, 'adminDriftAudit', {})} retryLabel={retry}
                empty={t('暂无偏离', 'No drift')}
                heads={[t('对象', 'Account'), typeLabels.department, t('偏离类型', 'Finding'), t('当前权限与建议', 'Access and action'), t('风险等级', 'Risk')]}
                rows={(drift.d?.items ?? []).map((item, i) => {
                  const [label, advice] = findings[item.type];
                  return { key: String(i), cells: [item.subject, domainLabels.get(item.department) || '—', label,
                    (item.permissions.join(', ') || '—') + ' · ' + advice, risks[item.risk]] };
                })} />
              {stats && <>
                <strong>{t('有效特批', 'Active exceptions')} · {t('7 天内到期', 'Due in 7 days')} {stats.expiringExceptions}</strong>
                <DataView state={drift} loading="" error="" onRetry={() => {}} retryLabel={retry}
                  empty={t('暂无有效特批', 'None')}
                  heads={[t('对象', 'Account'), t('角色', 'Role'), t('到期时间', 'Expires'), t('状态', 'Status')]}
                  rows={drift.d!.exceptions.map(e => ({ key: e.id, cells: [e.subject, e.roleName,
                    formatDateTime(e.expiresAt, chinese, '—'), e.expiring ? t('即将到期', 'Expiring') : t('有效', 'Active')] }))} />
              </>}
            </div>
          )}
          {tab === 'members' && (
            <div className="sw-mcp-section" data-slot="admin-panel-members">
              <div className="sw-admin-bar">
                <div className="sw-mcp-search-box sw-admin-grow">
                  <Search size={15} aria-hidden className="sw-mcp-search-icon" />
                  <Input aria-label={t('搜索成员', 'Search')} placeholder={t('搜索成员姓名、用户名或 ID', 'Search')} value={mf.kw} onChange={e => setMf(p => ({ ...p, kw: e.target.value }))} />
                </div>
                <FilterMenu label={t('按工作台筛选', 'Workbench')} value={mf.dom} options={domainOpts} onChange={dom => setMf(p => ({ ...p, dom }))} />
                <FilterMenu label={t('按角色筛选', 'Role')} value={mf.role} options={roleOpts} onChange={role => setMf(p => ({ ...p, role }))} />
                <Button type="button" variant="ghost" size="sm" aria-label={refresh} onClick={refreshMembers} disabled={mState.s === 'loading'}><RefreshCw size={14} aria-hidden /></Button>
              </div>

              {editingMember && edit && (
                <section className="sw-mcp-create-form" data-slot="admin-role-editor">
                  <div className="sw-mcp-list-bar">
                    <div className="sw-mcp-list-heading"><span>{t('编辑成员角色', 'Edit roles')}</span><Badge variant="outline">{editingMember.nickname || editingMember.username || editingMember.id}</Badge></div>
                    <div className="sw-mcp-list-controls">
                      <Button type="button" variant="ghost" size="sm" onClick={() => { setEdit(null); setRErr(null); }}>{t('取消', 'Cancel')}</Button>
                      <Button type="button" size="sm" disabled={saving} onClick={() => void saveRoles()}>{saving ? t('保存中…', 'Saving…') : t('保存角色', 'Save')}</Button>
                    </div>
                  </div>
                  {rErr && <div className="sw-admin-err" role="alert" data-conflict={rErr.conflict ? 'true' : undefined}>{rErr.msg}</div>}
                  <div className="sw-admin-chips" role="group" aria-label={t('编辑成员角色', 'Edit roles')}>
                    {rolesList.map(r => {
                      const on = edit.draft.includes(r.name);
                      return (
                        <Button key={r.name} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on}
                          disabled={saving || (r.name === 'root' && !isRoot)}
                          onClick={() => { setRErr(null); setEdit(p => p ? { ...p, draft: p.draft.includes(r.name) ? p.draft.filter(x => x !== r.name) : [...p.draft, r.name].sort() } : null); }}>
                          {r.title || r.name}{r.securityLevel === 'privileged' ? ` · ${t('高权限', 'Admin')}` : ''}
                        </Button>
                      );
                    })}
                  </div>
                </section>
              )}

              <DataView state={mState} loading={t('正在加载成员列表…', 'Loading…')} error={t('成员列表加载失败，请重试。', 'Failed.')}
                empty={t('未找到匹配的成员。', 'Empty.')} retryLabel={retry} onRetry={refreshMembers}
                heads={[t('成员', 'Member'), t('状态', 'Status'), t('角色', 'Roles'), t('覆盖工作台', 'Domains'), t('操作', 'Actions')]}
                rows={(mState.d?.items ?? []).map(m => ({
                  key: m.id, mid: m.id,
                  cells: [
                    <div className="sw-admin-col"><strong>{m.nickname || m.username || m.id}</strong><span className="sw-mcp-muted">{m.username || `#${m.id}`}</span></div>,
                    <Badge variant={m.active ? 'secondary' : 'outline'}>{m.active ? t('启用', 'Active') : t('停用', 'Off')}</Badge>,
                    <div className="sw-admin-chips">{m.roles.map(r => <Badge key={r} variant={r === 'root' || r === 'admin' ? 'default' : 'secondary'}>{r}</Badge>)}</div>,
                    <div className="sw-admin-chips">{m.domains.map(d => <Badge key={d} variant="outline">{domainLabels.get(d) ?? d}</Badge>)}</div>,
                    <Button type="button" variant="outline" size="sm" onClick={() => { const s = [...m.roles].sort(); setEdit({ id: m.id, base: s, draft: s }); setRErr(null); }}>{t('编辑角色', 'Edit')}</Button>,
                  ],
                }))} />
            </div>
          )}

          {tab === 'allowlist' && (
            <div className="sw-mcp-section" data-slot="admin-panel-allowlist">
              {aState.d && !aState.d.available ? <WorkbenchEmpty message={t('当前环境未启用 OIDC 动态白名单表。', 'Unavailable.')} /> : <>
                <form className="sw-mcp-create-form" onSubmit={addAllowlist} noValidate>
                  <div className="sw-mcp-create-title">{t('新增白名单规则', 'Add rule')}</div>
                  <div className="sw-mcp-create-grid">
                    <div className="sw-mcp-input-group sw-admin-sm">
                      <span className="sw-mcp-label">{t('标识类型', 'Type')}</span>
                      <FilterMenu label={t('标识类型', 'Type')} value={aForm.type} options={typeOpts} onChange={type => setAForm(p => ({ ...p, type: type as AllowlistIdentifierType }))} />
                    </div>
                    <div className="sw-mcp-input-group">
                      <Label htmlFor="sw-admin-allow-val">{t('标识值', 'Value')}</Label>
                      <Input id="sw-admin-allow-val" value={aForm.val} onChange={e => { setAForm(p => ({ ...p, val: e.target.value })); if (aErr) setAErr(null); }}
                        placeholder={t('例如：user@example.com 或工号', 'user@example.com')} disabled={aBusy} />
                    </div>
                    <div className="sw-mcp-input-group sw-admin-sm">
                      <span className="sw-mcp-label">{t('默认角色', 'Role')}</span>
                      <FilterMenu label={t('默认角色', 'Role')} value={aForm.role} options={SAFE_ROLES} onChange={role => setAForm(p => ({ ...p, role }))} />
                    </div>
                    <div className="sw-mcp-create-submit">
                      <Button type="submit" disabled={aBusy}><Plus size={14} aria-hidden /><span>{aBusy ? t('提交中…', 'Saving…') : t('添加规则', 'Add')}</span></Button>
                    </div>
                  </div>
                  {aErr && <p className="sw-mcp-inline-error" role="alert">{aErr}</p>}
                </form>
                <div className="sw-admin-bar">
                  <div className="sw-mcp-search-box sw-admin-grow">
                    <Search size={15} aria-hidden className="sw-mcp-search-icon" />
                    <Input aria-label={t('搜索白名单', 'Search')} placeholder={t('搜索白名单标识', 'Search')} value={af.kw} onChange={e => setAf(p => ({ ...p, kw: e.target.value }))} />
                  </div>
                  <ToggleGroup label={t('状态', 'Status')} value={af.st} onChange={st => setAf(p => ({ ...p, st }))}
                    options={[['', t('全部', 'All')], ['active', t('生效中', 'Active')], ['disabled', t('已停用', 'Off')]]} />
                  <Button type="button" variant="ghost" size="sm" aria-label={refresh} onClick={() => void loadAllowlist(af)} disabled={aState.s === 'loading'}><RefreshCw size={14} aria-hidden /></Button>
                </div>
                <DataView state={aState} loading={t('正在加载登录白名单…', 'Loading…')} error={t('登录白名单加载失败，请重试。', 'Failed.')}
                  empty={t('暂无白名单规则。', 'Empty.')} retryLabel={retry} onRetry={() => void loadAllowlist(af)}
                  heads={[t('类型', 'Type'), t('标识值', 'Value'), t('默认角色', 'Role'), t('状态', 'Status'), t('操作', 'Actions')]}
                  rows={(aState.d?.items ?? []).map(e => ({
                    key: e.id,
                    cells: [
                      typeLabels[e.identifierType] ?? e.identifierType,
                      <code className="sw-mcp-code">{e.identifierValue}</code>,
                      <Badge variant="secondary">{e.defaultRole}</Badge>,
                      <Badge variant={e.status === 'active' ? 'default' : 'outline'}>{e.status === 'active' ? t('生效中', 'Active') : t('已停用', 'Off')}</Badge>,
                      <Button type="button" variant="outline" size="sm" disabled={aBusy} onClick={() => void toggleAllowlist(e)}>{e.status === 'active' ? t('停用', 'Disable') : t('启用', 'Enable')}</Button>,
                    ],
                  }))} />
              </>}
            </div>
          )}

          {tab === 'audit' && (
            <div className="sw-mcp-section" data-slot="admin-panel-audit">
              {uState.d?.metrics && (
                <Metrics slot="admin-posture-metrics" items={[
                    [t('活跃成员', 'Members'), uState.d.metrics.activeMembers],
                    [t('生效白名单', 'Allowlist'), uState.d.metrics.allowlistAvailable ? uState.d.metrics.activeAllowlist : '—'],
                    [t('有效 MCP 密钥', 'MCP keys'), uState.d.metrics.activeMcpKeys],
                    [t('24h 拦截/异常', 'Alerts'), uState.d.metrics.incidents24h],
                    [t('已注册工作台', 'Domains'), uState.d.metrics.registeredDomains],
                    [t('MCP 工具数', 'Tools'), uState.d.metrics.mcpTools],
                ]} />
              )}
              <div className="sw-admin-bar">
                <ToggleGroup label={t('分类', 'Cat')} value={uf.cat} onChange={cat => setUf(p => ({ ...p, cat }))}
                  options={[['', t('全部分类', 'All')], ['governance', t('治理变更', 'Gov')], ['mcp', t('MCP 调用', 'MCP')]]} />
                <ToggleGroup label={t('状态', 'Status')} value={uf.st} onChange={st => setUf(p => ({ ...p, st }))}
                  options={[['', t('全部状态', 'All')], ['ok', t('成功', 'OK')], ['denied', t('已拒绝', 'Denied')], ['error', t('异常', 'Error')]]} />
                <Button type="button" variant="ghost" size="sm" aria-label={refresh} onClick={() => void loadAudit(uf)} disabled={uState.s === 'loading'}><RefreshCw size={14} aria-hidden /></Button>
              </div>
              <DataView state={uState} loading={t('正在加载安全审计…', 'Loading…')} error={t('安全审计加载失败，请重试。', 'Failed.')}
                empty={t('暂无审计记录。', 'Empty.')} retryLabel={retry} onRetry={() => void loadAudit(uf)}
                heads={[t('时间', 'Time'), t('分类', 'Cat'), t('操作', 'Action'), t('目标对象', 'Target'), t('操作人', 'Actor'), t('状态', 'Status')]}
                rows={(uState.d?.items ?? []).map(e => ({
                  key: `${e.category}:${e.id}`,
                  cells: [
                    formatDateTime(e.created_at, chinese, '—'),
                    <Badge variant="outline">{e.category === 'governance' ? t('治理变更', 'Gov') : t('MCP 调用', 'MCP')}</Badge>,
                    <code className="sw-mcp-code">{e.action}</code>,
                    e.target_id ? `${e.target_type}:${e.target_id}` : e.target_type || '—',
                    <code className="sw-mcp-code">#{e.actor_user_id}</code>,
                    <Badge variant={e.status === 'ok' ? 'secondary' : e.status === 'denied' ? 'outline' : 'destructive'}>
                      {e.status === 'ok' ? t('成功', 'OK') : e.status === 'denied' ? t('已拒绝', 'Denied') : t('异常', 'Error')}
                    </Badge>,
                  ],
                }))} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

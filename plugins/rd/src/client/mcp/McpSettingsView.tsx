import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Alert,
  Button,
  EmptyState,
  Input,
  Skeleton,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchFacetedFilter,
  WorkbenchPage,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { Check, Copy, Plus, RefreshCw, X } from 'lucide-react';
import { canceled, errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { Overlay } from '../ui/Overlay';
import { RdSelect } from '../ui/RdSelect';
import {
  buildClaudeCliCommand,
  buildGenericMcpJson,
  buildWorkPartnerYaml,
  resolveMcpEndpointUrl,
  useMcpSettingsApi,
  useMcpSettingsStyles,
  type McpAdminAuditRow,
  type McpAdminKeyRow,
  type McpAuditRow,
  type McpKeyRow,
  type McpKeysListResponse,
  type McpKeyStatus,
  type McpTtlDays,
} from './mcpApi';

export type McpWorkspaceTab = 'keys' | 'scope' | 'audit' | 'governance';
export type McpSnippetTab = 'partner' | 'json';

export interface McpSettingsViewProps {
  apiClient?: APIClientLike | null;
  onToggleMobileNav?: () => void;
  onToast?: (message: string) => void;
}

// Keep the lazy MCP panel independent of the access-control bundle.
const teamRoleLabels = new Map([
  ['root', '超级管理员'],
  ['admin', '宿主管理员'],
  ['rd_builder', '系统管理员'],
  ['rd_pmo', 'PMO 治理'],
  ['pmo', 'PMO 治理'],
  ['plm_admin', 'PLM 管理员'],
  ['doc_control', '文控管理员'],
  ['rd_member', '研发成员'],
  ['rd_viewer', '只读观察者'],
]);

function teamRoleLabel(role: string): string {
  return teamRoleLabels.get(role.trim().toLowerCase()) ?? role;
}

interface NewlyCreatedSecret {
  keyId: string;
  name: string;
  token: string;
  keyPrefix: string;
  expiresAt: string;
}

interface PendingRevokeTarget {
  scope: 'personal' | 'team';
  keyId: string;
  name: string;
  keyPrefix: string;
  ownerLabel?: string;
}

const TTL_OPTIONS: ReadonlyArray<{ days: McpTtlDays; label: string }> = [
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天（推荐）' },
  { days: 180, label: '180 天' },
  { days: 365, label: '365 天' },
];

interface ToolGroupDef {
  id: string;
  domain: string;
  mode: string;
  financialOnly?: boolean;
  desc: string;
  tools: readonly string[];
}

const TOOL_GROUPS: readonly ToolGroupDef[] = [
  {
    id: 'projects',
    domain: '项目与流程节点',
    mode: '查询 + 受控编辑',
    desc: '读取项目清单、详情与阶段进度；受控更新项目字段与工作流节点，自动写入 local_edited_fields 同步防覆盖保护。',
    tools: ['ipd_projects_list', 'ipd_project_detail', 'ipd_project_update', 'ipd_node_update'],
  },
  {
    id: 'tasks',
    domain: '任务与子任务',
    mode: '查询 + 受控编辑',
    desc: '查询本人或项目 WBS 任务树；创建和更新任务状态、计划时间与工时，强制乐观锁（lockVersion）并发防覆盖。',
    tools: ['ipd_tasks_list', 'ipd_task_create', 'ipd_task_update'],
  },
  {
    id: 'requirements-risks',
    domain: '需求与风险',
    mode: '查询 + 受控编辑',
    desc: '检索研发需求与项目风险台账；按角色受控新增或修订需求状态与风险缓解措施。',
    tools: ['ipd_requirements_list', 'ipd_requirement_upsert', 'ipd_risks_list', 'ipd_risk_upsert'],
  },
  {
    id: 'issues-reviews',
    domain: '问题与评审',
    mode: '查询 + 受控编辑',
    desc: '查询缺陷/问题单及阶段评审流与检查项；新建或流转问题状态并自动落盘审计记录。',
    tools: ['ipd_issues_list', 'ipd_issue_create', 'ipd_issue_transition', 'ipd_reviews_list'],
  },
  {
    id: 'timesheet-products',
    domain: '工时与产品目录',
    mode: '查询 + 受控编辑',
    desc: '查看并登记本人研发工时；读取产品目录、详情与版本轨道，按角色受控维护产品与版本条目。',
    tools: [
      'ipd_timesheet_list',
      'ipd_timesheet_log',
      'product_catalog_list',
      'product_detail_get',
      'product_versions_list',
      'product_update',
      'product_version_upsert',
    ],
  },
  {
    id: 'financials',
    domain: '商业论证与复盘（财务隔离域）',
    mode: '仅财务授权角色',
    financialOnly: true,
    desc: '查询商业论证、投资组合与上市后复盘指标。非财务授权角色在 tools/list 自动隐藏，直调 tools/call 立即拦截并记审计。',
    tools: ['biz_cases_list', 'biz_case_get', 'biz_plr_list'],
  },
];

const SECURITY_REDLINES: ReadonlyArray<{ title: string; desc: string }> = [
  {
    title: '严禁物理删库与硬删除',
    desc: 'MCP 工具集彻底移除硬删除与物理删表能力，任何任务、需求、项目或产品记录均不可通过 MCP 抹除。',
  },
  {
    title: '严禁修改权限与白名单',
    desc: '角色分配、动态试用白名单、审批代理与权限治理接口不向 MCP 暴露，必须在网页治理台人工操作。',
  },
  {
    title: '严禁修改系统配置与密钥管理',
    desc: '不可通过 MCP 修改系统配置开关、外部同步策略，或代签发/吊销任何个人 MCP 密钥，防止凭证自举扩散。',
  },
  {
    title: '财务数据双层默认封死',
    desc: '每次调用实时查库核验账号角色；非财务授权角色在工具发现阶段自动隐藏财务工具，直调立即拒绝并落盘越权审计。',
  },
];

const ACTION_KIND_LABELS: Record<string, string> = {
  read: '查询',
  write: '受控编辑',
  protocol: '协议握手',
  admin_revoke: '管理员强制吊销',
};

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const raw = String(value).trim();
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateOnly(value?: string | null): string {
  if (!value) return '—';
  const raw = String(value).trim();
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isExpiringSoon(expiresAt: string, status: McpKeyStatus): boolean {
  if (status !== 'active') return false;
  const ts = Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return false;
  const diffMs = ts - Date.now();
  return diffMs > 0 && diffMs <= 14 * 24 * 60 * 60 * 1000;
}

function renderKeyStatusPill(status: McpKeyStatus) {
  if (status === 'active') return <StatusPill tone="ok">生效中</StatusPill>;
  if (status === 'expired') return <StatusPill tone="neutral">已过期</StatusPill>;
  return <StatusPill tone="danger">已吊销</StatusPill>;
}

function renderAuditStatusPill(status: string) {
  if (status === 'ok') return <StatusPill tone="ok">成功</StatusPill>;
  if (status === 'denied') return <StatusPill tone="danger">越权拦截</StatusPill>;
  return <StatusPill tone="warn">异常</StatusPill>;
}

function maskKeyId(keyId?: string, keyPrefix?: string): string {
  if (keyPrefix && keyPrefix.trim()) return keyPrefix.trim();
  if (keyId && keyId.trim()) return `swb_mcp_${keyId.trim().slice(0, 4)}••••`;
  return '—';
}

function formatTarget(row: McpAuditRow): string {
  const parts = [row.targetEntity?.trim(), row.targetId?.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

function fallbackCopyText(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export function McpSettingsView({
  apiClient,
  onToggleMobileNav,
  onToast,
}: McpSettingsViewProps) {
  useMcpSettingsStyles();
  const api = useMcpSettingsApi(apiClient);
  const swrScopeKey = useSwrScopeKey(apiClient);
  const initialKeysRes = getCached<McpKeysListResponse>(swrScopeKey, 'mcp:keys');
  const initialKeyList = initialKeysRes
    ? (Array.isArray(initialKeysRes.items) ? initialKeysRes.items : Array.isArray(initialKeysRes.keys) ? initialKeysRes.keys : [])
    : [];
  const tabsId = useId();
  const createTitleId = useId();
  const revokeTitleId = useId();

  // Primary state from mcpKeysList
  const [endpointPath, setEndpointPath] = useState<string>(() => initialKeysRes?.endpointPath || '/mcp');
  const [canManageMcpKeys, setCanManageMcpKeys] = useState(initialKeysRes?.canManageMcpKeys === true);
  const [canManageTeam, setCanManageTeam] = useState<boolean>(() => Boolean(initialKeysRes?.canManageTeam));
  const [canViewFinancials, setCanViewFinancials] = useState<boolean>(() => Boolean(initialKeysRes?.canViewFinancials));
  const [canWrite, setCanWrite] = useState<boolean>(() => Boolean(initialKeysRes?.canWrite));
  const [keys, setKeys] = useState<McpKeyRow[]>(() => initialKeyList);
  const [loadingKeys, setLoadingKeys] = useState<boolean>(() => !initialKeysRes);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [keysError, setKeysError] = useState<string | null>(null);
  const hasKeysRef = useRef(Boolean(initialKeysRes));
  hasKeysRef.current = !loadingKeys;

  // Navigation & snippet tabs
  const [activeTab, setActiveTab] = useState<McpWorkspaceTab>('keys');
  const [snippetTab, setSnippetTab] = useState<McpSnippetTab>('partner');
  const [useNewKeyInSnippet, setUseNewKeyInSnippet] = useState<boolean>(true);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<NewlyCreatedSecret | null>(null);

  // Copy feedback state
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  // Create modal state
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [keyName, setKeyName] = useState<string>('');
  const [ttlDays, setTtlDays] = useState<McpTtlDays>(90);
  const [creating, setCreating] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Revoke confirmation modal state
  const [pendingRevoke, setPendingRevoke] = useState<PendingRevokeTarget | null>(null);
  const [revokeReason, setRevokeReason] = useState<string>('');
  const [revoking, setRevoking] = useState<boolean>(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  // Personal audit tab state
  const [auditItems, setAuditItems] = useState<McpAuditRow[]>([]);
  const [auditTotal, setAuditTotal] = useState<number>(0);
  const [auditLoaded, setAuditLoaded] = useState<boolean>(false);
  const [auditLoading, setAuditLoading] = useState<boolean>(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditStatusFilter, setAuditStatusFilter] = useState<string>('all');
  const [auditToolFilter, setAuditToolFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState<string>('');

  // Admin team governance tab state (ONLY loaded when canManageTeam === true)
  const [teamKeys, setTeamKeys] = useState<McpAdminKeyRow[]>([]);
  const [teamAudits, setTeamAudits] = useState<McpAdminAuditRow[]>([]);
  const [teamLoaded, setTeamLoaded] = useState<boolean>(false);
  const [teamLoading, setTeamLoading] = useState<boolean>(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamSearch, setTeamSearch] = useState<string>('');
  const [teamStatusFilter, setTeamStatusFilter] = useState<string[]>([]);

  const reqGenRef = useRef(0);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const notify = useCallback(
    (msg: string) => {
      onToast?.(msg);
    },
    [onToast],
  );

  const handleCopy = useCallback(
    async (id: string, text: string, toastMsg = '已复制到剪贴板') => {
      let copied = false;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch {
        copied = false;
      }
      if (!copied) {
        copied = fallbackCopyText(text);
      }
      setCopiedId(id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
      notify(toastMsg);
    },
    [notify],
  );

  const loadKeys = useCallback(
    async (isRefresh = false) => {
      const gen = ++reqGenRef.current;
      if (isRefresh) setRefreshing(true);
      else if (!hasKeysRef.current) setLoadingKeys(true);
      setKeysError(null);
      try {
        const res = await swrFetch(swrScopeKey, 'mcp:keys', () => api.listKeys(), { forceRefresh: isRefresh });
        if (gen !== reqGenRef.current) return;
        setEndpointPath(res.endpointPath || '/mcp');
        const nextManageTeam = Boolean(res.canManageTeam);
        setCanManageTeam(nextManageTeam);
        setCanManageMcpKeys(res.canManageMcpKeys === true);
        setCanViewFinancials(Boolean(res.canViewFinancials));
        setCanWrite(Boolean(res.canWrite));
        const list = Array.isArray(res.items) ? res.items : Array.isArray(res.keys) ? res.keys : [];
        setKeys(list);
        if (!nextManageTeam) {
          setActiveTab((prev) => (prev === 'governance' ? 'keys' : prev));
        }
      } catch (err) {
        if (gen === reqGenRef.current && !canceled(err)) {
          setKeysError(errorText(err, '加载 MCP 密钥列表失败'));
        }
      } finally {
        if (gen === reqGenRef.current) {
          setLoadingKeys(false);
          setRefreshing(false);
        }
      }
    },
    [api, swrScopeKey],
  );

  const loadPersonalAudit = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await api.listAudit({
        limit: 50,
        offset: 0,
        ...(auditStatusFilter !== 'all' ? { status: auditStatusFilter } : {}),
        ...(auditToolFilter !== 'all' ? { toolName: auditToolFilter } : {}),
      });
      setAuditItems(Array.isArray(res.items) ? res.items : []);
      setAuditTotal(Number(res.total ?? (Array.isArray(res.items) ? res.items.length : 0)));
      setAuditLoaded(true);
    } catch (err) {
      if (!canceled(err)) {
        setAuditError(errorText(err, '加载个人调用审计失败'));
      }
    } finally {
      setAuditLoading(false);
    }
  }, [api, auditStatusFilter, auditToolFilter]);

  const loadTeamGovernance = useCallback(async () => {
    if (!canManageTeam) return;
    setTeamLoading(true);
    setTeamError(null);
    try {
      const [keysRes, auditRes] = await Promise.all([
        api.listAdminKeys(),
        api.listAdminAudit({ limit: 50, offset: 0 }),
      ]);
      const adminKeyRows = Array.isArray(keysRes.items)
        ? keysRes.items
        : Array.isArray(keysRes.keys)
          ? keysRes.keys
          : [];
      setTeamKeys(adminKeyRows);
      setTeamAudits(Array.isArray(auditRes.items) ? auditRes.items : []);
      setTeamLoaded(true);
    } catch (err) {
      if (!canceled(err)) {
        setTeamError(errorText(err, '加载团队密钥治理数据失败'));
      }
    } finally {
      setTeamLoading(false);
    }
  }, [api, canManageTeam]);

  useEffect(() => {
    void loadKeys(false);
  }, [loadKeys]);

  useEffect(() => {
    if (activeTab === 'audit') {
      void loadPersonalAudit();
    }
  }, [activeTab, loadPersonalAudit]);

  useEffect(() => {
    if (activeTab === 'governance' && canManageTeam) {
      void loadTeamGovernance();
    }
  }, [activeTab, canManageTeam, loadTeamGovernance]);

  const handleRefreshAll = useCallback(() => {
    void loadKeys(true);
    if (activeTab === 'audit') void loadPersonalAudit();
    if (activeTab === 'governance' && canManageTeam) void loadTeamGovernance();
  }, [activeTab, canManageTeam, loadKeys, loadPersonalAudit, loadTeamGovernance]);

  const openCreateDialog = useCallback(() => {
    setKeyName('');
    setTtlDays(90);
    setCreateError(null);
    setCreateOpen(true);
  }, []);

  const handleCreateSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = keyName.trim();
      if (!trimmed || creating) return;
      setCreating(true);
      setCreateError(null);
      try {
        const res = await api.createKey({ name: trimmed, ttlDays });
        invalidateSwr('mcp:');
        const createdKey = res.key;
        setKeys((prev) => [createdKey, ...prev.filter((k) => k.keyId !== createdKey.keyId)]);
        setNewlyCreatedKey({
          keyId: createdKey.keyId,
          name: createdKey.name,
          token: res.token,
          keyPrefix: createdKey.keyPrefix,
          expiresAt: createdKey.expiresAt,
        });
        setUseNewKeyInSnippet(true);
        setActiveTab('keys');
        setCreateOpen(false);
        setKeyName('');
        notify('个人密钥已生成，请及时复制并妥善保存');
      } catch (err) {
        if (!canceled(err)) {
          setCreateError(errorText(err, '创建个人密钥失败'));
        }
      } finally {
        setCreating(false);
      }
    },
    [api, creating, keyName, notify, ttlDays],
  );

  const openRevokeDialog = useCallback((target: PendingRevokeTarget) => {
    setPendingRevoke(target);
    setRevokeReason('');
    setRevokeError(null);
  }, []);

  const handleConfirmRevoke = useCallback(async () => {
    if (!pendingRevoke || revoking) return;
    setRevoking(true);
    setRevokeError(null);
    const trimmedReason = revokeReason.trim();
    try {
      const res =
        pendingRevoke.scope === 'team'
          ? await api.revokeAdminKey({
              keyId: pendingRevoke.keyId,
              reason: trimmedReason || '管理员强制吊销',
            })
          : await api.revokeKey({
              keyId: pendingRevoke.keyId,
              ...(trimmedReason ? { reason: trimmedReason } : {}),
            });
      const updated = res.key;
      invalidateSwr('mcp:');
      setKeys((prev) =>
        prev.map((item) =>
          item.keyId === pendingRevoke.keyId
            ? {
                ...item,
                ...updated,
                status: 'revoked',
                revokedAt: updated?.revokedAt ?? new Date().toISOString(),
              }
            : item,
        ),
      );
      setTeamKeys((prev) =>
        prev.map((item) =>
          item.keyId === pendingRevoke.keyId
            ? {
                ...item,
                ...updated,
                status: 'revoked',
                revokedAt: updated?.revokedAt ?? new Date().toISOString(),
              }
            : item,
        ),
      );
      setNewlyCreatedKey((prev) => (prev?.keyId === pendingRevoke.keyId ? null : prev));
      const wasTeam = pendingRevoke.scope === 'team';
      setPendingRevoke(null);
      setRevokeReason('');
      notify(wasTeam ? '已强制吊销该成员密钥并记入审计' : '个人密钥已吊销，立即失效');
      if (wasTeam && canManageTeam) {
        void loadTeamGovernance();
      }
    } catch (err) {
      if (!canceled(err)) {
        setRevokeError(errorText(err, '吊销密钥失败，请重试'));
      }
    } finally {
      setRevoking(false);
    }
  }, [api, canManageTeam, loadTeamGovernance, notify, pendingRevoke, revokeReason, revoking]);

  const endpointUrl = useMemo(() => resolveMcpEndpointUrl(endpointPath), [endpointPath]);

  const snippetToken =
    newlyCreatedKey && useNewKeyInSnippet ? newlyCreatedKey.token : undefined;

  const yamlSnippet = useMemo(
    () => buildWorkPartnerYaml(endpointUrl, snippetToken),
    [endpointUrl, snippetToken],
  );
  const jsonSnippet = useMemo(
    () => buildGenericMcpJson(endpointUrl, snippetToken),
    [endpointUrl, snippetToken],
  );
  const cliCommand = useMemo(
    () => buildClaudeCliCommand(endpointUrl, snippetToken),
    [endpointUrl, snippetToken],
  );
  const activeSnippet = snippetTab === 'partner' ? yamlSnippet : jsonSnippet;

  const workspaceTabs = useMemo(() => {
    const base: Array<{ key: McpWorkspaceTab; label: string }> = [
      { key: 'keys', label: '接入密钥' },
      { key: 'scope', label: '权限范围' },
      { key: 'audit', label: '调用审计' },
    ];
    if (canManageTeam) {
      base.push({ key: 'governance', label: '团队治理' });
    }
    return base;
  }, [canManageTeam]);

  const activeKeyCount = useMemo(
    () => keys.filter((k) => k.status === 'active').length,
    [keys],
  );

  const auditToolOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const item of auditItems) {
      if (item.toolName) seen.add(item.toolName);
    }
    for (const g of TOOL_GROUPS) {
      if (g.financialOnly && !canViewFinancials) continue;
      for (const t of g.tools) seen.add(t);
    }
    return [
      { value: 'all', label: '全部工具' },
      ...Array.from(seen)
        .sort()
        .map((t) => ({ value: t, label: t })),
    ];
  }, [auditItems, canViewFinancials]);

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditItems.filter((row) => {
      if (auditStatusFilter !== 'all' && row.status !== auditStatusFilter) return false;
      if (auditToolFilter !== 'all' && row.toolName !== auditToolFilter) return false;
      if (q) {
        const hay = `${row.toolName} ${row.targetEntity ?? ''} ${row.targetId ?? ''} ${row.deniedReason ?? ''} ${maskKeyId(row.keyId, row.keyPrefix)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditItems, auditSearch, auditStatusFilter, auditToolFilter]);

  const teamStatusFacetOptions = useMemo(
    () => [
      { value: 'active', label: '生效中', count: teamKeys.filter((k) => k.status === 'active').length },
      { value: 'expired', label: '已过期', count: teamKeys.filter((k) => k.status === 'expired').length },
      { value: 'revoked', label: '已吊销', count: teamKeys.filter((k) => k.status === 'revoked').length },
    ],
    [teamKeys],
  );

  const filteredTeamKeys = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    return teamKeys.filter((k) => {
      if (teamStatusFilter.length > 0 && !teamStatusFilter.includes(k.status)) return false;
      if (q) {
        const roles = k.userRoles ?? k.roles ?? [];
        const rolesStr = [...roles, ...roles.map(teamRoleLabel)].join(' ');
        const hay = `${k.userDisplayName ?? ''} ${String(k.userId)} ${rolesStr} ${k.name} ${k.keyPrefix}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [teamKeys, teamSearch, teamStatusFilter]);

  const teamOwnerNameByUserId = useMemo(() => {
    const map = new Map<string, string>();
    for (const k of teamKeys) {
      if (k.userId != null && k.userDisplayName?.trim()) {
        map.set(String(k.userId), k.userDisplayName.trim());
      }
    }
    return map;
  }, [teamKeys]);

  const teamStats = useMemo(() => {
    const active = teamKeys.filter((k) => k.status === 'active');
    const totalCalls = teamKeys.reduce((acc, k) => acc + Number(k.callCount || 0), 0);
    const expiringSoon = active.filter((k) => isExpiringSoon(k.expiresAt, k.status)).length;
    const deniedCount = teamAudits.filter((a) => a.status === 'denied').length;
    return {
      activeCount: active.length,
      totalCalls,
      expiringSoon,
      deniedCount,
    };
  }, [teamKeys, teamAudits]);

  return (
    <WorkbenchPage
      className="rd-mcp-page"
      style={{ gap: 'var(--sw-section-gap, 16px)' }}
      data-testid="rd-mcp-settings-view"
      data-mcp-settings-view="true"
    >
      <WorkbenchPageHeader
        title="MCP 接入"
        description="在桌面工作伙伴、Cursor、Claude Code 等客户端安全连接产品工作台，实时继承当前账号权限。"
        actions={
          <div className="rd-mcp-header-actions">
            {onToggleMobileNav && (
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="展开导航菜单"
                onClick={onToggleMobileNav}
              >
                ☰
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={handleRefreshAll}
              data-testid="mcp-refresh-btn"
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>刷新</span>
            </Button>
            {canManageMcpKeys && <Button
              variant="default"
              size="sm"
              onClick={openCreateDialog}
              data-testid="mcp-open-create-key-btn"
            >
              <Plus size={14} aria-hidden="true" />
              <span>创建个人密钥</span>
            </Button>}
          </div>
        }
      />

      {/* Top-Level Text-Only Segmented Tabs directly under MCP 接入 heading */}
      <div className="rd-mcp-tabs-bar">
        <div
          className="rd-mcp-segmented"
          role="tablist"
          aria-label="MCP 接入功能分区"
          data-testid="mcp-workspace-tabs"
        >
          {workspaceTabs.map((tab) => {
            const selected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`${tabsId}-tab-${tab.key}`}
                aria-selected={selected}
                aria-controls={`${tabsId}-panel-${tab.key}`}
                data-testid={`mcp-tab-${tab.key}`}
                className="rd-mcp-segmented-btn"
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {!loadingKeys && (
          <div className="rd-mcp-scope-badges" data-testid="mcp-capability-summary">
            <StatusPill tone={canWrite ? 'info' : 'neutral'}>
              {canWrite ? '查询 + 受控编辑' : '仅只读查询'}
            </StatusPill>
            <StatusPill tone={canViewFinancials ? 'warn' : 'neutral'}>
              {canViewFinancials ? '含财务视图' : '财务域已隔离'}
            </StatusPill>
          </div>
        )}
      </div>

      {keysError && (
        <Alert variant="destructive" onRetry={() => void loadKeys(true)}>
          {keysError}
        </Alert>
      )}

      {/* One-Time Plaintext Secret Reveal Banner */}
      {newlyCreatedKey && (
        <section
          className="rd-mcp-reveal"
          role="alert"
          aria-label="个人密钥一次性明文展示"
          data-testid="mcp-secret-reveal-banner"
        >
          <div className="rd-mcp-reveal-head">
            <span className="rd-mcp-reveal-title">
              密钥「{newlyCreatedKey.name}」已创建（有效期至 {formatDateOnly(newlyCreatedKey.expiresAt)}）
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setNewlyCreatedKey(null);
                notify('已清除页面明文缓存，后续仅展示脱敏前缀');
              }}
              data-testid="mcp-dismiss-reveal-btn"
            >
              我已保存，关闭明文
            </Button>
          </div>
          <p className="rd-mcp-reveal-warning">
            明文仅本次展示，关闭后后台仅存不可逆哈希，无法再次查看。下方客户端配置已支持一键自动填入此密钥。
          </p>
          <div className="rd-mcp-reveal-secret-row">
            <code className="rd-mcp-reveal-code" data-testid="mcp-plaintext-token">
              {newlyCreatedKey.token}
            </code>
            <Button
              variant="default"
              size="sm"
              onClick={() => void handleCopy('reveal-secret', newlyCreatedKey.token, '已复制个人密钥')}
              data-testid="mcp-copy-plaintext-btn"
            >
              {copiedId === 'reveal-secret' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              <span>{copiedId === 'reveal-secret' ? '已复制' : '复制个人密钥'}</span>
            </Button>
          </div>
        </section>
      )}

      {loadingKeys ? (
        <div className="rd-mcp-skeleton-stack" role="status" aria-label="正在加载 MCP 接入配置">
          <Skeleton className="rd-mcp-sk-card" />
          <Skeleton className="rd-mcp-sk-card" />
        </div>
      ) : null}

      {/* Tab 1: 接入密钥 */}
      {!loadingKeys && activeTab === 'keys' && (
        <div
          id={`${tabsId}-panel-keys`}
          role="tabpanel"
          aria-labelledby={`${tabsId}-tab-keys`}
          style={{ display: 'flex', flexDirection: 'column', gap: 20 }}
        >
          {/* Unified Endpoint Card */}
          <section className="rd-mcp-card" aria-label="统一接口地址" data-testid="mcp-endpoint-card">
            <div className="rd-mcp-endpoint-bar">
              <div className="rd-mcp-endpoint-meta">
                <div className="rd-mcp-endpoint-label-row">
                  <span className="rd-mcp-endpoint-title">统一接口地址</span>
                  <StatusPill tone="info">Streamable HTTP · 继承本人网页权限</StatusPill>
                </div>
                <span className="rd-mcp-endpoint-hint">
                  使用 Authorization: Bearer 个人密钥直连，无需浏览器会话或独立 SSE 地址
                </span>
              </div>
              <div className="rd-mcp-endpoint-controls">
                <code className="rd-mcp-endpoint-url" data-testid="mcp-endpoint-url">
                  {endpointUrl}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopy('endpoint-url', endpointUrl, '已复制统一接口地址')}
                  data-testid="mcp-copy-endpoint-btn"
                >
                  {copiedId === 'endpoint-url' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  <span>{copiedId === 'endpoint-url' ? '已复制' : '复制地址'}</span>
                </Button>
              </div>
            </div>
          </section>

          {/* Personal Keys Card */}
          <section className="rd-mcp-card" aria-label="个人密钥列表" data-testid="mcp-personal-keys-card">
            <div className="rd-mcp-card-head">
              <div>
                <h2 className="rd-mcp-card-title">个人密钥</h2>
                <p className="rd-mcp-card-subtitle">
                  当前生效 {activeKeyCount} 个{canManageMcpKeys ? ' · 建议按设备或客户端独立创建密钥' : ' · 仅管理员可创建密钥'}
                </p>
              </div>
              {canManageMcpKeys && <Button variant="outline" size="sm" onClick={openCreateDialog} data-testid="mcp-inline-create-btn">
                <Plus size={13} aria-hidden="true" />
                <span>新建密钥</span>
              </Button>}
            </div>
            <div className="rd-mcp-table-wrap">
              <Table aria-label="个人 MCP 密钥台账">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">名称</TableHead>
                    <TableHead scope="col">密钥前缀</TableHead>
                    <TableHead scope="col">创建时间</TableHead>
                    <TableHead scope="col">有效期</TableHead>
                    <TableHead scope="col">最近使用 / 调用次数</TableHead>
                    <TableHead scope="col">状态</TableHead>
                    <TableHead scope="col" className="rd-mcp-align-right">
                      操作
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {keys.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7}>
                        <EmptyState
                          title="暂无个人 MCP 密钥"
                          description="点击上方「创建个人密钥」生成专属 Bearer 密钥，即可在桌面工作伙伴或 IDE 客户端安全接入。"
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    keys.map((k) => (
                      <TableRow key={k.keyId} data-testid={`mcp-key-row-${k.keyId}`}>
                        <TableCell style={{ fontWeight: 500 }}>{k.name}</TableCell>
                        <TableCell className="rd-mcp-mono">{k.keyPrefix}</TableCell>
                        <TableCell className="rd-mcp-muted">{formatDateTime(k.createdAt)}</TableCell>
                        <TableCell className="rd-mcp-muted">{formatDateOnly(k.expiresAt)}</TableCell>
                        <TableCell className="rd-mcp-muted">
                          {k.lastUsedAt ? formatDateTime(k.lastUsedAt) : '尚未使用'} · {Number(k.callCount || 0)} 次
                        </TableCell>
                        <TableCell>{renderKeyStatusPill(k.status)}</TableCell>
                        <TableCell className="rd-mcp-align-right">
                          {k.status === 'active' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              data-testid={`mcp-revoke-btn-${k.keyId}`}
                              onClick={() =>
                                openRevokeDialog({
                                  scope: 'personal',
                                  keyId: k.keyId,
                                  name: k.name,
                                  keyPrefix: k.keyPrefix,
                                })
                              }
                            >
                              吊销
                            </Button>
                          ) : (
                            <span className="rd-mcp-muted">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </section>

          {/* One-Click Client Config Snippets Card */}
          <section className="rd-mcp-card" aria-label="一键客户端配置" data-testid="mcp-snippets-card">
            <div className="rd-mcp-card-head">
              <div>
                <h2 className="rd-mcp-card-title">一键客户端配置</h2>
                <p className="rd-mcp-card-subtitle">
                  默认提供工作伙伴 YAML 片段，同时兼容 Cursor、Claude Code 与 Codex 通用 JSON 配置
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {newlyCreatedKey && (
                  <div
                    className="rd-mcp-segmented is-compact"
                    role="group"
                    aria-label="配置中的密钥填充方式"
                    data-testid="mcp-snippet-fill-toggle"
                  >
                    <button
                      type="button"
                      className="rd-mcp-segmented-btn"
                      aria-pressed={useNewKeyInSnippet}
                      data-testid="mcp-fill-new-key-btn"
                      onClick={() => setUseNewKeyInSnippet(true)}
                    >
                      填入刚创建的密钥
                    </button>
                    <button
                      type="button"
                      className="rd-mcp-segmented-btn"
                      aria-pressed={!useNewKeyInSnippet}
                      data-testid="mcp-fill-placeholder-btn"
                      onClick={() => setUseNewKeyInSnippet(false)}
                    >
                      使用占位符
                    </button>
                  </div>
                )}
                <div
                  className="rd-mcp-segmented is-compact"
                  role="tablist"
                  aria-label="客户端配置格式"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={snippetTab === 'partner'}
                    data-testid="mcp-snippet-tab-partner"
                    className="rd-mcp-segmented-btn"
                    onClick={() => setSnippetTab('partner')}
                  >
                    工作伙伴（YAML）
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={snippetTab === 'json'}
                    data-testid="mcp-snippet-tab-json"
                    className="rd-mcp-segmented-btn"
                    onClick={() => setSnippetTab('json')}
                  >
                    通用 MCP 客户端（JSON）
                  </button>
                </div>
              </div>
            </div>

            <div className="rd-mcp-card-body">
              {snippetTab === 'partner' ? (
                <div className="rd-mcp-steps" data-testid="mcp-onboarding-steps">
                  <div className="rd-mcp-step">
                    <span className="rd-mcp-step-num">第 1 步</span>
                    <div className="rd-mcp-step-text">
                      点击上方「+ 创建个人密钥」，生成你的专属 Bearer 密钥（可在下方一键填入）。
                    </div>
                  </div>
                  <div className="rd-mcp-step" data-testid="mcp-onboarding-step-2">
                    <span className="rd-mcp-step-num">第 2 步</span>
                    <div className="rd-mcp-step-text">
                      打开工作伙伴配置文件，将下方 YAML 片段粘贴到 MCP 服务配置列表并保存。
                    </div>
                  </div>
                  <div className="rd-mcp-step">
                    <span className="rd-mcp-step-num">第 3 步</span>
                    <div className="rd-mcp-step-text">
                      保存并重新加载工作伙伴后，即可在对话中按本人权限查询与受控编辑工作台数据。
                    </div>
                  </div>
                </div>
              ) : (
                <p className="rd-mcp-card-subtitle" style={{ marginBottom: 12 }}>
                  标准 Streamable HTTP 协议配置，可直接粘贴至 Cursor（
                  <span className="rd-mcp-mono">.cursor/mcp.json</span>）、Claude Code（
                  <span className="rd-mcp-mono">.mcp.json</span>）或 Codex MCP 配置文件。
                </p>
              )}

              <div className="rd-mcp-code-panel">
                <div className="rd-mcp-code-bar">
                  <span className="rd-mcp-code-meta">
                    {snippetTab === 'partner'
                      ? '工作伙伴远程 MCP 配置 · transport: streamable-http'
                      : '通用 Streamable HTTP JSON · Cursor / Claude Code / Codex'}
                  </span>
                  <div className="rd-mcp-code-actions">
                    <button
                      type="button"
                      className="rd-mcp-code-btn"
                      onClick={() => void handleCopy('mini-url', endpointUrl, '已复制接口地址')}
                    >
                      {copiedId === 'mini-url' ? '已复制地址' : '复制接口地址'}
                    </button>
                    {newlyCreatedKey && (
                      <button
                        type="button"
                        className="rd-mcp-code-btn"
                        onClick={() => void handleCopy('mini-secret', newlyCreatedKey.token, '已复制个人密钥')}
                      >
                        {copiedId === 'mini-secret' ? '已复制密钥' : '复制个人密钥'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="rd-mcp-code-btn is-accent"
                      data-testid="mcp-copy-snippet-btn"
                      onClick={() => void handleCopy('snippet', activeSnippet, '已复制客户端配置')}
                    >
                      {copiedId === 'snippet' ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                      <span>{copiedId === 'snippet' ? '已复制' : '复制配置'}</span>
                    </button>
                  </div>
                </div>
                <pre className="rd-mcp-code-pre" data-testid="mcp-snippet-code">
                  <code>{activeSnippet}</code>
                </pre>
              </div>

              {snippetTab === 'json' && (
                <div className="rd-mcp-cli-subbar">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="rd-mcp-cli-label">Claude Code 单行命令行接入</div>
                    <code className="rd-mcp-cli-code" data-testid="mcp-cli-command">
                      {cliCommand}
                    </code>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleCopy('cli-cmd', cliCommand, '已复制命令行')}
                  >
                    {copiedId === 'cli-cmd' ? '已复制' : '复制命令'}
                  </Button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Tab 2: 权限范围 */}
      {!loadingKeys && activeTab === 'scope' && (
        <div
          id={`${tabsId}-panel-scope`}
          role="tabpanel"
          aria-labelledby={`${tabsId}-tab-scope`}
          style={{ display: 'flex', flexDirection: 'column', gap: 20 }}
          data-testid="mcp-scope-panel"
        >
          <section className="rd-mcp-card" aria-label="开放查询与受控编辑工具">
            <div className="rd-mcp-card-head">
              <div>
                <h2 className="rd-mcp-card-title">开放查询与受控编辑工具</h2>
                <p className="rd-mcp-card-subtitle">
                  所有编辑工具均复用工作台服务端参数校验、乐观锁并发控制（lockVersion）、自动同步防覆盖保护（local_edited_fields）与全链路审计记录。
                </p>
              </div>
              <StatusPill tone="info">
                {canViewFinancials ? '当前可见 6 个业务域（含财务域）' : '当前可见 5 个业务域（财务域已隐藏）'}
              </StatusPill>
            </div>
            <div className="rd-mcp-card-body">
              <div className="rd-mcp-scope-grid">
                {TOOL_GROUPS.map((group) => {
                  const locked = Boolean(group.financialOnly && !canViewFinancials);
                  const modeLabel = locked
                    ? '当前账号无权 · 已隐藏'
                    : group.financialOnly
                      ? group.mode
                      : canWrite
                        ? group.mode
                        : '当前账号仅只读';
                  return (
                    <div
                      key={group.id}
                      className={`rd-mcp-scope-card${locked ? ' is-locked' : ''}`}
                      data-testid={`mcp-scope-card-${group.id}`}
                    >
                      <div className="rd-mcp-scope-head">
                        <span className="rd-mcp-scope-title">{group.domain}</span>
                        <StatusPill
                          tone={
                            locked
                              ? 'danger'
                              : group.financialOnly
                                ? 'warn'
                                : canWrite
                                  ? 'info'
                                  : 'neutral'
                          }
                        >
                          {modeLabel}
                        </StatusPill>
                      </div>
                      <p className="rd-mcp-scope-desc">{group.desc}</p>
                      <div className="rd-mcp-tool-chips">
                        {locked ? (
                          <span className="rd-mcp-muted">
                            tools/list 自动过滤，不向客户端暴露此域工具
                          </span>
                        ) : (
                          group.tools.map((tool) => (
                            <span key={tool} className="rd-mcp-tool-chip">
                              {tool}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="rd-mcp-card" aria-label="默认封死红线" data-testid="mcp-redlines-card">
            <div className="rd-mcp-card-head">
              <div>
                <h2 className="rd-mcp-card-title">默认封死红线</h2>
                <p className="rd-mcp-card-subtitle">
                  以下能力在服务端硬性禁止，任何角色（包括管理员）均不可经由 MCP 触发
                </p>
              </div>
              <StatusPill tone="danger">服务端硬隔离</StatusPill>
            </div>
            <div className="rd-mcp-card-body">
              <div className="rd-mcp-redline-grid">
                {SECURITY_REDLINES.map((item) => (
                  <div key={item.title} className="rd-mcp-redline-item">
                    <strong>{item.title}</strong>
                    <p>{item.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: 调用审计 */}
      {!loadingKeys && activeTab === 'audit' && (
        <div
          id={`${tabsId}-panel-audit`}
          role="tabpanel"
          aria-labelledby={`${tabsId}-tab-audit`}
          data-testid="mcp-audit-panel"
        >
          <section className="rd-mcp-card" aria-label="个人调用审计">
            <div className="rd-mcp-card-head">
              <div>
                <h2 className="rd-mcp-card-title">个人调用审计</h2>
                <p className="rd-mcp-card-subtitle">
                  每次查询、受控编辑与越权拦截均写入不可篡改审计台账；写操作同步标注来源为 MCP
                </p>
              </div>
              <div className="rd-mcp-filters">
                <Input
                  type="search"
                  className="rd-mcp-search-input"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="搜索工具、目标或说明…"
                  aria-label="搜索个人调用审计"
                  data-testid="mcp-audit-search"
                />
                <RdSelect
                  aria-label="按工具筛选"
                  value={auditToolFilter}
                  onValueChange={setAuditToolFilter}
                  options={auditToolOptions}
                />
                <RdSelect
                  aria-label="按结果筛选"
                  value={auditStatusFilter}
                  onValueChange={setAuditStatusFilter}
                  options={[
                    { value: 'all', label: '全部结果' },
                    { value: 'ok', label: '仅成功' },
                    { value: 'denied', label: '仅越权拦截' },
                    { value: 'error', label: '仅执行异常' },
                  ]}
                />
              </div>
            </div>

            {auditError && (
              <div className="rd-mcp-card-body">
                <Alert variant="destructive" onRetry={() => void loadPersonalAudit()}>
                  {auditError}
                </Alert>
              </div>
            )}

            <div className="rd-mcp-table-wrap">
              <Table aria-label="个人 MCP 调用审计表">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">时间</TableHead>
                    <TableHead scope="col">密钥前缀</TableHead>
                    <TableHead scope="col">调用工具</TableHead>
                    <TableHead scope="col">操作类型</TableHead>
                    <TableHead scope="col">目标记录</TableHead>
                    <TableHead scope="col">结果</TableHead>
                    <TableHead scope="col">说明</TableHead>
                    <TableHead scope="col" className="rd-mcp-align-right">
                      耗时
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {auditLoading && !auditLoaded ? (
                    <TableRow>
                      <TableCell colSpan={8}>
                        <Skeleton className="rd-mcp-sk-card" />
                      </TableCell>
                    </TableRow>
                  ) : filteredAudits.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8}>
                        <EmptyState
                          title="暂无符合条件的调用审计记录"
                          description="通过个人密钥发起 MCP 查询或受控编辑后，审计轨迹会实时记录于此。"
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredAudits.map((row, idx) => (
                      <TableRow key={String(row.id ?? `${row.keyId}-${row.createdAt}-${idx}`)}>
                        <TableCell className="rd-mcp-muted rd-mcp-mono">
                          {formatDateTime(row.createdAt)}
                        </TableCell>
                        <TableCell className="rd-mcp-mono">
                          {maskKeyId(row.keyId, row.keyPrefix)}
                        </TableCell>
                        <TableCell className="rd-mcp-mono">{row.toolName}</TableCell>
                        <TableCell>
                          {ACTION_KIND_LABELS[row.actionKind] ?? row.actionKind ?? '—'}
                        </TableCell>
                        <TableCell style={{ fontWeight: 500 }}>{formatTarget(row)}</TableCell>
                        <TableCell>{renderAuditStatusPill(row.status)}</TableCell>
                        <TableCell className="rd-mcp-muted">
                          {row.deniedReason?.trim() || (row.status === 'ok' ? '执行成功' : '—')}
                        </TableCell>
                        <TableCell className="rd-mcp-align-right rd-mcp-muted rd-mcp-mono">
                          {typeof row.durationMs === 'number' ? `${row.durationMs} ms` : '—'}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            {auditTotal > 0 && (
              <div className="rd-mcp-table-footer">
                <span>
                  当前展示 {filteredAudits.length} 条 · 累计 {auditTotal} 条记录
                </span>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 4: 团队治理 (Admin Only) */}
      {!loadingKeys && canManageTeam && activeTab === 'governance' && (
        <div
          id={`${tabsId}-panel-governance`}
          role="tabpanel"
          aria-labelledby={`${tabsId}-tab-governance`}
          style={{ display: 'flex', flexDirection: 'column', gap: 20 }}
          data-testid="mcp-governance-panel"
        >
          {teamError && (
            <Alert variant="destructive" onRetry={() => void loadTeamGovernance()}>
              {teamError}
            </Alert>
          )}

          {/* KPI Strip */}
          <div className="rd-mcp-kpi-grid">
            <div className="rd-mcp-kpi-card">
              <div className="rd-mcp-kpi-label">团队生效密钥</div>
              <div className="rd-mcp-kpi-value">{teamStats.activeCount}</div>
              <div className="rd-mcp-kpi-note">全部脱敏哈希存储，零明文留存</div>
            </div>
            <div className="rd-mcp-kpi-card">
              <div className="rd-mcp-kpi-label">累计调用次数</div>
              <div className="rd-mcp-kpi-value">{teamStats.totalCalls.toLocaleString('zh-CN')}</div>
              <div className="rd-mcp-kpi-note">每次请求实时查库继承 RBAC</div>
            </div>
            <div className="rd-mcp-kpi-card">
              <div className="rd-mcp-kpi-label">14 天内将到期</div>
              <div className="rd-mcp-kpi-value">{teamStats.expiringSoon}</div>
              <div className="rd-mcp-kpi-note">到期自动失效，零永不过期密钥</div>
            </div>
            <div className="rd-mcp-kpi-card">
              <div className="rd-mcp-kpi-label">近期越权拦截</div>
              <div className="rd-mcp-kpi-value">{teamStats.deniedCount}</div>
              <div className="rd-mcp-kpi-note">均已 Fail-Closed 拦截并落盘</div>
            </div>
          </div>

          {/* Team Keys Table */}
          <section className="rd-mcp-card" aria-label="全员密钥治理台账" data-testid="mcp-team-keys-card">
            <div className="rd-mcp-card-head">
              <div>
                <h2 className="rd-mcp-card-title">全员密钥治理台账</h2>
                <p className="rd-mcp-card-subtitle">
                  仅展示脱敏前缀与实时角色标签，支持对异常或离职账号密钥一键强制吊销
                </p>
              </div>
              <div className="rd-mcp-filters rd-mcp-filters--inline" data-testid="mcp-team-filters">
                <Input
                  type="search"
                  className="rd-mcp-search-input"
                  value={teamSearch}
                  onChange={(e) => setTeamSearch(e.target.value)}
                  placeholder="按成员、角色或前缀搜索…"
                  aria-label="搜索团队密钥"
                  data-testid="mcp-team-search"
                />
                <WorkbenchFacetedFilter
                  title="密钥状态"
                  options={teamStatusFacetOptions}
                  value={teamStatusFilter}
                  onChange={setTeamStatusFilter}
                />
              </div>
            </div>
            <div className="rd-mcp-table-wrap">
              <Table aria-label="团队 MCP 密钥治理表">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">成员</TableHead>
                    <TableHead scope="col">当前实时角色</TableHead>
                    <TableHead scope="col">密钥名称 / 前缀</TableHead>
                    <TableHead scope="col">有效期</TableHead>
                    <TableHead scope="col">最近活跃 / 调用</TableHead>
                    <TableHead scope="col">状态</TableHead>
                    <TableHead scope="col" className="rd-mcp-align-right">
                      治理操作
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {teamLoading && !teamLoaded ? (
                    <TableRow>
                      <TableCell colSpan={7}>
                        <Skeleton className="rd-mcp-sk-card" />
                      </TableCell>
                    </TableRow>
                  ) : filteredTeamKeys.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7}>
                        <EmptyState title="暂无符合条件的团队密钥记录" />
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredTeamKeys.map((k) => {
                      const ownerLabel = k.userDisplayName?.trim() || `成员 #${k.userId}`;
                      const rawRoles = Array.isArray(k.userRoles)
                        ? k.userRoles
                        : Array.isArray(k.roles)
                          ? k.roles
                          : [];
                      const roleList = rawRoles.length > 0 ? rawRoles : ['无有效角色'];
                      return (
                        <TableRow key={k.keyId} data-testid={`mcp-team-key-row-${k.keyId}`}>
                          <TableCell style={{ fontWeight: 500 }}>{ownerLabel}</TableCell>
                          <TableCell>
                            <div className="rd-mcp-roles-wrap">
                              {roleList.map((role) => (
                                <StatusPill key={role} tone="neutral">
                                  {teamRoleLabel(role)}
                                </StatusPill>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div>{k.name}</div>
                            <div className="rd-mcp-mono rd-mcp-muted">{k.keyPrefix}</div>
                          </TableCell>
                          <TableCell className="rd-mcp-muted">{formatDateOnly(k.expiresAt)}</TableCell>
                          <TableCell className="rd-mcp-muted">
                            {k.lastUsedAt ? formatDateTime(k.lastUsedAt) : '尚未使用'} · {Number(k.callCount || 0)} 次
                          </TableCell>
                          <TableCell>
                            <div className="rd-mcp-roles-wrap">
                              {renderKeyStatusPill(k.status)}
                              {isExpiringSoon(k.expiresAt, k.status) && (
                                <StatusPill tone="warn">14 天内到期</StatusPill>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="rd-mcp-align-right">
                            {k.status === 'active' ? (
                              <Button
                                variant="outline"
                                size="sm"
                                data-testid={`mcp-force-revoke-btn-${k.keyId}`}
                                onClick={() =>
                                  openRevokeDialog({
                                    scope: 'team',
                                    keyId: k.keyId,
                                    name: k.name,
                                    keyPrefix: k.keyPrefix,
                                    ownerLabel,
                                  })
                                }
                              >
                                强制吊销
                              </Button>
                            ) : (
                              <span className="rd-mcp-muted">已失效</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </section>

          {/* Team Audit Log Table */}
          <section className="rd-mcp-card" aria-label="团队调用与治理审计" data-testid="mcp-team-audit-card">
            <div className="rd-mcp-card-head">
              <div>
                <h2 className="rd-mcp-card-title">团队调用与治理审计</h2>
                <p className="rd-mcp-card-subtitle">
                  汇总全员 MCP 工具调用、越权拦截与管理员强制吊销审计记录
                </p>
              </div>
            </div>
            <div className="rd-mcp-table-wrap">
              <Table aria-label="团队 MCP 调用与治理审计表">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">时间</TableHead>
                    <TableHead scope="col">成员</TableHead>
                    <TableHead scope="col">密钥前缀</TableHead>
                    <TableHead scope="col">工具 / 治理事件</TableHead>
                    <TableHead scope="col">目标对象</TableHead>
                    <TableHead scope="col">结果</TableHead>
                    <TableHead scope="col">说明</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {teamAudits.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7}>
                        <EmptyState title="暂无团队调用审计记录" />
                      </TableCell>
                    </TableRow>
                  ) : (
                    teamAudits.map((row, idx) => (
                      <TableRow key={String(row.id ?? `${row.keyId}-${row.createdAt}-${idx}`)}>
                        <TableCell className="rd-mcp-muted rd-mcp-mono">
                          {formatDateTime(row.createdAt)}
                        </TableCell>
                        <TableCell style={{ fontWeight: 500 }}>
                          {row.userDisplayName?.trim() ||
                            (row.userId != null ? teamOwnerNameByUserId.get(String(row.userId)) : undefined) ||
                            (row.userId != null ? `成员 #${row.userId}` : '—')}
                        </TableCell>
                        <TableCell className="rd-mcp-mono">
                          {maskKeyId(row.keyId, row.keyPrefix)}
                        </TableCell>
                        <TableCell className="rd-mcp-mono">{row.toolName}</TableCell>
                        <TableCell>{formatTarget(row)}</TableCell>
                        <TableCell>{renderAuditStatusPill(row.status)}</TableCell>
                        <TableCell className="rd-mcp-muted">
                          {row.deniedReason?.trim() || (row.status === 'ok' ? '执行成功' : '—')}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </section>
        </div>
      )}

      {/* Create Personal Key Dialog */}
      {canManageMcpKeys && createOpen && (
        <Overlay
          className="rd-mcp-modal-backdrop"
          aria-labelledby={createTitleId}
          dismissOnBackdrop
          onRequestClose={() => !creating && setCreateOpen(false)}
          data-testid="mcp-create-key-dialog"
        >
          <div className="rd-mcp-modal">
            <div className="rd-mcp-modal-head">
              <h2 id={createTitleId}>创建个人密钥</h2>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="关闭创建密钥对话框"
                disabled={creating}
                onClick={() => setCreateOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </Button>
            </div>
            <form onSubmit={(e) => void handleCreateSubmit(e)}>
              <div className="rd-mcp-modal-body">
                {createError && <Alert variant="destructive">{createError}</Alert>}

                <div className="rd-mcp-field">
                  <label className="rd-mcp-field-label" htmlFor="rd-mcp-key-name-input">
                    密钥名称
                  </label>
                  <Input
                    id="rd-mcp-key-name-input"
                    type="text"
                    maxLength={80}
                    required
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                    placeholder="例如：桌面工作伙伴办公本 / Cursor 日常研发"
                    data-testid="mcp-create-name-input"
                  />
                  <span className="rd-mcp-field-help">
                    建议按设备或客户端命名，后续需要吊销时可一眼区分。
                  </span>
                </div>

                <div className="rd-mcp-field">
                  <span className="rd-mcp-field-label">有效期</span>
                  <div
                    className="rd-mcp-ttl-grid"
                    role="radiogroup"
                    aria-label="选择密钥有效期"
                  >
                    {TTL_OPTIONS.map((opt) => (
                      <button
                        key={opt.days}
                        type="button"
                        role="radio"
                        aria-checked={ttlDays === opt.days}
                        className="rd-mcp-ttl-btn"
                        data-testid={`mcp-ttl-${opt.days}`}
                        onClick={() => setTtlDays(opt.days)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <span className="rd-mcp-field-help">
                    安全基线要求所有个人密钥均设有限有效期，到期自动失效。
                  </span>
                </div>

                <div className="rd-mcp-info-box">
                  <strong>只读权限继承说明</strong>
                  <br />
                  自动实时继承当前账号角色（当前：{canWrite ? '查询 + 受控编辑' : '仅只读查询'} ·{' '}
                  {canViewFinancials ? '含财务视图' : '财务域隔离'}
                  ）；写操作自动记入审计并写入本地同步防覆盖保护；默认禁止硬删除、改权限与越权财务查询。
                </div>
              </div>
              <div className="rd-mcp-modal-foot">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={creating}
                  onClick={() => setCreateOpen(false)}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  size="sm"
                  disabled={creating || !keyName.trim()}
                  data-testid="mcp-create-submit-btn"
                >
                  {creating ? '生成中…' : '生成个人密钥'}
                </Button>
              </div>
            </form>
          </div>
        </Overlay>
      )}

      {/* Revoke / Force-Revoke Confirmation Dialog */}
      {pendingRevoke && (
        <Overlay
          className="rd-mcp-modal-backdrop"
          aria-labelledby={revokeTitleId}
          dismissOnBackdrop
          initialFocus="[data-mcp-revoke-cancel]"
          onRequestClose={() => !revoking && setPendingRevoke(null)}
          data-testid="mcp-revoke-key-dialog"
        >
          <div className="rd-mcp-modal">
            <div className="rd-mcp-modal-head">
              <h2 id={revokeTitleId}>
                {pendingRevoke.scope === 'team' ? '确认强制吊销成员密钥' : '确认吊销个人密钥'}
              </h2>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="关闭吊销确认对话框"
                disabled={revoking}
                onClick={() => setPendingRevoke(null)}
              >
                <X size={15} aria-hidden="true" />
              </Button>
            </div>
            <div className="rd-mcp-modal-body">
              {revokeError && <Alert variant="destructive">{revokeError}</Alert>}

              <div className="rd-mcp-danger-box">
                {pendingRevoke.scope === 'team' ? (
                  <>
                    即将强制吊销 <strong>{pendingRevoke.ownerLabel}</strong> 的密钥「
                    <strong>{pendingRevoke.name}</strong>」（
                    <span className="rd-mcp-mono">{pendingRevoke.keyPrefix}</span>
                    ）。吊销立即生效，使用该密钥的所有客户端将立刻断开且无法恢复。
                  </>
                ) : (
                  <>
                    即将吊销个人密钥「<strong>{pendingRevoke.name}</strong>」（
                    <span className="rd-mcp-mono">{pendingRevoke.keyPrefix}</span>
                    ）。吊销立即生效，使用该密钥的桌面工作伙伴或其他客户端将立刻失去访问权限且无法恢复。
                  </>
                )}
              </div>

              {pendingRevoke.scope === 'team' && (
                <div className="rd-mcp-field">
                  <label className="rd-mcp-field-label" htmlFor="rd-mcp-revoke-reason-input">
                    吊销原因（记入管理员治理审计台账）
                  </label>
                  <Input
                    id="rd-mcp-revoke-reason-input"
                    type="text"
                    maxLength={200}
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                    placeholder="例如：成员调岗清理 / 检测到异常越权重试"
                    data-testid="mcp-revoke-reason-input"
                  />
                </div>
              )}
            </div>
            <div className="rd-mcp-modal-foot">
              <Button
                variant="outline"
                size="sm"
                data-mcp-revoke-cancel="true"
                disabled={revoking}
                onClick={() => setPendingRevoke(null)}
              >
                取消
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={revoking}
                data-testid="mcp-revoke-confirm-btn"
                onClick={() => void handleConfirmRevoke()}
              >
                {revoking
                  ? '吊销中…'
                  : pendingRevoke.scope === 'team'
                    ? '确认强制吊销'
                    : '确认吊销'}
              </Button>
            </div>
          </div>
        </Overlay>
      )}
    </WorkbenchPage>
  );
}

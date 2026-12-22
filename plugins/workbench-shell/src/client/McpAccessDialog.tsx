import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, KeyRound, Plus, RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import {
  Badge, Button, ConfirmDangerDialog, Dialog, DialogClose, DialogContent, DialogDescription,
  DialogHeader, DialogTitle, Input, Label, Table, TableBody, TableCell, TableHead, TableHeader,
  TableRow, WorkbenchEmpty, WorkbenchError, WorkbenchLoading, WorkbenchTabs,
  isRequestCancellation,
} from '@soundworkbench/workbench-kit';
import type { WorkbenchDomain } from '../shared/registration';
import { errorStatus, formatDateTime, shellFallbackFetch as fallbackFetch } from './shell-fetch';

export type McpTtlDays = 30 | 90 | 180 | 365;
export type McpKeyScope = 'personal' | 'team';

export interface ShellMcpKey {
  id: number | string;
  keyId: string;
  keyPrefix: string;
  userId: string;
  name: string;
  status: 'active' | 'expired' | 'revoked';
  expiresAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string;
  lastUsedAt: string | null;
  callCount: number;
  createdAt: string;
  source?: 'primary' | 'legacy' | 'migrated';
}

export interface ShellMcpKeysResponse {
  items: ShellMcpKey[];
  total: number;
  activeCount: number;
}

export interface ShellMcpCreateKeyResponse {
  token: string;
  key: ShellMcpKey;
}

export interface ShellMcpRevokeKeyResponse {
  key: ShellMcpKey;
  alreadyRevoked: boolean;
}

export interface ShellMcpTool {
  domainId: string;
  name: string;
  title?: string;
  description: string;
  tier: 'read' | 'controlled_write';
  inputSchema?: Record<string, unknown>;
}

export interface ShellMcpCatalogResponse {
  domains: string[];
  tools: ShellMcpTool[];
}

export interface ShellMcpAuditItem {
  id: number | string;
  keyId: string;
  userId: string;
  domainId: string;
  toolName: string;
  actionKind: string;
  targetEntity: string;
  targetId: string;
  status: 'ok' | 'error' | 'denied';
  deniedReason: string;
  durationMs: number;
  createdAt: string;
}

export interface ShellMcpAuditResponse {
  items: ShellMcpAuditItem[];
  total: number;
}

export interface ShellMcpApi {
  mcpListKeys?(params?: { scope?: McpKeyScope; limit?: number; offset?: number }, signal?: AbortSignal): Promise<ShellMcpKeysResponse>;
  mcpCreateKey?(data: { name: string; ttlDays: McpTtlDays }, signal?: AbortSignal): Promise<ShellMcpCreateKeyResponse>;
  mcpRevokeKey?(data: { keyId: string; reason?: string }, signal?: AbortSignal): Promise<ShellMcpRevokeKeyResponse>;
  mcpCatalog?(signal?: AbortSignal): Promise<ShellMcpCatalogResponse>;
  mcpListAudit?(params?: { limit?: number; offset?: number }, signal?: AbortSignal): Promise<ShellMcpAuditResponse>;
}

type McpTab = 'keys' | 'tools' | 'audit';
const TTL_OPTIONS: readonly McpTtlDays[] = [30, 90, 180, 365];

function mcpWords(chinese: boolean) {
  return chinese ? {
    title: 'MCP 接入',
    subtitle: '管理工作台统一 MCP 密钥、查看已授权工具与调用审计记录。',
    close: '关闭',
    tabsLabel: 'MCP 接入页签',
    tabKeys: '我的密钥',
    tabTools: '可用工具',
    tabAudit: '调用审计',
    endpointLabel: '统一接入地址',
    snippetLabel: 'AI 客户端配置片段（Claude / Cursor / Codex）',
    copy: '复制',
    copied: '已复制',
    copyFailed: '复制失败，请手动选中复制',
    createHeading: '创建新密钥',
    keyNameLabel: '密钥名称',
    keyNamePlaceholder: '例如：本地开发客户端',
    ttlLabel: '有效期',
    daysUnit: '天',
    createButton: '创建密钥',
    creating: '创建中…',
    nameRequired: '请输入密钥名称',
    nameTooLong: '密钥名称不能超过 80 个字符',
    limitReached: '已达到有效密钥数量上限，请先吊销不再使用的密钥。',
    invalidCreate: '密钥名称或有效期不符合要求，请检查后重试。',
    createFailed: '创建密钥失败，请稍后重试。',
    secretBannerTitle: '新密钥已创建（仅展示一次）',
    secretBannerHint: '请立即复制并妥善保存此完整密钥。关闭此提示或刷新页面后，系统将永不二次回显。',
    secretDismiss: '我已保存',
    listHeading: '密钥列表',
    scopeLabel: '查看范围',
    scopePersonal: '个人',
    scopeTeam: '团队',
    refresh: '刷新',
    colName: '名称',
    colPrefix: '脱敏前缀',
    colStatus: '状态',
    colLastUsed: '最近使用',
    colActions: '操作',
    legacyBadge: '存量兼容密钥',
    migratedBadge: '迁移密钥',
    noExpiry: '长期有效',
    statusActive: '有效',
    statusExpired: '已过期',
    statusRevoked: '已吊销',
    neverUsed: '从未使用',
    revoke: '吊销',
    revokeTitle: '吊销 MCP 密钥',
    revokeImpact: '吊销后该密钥将立即失效，使用此密钥的 AI 客户端将无法继续访问工作台，且该操作不可恢复。',
    revokeConfirm: '确认吊销',
    cancel: '取消',
    revokeFailed: '吊销失败，请稍后重试。',
    loadingKeys: '正在加载密钥列表…',
    keysFailed: '密钥列表加载失败，请重试。',
    noKeys: '暂无 MCP 密钥，可在上方创建新密钥。',
    retry: '重试',
    searchToolsPlaceholder: '搜索工具名称、描述或业务域',
    searchToolsLabel: '搜索可用工具',
    tierRead: '只读',
    tierWrite: '受控写',
    loadingTools: '正在加载可用工具…',
    toolsFailed: '可用工具加载失败，请重试。',
    noTools: '当前账号暂无可用的 MCP 工具。',
    noMatchingTools: '未找到匹配的 MCP 工具。',
    loadingAudit: '正在加载调用审计…',
    auditFailed: '调用审计加载失败，请重试。',
    auditAdminOnly: '仅管理员可查看团队调用审计记录。',
    noAudit: '暂无调用审计记录。',
    colTime: '时间',
    colOperation: '操作 / 工具',
    colDomain: '业务域',
    colAuditStatus: '状态',
    colDuration: '耗时',
    auditOk: '成功',
    auditDenied: '已拒绝',
    auditError: '异常',
    platformDomain: '平台',
    opCreateKey: '创建密钥',
    opRevokeKey: '吊销密钥',
    opListKeys: '查看密钥',
    opListAudit: '查看审计',
    opCatalog: '查看工具目录',
  } : {
    title: 'MCP access',
    subtitle: 'Manage unified MCP keys, inspect authorized tools, and review audit activity.',
    close: 'Close',
    tabsLabel: 'MCP access tabs',
    tabKeys: 'My keys',
    tabTools: 'Tools',
    tabAudit: 'Audit log',
    endpointLabel: 'Unified endpoint',
    snippetLabel: 'AI client JSON config (Claude / Cursor / Codex)',
    copy: 'Copy',
    copied: 'Copied',
    copyFailed: 'Copy failed. Select and copy manually.',
    createHeading: 'Create key',
    keyNameLabel: 'Key name',
    keyNamePlaceholder: 'e.g. Local AI client',
    ttlLabel: 'Expiry',
    daysUnit: 'd',
    createButton: 'Create key',
    creating: 'Creating…',
    nameRequired: 'Enter a key name',
    nameTooLong: 'Key name must be 80 characters or fewer',
    limitReached: 'Active key limit reached. Revoke an unused key before creating a new one.',
    invalidCreate: 'Check the key name and expiry, then try again.',
    createFailed: 'Could not create the key. Please try again.',
    secretBannerTitle: 'Key created (shown once only)',
    secretBannerHint: 'Copy and store this full key now. It will never be shown again after you dismiss this notice or close the dialog.',
    secretDismiss: 'I saved it',
    listHeading: 'Keys',
    scopeLabel: 'Key scope',
    scopePersonal: 'Personal',
    scopeTeam: 'Team',
    refresh: 'Refresh',
    colName: 'Name',
    colPrefix: 'Prefix',
    colStatus: 'Status',
    colLastUsed: 'Last used',
    colActions: 'Actions',
    legacyBadge: 'Legacy key',
    migratedBadge: 'Migrated key',
    noExpiry: 'No expiry',
    statusActive: 'Active',
    statusExpired: 'Expired',
    statusRevoked: 'Revoked',
    neverUsed: 'Never',
    revoke: 'Revoke',
    revokeTitle: 'Revoke MCP key',
    revokeImpact: 'This key will stop working immediately. Any AI client using it will lose access and the key cannot be restored.',
    revokeConfirm: 'Revoke key',
    cancel: 'Cancel',
    revokeFailed: 'Could not revoke the key. Please try again.',
    loadingKeys: 'Loading keys…',
    keysFailed: 'Could not load keys. Please retry.',
    noKeys: 'No MCP keys yet. Create one above to get started.',
    retry: 'Retry',
    searchToolsPlaceholder: 'Search by tool name, description, or domain',
    searchToolsLabel: 'Search authorized tools',
    tierRead: 'Read-only',
    tierWrite: 'Controlled write',
    loadingTools: 'Loading authorized tools…',
    toolsFailed: 'Could not load tools. Please retry.',
    noTools: 'No MCP tools are available for your current role.',
    noMatchingTools: 'No matching MCP tools found.',
    loadingAudit: 'Loading audit log…',
    auditFailed: 'Could not load audit log. Please retry.',
    auditAdminOnly: 'Audit logs are available to administrators only.',
    noAudit: 'No audit records yet.',
    colTime: 'Time',
    colOperation: 'Operation / Tool',
    colDomain: 'Domain',
    colAuditStatus: 'Status',
    colDuration: 'Duration',
    auditOk: 'Success',
    auditDenied: 'Denied',
    auditError: 'Failed',
    platformDomain: 'Platform',
    opCreateKey: 'Create key',
    opRevokeKey: 'Revoke key',
    opListKeys: 'List keys',
    opListAudit: 'List audit',
    opCatalog: 'View tool catalog',
  };
}

function operationLabel(toolName: string, words: ReturnType<typeof mcpWords>): string {
  switch (toolName) {
    case 'mcpCreateKey': return words.opCreateKey;
    case 'mcpRevokeKey': return words.opRevokeKey;
    case 'mcpListKeys': return words.opListKeys;
    case 'mcpListAudit': return words.opListAudit;
    case 'mcpCatalog': return words.opCatalog;
    default: return toolName;
  }
}

export interface McpAccessDialogProps {
  api: ShellMcpApi;
  domains: readonly WorkbenchDomain[];
  roles?: readonly string[];
  chinese: boolean;
  close: () => void;
  trigger: React.RefObject<HTMLButtonElement>;
}

export function McpAccessDialog({ api, domains, roles, chinese, close, trigger }: McpAccessDialogProps) {
  const words = useMemo(() => mcpWords(chinese), [chinese]);
  const isAdmin = useMemo(() => (roles ?? []).some(role => role === 'root' || role === 'admin'), [roles]);
  const domainLabels = useMemo(
    () => new Map(domains.map(domain => [domain.id, domain.shortName || domain.displayTitle])),
    [domains],
  );
  const endpoint = typeof window !== 'undefined' && window.location?.origin
    ? `${window.location.origin}/mcp`
    : '/mcp';
  const clientConfigSnippet = useMemo(() => JSON.stringify({
    mcpServers: {
      workbench: {
        url: endpoint,
        headers: {
          Authorization: 'Bearer <YOUR_MCP_API_KEY>',
        },
      },
    },
  }, null, 2), [endpoint]);

  const [tab, setTab] = useState<McpTab>('keys');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState(false);

  // Keys tab state
  const [scope, setScope] = useState<McpKeyScope>('personal');
  const [keysState, setKeysState] = useState<{
    status: 'loading' | 'ready' | 'error';
    scope: McpKeyScope;
    data?: ShellMcpKeysResponse;
  }>({ status: 'loading', scope: 'personal' });
  const [keyName, setKeyName] = useState('');
  const [ttlDays, setTtlDays] = useState<McpTtlDays>(90);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [issuedSecret, setIssuedSecret] = useState<{ name: string; token: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ShellMcpKey | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  // Tools tab state
  const [toolsState, setToolsState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; data?: ShellMcpCatalogResponse }>({ status: 'idle' });
  const [toolSearch, setToolSearch] = useState('');

  // Audit tab state
  const [auditState, setAuditState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'forbidden' | 'error'; data?: ShellMcpAuditResponse }>({ status: 'idle' });

  const requestControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const tabRef = useRef<McpTab>(tab);
  const scopeRef = useRef<McpKeyScope>(scope);
  tabRef.current = tab;
  scopeRef.current = scope;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
      requestControllerRef.current?.abort();
      requestControllerRef.current = null;
    };
  }, []);

  const startReadRequest = useCallback(() => {
    requestControllerRef.current?.abort();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    const seq = ++requestSeqRef.current;
    return { seq, signal: controller.signal };
  }, []);

  const isCurrentRequest = useCallback(
    (seq: number, signal: AbortSignal) => mountedRef.current && !signal.aborted && requestSeqRef.current === seq,
    [],
  );

  const handleClose = useCallback(() => {
    requestControllerRef.current?.abort();
    setIssuedSecret(null);
    setRevokeTarget(null);
    close();
  }, [close]);

  const handleScopeChange = useCallback((nextScope: McpKeyScope) => {
    if (nextScope === scope) return;
    requestControllerRef.current?.abort();
    setRevokeError(null);
    setKeysState({ status: 'loading', scope: nextScope });
    setScope(nextScope);
  }, [scope]);

  const copyText = useCallback(async (id: string, text: string) => {
    setCopyError(false);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedId(id);
        window.setTimeout(() => setCopiedId(current => (current === id ? null : current)), 1800);
        return;
      }
      setCopyError(true);
    } catch {
      setCopyError(true);
    }
  }, []);

  const loadKeys = useCallback(async (targetScope: McpKeyScope) => {
    const { seq, signal } = startReadRequest();
    setKeysState(prev => (
      prev.scope === targetScope && prev.data
        ? { status: 'loading', scope: targetScope, data: prev.data }
        : { status: 'loading', scope: targetScope }
    ));
    try {
      const data = api.mcpListKeys
        ? await api.mcpListKeys({ scope: targetScope }, signal)
        : await fallbackFetch<ShellMcpKeysResponse>('mcpListKeys', 'GET', { scope: targetScope }, signal);
      if (!isCurrentRequest(seq, signal)) return;
      setKeysState({ status: 'ready', scope: targetScope, data });
    } catch (error) {
      if (isRequestCancellation(error) || !isCurrentRequest(seq, signal)) return;
      setKeysState({ status: 'error', scope: targetScope });
    }
  }, [api, isCurrentRequest, startReadRequest]);

  const loadTools = useCallback(async () => {
    const { seq, signal } = startReadRequest();
    setToolsState(prev => ({ status: 'loading', data: prev.data }));
    try {
      const data = api.mcpCatalog
        ? await api.mcpCatalog(signal)
        : await fallbackFetch<ShellMcpCatalogResponse>('mcpCatalog', 'GET', undefined, signal);
      if (!isCurrentRequest(seq, signal)) return;
      setToolsState({ status: 'ready', data });
    } catch (error) {
      if (isRequestCancellation(error) || !isCurrentRequest(seq, signal)) return;
      setToolsState({ status: 'error' });
    }
  }, [api, isCurrentRequest, startReadRequest]);

  const loadAudit = useCallback(async () => {
    const { seq, signal } = startReadRequest();
    setAuditState(prev => ({ status: 'loading', data: prev.data }));
    try {
      const data = api.mcpListAudit
        ? await api.mcpListAudit({ limit: 50, offset: 0 }, signal)
        : await fallbackFetch<ShellMcpAuditResponse>('mcpListAudit', 'GET', { limit: 50, offset: 0 }, signal);
      if (!isCurrentRequest(seq, signal)) return;
      setAuditState({ status: 'ready', data });
    } catch (error) {
      if (isRequestCancellation(error) || !isCurrentRequest(seq, signal)) return;
      if (errorStatus(error) === 403) {
        setAuditState({ status: 'forbidden' });
      } else {
        setAuditState({ status: 'error' });
      }
    }
  }, [api, isCurrentRequest, startReadRequest]);

  useEffect(() => {
    if (tab === 'keys') {
      void loadKeys(scope);
    } else if (tab === 'tools') {
      void loadTools();
    } else if (tab === 'audit') {
      void loadAudit();
    }
    return () => {
      requestControllerRef.current?.abort();
    };
  }, [tab, scope, loadKeys, loadTools, loadAudit]);

  async function handleCreateKey(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = keyName.trim();
    if (!trimmed) {
      setCreateError(words.nameRequired);
      return;
    }
    if (trimmed.length > 80) {
      setCreateError(words.nameTooLong);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const result = api.mcpCreateKey
        ? await api.mcpCreateKey({ name: trimmed, ttlDays })
        : await fallbackFetch<ShellMcpCreateKeyResponse>('mcpCreateKey', 'POST', { name: trimmed, ttlDays });
      if (!mountedRef.current) return;
      setIssuedSecret({ name: result.key.name, token: result.token });
      setKeyName('');
      if (tabRef.current === 'keys') {
        await loadKeys(scopeRef.current);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      const code = errorStatus(error);
      if (code === 409) setCreateError(words.limitReached);
      else if (code === 400) setCreateError(words.invalidCreate);
      else setCreateError(words.createFailed);
    } finally {
      if (mountedRef.current) setCreating(false);
    }
  }

  async function handleConfirmRevoke() {
    if (!revokeTarget) return;
    setRevoking(true);
    setRevokeError(null);
    try {
      if (api.mcpRevokeKey) {
        await api.mcpRevokeKey({ keyId: revokeTarget.keyId });
      } else {
        await fallbackFetch<ShellMcpRevokeKeyResponse>('mcpRevokeKey', 'POST', { keyId: revokeTarget.keyId });
      }
      if (!mountedRef.current) return;
      setRevokeTarget(null);
      if (tabRef.current === 'keys') {
        await loadKeys(scopeRef.current);
      }
    } catch {
      if (!mountedRef.current) return;
      setRevokeError(words.revokeFailed);
      setRevokeTarget(null);
    } finally {
      if (mountedRef.current) setRevoking(false);
    }
  }

  const groupedTools = useMemo(() => {
    const list = toolsState.data?.tools ?? [];
    const query = toolSearch.trim().toLocaleLowerCase();
    const filtered = query
      ? list.filter(tool => {
        const domainName = domainLabels.get(tool.domainId) ?? tool.domainId;
        return [tool.name, tool.title ?? '', tool.description, tool.domainId, domainName]
          .some(part => part.toLocaleLowerCase().includes(query));
      })
      : list;
    const groups = new Map<string, ShellMcpTool[]>();
    for (const tool of filtered) {
      const bucket = groups.get(tool.domainId) ?? [];
      bucket.push(tool);
      groups.set(tool.domainId, bucket);
    }
    return [...groups.entries()].map(([domainId, tools]) => ({
      domainId,
      label: domainLabels.get(domainId) ?? domainId,
      tools,
    }));
  }, [toolsState.data, toolSearch, domainLabels]);

  const visibleKeysData = keysState.scope === scope ? keysState.data : undefined;

  const tabItems = useMemo(() => [
    { key: 'keys' as const, label: words.tabKeys },
    { key: 'tools' as const, label: words.tabTools },
    { key: 'audit' as const, label: words.tabAudit },
  ], [words]);

  return <>
    <Dialog open onOpenChange={open => { if (!open) handleClose(); }}>
      <DialogContent
        className="sw-mcp-dialog"
        showCloseButton={false}
        onCloseAutoFocus={event => {
          event.preventDefault();
          trigger.current?.focus();
        }}
      >
        <DialogHeader className="sw-mcp-header">
          <div className="sw-mcp-title-row">
            <KeyRound size={18} strokeWidth={1.75} aria-hidden />
            <DialogTitle>{words.title}</DialogTitle>
          </div>
          <DialogDescription>{words.subtitle}</DialogDescription>
        </DialogHeader>
        <DialogClose className="sw-modal-close" aria-label={words.close} onClick={handleClose}>
          <X size={16} aria-hidden />
        </DialogClose>

        <div className="sw-mcp-tabs">
          <WorkbenchTabs<McpTab>
            label={words.tabsLabel}
            items={tabItems}
            value={tab}
            onChange={setTab}
          />
        </div>

        <div className="sw-mcp-body">
          {tab === 'keys' && (
            <div className="sw-mcp-section" data-slot="mcp-panel-keys">
              <div className="sw-mcp-connect-card">
                <div className="sw-mcp-field-row">
                  <div className="sw-mcp-field-meta">
                    <span className="sw-mcp-label">{words.endpointLabel}</span>
                    <code className="sw-mcp-code" data-slot="mcp-endpoint">{endpoint}</code>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void copyText('endpoint', endpoint)}
                  >
                    {copiedId === 'endpoint' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                    <span>{copiedId === 'endpoint' ? words.copied : words.copy}</span>
                  </Button>
                </div>

                <div className="sw-mcp-snippet-block">
                  <div className="sw-mcp-snippet-head">
                    <span className="sw-mcp-label">{words.snippetLabel}</span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void copyText('snippet', clientConfigSnippet)}
                    >
                      {copiedId === 'snippet' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                      <span>{copiedId === 'snippet' ? words.copied : words.copy}</span>
                    </Button>
                  </div>
                  <pre className="sw-mcp-pre" data-slot="mcp-config-snippet"><code>{clientConfigSnippet}</code></pre>
                </div>
                {copyError && <p className="sw-mcp-inline-error" role="alert">{words.copyFailed}</p>}
              </div>

              {issuedSecret && (
                <div className="sw-mcp-secret-banner" role="status" data-slot="mcp-issued-secret">
                  <div className="sw-mcp-secret-head">
                    <div className="sw-mcp-secret-title">
                      <ShieldAlert size={16} aria-hidden />
                      <strong>{words.secretBannerTitle}</strong>
                      <Badge variant="outline">{issuedSecret.name}</Badge>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setIssuedSecret(null)}>
                      {words.secretDismiss}
                    </Button>
                  </div>
                  <p className="sw-mcp-secret-hint">{words.secretBannerHint}</p>
                  <div className="sw-mcp-secret-value">
                    <code data-slot="mcp-plaintext-token">{issuedSecret.token}</code>
                    <Button
                      variant="default"
                      size="sm"
                      onClick={() => void copyText('secret', issuedSecret.token)}
                    >
                      {copiedId === 'secret' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                      <span>{copiedId === 'secret' ? words.copied : words.copy}</span>
                    </Button>
                  </div>
                </div>
              )}

              <form className="sw-mcp-create-form" onSubmit={handleCreateKey} noValidate>
                <div className="sw-mcp-create-title">{words.createHeading}</div>
                <div className="sw-mcp-create-grid">
                  <div className="sw-mcp-input-group">
                    <Label htmlFor="sw-mcp-key-name">{words.keyNameLabel}</Label>
                    <Input
                      id="sw-mcp-key-name"
                      value={keyName}
                      onChange={event => {
                        setKeyName(event.target.value);
                        if (createError) setCreateError(null);
                      }}
                      placeholder={words.keyNamePlaceholder}
                      maxLength={80}
                      disabled={creating}
                    />
                  </div>
                  <div className="sw-mcp-input-group">
                    <span className="sw-mcp-label" id="sw-mcp-ttl-label">{words.ttlLabel}</span>
                    <div className="sw-mcp-ttl-group" role="radiogroup" aria-labelledby="sw-mcp-ttl-label">
                      {TTL_OPTIONS.map(days => (
                        <Button
                          key={days}
                          type="button"
                          size="sm"
                          variant={ttlDays === days ? 'default' : 'outline'}
                          role="radio"
                          aria-checked={ttlDays === days}
                          disabled={creating}
                          onClick={() => setTtlDays(days)}
                        >
                          {days} {words.daysUnit}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="sw-mcp-create-submit">
                    <Button type="submit" disabled={creating}>
                      <Plus size={14} aria-hidden />
                      <span>{creating ? words.creating : words.createButton}</span>
                    </Button>
                  </div>
                </div>
                {createError && <p className="sw-mcp-inline-error" role="alert">{createError}</p>}
              </form>

              <div className="sw-mcp-list-bar">
                <div className="sw-mcp-list-heading">
                  <span>{words.listHeading}</span>
                  {visibleKeysData && (
                    <Badge variant="secondary">{visibleKeysData.activeCount} / 10</Badge>
                  )}
                </div>
                <div className="sw-mcp-list-controls">
                  {isAdmin && (
                    <div className="sw-mcp-scope-group" role="group" aria-label={words.scopeLabel}>
                      <Button
                        size="sm"
                        variant={scope === 'personal' ? 'default' : 'outline'}
                        aria-pressed={scope === 'personal'}
                        onClick={() => handleScopeChange('personal')}
                      >
                        {words.scopePersonal}
                      </Button>
                      <Button
                        size="sm"
                        variant={scope === 'team' ? 'default' : 'outline'}
                        aria-pressed={scope === 'team'}
                        onClick={() => handleScopeChange('team')}
                      >
                        {words.scopeTeam}
                      </Button>
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void loadKeys(scope)}
                    disabled={keysState.status === 'loading'}
                    aria-label={words.refresh}
                  >
                    <RefreshCw size={14} aria-hidden />
                  </Button>
                </div>
              </div>

              {revokeError && <p className="sw-mcp-inline-error" role="alert">{revokeError}</p>}

              {keysState.scope !== scope || (keysState.status === 'loading' && !visibleKeysData) ? (
                <WorkbenchLoading message={words.loadingKeys} />
              ) : keysState.status === 'error' ? (
                <WorkbenchError
                  message={words.keysFailed}
                  retryLabel={words.retry}
                  onRetry={() => void loadKeys(scope)}
                />
              ) : !visibleKeysData?.items.length ? (
                <WorkbenchEmpty message={words.noKeys} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{words.colName}</TableHead>
                      <TableHead>{words.colPrefix}</TableHead>
                      <TableHead>{words.colStatus}</TableHead>
                      <TableHead>{words.ttlLabel}</TableHead>
                      <TableHead>{words.colLastUsed}</TableHead>
                      <TableHead>{words.colActions}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleKeysData.items.map(item => (
                      <TableRow key={item.keyId}>
                        <TableCell>
                          <div className="sw-mcp-key-name-cell">
                            <span>{item.name}</span>
                            {item.source === 'legacy' && (
                              <Badge variant="outline">{words.legacyBadge}</Badge>
                            )}
                            {item.source === 'migrated' && (
                              <Badge variant="outline">{words.migratedBadge}</Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell><code className="sw-mcp-code">{item.keyPrefix}</code></TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              item.status === 'active'
                                ? 'default'
                                : item.status === 'revoked'
                                  ? 'destructive'
                                  : 'secondary'
                            }
                          >
                            {item.status === 'active'
                              ? words.statusActive
                              : item.status === 'revoked'
                                ? words.statusRevoked
                                : words.statusExpired}
                          </Badge>
                        </TableCell>
                        <TableCell>{item.expiresAt === null ? words.noExpiry : formatDateTime(item.expiresAt, chinese, '—')}</TableCell>
                        <TableCell>{formatDateTime(item.lastUsedAt, chinese, words.neverUsed)}</TableCell>
                        <TableCell>
                          {item.status === 'active' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setRevokeError(null);
                                setRevokeTarget(item);
                              }}
                            >
                              {words.revoke}
                            </Button>
                          ) : (
                            <span className="sw-mcp-muted">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          )}

          {tab === 'tools' && (
            <div className="sw-mcp-section" data-slot="mcp-panel-tools">
              <div className="sw-mcp-search-box">
                <Search size={15} aria-hidden className="sw-mcp-search-icon" />
                <Input
                  aria-label={words.searchToolsLabel}
                  placeholder={words.searchToolsPlaceholder}
                  value={toolSearch}
                  onChange={event => setToolSearch(event.target.value)}
                />
              </div>

              {toolsState.status === 'loading' && !toolsState.data ? (
                <WorkbenchLoading message={words.loadingTools} />
              ) : toolsState.status === 'error' ? (
                <WorkbenchError
                  message={words.toolsFailed}
                  retryLabel={words.retry}
                  onRetry={() => void loadTools()}
                />
              ) : !toolsState.data?.tools.length ? (
                <WorkbenchEmpty message={words.noTools} />
              ) : !groupedTools.length ? (
                <WorkbenchEmpty message={words.noMatchingTools} />
              ) : (
                <div className="sw-mcp-tool-groups">
                  {groupedTools.map(group => (
                    <section key={group.domainId} className="sw-mcp-tool-group" data-domain={group.domainId}>
                      <header className="sw-mcp-tool-group-head">
                        <h3>{group.label}</h3>
                        <Badge variant="secondary">{group.tools.length}</Badge>
                      </header>
                      <ul className="sw-mcp-tool-list">
                        {group.tools.map(tool => (
                          <li key={tool.name} className="sw-mcp-tool-item">
                            <div className="sw-mcp-tool-row">
                              <div className="sw-mcp-tool-names">
                                {tool.title && <strong>{tool.title}</strong>}
                                <code className="sw-mcp-code">{tool.name}</code>
                              </div>
                              <Badge variant={tool.tier === 'read' ? 'secondary' : 'outline'}>
                                {tool.tier === 'read' ? words.tierRead : words.tierWrite}
                              </Badge>
                            </div>
                            {tool.description && <p className="sw-mcp-tool-desc">{tool.description}</p>}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'audit' && (
            <div className="sw-mcp-section" data-slot="mcp-panel-audit">
              {auditState.status === 'loading' && !auditState.data ? (
                <WorkbenchLoading message={words.loadingAudit} />
              ) : auditState.status === 'forbidden' ? (
                <WorkbenchEmpty message={words.auditAdminOnly} />
              ) : auditState.status === 'error' ? (
                <WorkbenchError
                  message={words.auditFailed}
                  retryLabel={words.retry}
                  onRetry={() => void loadAudit()}
                />
              ) : !auditState.data?.items.length ? (
                <WorkbenchEmpty message={words.noAudit} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{words.colTime}</TableHead>
                      <TableHead>{words.colOperation}</TableHead>
                      <TableHead>{words.colDomain}</TableHead>
                      <TableHead>{words.colAuditStatus}</TableHead>
                      <TableHead>{words.colDuration}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {auditState.data.items.map(entry => (
                      <TableRow key={String(entry.id)}>
                        <TableCell>{formatDateTime(entry.createdAt, chinese, '—')}</TableCell>
                        <TableCell>
                          <code className="sw-mcp-code">{operationLabel(entry.toolName, words)}</code>
                        </TableCell>
                        <TableCell>
                          {entry.domainId ? (domainLabels.get(entry.domainId) ?? entry.domainId) : words.platformDomain}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              entry.status === 'ok'
                                ? 'secondary'
                                : entry.status === 'denied'
                                  ? 'outline'
                                  : 'destructive'
                            }
                          >
                            {entry.status === 'ok'
                              ? words.auditOk
                              : entry.status === 'denied'
                                ? words.auditDenied
                                : words.auditError}
                          </Badge>
                        </TableCell>
                        <TableCell>{`${entry.durationMs} ms`}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>

    <ConfirmDangerDialog
      open={revokeTarget != null}
      onOpenChange={open => { if (!open && !revoking) setRevokeTarget(null); }}
      title={words.revokeTitle}
      description={revokeTarget ? `${revokeTarget.name} (${revokeTarget.keyPrefix})` : undefined}
      impactSummary={words.revokeImpact}
      confirmLabel={words.revokeConfirm}
      cancelLabel={words.cancel}
      loading={revoking}
      onConfirm={handleConfirmRevoke}
    />
  </>;
}

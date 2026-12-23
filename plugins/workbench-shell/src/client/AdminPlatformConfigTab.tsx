import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { History, Plus, RefreshCw, RotateCcw, Save, Trash2, X } from 'lucide-react';
import {
  Badge, Button, ConfirmDangerDialog, Input, Label, Table, TableBody, TableCell,
  TableHead, TableHeader, TableRow, Textarea, WorkbenchEmpty, WorkbenchError,
  WorkbenchLoading, isRequestCancellation,
} from '@soundworkbench/workbench-kit';
import { FilterMenu, type Opt } from './AdminControls';
import { errorStatus, formatDateTime, shellFallbackFetch } from './shell-fetch';

export interface ProductLineItem {
  code: string;
  label: string;
  enabled: boolean;
  order: number;
}

export interface ProductLinesConfig {
  items: ProductLineItem[];
}

export interface WorkCalendarConfig {
  utcOffsetMinutes: number;
  holidays: string[];
  workdays: string[];
}

export interface RbacPolicyRule {
  domain: string;
  action: string;
  allowedRoles: string[];
  dataScope?: string;
  mcpTier?: 'read' | 'controlled_write';
}

export interface RbacPoliciesConfig {
  rules: RbacPolicyRule[];
}

export interface PlatformConfigItem {
  namespace: string;
  module: string;
  title: string;
  value: unknown;
  version: number;
  source: 'db' | 'default';
  editableRoles?: readonly string[];
}

export interface PlatformConfigWriteResult {
  value: unknown;
  version: number;
  source: 'db';
}

export interface PlatformConfigSnapshot {
  namespace: string;
  module: string;
  version: number;
  payload: unknown;
  previous: unknown;
  operation: 'change' | 'rollback';
  actor: string;
  time: string;
}

export interface PlatformConfigApi {
  platformConfigList?(params?: { namespace?: string }, signal?: AbortSignal): Promise<PlatformConfigItem[]>;
  platformConfigChange?(
    data: { namespace: string; module: string; expectedVersion: number; payload: unknown },
    signal?: AbortSignal,
  ): Promise<PlatformConfigWriteResult>;
  platformConfigHistory?(
    params: { namespace: string; module: string },
    signal?: AbortSignal,
  ): Promise<PlatformConfigSnapshot[]>;
  platformConfigRollback?(
    data: { namespace: string; module: string; expectedVersion: number; targetVersion: number },
    signal?: AbortSignal,
  ): Promise<PlatformConfigWriteResult>;
}

export interface AdminPlatformConfigTabProps {
  api?: PlatformConfigApi;
  roles?: readonly string[];
  chinese: boolean;
  readOnly?: boolean;
  perspective?: boolean;
}

type LoadState<T> = { s: 'idle' | 'loading' | 'ready' | 'error'; d?: T };
type CardError = { message: string; conflict?: boolean };
type RuleDraft = {
  domain: string;
  action: string;
  rolesText: string;
  dataScope: string;
  mcpTier: '' | 'read' | 'controlled_write';
};

const CONFIG_NAME_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function configKey(namespace: string, module: string) {
  return `${namespace}/${module}`;
}

function isValidIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parts = value.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (y === undefined || m === undefined || d === undefined) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function formatUtcOffset(minutes: number): string {
  const safe = Number.isFinite(minutes) ? Math.trunc(minutes) : 0;
  const sign = safe >= 0 ? '+' : '-';
  const abs = Math.abs(safe);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${hh}:${mm}`;
}

function normalizeProductLines(value: unknown): ProductLinesConfig {
  const raw = value && typeof value === 'object' ? (value as { items?: unknown }).items : undefined;
  const items = Array.isArray(raw)
    ? raw.map((item, idx) => {
      const r = item && typeof item === 'object' ? item as Record<string, unknown> : {};
      return {
        code: typeof r.code === 'string' ? r.code : '',
        label: typeof r.label === 'string' ? r.label : '',
        enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
        order: typeof r.order === 'number' && Number.isFinite(r.order) ? Math.trunc(r.order) : idx + 1,
      };
    })
    : [];
  return { items };
}

function normalizeWorkCalendar(value: unknown): WorkCalendarConfig {
  const r = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const offset = typeof r.utcOffsetMinutes === 'number' && Number.isFinite(r.utcOffsetMinutes)
    ? Math.trunc(r.utcOffsetMinutes)
    : 480;
  const holidays = Array.isArray(r.holidays) ? r.holidays.filter((x): x is string => typeof x === 'string') : [];
  const workdays = Array.isArray(r.workdays) ? r.workdays.filter((x): x is string => typeof x === 'string') : [];
  return { utcOffsetMinutes: offset, holidays: [...holidays], workdays: [...workdays] };
}

function normalizeRuleDrafts(value: unknown): RuleDraft[] {
  const raw = value && typeof value === 'object' ? (value as { rules?: unknown }).rules : undefined;
  if (!Array.isArray(raw)) return [];
  return raw.map(entry => {
    const r = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
    const roles = Array.isArray(r.allowedRoles) ? r.allowedRoles.filter((x): x is string => typeof x === 'string') : [];
    const tier = r.mcpTier === 'read' || r.mcpTier === 'controlled_write' ? r.mcpTier : '';
    return {
      domain: typeof r.domain === 'string' ? r.domain : '',
      action: typeof r.action === 'string' ? r.action : '',
      rolesText: roles.join(', '),
      dataScope: typeof r.dataScope === 'string' ? r.dataScope : '',
      mcpTier: tier,
    };
  });
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return '{}';
  }
}

function callConfig<T>(
  api: PlatformConfigApi | undefined,
  action: keyof PlatformConfigApi,
  method: 'GET' | 'POST',
  payload?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const fn = api?.[action] as ((arg?: Record<string, unknown>, sig?: AbortSignal) => Promise<T>) | undefined;
  if (fn) return fn(payload, signal);
  return shellFallbackFetch<T>(action, method, payload, signal);
}

function mapWriteError(err: unknown, t: (zh: string, en: string) => string): CardError {
  const code = errorStatus(err);
  if (code === 409) {
    return {
      message: t('配置已被他人更新，请刷新最新配置后重试。', 'Configuration was updated by someone else. Refresh the latest config and retry.'),
      conflict: true,
    };
  }
  if (code === 403) {
    return { message: t('当前账号无修改权限。', 'You do not have permission to edit this configuration.') };
  }
  if (code === 400) {
    return { message: t('配置内容未通过校验，请检查字段格式。', 'Configuration values did not pass validation.') };
  }
  return { message: t('保存失败，请稍后重试。', 'Could not save configuration. Please try again.') };
}

interface ModuleCardProps {
  item: PlatformConfigItem;
  api?: PlatformConfigApi;
  editable: boolean;
  chinese: boolean;
  onUpdated: (key: string, result: PlatformConfigWriteResult) => void;
  onRefreshAll: () => Promise<void>;
  onRequestRollback: (item: PlatformConfigItem, snapshot: PlatformConfigSnapshot) => void;
  externalError?: CardError | null;
  externalNotice?: string | null;
  historyRefreshToken: number;
}

function ConfigModuleCard({
  item, api, editable, chinese, onUpdated, onRefreshAll, onRequestRollback,
  externalError, externalNotice, historyRefreshToken,
}: ModuleCardProps) {
  const t = useCallback((zh: string, en: string) => (chinese ? zh : en), [chinese]);
  const key = configKey(item.namespace, item.module);
  const builtin = item.namespace === 'platform'
    ? (item.module === 'product_lines' || item.module === 'work_calendar' || item.module === 'rbac_policies'
      ? item.module : null)
    : null;

  const displayTitle = useMemo(() => {
    if (builtin === 'product_lines') return t('产品线目录', 'Product lines');
    if (builtin === 'work_calendar') return t('工作日历', 'Work calendar');
    if (builtin === 'rbac_policies') return t('权限策略矩阵', 'Access policies');
    return item.title || item.module;
  }, [builtin, item.module, item.title, t]);

  const [lines, setLines] = useState<ProductLineItem[]>(() => normalizeProductLines(item.value).items);
  const [calendar, setCalendar] = useState<WorkCalendarConfig>(() => normalizeWorkCalendar(item.value));
  const [holidayInput, setHolidayInput] = useState('');
  const [workdayInput, setWorkdayInput] = useState('');
  const [rules, setRules] = useState<RuleDraft[]>(() => normalizeRuleDrafts(item.value));
  const [jsonText, setJsonText] = useState<string>(() => formatJson(item.value));
  const [jsonError, setJsonError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<CardError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyState, setHistoryState] = useState<LoadState<PlatformConfigSnapshot[]>>({ s: 'idle' });

  useEffect(() => {
    setLines(normalizeProductLines(item.value).items);
    setCalendar(normalizeWorkCalendar(item.value));
    setRules(normalizeRuleDrafts(item.value));
    setJsonText(formatJson(item.value));
    setJsonError(null);
  }, [item.value, item.version]);

  useEffect(() => {
    if (externalError !== undefined) setError(externalError);
  }, [externalError]);

  useEffect(() => {
    if (externalNotice !== undefined) setNotice(externalNotice);
  }, [externalNotice]);

  const loadHistory = useCallback(async (signal?: AbortSignal) => {
    setHistoryState(prev => ({ s: 'loading', d: prev.d }));
    try {
      const list = await callConfig<PlatformConfigSnapshot[]>(
        api,
        'platformConfigHistory',
        'GET',
        { namespace: item.namespace, module: item.module },
        signal,
      );
      if (!signal?.aborted) setHistoryState({ s: 'ready', d: Array.isArray(list) ? list : [] });
    } catch (err) {
      if (!isRequestCancellation(err) && !signal?.aborted) {
        setHistoryState({ s: 'error' });
      }
    }
  }, [api, item.namespace, item.module]);

  useEffect(() => {
    if (!historyOpen) return;
    const controller = new AbortController();
    void loadHistory(controller.signal);
    return () => controller.abort();
  }, [historyOpen, historyRefreshToken, loadHistory]);

  const buildPayload = (): { ok: true; payload: unknown } | { ok: false; message: string } => {
    if (builtin === 'product_lines') {
      const seen = new Set<string>();
      const cleaned: ProductLineItem[] = [];
      for (const row of lines) {
        const code = row.code.trim();
        const label = row.label.trim();
        if (!IDENTIFIER_RE.test(code)) {
          return { ok: false, message: t('产线编码格式无效（需以字母或数字开头）。', 'Invalid product line code.') };
        }
        if (seen.has(code)) {
          return { ok: false, message: t(`产线编码重复：${code}`, `Duplicate product line code: ${code}`) };
        }
        if (!label || label.length > 128) {
          return { ok: false, message: t('产线名称不能为空且不超过 128 字。', 'Product line label is required.') };
        }
        if (!Number.isSafeInteger(row.order)) {
          return { ok: false, message: t('排序必须为整数。', 'Order must be an integer.') };
        }
        seen.add(code);
        cleaned.push({ code, label, enabled: row.enabled, order: row.order });
      }
      return { ok: true, payload: { items: cleaned } };
    }

    if (builtin === 'work_calendar') {
      if (!Number.isInteger(calendar.utcOffsetMinutes) || calendar.utcOffsetMinutes < -720 || calendar.utcOffsetMinutes > 840) {
        return { ok: false, message: t('UTC 偏移分钟数需在 -720 到 840 之间。', 'UTC offset must be between -720 and 840.') };
      }
      const combined = [...calendar.holidays, ...calendar.workdays];
      if (new Set(combined).size !== combined.length) {
        return { ok: false, message: t('节假日与调休日不能包含重复日期。', 'Holidays and workdays cannot share dates.') };
      }
      if (!combined.every(isValidIsoDate)) {
        return { ok: false, message: t('存在无效日期格式，请使用 YYYY-MM-DD。', 'Invalid date found; use YYYY-MM-DD.') };
      }
      return { ok: true, payload: calendar };
    }

    if (builtin === 'rbac_policies') {
      const seen = new Set<string>();
      const cleaned: RbacPolicyRule[] = [];
      for (const r of rules) {
        const domain = r.domain.trim();
        const action = r.action.trim();
        if (!CONFIG_NAME_RE.test(domain)) {
          return { ok: false, message: t('策略域格式无效（需小写字母开头）。', 'Invalid policy domain.') };
        }
        if (!IDENTIFIER_RE.test(action)) {
          return { ok: false, message: t('策略动作格式无效。', 'Invalid policy action.') };
        }
        const pair = `${domain}/${action}`;
        if (seen.has(pair)) {
          return { ok: false, message: t(`规则域与动作重复：${pair}`, `Duplicate rule: ${pair}`) };
        }
        seen.add(pair);
        const roleList = r.rolesText.split(/[\s,，]+/).map(s => s.trim()).filter(Boolean);
        const uniqueRoles = Array.from(new Set(roleList));
        if (uniqueRoles.some(role => !IDENTIFIER_RE.test(role) || /^(anonymous|guest)$/i.test(role))) {
          return { ok: false, message: t('允许角色包含无效或受限标识。', 'Allowed roles contain invalid values.') };
        }
        const entry: RbacPolicyRule = { domain, action, allowedRoles: uniqueRoles };
        const scope = r.dataScope.trim();
        if (scope) {
          if (!IDENTIFIER_RE.test(scope)) {
            return { ok: false, message: t('数据范围格式无效。', 'Invalid data scope.') };
          }
          entry.dataScope = scope;
        }
        if (r.mcpTier) entry.mcpTier = r.mcpTier;
        cleaned.push(entry);
      }
      return { ok: true, payload: { rules: cleaned } };
    }

    try {
      const parsed = JSON.parse(jsonText) as unknown;
      if (parsed === null || parsed === undefined) {
        return { ok: false, message: t('配置内容不能为空。', 'Configuration value cannot be empty.') };
      }
      return { ok: true, payload: parsed };
    } catch {
      return { ok: false, message: t('JSON 语法有误，请检查格式。', 'Invalid JSON syntax.') };
    }
  };

  const handleSave = async () => {
    if (!editable || saving) return;
    setError(null);
    setNotice(null);
    const built = buildPayload();
    if (!built.ok) {
      setError({ message: built.message });
      return;
    }
    setSaving(true);
    try {
      const result = await callConfig<PlatformConfigWriteResult>(api, 'platformConfigChange', 'POST', {
        namespace: item.namespace,
        module: item.module,
        expectedVersion: item.version,
        payload: built.payload,
      });
      onUpdated(key, result);
      setNotice(t('配置已保存。', 'Configuration saved.'));
      if (historyOpen) void loadHistory();
    } catch (err) {
      setError(mapWriteError(err, t));
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    setError(null);
    setNotice(null);
    await onRefreshAll();
  };

  const addCalendarDate = (kind: 'holidays' | 'workdays') => {
    const raw = (kind === 'holidays' ? holidayInput : workdayInput).trim();
    if (!isValidIsoDate(raw)) {
      setError({ message: t('请输入有效的日期（YYYY-MM-DD）。', 'Enter a valid date (YYYY-MM-DD).') });
      return;
    }
    if (calendar.holidays.includes(raw) || calendar.workdays.includes(raw)) {
      setError({ message: t('该日期已在节假日或调休日列表中。', 'This date is already listed.') });
      return;
    }
    setError(null);
    setNotice(null);
    setCalendar(prev => ({ ...prev, [kind]: [...prev[kind], raw].sort() }));
    if (kind === 'holidays') setHolidayInput('');
    else setWorkdayInput('');
  };

  const tierOpts: Opt[] = useMemo(() => [
    ['', t('未指定', 'None')],
    ['read', t('只读', 'Read')],
    ['controlled_write', t('受控写', 'Controlled write')],
  ], [t]);

  const busy = saving;

  return (
    <section className="sw-cfg-card" data-slot="admin-config-card" data-config-key={key}>
      <div className="sw-mcp-list-bar">
        <div className="sw-mcp-list-heading">
          <span>{displayTitle}</span>
          <code className="sw-mcp-code">{key}</code>
          <Badge variant="outline">v{item.version}</Badge>
          <Badge variant="secondary">{item.source === 'db' ? t('已配置', 'Saved') : t('默认值', 'Default')}</Badge>
          {!editable && <Badge variant="outline">{t('只读', 'Read-only')}</Badge>}
        </div>
        <div className="sw-mcp-list-controls">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen(prev => !prev)}
          >
            <History size={14} aria-hidden />
            <span>{t('版本历史', 'History')}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!editable || busy || Boolean(jsonError)}
            onClick={() => void handleSave()}
          >
            <Save size={14} aria-hidden />
            <span>{saving ? t('保存中…', 'Saving…') : t('保存配置', 'Save')}</span>
          </Button>
        </div>
      </div>

      {error && (
        <div className="sw-admin-err sw-cfg-alert" role="alert" data-conflict={error.conflict ? 'true' : undefined}>
          <span>{error.message}</span>
          {error.conflict && (
            <Button type="button" size="sm" variant="outline" onClick={() => void handleRefresh()}>
              <RefreshCw size={13} aria-hidden />
              <span>{t('刷新最新配置', 'Refresh latest config')}</span>
            </Button>
          )}
        </div>
      )}
      {notice && <div className="sw-cfg-notice" role="status">{notice}</div>}

      {builtin === 'product_lines' && (
        <div className="sw-cfg-body">
          {lines.length === 0 ? (
            <WorkbenchEmpty message={t('暂无产品线配置。', 'No product lines configured.')} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('编码', 'Code')}</TableHead>
                  <TableHead>{t('名称', 'Label')}</TableHead>
                  <TableHead>{t('排序', 'Order')}</TableHead>
                  <TableHead>{t('状态', 'Status')}</TableHead>
                  <TableHead>{t('操作', 'Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((row, idx) => (
                  <TableRow key={idx}>
                    <TableCell>
                      <Input
                        aria-label={t(`产线编码 ${idx + 1}`, `Line code ${idx + 1}`)}
                        value={row.code}
                        disabled={!editable || busy}
                        placeholder="line_alpha"
                        onChange={e => {
                          setNotice(null);
                          setLines(prev => prev.map((r, i) => i === idx ? { ...r, code: e.target.value } : r));
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        aria-label={t(`产线名称 ${idx + 1}`, `Line label ${idx + 1}`)}
                        value={row.label}
                        disabled={!editable || busy}
                        placeholder={t('产线名称', 'Line name')}
                        onChange={e => {
                          setNotice(null);
                          setLines(prev => prev.map((r, i) => i === idx ? { ...r, label: e.target.value } : r));
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        aria-label={t(`产线排序 ${idx + 1}`, `Line order ${idx + 1}`)}
                        value={String(row.order)}
                        disabled={!editable || busy}
                        onChange={e => {
                          setNotice(null);
                          const parsed = Number.parseInt(e.target.value, 10);
                          setLines(prev => prev.map((r, i) => i === idx ? { ...r, order: Number.isNaN(parsed) ? 0 : parsed } : r));
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant={row.enabled ? 'default' : 'outline'}
                        aria-pressed={row.enabled}
                        disabled={!editable || busy}
                        onClick={() => {
                          setNotice(null);
                          setLines(prev => prev.map((r, i) => i === idx ? { ...r, enabled: !r.enabled } : r));
                        }}
                      >
                        {row.enabled ? t('启用', 'Enabled') : t('停用', 'Disabled')}
                      </Button>
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={t(`删除产线 ${idx + 1}`, `Remove line ${idx + 1}`)}
                        disabled={!editable || busy}
                        onClick={() => {
                          setNotice(null);
                          setLines(prev => prev.filter((_, i) => i !== idx));
                        }}
                      >
                        <Trash2 size={14} aria-hidden />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <div className="sw-admin-bar">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!editable || busy}
              onClick={() => {
                setNotice(null);
                setError(null);
                const nextOrder = lines.reduce((max, r) => Math.max(max, r.order), 0) + 1;
                setLines(prev => [...prev, { code: '', label: '', enabled: true, order: nextOrder }]);
              }}
            >
              <Plus size={14} aria-hidden />
              <span>{t('新增产线', 'Add line')}</span>
            </Button>
          </div>
        </div>
      )}

      {builtin === 'work_calendar' && (
        <div className="sw-cfg-body">
          <div className="sw-admin-bar">
            <div className="sw-mcp-input-group sw-admin-sm">
              <Label htmlFor={`cfg-utc-${key}`}>{t('UTC 偏移（分钟）', 'UTC offset (minutes)')}</Label>
              <Input
                id={`cfg-utc-${key}`}
                type="number"
                min={-720}
                max={840}
                step={15}
                value={String(calendar.utcOffsetMinutes)}
                disabled={!editable || busy}
                onChange={e => {
                  setNotice(null);
                  const parsed = Number.parseInt(e.target.value, 10);
                  setCalendar(prev => ({ ...prev, utcOffsetMinutes: Number.isNaN(parsed) ? 0 : parsed }));
                }}
              />
            </div>
            <Badge variant="outline">{formatUtcOffset(calendar.utcOffsetMinutes)}</Badge>
          </div>

          <div className="sw-cfg-date-section">
            <span className="sw-mcp-label">{t('节假日', 'Holidays')}</span>
            <div className="sw-admin-chips" data-slot="calendar-holidays">
              {calendar.holidays.length === 0 && <span className="sw-mcp-muted">{t('暂无节假日', 'None')}</span>}
              {calendar.holidays.map(d => (
                <span key={d} className="sw-cfg-chip">
                  <span>{d}</span>
                  <button
                    type="button"
                    className="sw-cfg-chip-rm"
                    aria-label={t(`移除节假日 ${d}`, `Remove holiday ${d}`)}
                    disabled={!editable || busy}
                    onClick={() => {
                      setNotice(null);
                      setCalendar(prev => ({ ...prev, holidays: prev.holidays.filter(x => x !== d) }));
                    }}
                  >
                    <X size={12} aria-hidden />
                  </button>
                </span>
              ))}
            </div>
            <div className="sw-admin-bar">
              <Input
                type="date"
                aria-label={t('新增节假日日期', 'New holiday date')}
                value={holidayInput}
                disabled={!editable || busy}
                onChange={e => setHolidayInput(e.target.value)}
                className="sw-cfg-date-input"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!editable || busy}
                onClick={() => addCalendarDate('holidays')}
              >
                <Plus size={14} aria-hidden />
                <span>{t('添加节假日', 'Add holiday')}</span>
              </Button>
            </div>
          </div>

          <div className="sw-cfg-date-section">
            <span className="sw-mcp-label">{t('调休工作日', 'Makeup workdays')}</span>
            <div className="sw-admin-chips" data-slot="calendar-workdays">
              {calendar.workdays.length === 0 && <span className="sw-mcp-muted">{t('暂无调休日', 'None')}</span>}
              {calendar.workdays.map(d => (
                <span key={d} className="sw-cfg-chip">
                  <span>{d}</span>
                  <button
                    type="button"
                    className="sw-cfg-chip-rm"
                    aria-label={t(`移除调休日 ${d}`, `Remove workday ${d}`)}
                    disabled={!editable || busy}
                    onClick={() => {
                      setNotice(null);
                      setCalendar(prev => ({ ...prev, workdays: prev.workdays.filter(x => x !== d) }));
                    }}
                  >
                    <X size={12} aria-hidden />
                  </button>
                </span>
              ))}
            </div>
            <div className="sw-admin-bar">
              <Input
                type="date"
                aria-label={t('新增调休日日期', 'New workday date')}
                value={workdayInput}
                disabled={!editable || busy}
                onChange={e => setWorkdayInput(e.target.value)}
                className="sw-cfg-date-input"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!editable || busy}
                onClick={() => addCalendarDate('workdays')}
              >
                <Plus size={14} aria-hidden />
                <span>{t('添加调休日', 'Add workday')}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {builtin === 'rbac_policies' && (
        <div className="sw-cfg-body">
          {rules.length === 0 ? (
            <WorkbenchEmpty message={t('暂无权限策略规则。', 'No access policy rules configured.')} />
          ) : (
            <div className="sw-cfg-rules">
              {rules.map((rule, idx) => (
                <div key={idx} className="sw-cfg-rule-row">
                  <div className="sw-mcp-input-group sw-admin-sm">
                    <Label htmlFor={`cfg-rule-dom-${idx}`}>{t('域', 'Domain')}</Label>
                    <Input
                      id={`cfg-rule-dom-${idx}`}
                      value={rule.domain}
                      disabled={!editable || busy}
                      placeholder="domain_demo"
                      onChange={e => {
                        setNotice(null);
                        setRules(prev => prev.map((r, i) => i === idx ? { ...r, domain: e.target.value } : r));
                      }}
                    />
                  </div>
                  <div className="sw-mcp-input-group sw-admin-sm">
                    <Label htmlFor={`cfg-rule-act-${idx}`}>{t('动作', 'Action')}</Label>
                    <Input
                      id={`cfg-rule-act-${idx}`}
                      value={rule.action}
                      disabled={!editable || busy}
                      placeholder="submit_action"
                      onChange={e => {
                        setNotice(null);
                        setRules(prev => prev.map((r, i) => i === idx ? { ...r, action: e.target.value } : r));
                      }}
                    />
                  </div>
                  <div className="sw-mcp-input-group">
                    <Label htmlFor={`cfg-rule-roles-${idx}`}>{t('允许角色（逗号分隔）', 'Allowed roles (comma-separated)')}</Label>
                    <Input
                      id={`cfg-rule-roles-${idx}`}
                      value={rule.rolesText}
                      disabled={!editable || busy}
                      placeholder="role_editor, role_reviewer"
                      onChange={e => {
                        setNotice(null);
                        setRules(prev => prev.map((r, i) => i === idx ? { ...r, rolesText: e.target.value } : r));
                      }}
                    />
                  </div>
                  <div className="sw-mcp-input-group sw-admin-sm">
                    <Label htmlFor={`cfg-rule-scope-${idx}`}>{t('数据范围', 'Data scope')}</Label>
                    <Input
                      id={`cfg-rule-scope-${idx}`}
                      value={rule.dataScope}
                      disabled={!editable || busy}
                      placeholder="all"
                      onChange={e => {
                        setNotice(null);
                        setRules(prev => prev.map((r, i) => i === idx ? { ...r, dataScope: e.target.value } : r));
                      }}
                    />
                  </div>
                  <div className="sw-mcp-input-group sw-admin-sm">
                    <span className="sw-mcp-label">{t('MCP 档位', 'MCP tier')}</span>
                    {editable && !busy ? (
                      <FilterMenu
                        label={t(`规则 ${idx + 1} MCP 档位`, `Rule ${idx + 1} MCP tier`)}
                        value={rule.mcpTier}
                        options={tierOpts}
                        onChange={val => {
                          setNotice(null);
                          setRules(prev => prev.map((r, i) => i === idx ? { ...r, mcpTier: val as RuleDraft['mcpTier'] } : r));
                        }}
                      />
                    ) : (
                      <Badge variant="outline">{tierOpts.find(([v]) => v === rule.mcpTier)?.[1] ?? t('未指定', 'None')}</Badge>
                    )}
                  </div>
                  <div className="sw-mcp-create-submit">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t(`删除规则 ${idx + 1}`, `Remove rule ${idx + 1}`)}
                      disabled={!editable || busy}
                      onClick={() => {
                        setNotice(null);
                        setRules(prev => prev.filter((_, i) => i !== idx));
                      }}
                    >
                      <Trash2 size={14} aria-hidden />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="sw-admin-bar">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!editable || busy}
              onClick={() => {
                setNotice(null);
                setError(null);
                setRules(prev => [...prev, { domain: '', action: '', rolesText: '', dataScope: '', mcpTier: '' }]);
              }}
            >
              <Plus size={14} aria-hidden />
              <span>{t('新增规则', 'Add rule')}</span>
            </Button>
          </div>
        </div>
      )}

      {builtin === null && (
        <div className="sw-cfg-body">
          <Label htmlFor={`cfg-json-${key}`}>{t('配置 JSON', 'Configuration JSON')}</Label>
          <Textarea
            id={`cfg-json-${key}`}
            rows={6}
            className="sw-cfg-json"
            value={jsonText}
            readOnly={!editable || busy}
            aria-invalid={Boolean(jsonError)}
            onChange={e => {
              const next = e.target.value;
              setJsonText(next);
              setNotice(null);
              try {
                JSON.parse(next);
                setJsonError(null);
              } catch {
                setJsonError(t('JSON 语法有误，请检查格式。', 'Invalid JSON syntax.'));
              }
            }}
          />
          {jsonError && <p className="sw-mcp-inline-error" role="alert">{jsonError}</p>}
        </div>
      )}

      {historyOpen && (
        <div className="sw-cfg-history" data-slot="config-history-panel">
          <div className="sw-mcp-list-bar">
            <strong>{t('版本历史', 'Version history')}</strong>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={t('刷新历史', 'Refresh history')}
              disabled={historyState.s === 'loading'}
              onClick={() => void loadHistory()}
            >
              <RefreshCw size={13} aria-hidden />
            </Button>
          </div>
          {historyState.s === 'loading' && !historyState.d && (
            <WorkbenchLoading message={t('正在加载版本历史…', 'Loading history…')} />
          )}
          {historyState.s === 'error' && (
            <WorkbenchError
              message={t('加载版本历史失败，请稍后重试。', 'Could not load version history.')}
              retryLabel={t('重试', 'Retry')}
              onRetry={() => void loadHistory()}
            />
          )}
          {historyState.s === 'ready' && (!historyState.d || historyState.d.length === 0) && (
            <WorkbenchEmpty message={t('暂无历史版本。', 'No version history yet.')} />
          )}
          {historyState.s === 'ready' && historyState.d && historyState.d.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('版本', 'Version')}</TableHead>
                  <TableHead>{t('类型', 'Type')}</TableHead>
                  <TableHead>{t('操作人', 'Actor')}</TableHead>
                  <TableHead>{t('时间', 'Time')}</TableHead>
                  <TableHead>{t('操作', 'Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {historyState.d.map(snap => (
                  <TableRow key={snap.version}>
                    <TableCell><Badge variant="outline">v{snap.version}</Badge></TableCell>
                    <TableCell>
                      <Badge variant={snap.operation === 'rollback' ? 'secondary' : 'outline'}>
                        {snap.operation === 'rollback' ? t('回滚', 'Rollback') : t('变更', 'Change')}
                      </Badge>
                    </TableCell>
                    <TableCell><code className="sw-mcp-code">#{snap.actor}</code></TableCell>
                    <TableCell>{formatDateTime(snap.time, chinese, '—')}</TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!editable || busy || snap.version === item.version}
                        onClick={() => onRequestRollback(item, snap)}
                      >
                        <RotateCcw size={13} aria-hidden />
                        <span>{t('回滚到此版本', 'Rollback to this version')}</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      )}
    </section>
  );
}

export function AdminPlatformConfigTab({ api, roles, chinese, readOnly, perspective }: AdminPlatformConfigTabProps) {
  const t = useCallback((zh: string, en: string) => (chinese ? zh : en), [chinese]);
  const locked = Boolean(readOnly || perspective);
  const [state, setState] = useState<LoadState<PlatformConfigItem[]>>({ s: 'loading' });
  const [rollbackTarget, setRollbackTarget] = useState<{ item: PlatformConfigItem; snapshot: PlatformConfigSnapshot } | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [cardErrors, setCardErrors] = useState<Record<string, CardError | null>>({});
  const [cardNotices, setCardNotices] = useState<Record<string, string | null>>({});
  const [historyTokens, setHistoryTokens] = useState<Record<string, number>>({});

  const loadList = useCallback(async (signal?: AbortSignal) => {
    setState(prev => ({ s: 'loading', d: prev.d }));
    try {
      const items = await callConfig<PlatformConfigItem[]>(api, 'platformConfigList', 'GET', undefined, signal);
      if (!signal?.aborted) {
        setState({ s: 'ready', d: Array.isArray(items) ? items : [] });
        setCardErrors({});
      }
    } catch (err) {
      if (!isRequestCancellation(err) && !signal?.aborted) {
        setState({ s: 'error' });
      }
    }
  }, [api]);

  useEffect(() => {
    const controller = new AbortController();
    void loadList(controller.signal);
    return () => controller.abort();
  }, [loadList]);

  const canEditItem = useCallback((item: PlatformConfigItem): boolean => {
    if (locked) return false;
    if (!roles || roles.length === 0) return false;
    if (item.editableRoles && item.editableRoles.length > 0) {
      return item.editableRoles.some(r => roles.includes(r));
    }
    return roles.includes('root') || roles.includes('admin');
  }, [locked, roles]);

  const handleUpdated = useCallback((key: string, result: PlatformConfigWriteResult) => {
    setState(prev => {
      if (!prev.d) return prev;
      return {
        s: 'ready',
        d: prev.d.map(entry => configKey(entry.namespace, entry.module) === key
          ? { ...entry, value: result.value, version: result.version, source: result.source }
          : entry),
      };
    });
  }, []);

  const handleConfirmRollback = async () => {
    if (!rollbackTarget || rollingBack) return;
    const { item, snapshot } = rollbackTarget;
    const key = configKey(item.namespace, item.module);
    setRollingBack(true);
    setCardErrors(prev => ({ ...prev, [key]: null }));
    setCardNotices(prev => ({ ...prev, [key]: null }));
    try {
      const result = await callConfig<PlatformConfigWriteResult>(api, 'platformConfigRollback', 'POST', {
        namespace: item.namespace,
        module: item.module,
        expectedVersion: item.version,
        targetVersion: snapshot.version,
      });
      handleUpdated(key, result);
      setCardNotices(prev => ({ ...prev, [key]: t(`已回滚至 v${snapshot.version} 并生成 v${result.version}。`, `Rolled back to v${snapshot.version} as v${result.version}.`) }));
      setHistoryTokens(prev => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
      setRollbackTarget(null);
    } catch (err) {
      setCardErrors(prev => ({ ...prev, [key]: mapWriteError(err, t) }));
      setRollbackTarget(null);
    } finally {
      setRollingBack(false);
    }
  };

  return (
    <div className="sw-mcp-section" data-slot="admin-panel-config">
      <div className="sw-admin-bar">
        <span className="sw-mcp-muted">
          {t('集中管理平台公共配置与业务域模块参数，每次变更自动保留版本快照。', 'Manage shared platform settings and domain configs with versioned snapshots.')}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t('刷新配置列表', 'Refresh config list')}
          disabled={state.s === 'loading'}
          onClick={() => void loadList()}
        >
          <RefreshCw size={14} aria-hidden />
        </Button>
      </div>

      {locked && (
        <div className="sw-cfg-notice" role="status" data-slot="config-readonly-banner">
          {t('当前处于只读或透视模式，保存与回滚操作已禁用。', 'Read-only or perspective mode is active. Save and rollback are disabled.')}
        </div>
      )}

      {state.s === 'loading' && !state.d && (
        <WorkbenchLoading message={t('正在加载平台配置…', 'Loading platform configuration…')} />
      )}
      {state.s === 'error' && (
        <WorkbenchError
          message={t('加载平台配置失败，请稍后重试。', 'Could not load platform configuration.')}
          retryLabel={t('重试', 'Retry')}
          onRetry={() => void loadList()}
        />
      )}
      {state.s === 'ready' && (!state.d || state.d.length === 0) && (
        <WorkbenchEmpty message={t('暂无可管理的平台配置项。', 'No platform configurations available.')} />
      )}
      {state.s !== 'error' && state.d && state.d.map(item => {
        const key = configKey(item.namespace, item.module);
        return (
          <ConfigModuleCard
            key={key}
            item={item}
            api={api}
            editable={canEditItem(item)}
            chinese={chinese}
            onUpdated={handleUpdated}
            onRefreshAll={() => loadList()}
            onRequestRollback={(targetItem, snapshot) => setRollbackTarget({ item: targetItem, snapshot })}
            externalError={cardErrors[key]}
            externalNotice={cardNotices[key]}
            historyRefreshToken={historyTokens[key] ?? 0}
          />
        );
      })}

      <ConfirmDangerDialog
        open={rollbackTarget != null}
        onOpenChange={open => { if (!open && !rollingBack) setRollbackTarget(null); }}
        title={t('确认回滚配置版本？', 'Confirm configuration rollback?')}
        description={rollbackTarget
          ? `${rollbackTarget.item.namespace}/${rollbackTarget.item.module} · v${rollbackTarget.item.version} → v${rollbackTarget.snapshot.version}`
          : undefined}
        impactSummary={t('将按所选历史快照生成新的配置版本，原有历史记录不会被删除。', 'Creates a new configuration version from the selected snapshot without removing history.')}
        confirmLabel={t('确认回滚', 'Confirm rollback')}
        cancelLabel={t('取消', 'Cancel')}
        loading={rollingBack}
        onConfirm={handleConfirmRollback}
      />
    </div>
  );
}

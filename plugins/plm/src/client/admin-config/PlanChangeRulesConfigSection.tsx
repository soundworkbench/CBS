import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Checkbox, Switch } from '@soundworkbench/workbench-kit';
import { Button, Input } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { getAuthHeaders, PlmApiError } from '../api/workbenchApi';
import type { PlanChangeRules, PlanChangeRulesEnvelope } from '../ipd-ops/planChangeApi';

export interface PlanChangeRulesConfigSectionProps {
  busy?: boolean;
}

const REVIEWS = [
  { nodeKey: 'node_1_13', label: '任务书评审' },
  { nodeKey: 'node_2_17', label: '市场评审' },
  { nodeKey: 'node_3_22', label: '研发评审' },
  { nodeKey: 'node_4_17', label: '验证评审' },
  { nodeKey: 'node_5_24', label: '研发交付评审' },
  { nodeKey: 'node_6_15', label: '发布评审' },
] as const;

const ROLE_OPTIONS = ['product_line_owner', 'pmo', 'general_manager'] as const;

const ROLE_LABELS: Readonly<Record<string, string>> = {
  product_line_owner: '产线负责人',
  pmo: 'PMO',
  general_manager: '总经理',
};

const DEFAULT_RULES: PlanChangeRules = {
  controlledReviews: REVIEWS.map((r) => r.nodeKey),
  departmentChain: ['product_line_owner', 'pmo'],
  companyChain: ['product_line_owner', 'pmo', 'general_manager'],
  redlinePct: 20,
  specialApproval: { pct: 10, amountCny: 50000 },
  completionFactor: 0.9,
  bufferWorkingDays: 3,
  reminderHours: 48,
  dedupeSameApprover: true,
  checklist: ['cause', 'impact', 'correction', 'correctionDue', 'retrospective'],
};

let shellClient: APIClientLike | null = null;
registerTransport((client) => {
  shellClient = client;
});

function unwrapData<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in (payload as Record<string, unknown>)) {
    const inner = (payload as Record<string, unknown>).data;
    if (inner !== undefined) return inner as T;
  }
  return payload as T;
}

async function callShellConfig(options: {
  action: 'platformConfigRuntime' | 'platformConfigChange';
  method: 'GET' | 'POST';
  params?: Record<string, string>;
  data?: unknown;
  signal?: AbortSignal;
}): Promise<PlanChangeRulesEnvelope> {
  const url = `workbenchShell:${options.action}`;
  if (shellClient && typeof shellClient.request === 'function') {
    try {
      const res = await shellClient.request({
        ...(options.signal && { signal: options.signal }),
        url,
        method: options.method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapData<PlanChangeRulesEnvelope>(res.data);
    } catch (err: any) {
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const raw = err?.response?.data;
      const msg = raw?.error?.message || raw?.message || err?.message || `请求失败 (${status})`;
      const code = raw?.error?.code || raw?.code || `SHELL_CONFIG_HTTP_${status}`;
      throw new PlmApiError(status, code, msg);
    }
  }
  const qs = options.params ? `?${new URLSearchParams(options.params).toString()}` : '';
  const headers: Record<string, string> = { Accept: 'application/json', ...getAuthHeaders() };
  if (options.data !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/${url}${qs}`, {
    method: options.method,
    credentials: 'include',
    headers,
    signal: options.signal,
    ...(options.data !== undefined ? { body: JSON.stringify(options.data) } : {}),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  if (!res.ok) {
    throw new PlmApiError(
      res.status,
      parsed?.error?.code || parsed?.code || `SHELL_CONFIG_HTTP_${res.status}`,
      parsed?.error?.message || parsed?.message || `请求失败 (${res.status})`,
    );
  }
  return unwrapData<PlanChangeRulesEnvelope>(parsed);
}

function clampNumber(raw: string, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function PlanChangeRulesConfigSection({ busy = false }: PlanChangeRulesConfigSectionProps) {
  const [draft, setDraft] = useState<PlanChangeRules>(DEFAULT_RULES);
  const [version, setVersion] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await callShellConfig({
        action: 'platformConfigRuntime',
        method: 'GET',
        params: { namespace: 'plm', module: 'plan_change_rules' },
        signal,
      });
      if (signal?.aborted) return;
      if (res?.value) setDraft(res.value);
      setVersion(typeof res?.version === 'number' ? res.version : 0);
    } catch (err) {
      if (!signal?.aborted) setErrorMsg(errorText(err, '加载计划变更审批规则失败'));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const toggleReview = (nodeKey: string, checked: boolean) => {
    setDraft((prev) => {
      const exists = prev.controlledReviews.includes(nodeKey);
      if (checked && !exists) return { ...prev, controlledReviews: [...prev.controlledReviews, nodeKey] };
      if (!checked && exists && prev.controlledReviews.length > 1) {
        return { ...prev, controlledReviews: prev.controlledReviews.filter((k) => k !== nodeKey) };
      }
      return prev;
    });
  };

  const toggleChainRole = (field: 'departmentChain' | 'companyChain', roleKey: string, checked: boolean) => {
    setDraft((prev) => {
      const list = prev[field];
      if (field === 'companyChain' && roleKey === 'general_manager' && !checked) return prev;
      let next = checked
        ? (list.includes(roleKey) ? list : [...list, roleKey])
        : (list.length <= 1 ? list : list.filter((k) => k !== roleKey));
      if (field === 'companyChain' && next.at(-1) !== 'general_manager') {
        next = [...next.filter((k) => k !== 'general_manager'), 'general_manager'];
      }
      return { ...prev, [field]: next };
    });
  };

  const persist = async (payload: PlanChangeRules, successLabel: string) => {
    setSaving(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const saved = await callShellConfig({
        action: 'platformConfigChange',
        method: 'POST',
        data: { namespace: 'plm', module: 'plan_change_rules', expectedVersion: version, payload },
      });
      if (saved?.value) setDraft(saved.value);
      setVersion(typeof saved?.version === 'number' ? saved.version : version + 1);
      setStatusMsg(successLabel);
    } catch (err) {
      setErrorMsg(errorText(err, '保存计划变更审批规则失败'));
    } finally {
      setSaving(false);
    }
  };

  const disabled = busy || loading || saving;

  return (
    <section className="rd-config-panel grid gap-3" aria-label="计划变更审批规则" data-plan-change-rules-config="true">
      <div className="rd-config-row">
        <h3 className="font-medium">计划变更审批规则</h3>
        <span className="flex-1 text-[13px] text-muted-foreground">v{version}</span>
        <Button variant="outline" disabled={disabled} data-plan-change-rules-reset="true"
          onClick={() => void persist(DEFAULT_RULES, '已恢复默认计划变更审批规则')}>
          恢复默认
        </Button>
        <Button disabled={disabled} data-plan-change-rules-save="true"
          onClick={() => void persist(draft, '已保存计划变更审批规则')}>
          {saving ? '保存中…' : '保存变更规则'}
        </Button>
      </div>

      {errorMsg && (
        <div role="alert" className="text-[13px] text-destructive" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>{errorMsg}</span>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void load()}>重新加载</Button>
        </div>
      )}
      {statusMsg && <p role="status" className="text-[13px]">{statusMsg}</p>}

      <div className="grid gap-2">
        <span className="text-[13px] font-medium">受控评审节点（至少保留 1 项）</span>
        <div className="rd-config-row" style={{ flexWrap: 'wrap', gap: 12 }}>
          {REVIEWS.map((r) => (
            <label key={r.nodeKey} className="inline-flex items-center gap-2 text-[13px]">
              <Checkbox aria-label={`受控评审 ${r.label}`} checked={draft.controlledReviews.includes(r.nodeKey)}
                disabled={disabled} onCheckedChange={(checked) => toggleReview(r.nodeKey, Boolean(checked))} />
              <span>{r.label}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="grid gap-2">
        <span className="text-[13px] font-medium">部门级审批链</span>
        <div className="rd-config-row" style={{ flexWrap: 'wrap', gap: 12 }}>
          {ROLE_OPTIONS.map((roleKey) => (
            <label key={roleKey} className="inline-flex items-center gap-2 text-[13px]">
              <Checkbox aria-label={`部门级审批人 ${ROLE_LABELS[roleKey]}`} checked={draft.departmentChain.includes(roleKey)}
                disabled={disabled} onCheckedChange={(checked) => toggleChainRole('departmentChain', roleKey, Boolean(checked))} />
              <span>{ROLE_LABELS[roleKey]}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="grid gap-2">
        <span className="text-[13px] font-medium">公司级审批链（末节点固定总经理）</span>
        <div className="rd-config-row" style={{ flexWrap: 'wrap', gap: 12 }}>
          {ROLE_OPTIONS.map((roleKey) => (
            <label key={roleKey} className="inline-flex items-center gap-2 text-[13px]">
              <Checkbox aria-label={`公司级审批人 ${ROLE_LABELS[roleKey]}`} checked={draft.companyChain.includes(roleKey)}
                disabled={disabled || roleKey === 'general_manager'}
                onCheckedChange={(checked) => toggleChainRole('companyChain', roleKey, Boolean(checked))} />
              <span>{ROLE_LABELS[roleKey]}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="rd-config-row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <label className="inline-flex items-center gap-2 text-[13px]">
          <span>单次折算系数</span>
          <Input aria-label="单次折算系数" type="number" step="0.05" min={0.1} max={1} disabled={disabled}
            value={draft.completionFactor}
            onChange={(e) => setDraft((prev) => ({ ...prev, completionFactor: clampNumber(e.target.value, prev.completionFactor, 0.05, 1) }))} />
        </label>
        <label className="inline-flex items-center gap-2 text-[13px]">
          <span>缓冲工作日</span>
          <Input aria-label="缓冲工作日" type="number" min={3} max={365} disabled={disabled}
            value={draft.bufferWorkingDays}
            onChange={(e) => setDraft((prev) => ({ ...prev, bufferWorkingDays: Math.floor(clampNumber(e.target.value, prev.bufferWorkingDays, 3, 365)) }))} />
        </label>
        <label className="inline-flex items-center gap-2 text-[13px]">
          <span>周期红线（%）</span>
          <Input aria-label="周期红线百分比" type="number" min={0} max={100} disabled={disabled}
            value={draft.redlinePct}
            onChange={(e) => setDraft((prev) => ({ ...prev, redlinePct: clampNumber(e.target.value, prev.redlinePct, 0, 100) }))} />
        </label>
        <label className="inline-flex items-center gap-2 text-[13px]">
          <span>特批偏差阈值（%）</span>
          <Input aria-label="特批偏差阈值" type="number" min={0} max={100} disabled={disabled}
            value={draft.specialApproval.pct}
            onChange={(e) => setDraft((prev) => ({ ...prev, specialApproval: { ...prev.specialApproval, pct: clampNumber(e.target.value, prev.specialApproval.pct, 0, 100) } }))} />
        </label>
        <label className="inline-flex items-center gap-2 text-[13px]">
          <span>特批成本阈值（元）</span>
          <Input aria-label="特批成本阈值" type="number" min={0} disabled={disabled}
            value={draft.specialApproval.amountCny}
            onChange={(e) => setDraft((prev) => ({ ...prev, specialApproval: { ...prev.specialApproval, amountCny: clampNumber(e.target.value, prev.specialApproval.amountCny, 0, 1e12) } }))} />
        </label>
        <label className="inline-flex items-center gap-2 text-[13px]">
          <span>催办间隔（小时）</span>
          <Input aria-label="审批催办间隔小时" type="number" min={1} max={8760} disabled={disabled}
            value={draft.reminderHours}
            onChange={(e) => setDraft((prev) => ({ ...prev, reminderHours: Math.floor(clampNumber(e.target.value, prev.reminderHours, 1, 8760)) }))} />
        </label>
      </div>

      <div className="rd-config-row">
        <label className="inline-flex items-center gap-2 text-[13px]">
          <Switch aria-label="同审批人自动去重" checked={draft.dedupeSameApprover} disabled={disabled}
            onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, dedupeSameApprover: checked }))} />
          <span>同审批人自动去重</span>
        </label>
      </div>
    </section>
  );
}

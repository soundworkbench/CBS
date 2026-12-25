import React, { useCallback, useEffect, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import { Button, Checkbox, Input, Switch } from '@soundworkbench/workbench-kit/patterns';
import {
  canConfigureGovernance,
  useHasAccessControlProvider,
  useWorkbenchCapabilities,
} from '../access-control/AccessControlContext';

export interface PlanChangeRulesConfig {
  controlledReviews: string[];
  departmentChain: string[];
  companyChain: string[];
  redlinePct: number;
  specialApproval: { pct: number; amountCny: number };
  completionFactor: number;
  bufferWorkingDays: number;
  reminderHours: number;
  dedupeSameApprover: boolean;
  checklist: ('cause' | 'impact' | 'correction' | 'correctionDue' | 'retrospective')[];
}

export interface PlanChangeRulesSnapshot {
  value: PlanChangeRulesConfig;
  version: number;
  source: 'db' | 'default';
}

export interface PlanChangeRulesConfigSectionProps {
  busy: boolean;
  readOnly?: boolean;
  onFetchRules?: () => Promise<PlanChangeRulesSnapshot>;
  onSaveRules?: (input: {
    namespace: 'plm';
    module: 'plan_change_rules';
    expectedVersion: number;
    payload: PlanChangeRulesConfig;
  }) => Promise<PlanChangeRulesSnapshot>;
}

const CONTROLLED_REVIEWS = [
  { nodeKey: 'node_1_13', label: '任务书评审' },
  { nodeKey: 'node_2_17', label: '市场评审' },
  { nodeKey: 'node_3_22', label: '研发评审' },
  { nodeKey: 'node_4_17', label: '验证评审' },
  { nodeKey: 'node_5_24', label: '研发交付评审' },
  { nodeKey: 'node_6_15', label: '发布评审' },
] as const;

const DEFAULT_RULES: PlanChangeRulesConfig = {
  controlledReviews: CONTROLLED_REVIEWS.map((r) => r.nodeKey),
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

const ROLE_RE = /^[a-z][a-z_]{0,63}$/;
function isForbiddenRoleKey(key: string): boolean {
  return key === 'user_id' || key === 'user_name' || key === 'phone';
}

function shellAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  try {
    const token = typeof window !== 'undefined' ? window.localStorage?.getItem('NOCOBASE_TOKEN')?.trim() : '';
    if (token) headers.Authorization = `Bearer ${token}`;
    const role = typeof window !== 'undefined' ? window.localStorage?.getItem('NOCOBASE_ROLE')?.trim() : '';
    if (role) headers['X-Role'] = role;
  } catch {
    // ignore storage restriction
  }
  return headers;
}

function unwrapData<T>(raw: unknown): T {
  if (raw && typeof raw === 'object' && 'data' in raw && (raw as { data: unknown }).data !== undefined) {
    return (raw as { data: T }).data;
  }
  return raw as T;
}

function parseChain(raw: string): string[] {
  return raw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
}

export function PlanChangeRulesConfigSection({
  busy,
  readOnly = false,
  onFetchRules,
  onSaveRules,
}: PlanChangeRulesConfigSectionProps) {
  let apiClient: ReturnType<typeof useAPIClient> | null = null;
  try {
    apiClient = useAPIClient();
  } catch {
    apiClient = null;
  }

  const hasAccessProvider = useHasAccessControlProvider();
  const accessState = useWorkbenchCapabilities();
  const canEdit = !readOnly && (!hasAccessProvider || canConfigureGovernance(accessState));

  const [rules, setRules] = useState<PlanChangeRulesConfig>(DEFAULT_RULES);
  const [version, setVersion] = useState(0);
  const [deptChainText, setDeptChainText] = useState(DEFAULT_RULES.departmentChain.join(', '));
  const [companyChainText, setCompanyChainText] = useState(DEFAULT_RULES.companyChain.join(', '));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadRules = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      let snap: PlanChangeRulesSnapshot;
      if (onFetchRules) {
        snap = await onFetchRules();
      } else if (apiClient && typeof apiClient.request === 'function') {
        const res = await apiClient.request({
          url: 'workbenchShell:platformConfigRuntime',
          method: 'get',
          params: { namespace: 'plm', module: 'plan_change_rules' },
        });
        snap = unwrapData<PlanChangeRulesSnapshot>(res.data);
      } else {
        const res = await fetch('/api/workbenchShell:platformConfigRuntime?namespace=plm&module=plan_change_rules', {
          method: 'GET',
          credentials: 'include',
          headers: shellAuthHeaders(),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error((body as { message?: string } | null)?.message || `加载失败 (${res.status})`);
        snap = unwrapData<PlanChangeRulesSnapshot>(body);
      }
      const next = snap?.value ?? DEFAULT_RULES;
      setRules(next);
      setVersion(Number(snap?.version ?? 0));
      setDeptChainText(next.departmentChain.join(', '));
      setCompanyChainText(next.companyChain.join(', '));
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载计划变更审批规则失败');
    } finally {
      setLoading(false);
    }
  }, [apiClient, onFetchRules]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const disabled = busy || saving || !canEdit;

  function toggleReview(nodeKey: string, checked: boolean) {
    setRules((prev) => {
      const next = checked
        ? [...new Set([...prev.controlledReviews, nodeKey])]
        : prev.controlledReviews.filter((k) => k !== nodeKey);
      return next.length ? { ...prev, controlledReviews: next } : prev;
    });
  }

  async function handleSave() {
    if (disabled) return;
    setError('');
    setMessage('');
    const departmentChain = parseChain(deptChainText);
    const companyChain = parseChain(companyChainText);
    const validChain = (list: string[]) =>
      list.length >= 1 &&
      list.length <= 20 &&
      new Set(list).size === list.length &&
      list.every((k) => ROLE_RE.test(k) && !isForbiddenRoleKey(k));

    if (!rules.controlledReviews.length) {
      setError('请至少选择一个受控评审节点');
      return;
    }
    if (!validChain(departmentChain)) {
      setError('部门级审批链须为 1–20 个不重复的小写下划线角色编码');
      return;
    }
    if (!validChain(companyChain) || companyChain.at(-1) !== 'general_manager') {
      setError('公司级审批链须为不重复角色编码且末位为 general_manager');
      return;
    }
    if (!(rules.completionFactor > 0 && rules.completionFactor <= 1)) {
      setError('计划完成率折算系数须在 (0, 1] 之间');
      return;
    }
    if (!Number.isInteger(rules.bufferWorkingDays) || rules.bufferWorkingDays < 3 || rules.bufferWorkingDays > 365) {
      setError('纠偏缓冲工作日须为 3–365 的整数');
      return;
    }
    if (!Number.isInteger(rules.reminderHours) || rules.reminderHours < 1 || rules.reminderHours > 8760) {
      setError('催办间隔小时数须为 1–8760 的整数');
      return;
    }

    const payload: PlanChangeRulesConfig = {
      ...rules,
      departmentChain,
      companyChain,
      checklist: [...DEFAULT_RULES.checklist],
    };

    setSaving(true);
    try {
      let saved: PlanChangeRulesSnapshot;
      const body = {
        namespace: 'plm' as const,
        module: 'plan_change_rules' as const,
        expectedVersion: version,
        payload,
      };
      if (onSaveRules) {
        saved = await onSaveRules(body);
      } else if (apiClient && typeof apiClient.request === 'function') {
        const res = await apiClient.request({
          url: 'workbenchShell:platformConfigChange',
          method: 'post',
          data: body,
        });
        saved = unwrapData<PlanChangeRulesSnapshot>(res.data);
      } else {
        const res = await fetch('/api/workbenchShell:platformConfigChange', {
          method: 'POST',
          credentials: 'include',
          headers: { ...shellAuthHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const raw = await res.json().catch(() => null);
        if (!res.ok) throw new Error((raw as { message?: string } | null)?.message || `保存失败 (${res.status})`);
        saved = unwrapData<PlanChangeRulesSnapshot>(raw);
      }
      const nextVal = saved?.value ?? payload;
      setRules(nextVal);
      setVersion(Number(saved?.version ?? version + 1));
      setDeptChainText(nextVal.departmentChain.join(', '));
      setCompanyChainText(nextVal.companyChain.join(', '));
      setMessage(`已保存计划变更审批规则（v${saved?.version ?? version + 1}）`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存计划变更审批规则失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="rd-config-panel grid gap-3"
      aria-label="计划变更审批规则"
      data-testid="plan-change-rules-config-section"
    >
      <div className="rd-config-row">
        <h3 className="font-medium">计划变更审批规则</h3>
        <span className="flex-1 text-[13px] text-muted-foreground">
          v{version}{!canEdit ? ' · 只读' : ''}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={loading || saving}
          onClick={() => void loadRules()}
        >
          刷新
        </Button>
        <Button
          size="sm"
          disabled={disabled || loading}
          data-testid="plan-change-rules-save-btn"
          onClick={() => void handleSave()}
        >
          {saving ? '保存中…' : '保存变更规则'}
        </Button>
      </div>

      {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
      {message && <p role="status" className="text-[13px]">{message}</p>}

      {loading ? (
        <p className="text-[13px] text-muted-foreground">正在加载计划变更审批规则…</p>
      ) : (
        <div className="grid gap-3">
          <div className="grid gap-2">
            <span className="text-[13px] font-medium">受控评审节点（至少保留 1 项）</span>
            <div className="rd-config-row">
              {CONTROLLED_REVIEWS.map((r) => (
                <label key={r.nodeKey} className="inline-flex items-center gap-2 text-[13px]">
                  <Checkbox
                    aria-label={`受控评审 ${r.label}`}
                    checked={rules.controlledReviews.includes(r.nodeKey)}
                    disabled={disabled}
                    onCheckedChange={(checked) => toggleReview(r.nodeKey, checked === true)}
                  />
                  <span>{r.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="grid gap-2 md:grid-cols-2">
            <label className="grid gap-1 text-[13px]">
              <span>部门级审批角色链（逗号分隔）</span>
              <Input
                aria-label="部门级审批角色链"
                value={deptChainText}
                disabled={disabled}
                onChange={(e) => setDeptChainText(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-[13px]">
              <span>公司级审批角色链（末位须为 general_manager）</span>
              <Input
                aria-label="公司级审批角色链"
                value={companyChainText}
                disabled={disabled}
                onChange={(e) => setCompanyChainText(e.target.value)}
              />
            </label>
          </div>

          <div className="rd-config-row">
            <label className="inline-flex items-center gap-2 text-[13px]">
              <span>红线延期比例 (%)</span>
              <Input
                aria-label="红线延期比例"
                type="number"
                min={0}
                max={100}
                step="any"
                value={rules.redlinePct}
                disabled={disabled}
                onChange={(e) => setRules((prev) => ({ ...prev, redlinePct: Number(e.target.value) }))}
              />
            </label>
            <label className="inline-flex items-center gap-2 text-[13px]">
              <span>特批累计偏差 (%)</span>
              <Input
                aria-label="特批累计偏差"
                type="number"
                min={0}
                max={100}
                step="any"
                value={rules.specialApproval.pct}
                disabled={disabled}
                onChange={(e) => setRules((prev) => ({
                  ...prev,
                  specialApproval: { ...prev.specialApproval, pct: Number(e.target.value) },
                }))}
              />
            </label>
            <label className="inline-flex items-center gap-2 text-[13px]">
              <span>特批金额阈值 (元)</span>
              <Input
                aria-label="特批金额阈值"
                type="number"
                min={0}
                step="any"
                value={rules.specialApproval.amountCny}
                disabled={disabled}
                onChange={(e) => setRules((prev) => ({
                  ...prev,
                  specialApproval: { ...prev.specialApproval, amountCny: Number(e.target.value) },
                }))}
              />
            </label>
          </div>

          <div className="rd-config-row">
            <label className="inline-flex items-center gap-2 text-[13px]">
              <span>折算系数 f</span>
              <Input
                aria-label="计划完成率折算系数"
                type="number"
                min={0.01}
                max={1}
                step="0.01"
                value={rules.completionFactor}
                disabled={disabled}
                onChange={(e) => setRules((prev) => ({ ...prev, completionFactor: Number(e.target.value) }))}
              />
            </label>
            <label className="inline-flex items-center gap-2 text-[13px]">
              <span>纠偏缓冲工作日</span>
              <Input
                aria-label="纠偏缓冲工作日"
                type="number"
                min={3}
                max={365}
                value={rules.bufferWorkingDays}
                disabled={disabled}
                onChange={(e) => setRules((prev) => ({ ...prev, bufferWorkingDays: Math.floor(Number(e.target.value)) }))}
              />
            </label>
            <label className="inline-flex items-center gap-2 text-[13px]">
              <span>催办间隔 (小时)</span>
              <Input
                aria-label="催办间隔小时"
                type="number"
                min={1}
                max={8760}
                value={rules.reminderHours}
                disabled={disabled}
                onChange={(e) => setRules((prev) => ({ ...prev, reminderHours: Math.floor(Number(e.target.value)) }))}
              />
            </label>
            <label className="inline-flex items-center gap-2 text-[13px]">
              <Switch
                aria-label="同审批人自动合并"
                checked={rules.dedupeSameApprover}
                disabled={disabled}
                onCheckedChange={(checked) => setRules((prev) => ({ ...prev, dedupeSameApprover: checked }))}
              />
              <span>同审批人自动合并</span>
            </label>
          </div>
        </div>
      )}
    </section>
  );
}

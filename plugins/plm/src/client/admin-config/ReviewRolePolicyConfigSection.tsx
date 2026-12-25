import React, { useEffect, useMemo, useState } from 'react';
import { Switch } from '@soundworkbench/workbench-kit';
import {
  Button,
  Input,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import type { ReviewNodeKey } from '../../shared/ai-prereview/index';
import type { IpdReviewerConflictPolicy, IpdReviewRolePolicy } from '../../shared/ipd/reviewRoles';
import { useHasAccessControlProvider, useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { requestAccessControlAction } from '../access-control/accessControlApi';
import { RdSelect } from '../ui/RdSelect';

export interface ReviewRolePolicyConfigSectionProps {
  busy: boolean;
  readOnly?: boolean;
  autoCompleteNonGateNode?: boolean;
  onToggleAutoCompleteNonGateNode?: (checked: boolean) => Promise<void> | void;
}

interface CoreReviewNodeMeta {
  code: ReviewNodeKey;
  nodeNo: string;
  shortLabel: string;
  fullLabel: string;
}

const CORE_REVIEW_NODES: ReadonlyArray<CoreReviewNodeMeta> = [
  { code: 'node_1_13', nodeNo: '1.13', shortLabel: '任务书评审', fullLabel: '1.13 任务书评审' },
  { code: 'node_2_17', nodeNo: '2.17', shortLabel: '市场评审', fullLabel: '2.17 市场评审' },
  { code: 'node_3_10', nodeNo: '3.10', shortLabel: '总设方案', fullLabel: '3.10 产品总设计方案评审' },
  { code: 'node_3_22', nodeNo: '3.22', shortLabel: '研发评审', fullLabel: '3.22 研发评审' },
  { code: 'node_4_9', nodeNo: '4.9', shortLabel: '详设方案', fullLabel: '4.9 详设方案评审' },
  { code: 'node_4_17', nodeNo: '4.17', shortLabel: '验证评审', fullLabel: '4.17 验证评审' },
  { code: 'node_5_24', nodeNo: '5.24', shortLabel: '研发交付', fullLabel: '5.24 研发交付评审' },
  { code: 'node_6_15', nodeNo: '6.15', shortLabel: '发布评审', fullLabel: '6.15 发布评审' },
];

const CONFLICT_POLICY_OPTIONS: ReadonlyArray<{ value: IpdReviewerConflictPolicy; label: string }> = [
  { value: 'allow_with_notice', label: '允许一人多岗兼任并留痕（默认）' },
  { value: 'strict_block', label: '严格互斥硬拦截' },
];

const ROLE_KEY_RE = /^[a-zA-Z0-9_.:-]+$/;

const MATRIX_STYLES = `
.rd-role-matrix-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--card);
}
.rd-role-matrix {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 13px;
}
.rd-role-matrix th,
.rd-role-matrix td {
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}
.rd-role-matrix thead th {
  padding: 6px 4px;
  background: var(--muted);
  font-weight: 500;
}
.rd-role-matrix tbody tr {
  height: 33px;
}
.rd-role-matrix tbody td {
  padding: 0 6px;
  height: 33px;
}
.rd-role-matrix tfoot td {
  padding: 6px;
  height: 34px;
  background: var(--muted);
  border-bottom: 0;
  font-weight: 500;
}
.rd-role-matrix th.rd-role-matrix-col-role,
.rd-role-matrix td.rd-role-matrix-col-role {
  width: 152px;
  text-align: left;
}
.rd-role-matrix th.rd-role-matrix-col-summary,
.rd-role-matrix td.rd-role-matrix-col-summary {
  width: 116px;
  text-align: right;
}
.rd-role-matrix thead th.rd-role-matrix-th,
.rd-role-matrix tbody td.rd-role-matrix-cell,
.rd-role-matrix tfoot td.rd-role-matrix-col-total {
  text-align: center;
  padding-left: 4px;
  padding-right: 4px;
}
.rd-role-matrix-cell-inner,
.rd-role-matrix-col-total-inner {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
}
.rd-role-matrix-col-btn {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 100%;
  padding: 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  line-height: 1.25;
}
.rd-role-matrix-col-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--primary) 10%, transparent);
}
.rd-role-matrix-col-btn:disabled {
  cursor: default;
  opacity: 0.7;
}
.rd-role-matrix-cell {
  text-align: center;
  cursor: pointer;
  transition: background-color 120ms ease;
}
.rd-role-matrix-cell[data-disabled="true"] {
  cursor: default;
}
.rd-role-matrix tbody td[data-row-hover="true"],
.rd-role-matrix-cell[data-row-hover="true"],
.rd-role-matrix-cell[data-col-hover="true"],
.rd-role-matrix-th[data-col-hover="true"] {
  background: color-mix(in srgb, var(--primary) 7%, transparent);
}
.rd-role-matrix-cell[data-row-hover="true"][data-col-hover="true"] {
  background: color-mix(in srgb, var(--primary) 15%, transparent);
}
.rd-role-matrix-checkbox {
  width: 15px;
  height: 15px;
  margin: 0;
  vertical-align: middle;
  accent-color: var(--primary);
  cursor: pointer;
}
.rd-role-matrix-checkbox:disabled {
  cursor: default;
}
.rd-role-matrix-row-action {
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--card);
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.rd-role-matrix-row-action:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--foreground);
}
.rd-role-matrix-row-action:disabled {
  cursor: default;
  opacity: 0.5;
}
`;

export function ReviewRolePolicyConfigSection({
  busy,
  readOnly = false,
  autoCompleteNonGateNode,
  onToggleAutoCompleteNonGateNode,
}: ReviewRolePolicyConfigSectionProps) {
  const hasAccessProvider = useHasAccessControlProvider();
  const { roles: capRoles, standardRoles, isAdmin: capIsAdmin } = useWorkbenchCapabilities();
  const normalizedRoles = capRoles.map((r) => String(r ?? '').trim().toLowerCase());
  const isSystemAdmin = hasAccessProvider
    ? capIsAdmin || normalizedRoles.some((r) => r === 'rd_builder' || r === 'admin' || r === 'root')
    : true;
  const isPmo = hasAccessProvider
    ? standardRoles.includes('rd_pmo') || normalizedRoles.includes('rd_pmo') || normalizedRoles.includes('pmo')
    : false;
  const canEdit = !readOnly && (isSystemAdmin || isPmo);

  const [policy, setPolicy] = useState<IpdReviewRolePolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [newRoleKey, setNewRoleKey] = useState('');
  const [newRoleName, setNewRoleName] = useState('');
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null);
  const [hoveredColKey, setHoveredColKey] = useState<ReviewNodeKey | null>(null);
  const [localAutoComplete, setLocalAutoComplete] = useState<boolean>(autoCompleteNonGateNode ?? true);
  const [savingAutoComplete, setSavingAutoComplete] = useState(false);

  useEffect(() => {
    if (autoCompleteNonGateNode !== undefined) {
      setLocalAutoComplete(autoCompleteNonGateNode);
    }
  }, [autoCompleteNonGateNode]);

  const effectiveAutoComplete = autoCompleteNonGateNode ?? localAutoComplete;

  async function handleToggleAutoComplete(checked: boolean) {
    if (isDisabled || savingAutoComplete) return;
    setLocalAutoComplete(checked);
    if (!onToggleAutoCompleteNonGateNode) return;
    setSavingAutoComplete(true);
    setError('');
    setMessage('');
    try {
      await onToggleAutoCompleteNonGateNode(checked);
      setMessage(
        checked
          ? '已开启非评审小节点上传预检达标自动核验并完成'
          : '已关闭非评审小节点上传预检达标自动核验并完成',
      );
    } catch (e) {
      setLocalAutoComplete(!checked);
      setError(e instanceof Error ? e.message : '保存非评审小节点自动完成开关失败');
    } finally {
      setSavingAutoComplete(false);
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void requestAccessControlAction<IpdReviewRolePolicy>('ipdReviewRolePolicyGet')
      .then((res) => {
        if (!active) return;
        if (res && Array.isArray(res.roles) && res.nodePolicies) {
          setPolicy(res);
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : '暂时无法加载评审角色配置');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const isDisabled = busy || saving || !canEdit;

  const canAddRole =
    !isDisabled &&
    Boolean(policy) &&
    ROLE_KEY_RE.test(newRoleKey.trim()) &&
    newRoleName.trim().length > 0 &&
    !policy?.roles.some((r) => r.roleKey === newRoleKey.trim());

  const roleKeySet = useMemo(
    () => new Set((policy?.roles ?? []).map((r) => r.roleKey)),
    [policy?.roles],
  );

  const colCounts = useMemo(() => {
    const counts = {} as Record<ReviewNodeKey, number>;
    for (const node of CORE_REVIEW_NODES) {
      const selected = policy?.nodePolicies[node.code] ?? [];
      counts[node.code] = selected.filter((k) => roleKeySet.has(k)).length;
    }
    return counts;
  }, [policy?.nodePolicies, roleKeySet]);

  function addRole() {
    if (!policy || !canAddRole) return;
    const rk = newRoleKey.trim();
    const rn = newRoleName.trim();
    const nextOrder = policy.roles.reduce((m, r) => Math.max(m, r.sortOrder), 0) + 10;
    setPolicy({
      ...policy,
      roles: [...policy.roles, { roleKey: rk, roleName: rn, enabled: true, sortOrder: nextOrder }],
    });
    setNewRoleKey('');
    setNewRoleName('');
  }

  function toggleNodeRole(nodeKey: ReviewNodeKey, roleKey: string) {
    if (!policy || isDisabled) return;
    const current = policy.nodePolicies[nodeKey] ?? [];
    const nextList = current.includes(roleKey)
      ? current.filter((k) => k !== roleKey)
      : [...current, roleKey];
    setPolicy({
      ...policy,
      nodePolicies: { ...policy.nodePolicies, [nodeKey]: nextList },
    });
  }

  function toggleColumn(nodeKey: ReviewNodeKey) {
    if (!policy || isDisabled || policy.roles.length === 0) return;
    const allRoleKeys = policy.roles.map((r) => r.roleKey);
    const currentSet = new Set(policy.nodePolicies[nodeKey] ?? []);
    const allSelected = allRoleKeys.every((rk) => currentSet.has(rk));
    setPolicy({
      ...policy,
      nodePolicies: {
        ...policy.nodePolicies,
        [nodeKey]: allSelected ? [] : allRoleKeys,
      },
    });
  }

  function toggleRow(roleKey: string) {
    if (!policy || isDisabled) return;
    const allSelected = CORE_REVIEW_NODES.every((n) => (policy.nodePolicies[n.code] ?? []).includes(roleKey));
    const nextNodePolicies = { ...policy.nodePolicies };
    for (const node of CORE_REVIEW_NODES) {
      const current = nextNodePolicies[node.code] ?? [];
      if (allSelected) {
        nextNodePolicies[node.code] = current.filter((k) => k !== roleKey);
      } else if (!current.includes(roleKey)) {
        nextNodePolicies[node.code] = [...current, roleKey];
      }
    }
    setPolicy({
      ...policy,
      nodePolicies: nextNodePolicies,
    });
  }

  async function savePolicy() {
    if (!policy || isDisabled) return;
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const normalizedRoles = policy.roles.map((r, idx) => ({
        roleKey: r.roleKey,
        roleName: r.roleName.trim() || r.roleKey,
        enabled: r.enabled,
        sortOrder: (idx + 1) * 10,
      }));
      const saved = await requestAccessControlAction<IpdReviewRolePolicy>('ipdReviewRolePolicySave', {
        method: 'POST',
        data: {
          roles: normalizedRoles,
          nodePolicies: policy.nodePolicies,
          reviewerConflictPolicy: policy.reviewerConflictPolicy ?? 'allow_with_notice',
          requireFullRoleSignoffWithoutReject: policy.requireFullRoleSignoffWithoutReject !== false,
          expectedVersion: policy.version,
        },
      });
      setPolicy(saved);
      setMessage(`已保存评审角色与节点默认评委配置（v${saved.version}）`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存评审角色配置失败');
    } finally {
      setSaving(false);
    }
  }

  const totalSelections = CORE_REVIEW_NODES.reduce((sum, n) => sum + (colCounts[n.code] ?? 0), 0);

  return (
    <section
      className="rd-config-panel grid gap-3"
      aria-label="评审角色与各节点默认评委角色"
      data-testid="review-role-policy-section"
    >
      <style data-rd-role-matrix-styles="">{MATRIX_STYLES}</style>

      <div className="rd-config-row">
        <h3 className="font-medium">评审角色与 8 个核心评审节点默认参与矩阵</h3>
        <span className="text-[13px] text-muted-foreground">
          {policy ? `v${policy.version} · ${policy.roles.length} 个角色` : ''}
          {!canEdit ? ' · 只读' : ''}
        </span>
        <div className="flex-1" />
        <Input
          aria-label="新增角色编码"
          placeholder="编码（如 acoustics_lead）"
          style={{ width: 208 }}
          value={newRoleKey}
          maxLength={80}
          disabled={isDisabled || !policy}
          onChange={(e) => setNewRoleKey(e.target.value)}
        />
        <Input
          aria-label="新增角色名称"
          placeholder="角色名称（如 声学主审）"
          style={{ width: 184 }}
          value={newRoleName}
          maxLength={80}
          disabled={isDisabled || !policy}
          onChange={(e) => setNewRoleName(e.target.value)}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={!canAddRole}
          data-testid="review-role-add-btn"
          onClick={addRole}
        >
          新增角色
        </Button>
        <Button
          size="sm"
          disabled={isDisabled || !policy}
          data-testid="review-role-policy-save-btn"
          onClick={() => void savePolicy()}
        >
          {saving ? '保存中…' : '保存配置'}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-[13px]">
          {message}
        </p>
      )}

      {policy && (
        <div className="rd-config-row">
          <span className="text-[13px] font-medium">评审人职责冲突策略</span>
          <RdSelect
            aria-label="评审人职责冲突策略"
            className="w-72"
            value={policy.reviewerConflictPolicy ?? 'allow_with_notice'}
            options={CONFLICT_POLICY_OPTIONS}
            disabled={isDisabled}
            onValueChange={(value) =>
              setPolicy({ ...policy, reviewerConflictPolicy: value as IpdReviewerConflictPolicy })
            }
          />
          <span className="text-[13px] text-muted-foreground">
            适用于发起人、交付件绑定人和否决项自检人担任评审人，仅影响新发起的轮次；任何策略下都不允许代签。
          </span>
        </div>
      )}

      {policy && (
        <div className="rd-config-row" data-testid="review-strict-signoff-row">
          <span className="text-[13px] font-medium">正式评审严格会签</span>
          <Switch
            aria-label="正式评审要求全员表决且无不同意项才可通过"
            data-testid="review-strict-signoff-switch"
            checked={policy.requireFullRoleSignoffWithoutReject !== false}
            disabled={isDisabled}
            onCheckedChange={(checked) =>
              setPolicy({ ...policy, requireFullRoleSignoffWithoutReject: checked })
            }
          />
          <span className="text-[13px] text-muted-foreground">
            正式评审要求全员表决且无不同意项才可通过（默认开启；关闭后允许存在待表决或不同意角色时直接提交通过）。
          </span>
        </div>
      )}

      <div className="rd-config-row" data-testid="non-gate-auto-complete-row">
        <span className="text-[13px] font-medium">非评审小节点上传预检达标自动核验并完成</span>
        <Switch
          aria-label="非评审小节点上传预检达标自动核验并完成"
          data-testid="non-gate-auto-complete-switch"
          checked={effectiveAutoComplete}
          disabled={isDisabled || savingAutoComplete}
          onCheckedChange={(checked) => void handleToggleAutoComplete(checked)}
        />
        <span className="text-[13px] text-muted-foreground">
          默认开启；非评审普通任务节点上传交付件通过快速预检后自动核验，全部必交件达标时自动完成节点（不影响正式阶段评审会签）。
        </span>
      </div>

      {loading ? (
        <p className="text-[13px] text-muted-foreground">正在加载评审角色配置…</p>
      ) : !policy ? (
        <p className="text-[13px] text-muted-foreground">暂无评审角色配置数据。</p>
      ) : (
        <div className="rd-role-matrix-wrap">
          <Table
            className="rd-role-matrix"
            data-testid="review-role-policy-matrix"
            onMouseLeave={() => {
              setHoveredRowKey(null);
              setHoveredColKey(null);
            }}
          >
            <TableHeader>
              <TableRow>
                <TableHead className="rd-role-matrix-col-role">评审角色</TableHead>
                {CORE_REVIEW_NODES.map((node) => {
                  const count = colCounts[node.code] ?? 0;
                  const allSelected = policy.roles.length > 0 && count === policy.roles.length;
                  return (
                    <TableHead
                      key={node.code}
                      className="rd-role-matrix-th text-center"
                      data-col-hover={hoveredColKey === node.code ? 'true' : undefined}
                      onMouseEnter={() => {
                        setHoveredRowKey(null);
                        setHoveredColKey(node.code);
                      }}
                    >
                      <button
                        type="button"
                        className="rd-role-matrix-col-btn"
                        disabled={isDisabled || policy.roles.length === 0}
                        title={`${node.fullLabel}（点击${allSelected ? '取消整列' : '整列全选'}）`}
                        aria-label={`${node.fullLabel} 整列${allSelected ? '取消' : '全选'}`}
                        data-testid={`policy-matrix-col-toggle-${node.code}`}
                        onClick={() => toggleColumn(node.code)}
                      >
                        <span className="text-xs font-semibold tabular-nums">
                          {node.nodeNo}{' '}
                          <span className="font-normal text-muted-foreground">({count})</span>
                        </span>
                        <span className="text-xs font-normal text-muted-foreground">
                          {node.shortLabel}
                        </span>
                      </button>
                    </TableHead>
                  );
                })}
                <TableHead className="rd-role-matrix-col-summary">参与节点数</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {policy.roles.map((role) => {
                const rowCount = CORE_REVIEW_NODES.reduce(
                  (sum, node) => sum + ((policy.nodePolicies[node.code] ?? []).includes(role.roleKey) ? 1 : 0),
                  0,
                );
                const rowAllSelected = rowCount === CORE_REVIEW_NODES.length;
                const isRowHovered = hoveredRowKey === role.roleKey;
                return (
                  <TableRow
                    key={role.roleKey}
                    data-testid={`policy-matrix-row-${role.roleKey}`}
                    onMouseEnter={() => setHoveredRowKey(role.roleKey)}
                  >
                    <TableCell
                      className="rd-role-matrix-col-role truncate"
                      data-row-hover={isRowHovered ? 'true' : undefined}
                      title={`${role.roleName}（${role.roleKey}）`}
                    >
                      <span className={role.enabled ? 'font-medium' : 'text-muted-foreground'}>
                        {role.roleName}
                        {!role.enabled ? '（停用）' : ''}
                      </span>
                    </TableCell>

                    {CORE_REVIEW_NODES.map((node) => {
                      const checked = (policy.nodePolicies[node.code] ?? []).includes(role.roleKey);
                      return (
                        <TableCell
                          key={node.code}
                          className="rd-role-matrix-cell"
                          data-testid={`policy-matrix-cell-${node.code}-${role.roleKey}`}
                          data-disabled={isDisabled ? 'true' : undefined}
                          data-row-hover={isRowHovered ? 'true' : undefined}
                          data-col-hover={hoveredColKey === node.code ? 'true' : undefined}
                          onMouseEnter={() => {
                            setHoveredRowKey(role.roleKey);
                            setHoveredColKey(node.code);
                          }}
                          onClick={() => toggleNodeRole(node.code, role.roleKey)}
                        >
                          <span className="rd-role-matrix-cell-inner">
                            <input
                              type="checkbox"
                              className="rd-role-matrix-checkbox"
                              checked={checked}
                              disabled={isDisabled}
                              aria-label={`${node.fullLabel} - ${role.roleName}`}
                              data-testid={`policy-node-${node.code}-role-${role.roleKey}`}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleNodeRole(node.code, role.roleKey)}
                            />
                          </span>
                        </TableCell>
                      );
                    })}

                    <TableCell
                      className="rd-role-matrix-col-summary"
                      data-row-hover={isRowHovered ? 'true' : undefined}
                    >
                      <span className="inline-flex items-center justify-end gap-2">
                        <span
                          className="text-xs tabular-nums text-muted-foreground"
                          data-testid={`policy-matrix-row-count-${role.roleKey}`}
                        >
                          {rowCount}/8
                        </span>
                        <button
                          type="button"
                          className="rd-role-matrix-row-action"
                          disabled={isDisabled}
                          aria-label={
                            rowAllSelected
                              ? `清空 ${role.roleName} 全部节点`
                              : `全选 ${role.roleName} 全部节点`
                          }
                          data-testid={`policy-matrix-row-toggle-${role.roleKey}`}
                          onClick={() => toggleRow(role.roleKey)}
                        >
                          {rowAllSelected ? '清空' : '全选'}
                        </button>
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>

            <TableFooter>
              <TableRow data-testid="policy-matrix-footer-row">
                <TableCell className="rd-role-matrix-col-role text-xs text-muted-foreground">
                  合计（已选角色数）
                </TableCell>
                {CORE_REVIEW_NODES.map((node) => (
                  <TableCell
                    key={node.code}
                    className="rd-role-matrix-col-total text-center text-xs tabular-nums"
                    data-testid={`policy-matrix-col-total-${node.code}`}
                  >
                    <span className="rd-role-matrix-col-total-inner">{colCounts[node.code] ?? 0}</span>
                  </TableCell>
                ))}
                <TableCell
                  className="rd-role-matrix-col-summary text-xs tabular-nums text-muted-foreground"
                  data-testid="policy-matrix-grand-total"
                >
                  共 {totalSelections} 项
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      )}
    </section>
  );
}

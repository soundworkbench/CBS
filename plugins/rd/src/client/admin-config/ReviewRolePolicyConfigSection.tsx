import React, { useEffect, useState } from 'react';
import {
  Button,
  Input,
  StatusPill,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ReviewNodeKey } from '../../shared/ai-prereview/index';
import type { IpdReviewRoleDef, IpdReviewRolePolicy } from '../../shared/ipd/reviewRoles';
import { requestAccessControlAction } from '../access-control/accessControlApi';

export interface ReviewRolePolicyConfigSectionProps {
  busy: boolean;
}

const CORE_REVIEW_NODES: ReadonlyArray<{ code: ReviewNodeKey; label: string }> = [
  { code: 'node_1_13', label: '1.13 市场立项（任务书评审）' },
  { code: 'node_2_17', label: '2.17 方案立项（市场评审）' },
  { code: 'node_3_10', label: '3.10 产品总设计方案评审' },
  { code: 'node_3_22', label: '3.22 研发立项（计划决策评审）' },
  { code: 'node_4_9', label: '4.9 详设方案评审' },
  { code: 'node_4_17', label: '4.17 验证立项（研发决策评审）' },
  { code: 'node_5_24', label: '5.24 研发交付评审' },
  { code: 'node_6_15', label: '6.15 推广立项（发布决策评审）' },
];

const ROLE_KEY_RE = /^[a-zA-Z0-9_.:-]+$/;

function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

export function ReviewRolePolicyConfigSection({ busy }: ReviewRolePolicyConfigSectionProps) {
  const [policy, setPolicy] = useState<IpdReviewRolePolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [newRoleKey, setNewRoleKey] = useState('');
  const [newRoleName, setNewRoleName] = useState('');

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

  const canAddRole =
    Boolean(policy) &&
    ROLE_KEY_RE.test(newRoleKey.trim()) &&
    newRoleName.trim().length > 0 &&
    !(policy?.roles.some((r) => r.roleKey === newRoleKey.trim()));

  function updateRole(index: number, patch: Partial<IpdReviewRoleDef>) {
    if (!policy) return;
    setPolicy({
      ...policy,
      roles: policy.roles.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    });
  }

  function reorderRole(from: number, to: number) {
    if (!policy) return;
    const reordered = moveItem(policy.roles, from, to).map((r, idx) => ({
      ...r,
      sortOrder: (idx + 1) * 10,
    }));
    setPolicy({ ...policy, roles: reordered });
  }

  function removeRole(roleKey: string) {
    if (!policy || policy.roles.length <= 1) return;
    const nextRoles = policy.roles.filter((r) => r.roleKey !== roleKey);
    const nextNodePolicies = { ...policy.nodePolicies };
    for (const { code } of CORE_REVIEW_NODES) {
      nextNodePolicies[code] = (nextNodePolicies[code] ?? []).filter((k) => k !== roleKey);
    }
    setPolicy({ ...policy, roles: nextRoles, nodePolicies: nextNodePolicies });
  }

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
    if (!policy) return;
    const current = policy.nodePolicies[nodeKey] ?? [];
    const nextList = current.includes(roleKey)
      ? current.filter((k) => k !== roleKey)
      : [...current, roleKey];
    setPolicy({
      ...policy,
      nodePolicies: { ...policy.nodePolicies, [nodeKey]: nextList },
    });
  }

  async function savePolicy() {
    if (!policy || saving || busy) return;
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

  const enabledRoles = policy ? policy.roles.filter((r) => r.enabled) : [];

  return (
    <section
      className="rd-config-panel grid gap-3"
      aria-label="评审角色与各节点默认评委角色"
      data-testid="review-role-policy-section"
    >
      <div className="rd-config-row">
        <h3 className="font-medium">评审角色与各节点默认评委角色</h3>
        <span className="flex-1 text-[13px] text-muted-foreground">
          {policy ? `v${policy.version}` : ''}
        </span>
        <Button
          disabled={busy || saving || !policy}
          data-testid="review-role-policy-save-btn"
          onClick={() => void savePolicy()}
        >
          {saving ? '保存中…' : '保存角色配置'}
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

      {loading ? (
        <p className="text-[13px] text-muted-foreground">正在加载评审角色配置…</p>
      ) : !policy ? (
        <p className="text-[13px] text-muted-foreground">暂无评审角色配置数据。</p>
      ) : (
        <div className="grid gap-4">
          {/* Role dictionary */}
          <div className="grid gap-2">
            <h4 className="text-[13px] font-medium">评审角色字典（{policy.roles.length}）</h4>
            <div className="rd-config-scroll">
              <Table className="w-full text-left text-[13px]">
                <TableHeader className="bg-muted">
                  <TableRow>
                    <TableHead className="p-2 font-medium">角色编码</TableHead>
                    <TableHead className="p-2 font-medium">角色名称</TableHead>
                    <TableHead className="p-2 font-medium">启用</TableHead>
                    <TableHead className="p-2 font-medium">排序与操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {policy.roles.map((role, idx) => (
                    <TableRow key={role.roleKey} className="border-t border-border">
                      <TableCell className="p-2 font-mono text-muted-foreground">{role.roleKey}</TableCell>
                      <TableCell className="p-2">
                        <Input
                          aria-label={`角色名称 ${role.roleKey}`}
                          value={role.roleName}
                          maxLength={80}
                          disabled={busy || saving}
                          onChange={(e) => updateRole(idx, { roleName: e.target.value })}
                        />
                      </TableCell>
                      <TableCell className="p-2">
                        <Switch
                          aria-label={`启用角色 ${role.roleKey}`}
                          checked={role.enabled}
                          disabled={busy || saving}
                          onCheckedChange={(checked) => updateRole(idx, { enabled: checked })}
                        />
                      </TableCell>
                      <TableCell className="p-2">
                        <div className="rd-config-row">
                          <span className="rd-config-arrows">
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`上移角色 ${role.roleName}`}
                              disabled={busy || saving || idx === 0}
                              onClick={() => reorderRole(idx, idx - 1)}
                            >
                              <ArrowUp size={14} />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`下移角色 ${role.roleName}`}
                              disabled={busy || saving || idx === policy.roles.length - 1}
                              onClick={() => reorderRole(idx, idx + 1)}
                            >
                              <ArrowDown size={14} />
                            </Button>
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || saving || policy.roles.length <= 1}
                            onClick={() => removeRole(role.roleKey)}
                          >
                            移除
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="rd-config-row">
              <Input
                aria-label="新增角色编码"
                placeholder="角色编码（如 acoustics_lead）"
                value={newRoleKey}
                maxLength={80}
                disabled={busy || saving}
                onChange={(e) => setNewRoleKey(e.target.value)}
              />
              <Input
                aria-label="新增角色名称"
                placeholder="角色名称（如 声学主审）"
                value={newRoleName}
                maxLength={80}
                disabled={busy || saving}
                onChange={(e) => setNewRoleName(e.target.value)}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={busy || saving || !canAddRole}
                data-testid="review-role-add-btn"
                onClick={addRole}
              >
                新增角色
              </Button>
            </div>
          </div>

          {/* 8 core review nodes default roles */}
          <div className="grid gap-2">
            <h4 className="text-[13px] font-medium">8 个核心评审节点默认参与角色</h4>
            <div className="grid gap-2">
              {CORE_REVIEW_NODES.map(({ code: nodeKey, label: nodeLabel }) => {
                const selectedKeys = policy.nodePolicies[nodeKey] ?? [];
                return (
                  <div
                    key={nodeKey}
                    data-testid={`policy-node-row-${nodeKey}`}
                    className="grid gap-2 rounded-md border border-border"
                    style={{ padding: 12 }}
                  >
                    <div className="rd-config-row">
                      <span className="text-[13px] font-medium">{nodeLabel}</span>
                      <StatusPill tone={selectedKeys.length > 0 ? 'ok' : 'warn'}>
                        已选 {selectedKeys.length} 个角色
                      </StatusPill>
                    </div>
                    <div
                      className="rd-config-row"
                      data-testid={`policy-node-roles-${nodeKey}`}
                      style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
                    >
                      {enabledRoles.map((role) => {
                        const checked = selectedKeys.includes(role.roleKey);
                        return (
                          <Button
                            key={role.roleKey}
                            size="sm"
                            variant={checked ? 'default' : 'outline'}
                            aria-pressed={checked}
                            aria-label={`${nodeLabel} - ${role.roleName}`}
                            data-testid={`policy-node-${nodeKey}-role-${role.roleKey}`}
                            disabled={busy || saving}
                            onClick={() => toggleNodeRole(nodeKey, role.roleKey)}
                          >
                            {role.roleName}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

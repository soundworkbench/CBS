import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Check, ChevronDown, ChevronUp, Users, X } from 'lucide-react';
import { DEFAULT_IPD_REVIEW_ROLES } from '../../shared/ipd/reviewRoles';
import { errorText } from '../api/feedback';
import type {
  IpdEmployeeDirectoryItem,
  IpdEmployeeDirectoryResponse,
  IpdProjectTeamMember,
  IpdProjectTeamResponse,
  IpdReviewRoleDef,
  IpdReviewRolePolicy,
  SaveProjectTeamInput,
} from './ipdClientTypes.js';
import {
  fetchIpdEmployeeDirectory,
  fetchIpdProjectTeam,
  fetchIpdReviewRolePolicy,
  saveIpdProjectTeam,
} from './ipdEngineApi.js';
import { cardSurfaceStyle, IPD_TOKENS, subtleCardStyle } from './ipdStyles.js';
import { ProjectManagerCombobox } from './ProjectManagerCombobox.js';

export interface ProjectTeamConfigCardApi {
  getProjectTeam?: (projectId: string) => Promise<IpdProjectTeamResponse>;
  saveProjectTeam?: (input: SaveProjectTeamInput) => Promise<IpdProjectTeamResponse>;
  getReviewRolePolicy?: () => Promise<IpdReviewRolePolicy>;
  loadEmployees?: (params?: { search?: string; limit?: number }) => Promise<IpdEmployeeDirectoryResponse>;
}

export interface ProjectTeamConfigCardProps {
  projectId: string;
  canEdit?: boolean;
  fallbackMembers?: readonly string[];
  api?: ProjectTeamConfigCardApi;
  onSaved?: (team: IpdProjectTeamResponse) => void;
  onToast?: (msg: string, tone?: 'ok' | 'warn' | 'err') => void;
}

interface RoleMemberDraft {
  userId: string | null;
  memberId: string | null;
  displayName: string;
}

function memberKey(m: RoleMemberDraft): string {
  if (m.userId) return `u:${m.userId}`;
  if (m.memberId) return `m:${m.memberId}`;
  return `n:${m.displayName.trim().toLowerCase()}`;
}

export function ProjectTeamConfigCard({
  projectId,
  canEdit = false,
  fallbackMembers,
  api,
  onSaved,
  onToast,
}: ProjectTeamConfigCardProps) {
  const [roles, setRoles] = useState<IpdReviewRoleDef[]>(() =>
    DEFAULT_IPD_REVIEW_ROLES.map((r) => ({ ...r })),
  );
  const [membersByRole, setMembersByRole] = useState<Record<string, RoleMemberDraft[]>>({});
  const [employees, setEmployees] = useState<IpdEmployeeDirectoryItem[]>([]);
  const [pickerValues, setPickerValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const handleSearchEmployees = useCallback(
    (q: string, signal?: AbortSignal) =>
      (api?.loadEmployees
        ? api.loadEmployees({ search: q, limit: 200 })
        : fetchIpdEmployeeDirectory({ q, limit: 200 }, signal)
      ).catch(() => null),
    [api],
  );

  const loadData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setErrorMsg(null);
    const [teamRes, policyRes, empRes] = await Promise.all([
      (api?.getProjectTeam ? api.getProjectTeam(projectId) : fetchIpdProjectTeam(projectId, signal)).catch(
        () => null,
      ),
      (api?.getReviewRolePolicy ? api.getReviewRolePolicy() : fetchIpdReviewRolePolicy(signal)).catch(
        () => null,
      ),
      (api?.loadEmployees
        ? api.loadEmployees({ limit: 200 })
        : fetchIpdEmployeeDirectory({ limit: 200 }, signal)
      ).catch(() => null),
    ]);
    if (signal?.aborted) return;

    const baseRoles: IpdReviewRoleDef[] =
      policyRes?.roles && policyRes.roles.length > 0
        ? policyRes.roles.filter((r) => r.enabled).sort((a, b) => a.sortOrder - b.sortOrder)
        : DEFAULT_IPD_REVIEW_ROLES.map((r) => ({ ...r }));

    const nextMap: Record<string, RoleMemberDraft[]> = {};
    const roleByKey = new Map(baseRoles.map((r) => [r.roleKey, r]));
    const extraRoles: IpdReviewRoleDef[] = [];

    for (const member of teamRes?.members ?? []) {
      const rk = member.roleKey;
      if (!roleByKey.has(rk)) {
        const extra: IpdReviewRoleDef = {
          roleKey: rk,
          roleName: member.roleName || rk,
          enabled: true,
          sortOrder: 9000 + extraRoles.length,
        };
        roleByKey.set(rk, extra);
        extraRoles.push(extra);
      }
      const list = nextMap[rk] ?? [];
      const draft: RoleMemberDraft = {
        userId: member.userId ?? null,
        memberId: member.memberId ?? null,
        displayName: member.displayName,
      };
      if (!list.some((existing) => memberKey(existing) === memberKey(draft))) {
        list.push(draft);
      }
      nextMap[rk] = list;
    }

    setRoles([...baseRoles, ...extraRoles]);
    setMembersByRole(nextMap);
    // An empty team opens the editor to prompt the first setup.
    setExpanded(Object.keys(nextMap).length === 0);
    setEmployees(Array.isArray(empRes?.items) ? empRes.items : []);
    setDirty(false);
    setLoading(false);
  }, [projectId, api]);

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  const configuredRoles = useMemo(
    () => roles.filter((r) => (membersByRole[r.roleKey]?.length ?? 0) > 0),
    [roles, membersByRole],
  );
  const configuredRoleCount = configuredRoles.length;

  const handleAddMember = (roleKey: string, item: IpdEmployeeDirectoryItem) => {
    const displayName = item.name.trim();
    if (!displayName) return;
    const candidate: RoleMemberDraft = {
      userId: item.userId ? String(item.userId).trim() : null,
      memberId: null,
      displayName,
    };
    setMembersByRole((prev) => {
      const current = prev[roleKey] ?? [];
      if (current.some((m) => memberKey(m) === memberKey(candidate))) return prev;
      return { ...prev, [roleKey]: [...current, candidate] };
    });
    setPickerValues((prev) => ({ ...prev, [roleKey]: '' }));
    setDirty(true);
    setNoticeMsg(null);
    setErrorMsg(null);
  };

  const handleRemoveMember = (roleKey: string, target: RoleMemberDraft) => {
    const key = memberKey(target);
    setMembersByRole((prev) => ({
      ...prev,
      [roleKey]: (prev[roleKey] ?? []).filter((m) => memberKey(m) !== key),
    }));
    setDirty(true);
    setNoticeMsg(null);
  };

  const handleSave = async () => {
    if (!canEdit || saving) return;
    setSaving(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const flatMembers: SaveProjectTeamInput['members'] = [];
      let sortOrder = 0;
      for (const role of roles) {
        const list = membersByRole[role.roleKey] ?? [];
        for (const m of list) {
          flatMembers.push({
            roleKey: role.roleKey,
            roleName: role.roleName,
            userId: m.userId,
            memberId: m.memberId,
            displayName: m.displayName,
            sortOrder: sortOrder++,
          });
        }
      }
      const saved = await (api?.saveProjectTeam
        ? api.saveProjectTeam({ projectId, members: flatMembers })
        : saveIpdProjectTeam({ projectId, members: flatMembers }));

      const rebuilt: Record<string, RoleMemberDraft[]> = {};
      for (const m of saved.members as IpdProjectTeamMember[]) {
        const list = rebuilt[m.roleKey] ?? [];
        list.push({ userId: m.userId ?? null, memberId: m.memberId ?? null, displayName: m.displayName });
        rebuilt[m.roleKey] = list;
      }
      setMembersByRole(rebuilt);
      setDirty(false);
      setNoticeMsg('项目团队成员配置已保存');
      onToast?.('项目团队成员配置已保存', 'ok');
      onSaved?.(saved);
    } catch (err) {
      const msg = errorText(err, '保存项目团队成员失败，请稍后重试。');
      setErrorMsg(msg);
      onToast?.(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      data-project-team-card="true"
      data-testid="project-team-config-card"
      aria-label="团队成员（角色与人员）"
      style={{
        background: 'var(--card)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg, 10px)',
        padding: '14px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Users size={15} aria-hidden="true" />
          <h2 className="rd-pd-section-title" style={{ margin: 0 }}>
            团队成员（角色与人员）
          </h2>
          {!loading && (
            <StatusPill tone={configuredRoleCount > 0 ? 'ok' : 'quiet'}>
              已配置 {configuredRoleCount} / {roles.length} 角色
            </StatusPill>
          )}
          {dirty && <StatusPill tone="warn">未保存</StatusPill>}
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
          {/* Unsaved edits keep the save button reachable while collapsed. */}
          {canEdit && (expanded || dirty) && (
            <Button
              size="sm"
              variant="default"
              disabled={saving || !dirty}
              data-testid="project-team-save-btn"
              onClick={() => void handleSave()}
            >
              <Check size={13} aria-hidden="true" />
              <span>{saving ? '保存中…' : '保存团队配置'}</span>
            </Button>
          )}
          {!loading && (
            <Button
              size="sm"
              variant="outline"
              aria-expanded={expanded}
              aria-controls={bodyId}
              data-testid="project-team-toggle"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
              <span>{expanded ? '收起' : '展开'}</span>
            </Button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div role="alert" data-testid="project-team-error" style={{ fontSize: '12px', color: IPD_TOKENS.errText }}>
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div role="status" data-testid="project-team-notice" style={{ fontSize: '12px', color: IPD_TOKENS.okText }}>
          {noticeMsg}
        </div>
      )}

      {loading ? (
        <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }} role="status">
          正在加载项目团队角色配置…
        </div>
      ) : !expanded ? (
        <div
          id={bodyId}
          data-testid="project-team-summary"
          style={{ fontSize: '12.5px', lineHeight: 1.6, color: IPD_TOKENS.textPrimary, overflowWrap: 'anywhere' }}
        >
          {configuredRoles
            .map((r) => `${r.roleName}：${membersByRole[r.roleKey].map((m) => m.displayName).join('、')}`)
            .join(' · ') || '尚未配置团队成员'}
        </div>
      ) : (
        <div
          id={bodyId}
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: '8px',
          }}
        >
          {roles.map((role) => {
            const assigned = membersByRole[role.roleKey] ?? [];
            return (
              <div
                key={role.roleKey}
                data-testid={`project-team-role-${role.roleKey}`}
                style={{
                  ...cardSurfaceStyle,
                  padding: '8px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  backgroundColor: 'var(--background)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <span style={{ fontSize: '12.5px', fontWeight: 600, color: IPD_TOKENS.textPrimary }}>
                    {role.roleName}
                  </span>
                  <span style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
                    {assigned.length > 0 ? `${assigned.length} 人` : '未指定'}
                  </span>
                </div>

                {assigned.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    {assigned.map((m) => (
                      <span
                        key={memberKey(m)}
                        data-testid={`project-team-member-${role.roleKey}-${m.userId ?? m.displayName}`}
                        style={{
                          ...subtleCardStyle,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '2px 7px',
                          fontSize: '12px',
                          color: IPD_TOKENS.textPrimary,
                        }}
                      >
                        <span>{m.displayName}</span>
                        {canEdit && (
                          <button
                            type="button"
                            aria-label={`移除${role.roleName}成员${m.displayName}`}
                            data-testid={`project-team-remove-${role.roleKey}-${m.userId ?? m.displayName}`}
                            onClick={() => handleRemoveMember(role.roleKey, m)}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              padding: 0,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              color: IPD_TOKENS.textMuted,
                            }}
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}

                {canEdit && (
                  <ProjectManagerCombobox
                    value={pickerValues[role.roleKey] ?? ''}
                    onChange={(v) => setPickerValues((prev) => ({ ...prev, [role.roleKey]: v }))}
                    onSelectItem={(item) => handleAddMember(role.roleKey, item)}
                    onSearch={handleSearchEmployees}
                    preloadedItems={employees}
                    fallbackMembers={fallbackMembers}
                    placeholder={`添加${role.roleName}…`}
                    emptyText={`未找到匹配的${role.roleName}`}
                    aria-label={`选择${role.roleName}`}
                    data-testid={`project-team-picker-${role.roleKey}`}
                    style={{ height: '26px', fontSize: '12px' }}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { userId } from '../../../../workbench-shell/src/shared/notifications';
import type {
  IpdActor,
  IpdProjectTeamMember,
  IpdProjectTeamResponse,
  IpdProjectTeamRoleGroup,
} from '../../shared/ipd';
import { READONLY_ROLE_NAMES } from '../auth-helpers';
import { projectScope } from '../project-scope';
import {
  assertZeroPiiPayload,
  buildLockTxOpts,
  IpdServiceError,
  requireCollection,
  runInTransaction,
  toIsoString,
  toPlainRow,
} from './ipd-error';
import { fillAccountIds } from './employee-directory-service';
import { assertAuthenticatedNodeOperator } from './node-operator';
import { getReviewRolePolicy, PROJECT_TEAM_COLLECTION } from './review-role-policy-service';

const projectIdSchema = z.string().trim().min(1).max(120);

const getTeamSchema = z.object({
  projectId: projectIdSchema,
}).strict();

const memberInputSchema = z.object({
  roleKey: z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9_.:-]+$/),
  roleName: z.string().trim().min(1).max(120).optional(),
  userId: z.union([userId, z.null()]).optional(),
  memberId: z.string().trim().min(1).max(120).nullable().optional(),
  displayName: z.string().trim().min(1).max(120),
  sortOrder: z.number().int().min(0).max(10000).optional(),
}).strict();

const saveTeamSchema = z.object({
  projectId: projectIdSchema,
  members: z.array(memberInputSchema).max(500),
}).strict();

function mapTeamRow(row: Record<string, unknown>): IpdProjectTeamMember {
  return {
    id: (row.id as string | number | null | undefined) ?? null,
    projectId: String(row.project_id ?? ''),
    roleKey: String(row.role_key ?? ''),
    roleName: String(row.role_name ?? ''),
    userId: row.user_id != null && String(row.user_id).trim() ? String(row.user_id).trim() : null,
    memberId: row.member_id != null && String(row.member_id).trim() ? String(row.member_id).trim() : null,
    displayName: String(row.display_name ?? ''),
    sortOrder: typeof row.sort_order === 'number' && Number.isFinite(row.sort_order) ? row.sort_order : 0,
    updatedBy: typeof row.updated_by === 'string' ? row.updated_by : undefined,
    updatedAt: toIsoString(row.updated_at) || undefined,
  };
}

function groupByRole(members: IpdProjectTeamMember[]): IpdProjectTeamRoleGroup[] {
  const groups = new Map<string, IpdProjectTeamRoleGroup>();
  for (const member of members) {
    let group = groups.get(member.roleKey);
    if (!group) {
      group = { roleKey: member.roleKey, roleName: member.roleName, members: [] };
      groups.set(member.roleKey, group);
    }
    group.members.push(member);
  }
  return Array.from(groups.values());
}

async function requireActiveProject(
  db: Database,
  projectId: string,
  transaction?: unknown,
): Promise<Record<string, unknown>> {
  await projectScope(db)?.requireProject(projectId);
  const project = toPlainRow(
    await requireCollection(db, 'rd_projects').model.findOne({
      where: { work_item_id: projectId },
      ...buildLockTxOpts(transaction),
    }),
  );
  if (!project.work_item_id || project.deleted_at) {
    throw new IpdServiceError('PROJECT_NOT_FOUND', 404, '项目不存在');
  }
  if (transaction && project.status === 'archived') {
    throw new IpdServiceError('PROJECT_ARCHIVED', 409, '项目已归档，禁止修改团队成员');
  }
  return project;
}

export async function getProjectTeam(
  db: Database,
  raw: unknown,
): Promise<IpdProjectTeamResponse> {
  const parsed = getTeamSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IpdServiceError('INVALID_INPUT', 400, '请提供有效的 projectId');
  }
  const { projectId } = parsed.data;
  await requireActiveProject(db, projectId);
  const rows = (await requireCollection(db, PROJECT_TEAM_COLLECTION).model.findAll({
    where: { project_id: projectId },
    order: [['sort_order', 'ASC'], ['id', 'ASC']],
  })).map(toPlainRow);
  const members = await fillAccountIds(db, rows.map(mapTeamRow));
  return {
    projectId,
    members,
    roles: groupByRole(members),
  };
}

export async function saveProjectTeam(
  db: Database,
  raw: unknown,
  actor: IpdActor,
): Promise<IpdProjectTeamResponse> {
  const parsed = saveTeamSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      '项目团队成员参数无效：' + (parsed.error.issues[0]?.message ?? '请检查字段格式'),
    );
  }
  const actorRoles = [actor.role, ...(actor.roles ?? []), ...(actor.authorizedRoles ?? [])]
    .map(r => String(r ?? '').trim())
    .filter(Boolean);
  if (actorRoles.length > 0 && actorRoles.every(r => READONLY_ROLE_NAMES.has(r.toLowerCase()))) {
    throw new IpdServiceError('ACTOR_UNAUTHORIZED', 403, '只读角色无权维护项目团队成员');
  }
  const operatorId = assertAuthenticatedNodeOperator(actor, '', '维护项目团队成员');
  const { projectId, members: rawMembers } = parsed.data;

  for (const m of rawMembers) {
    if (m.roleName) assertZeroPiiPayload(m.roleName, '项目角色名称');
    assertZeroPiiPayload(m.displayName, '成员显示名称');
  }

  return runInTransaction(db, async transaction => {
    await requireActiveProject(db, projectId, transaction);
    const policy = await getReviewRolePolicy(db, transaction);
    const roleNameByKey = new Map(policy.roles.map(r => [r.roleKey, r.roleName]));

    const teamModel = requireCollection(db, PROJECT_TEAM_COLLECTION).model;
    const beforeRows = (await teamModel.findAll({
      where: { project_id: projectId },
      order: [['sort_order', 'ASC'], ['id', 'ASC']],
      transaction,
    })).map(toPlainRow);

    const now = new Date();
    const seen = new Set<string>();
    const toInsert: Record<string, unknown>[] = [];
    const linkedMembers = await fillAccountIds(db, rawMembers, transaction);
    linkedMembers.forEach((m, index) => {
      const uid = m.userId ? String(m.userId).trim() : null;
      const mid = m.memberId ? String(m.memberId).trim() : null;
      const dedupeKey = `${m.roleKey}::${uid ? `u:${uid}` : mid ? `m:${mid}` : `n:${m.displayName}`}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      toInsert.push({
        project_id: projectId,
        role_key: m.roleKey,
        role_name: m.roleName || roleNameByKey.get(m.roleKey) || m.roleKey,
        user_id: uid,
        member_id: mid,
        display_name: m.displayName,
        sort_order: m.sortOrder ?? index,
        updated_by: operatorId,
        updated_at: now,
      });
    });

    await teamModel.destroy({ where: { project_id: projectId }, transaction });
    if (toInsert.length > 0) {
      await teamModel.bulkCreate(toInsert, { transaction });
    }

    const savedRows = (await teamModel.findAll({
      where: { project_id: projectId },
      order: [['sort_order', 'ASC'], ['id', 'ASC']],
      transaction,
    })).map(toPlainRow);
    const members = savedRows.map(mapTeamRow);

    await requireCollection(db, 'rd_node_audit_logs').model.create({
      project_work_item_id: projectId,
      node_key: '__project_team__',
      action: 'project_team_saved',
      actor_user_id: operatorId,
      actor_role: actor.role,
      source_channel: 'workbench',
      before_json: { memberCount: beforeRows.length },
      after_json: {
        memberCount: members.length,
        roleKeys: Array.from(new Set(members.map(m => m.roleKey))),
      },
    }, { transaction });

    return {
      projectId,
      members,
      roles: groupByRole(members),
    };
  });
}

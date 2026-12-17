import { parseWeeklyWire, wireFields } from './weekly';
import { ProjectMembersSchema } from '../shared/ipd/types';
import { z } from 'zod';

// ==================== Strict Zod Schemas ====================

const DeliverableFileSchema = z
  .object({
    name: z.string().trim().min(1).max(240),
    url: z.string().trim().max(512).optional(),
  })
  .strict();

const DeliverableItemSchema = z
  .object({
    n: z.string().trim().min(1).max(200),
    r: z.number().int().min(0).max(1),
    f: z.array(DeliverableFileSchema).max(50),
  })
  .strict();

export const WorkflowNodeSchema = z
  .object({
    k: z.string().trim().min(1).max(64),
    n: z.string().trim().min(1).max(200),
    pk: z.string().trim().min(1).max(160),
    st: z.string().trim().min(1).max(60),
    bd: z.enum(['gate', 'biz', 'eng', 'mfg']),
    s: z.enum(['finished', 'doing', 'not_started']),
    g: z.number().int().min(0).max(1),
    t: z.string().trim().max(40),
    rl: z.string().trim().min(1).max(80),
    ow: z.array(z.string().trim().min(1).max(60)).max(20),
    note: z.string().trim().max(500).optional(),
    es: z.string().trim().max(32).nullable(),
    ef: z.string().trim().max(32).nullable(),
    as: z.string().trim().max(32).nullable(),
    af: z.string().trim().max(32).nullable(),
    du: z.number().finite().min(0).max(10000).nullable(),
    dl: z.number().int().min(0).max(10000),
    sp: z.number().int().min(0).max(1),
    rc: z.number().int().min(0).max(500),
    rf: z.number().int().min(0).max(500),
    dv: z.array(DeliverableItemSchema).max(80),
    pr: z.array(z.string().trim().min(1).max(64)).max(50),
    nx: z.array(z.string().trim().min(1).max(64)).max(50),
  })
  .strict();

export const WorkflowDataSchema = z
  .object({
    stages: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
    hidden_dummy: z.number().int().min(0).max(200).default(0),
    nodes: z.array(WorkflowNodeSchema).max(500),
  })
  .strict();

const WorkflowSummarySchema = z
  .object({
    total: z.number().int().min(0).max(1000),
    done: z.number().int().min(0).max(1000),
    doing: z.number().int().min(0).max(1000),
    delay: z.number().int().min(0).max(1000),
    suspect: z.number().int().min(0).max(1000),
    req_t: z.number().int().min(0).max(5000),
    req_f: z.number().int().min(0).max(5000),
  })
  .strict();

// The upstream adapter resolves users. Only display names may enter the project snapshot.
const DisplayName = z.string().trim().max(80).regex(/^[\p{L}\p{M} .·'’、,，-]*$/u);
const RoleNames = z.array(z.union([
  DisplayName,
  z.object({ name: DisplayName }).strict().transform(person => person.name),
])).max(20);
const ProjectRole = z.object({
  role_id: z.string().trim().max(80).optional(),
  role_name: z.string().trim().max(80).optional(),
  owners: RoleNames.optional(),
  owner_names: RoleNames.optional(),
  names: RoleNames.optional(),
}).strict();

export const RoadmapItemSchema = z
  .object({
    owner: DisplayName.optional(),
    id: z.string().trim().min(1).max(64),
    n: z.string().trim().min(1).max(200),
    sn: z.string().trim().min(1).max(160),
    ln: z.string().trim().min(1).max(60),
    lv: z.string().trim().min(1).max(40),
    st: z.string().trim().min(1).max(40),
    rt: z.number().finite().min(0).max(100),
    doing: z.array(z.string().trim().min(1).max(160)).max(20),
    rel: z.string().trim().max(32).nullable(),
    pvt: z.string().trim().max(32).nullable(),
    dvt: z.string().trim().max(32).nullable(),
    dlv: z.string().trim().max(32).nullable(),
    od: z.number().int().min(0).max(10000),
    left: z.number().int().min(0).max(10000).nullable(),
    hasWf: z.number().int().min(0).max(1),
  })
  .strict();

export const RdProjectSchema = z
  .object({
    fields: wireFields.optional(),
    field_90147d: z.unknown().optional(),
    field_e73934: z.unknown().optional(),
    field_ec94b9: z.unknown().optional(),
    field_9385be: z.unknown().optional(),
    project_members: ProjectMembersSchema.optional(),
    product_manager: DisplayName.nullish(),
    project_manager: DisplayName.nullish(),
    role_owners: z.array(ProjectRole).max(100).nullish(),
    owner: DisplayName.nullish(),
    pm: DisplayName.nullish(),
    id: z.string().trim().min(1).max(64),
    n: z.string().trim().min(1).max(200),
    tpl: z.string().trim().min(1).max(80),
    st: z.string().trim().min(1).max(60),
    fin: z.number().int().min(0).max(1),
    lpdtRoleCode: z.string().trim().max(80).nullable().optional(),
    ln: z.string().trim().min(1).max(60),
    lv: z.string().trim().min(1).max(40),
    rt: z.number().finite().min(0).max(100),
    up: z.string().trim().min(4).max(40),
    tst: z.number().int().min(0).max(1),
    hasWf: z.number().int().min(0).max(1),
    ws: WorkflowSummarySchema.nullable(),
    rel: z.string().trim().max(32).nullable(),
    od: z.number().int().min(0).max(10000),
  })
  .strict()
  .transform(({ role_owners, owner, pm, project_members, fields, field_90147d, field_e73934, field_ec94b9, field_9385be, ...base }, ctx) => {
    const weekly = parseWeeklyWire({ fields, field_90147d, field_e73934, field_ec94b9, field_9385be }, ctx);
    const productManagers = (role_owners ?? [])
      .filter(role => role.role_name === '产品经理' || role.role_name === '项目负责人')
      .flatMap(role => role.owner_names ?? role.names ?? role.owners ?? []);
    const project = {
      ...base,
      ...(Object.keys(weekly).length ? { weekly } : {}),
      ...(project_members && { projectMembers: project_members }),
      managerNames: [...new Set([...productManagers, owner, pm].filter(Boolean))],
    };
    const managers = (role_owners ?? [])
      .filter(role => role.role_id === 'role_ce644c' || role.role_name === '项目经理')
      .flatMap(role => role.owner_names ?? role.names ?? role.owners ?? [])
      .filter(Boolean);
    const resolved = [...new Set(managers)].join('、') || base.project_manager || owner || pm;
    if (!resolved) return project;
    if (resolved.length > 80) {
      ctx.addIssue({ code: 'too_big', type: 'string', maximum: 80, inclusive: true, path: ['role_owners'] });
      return z.NEVER;
    }
    return { ...project, lpdtRoleCode: resolved };
  });

export const FullSnapshotPushSchema = z
  .object({
    mode: z.literal('full').optional(),
    today: z.string().trim().min(8).max(32).optional(),
    fetchedAt: z.string().trim().min(8).max(64),
    roadmap: z.array(RoadmapItemSchema).max(500),
    projects: z.array(RdProjectSchema).min(1).max(1000),
    workflows: z.record(z.string().trim().min(1).max(64), WorkflowDataSchema),
  })
  .strict();

export const SingleProjectWorkflowPatchSchema = z
  .object({
    mode: z.literal('workflow_patch'),
    fetchedAt: z.string().trim().min(8).max(64),
    workItemId: z.string().trim().min(1).max(64),
    workflow: WorkflowDataSchema,
    projectPatch: RdProjectSchema.optional(),
    roadmapPatch: RoadmapItemSchema.optional(),
  })
  .strict();

export const MeegleSyncBodySchema = z.union([
  SingleProjectWorkflowPatchSchema,
  FullSnapshotPushSchema,
]);

export const RefreshCompleteBodySchema = z
  .object({
    status: z.enum(['done', 'failed']),
    fetchedAt: z.string().trim().min(8).max(64).optional(),
    workflow: WorkflowDataSchema.optional(),
    projectPatch: RdProjectSchema.optional(),
    roadmapPatch: RoadmapItemSchema.optional(),
    errorMessage: z.string().trim().max(500).optional(),
  })
  .strict();

import { activeRoute } from './meegle-writeback/enqueue';
import { consumeEcho, projectObservation } from './meegle-writeback/echo';
import type { SunsetState } from '../shared/wave4-readiness/sunset';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { PlmHubSummaryCounters } from '../shared/plm/index';
import type {
  HubRdSummary,
  RdProject,
  RdSnapshotPayload,
  RdSnapshotResponse,
  RefreshRequestRecord,
  RefreshRequestStatus,
  RoadmapItem,
  WorkflowData,
  WorkflowNode,
} from '../shared/types';
import { parseLocalEditedFields } from '../shared/local-edit-fields';
import { scanMeegleSyncPii, scanZeroPiiStrict } from './pii-guard';
import { findProjectDownstreamReference } from './rd-project-archive-guard';
import { buildFeishuProjectUrl } from './seed';

export const REFRESH_DEBOUNCE_SECONDS = 60;
const CANONICAL_PDP_STAGES = ['立项', '概念', '计划', '开发', '验证', '发布'];

export class RdServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RdServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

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
  .transform(({ role_owners, owner, pm, ...project }, ctx) => {
    const managers = (role_owners ?? [])
      .filter(role => role.role_id === 'role_ce644c' || role.role_name === '项目经理')
      .flatMap(role => role.owner_names ?? role.names ?? role.owners ?? [])
      .filter(Boolean);
    const resolved = [...new Set(managers)].join('、') || owner || pm;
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

// ==================== Helpers ====================

function toPlain<T = Record<string, any>>(row: any): T {
  if (!row) return row;
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

function deriveTodayIso(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeWorkflowSummary(wf: WorkflowData): RdProject['ws'] {
  let done = 0;
  let doing = 0;
  let delay = 0;
  let suspect = 0;
  let reqT = 0;
  let reqF = 0;
  for (const n of wf.nodes) {
    if (n.s === 'finished') done++;
    else if (n.s === 'doing') doing++;
    if (n.dl > 0) delay++;
    if (n.sp === 1) suspect++;
    reqT += n.rc;
    reqF += n.rf;
  }
  return {
    total: wf.nodes.length,
    done,
    doing,
    delay,
    suspect,
    req_t: reqT,
    req_f: reqF,
  };
}

function mapNodeStatusForWorkflow(rawStatus: unknown): WorkflowNode['s'] {
  const s = String(rawStatus ?? 'not_started').trim();
  if (s === 'done' || s === 'finished') return 'finished';
  if (s === 'doing' || s === 'in_progress' || s === 'pre_review' || s === 'blocked') return 'doing';
  return 'not_started';
}

function nodeRowToWorkflowNode(rawRow: Record<string, any>): WorkflowNode {
  const rawJson = rawRow.raw_json as Partial<WorkflowNode> & Record<string, any> | null | undefined;
  if (rawJson && typeof rawJson === 'object' && rawJson.k) {
    return {
      k: rawRow.node_key || rawJson.k,
      n: rawRow.name || rawJson.n || rawRow.node_key,
      pk: rawJson.pk || rawRow.name || rawRow.node_key,
      st: rawRow.stage_label || rawRow.stage_key || rawJson.st || '开发',
      bd: (rawRow.lane_key || rawJson.bd || 'eng') as WorkflowNode['bd'],
      s: mapNodeStatusForWorkflow(rawRow.status || rawJson.s || 'not_started'),
      g: rawRow.node_type === 'gate' ? 1 : (rawJson.g ?? 0),
      t: rawRow.code ?? rawJson.t ?? '',
      rl: rawRow.owner_role || rawJson.rl || 'PDT',
      ow:
        typeof rawRow.owner_name === 'string' && rawRow.owner_name.trim()
          ? rawRow.owner_name.split('、').filter(Boolean)
          : (rawJson.ow ?? []),
      es: rawRow.planned_start ?? rawJson.es ?? null,
      ef: rawRow.planned_end ?? rawJson.ef ?? null,
      as: rawRow.actual_start ?? rawJson.as ?? null,
      af: rawRow.actual_end ?? rawJson.af ?? null,
      du: rawJson.du ?? null,
      dl: Number(rawRow.delay_days ?? rawJson.dl ?? 0),
      sp: Number(rawJson.sp ?? 0),
      rc: Number(rawRow.progress_total ?? rawJson.rc ?? 0),
      rf: Number(rawRow.progress_done ?? rawJson.rf ?? 0),
      dv: Array.isArray(rawJson.dv) ? rawJson.dv : [],
      pr: Array.isArray(rawJson.pr) ? rawJson.pr : [],
      nx: Array.isArray(rawJson.nx) ? rawJson.nx : [],
    };
  }
  const meta = rawJson && typeof rawJson === 'object' ? rawJson : {};
  return {
    k: String(rawRow.node_key),
    n: String(rawRow.name ?? rawRow.node_key),
    pk: String(rawRow.name ?? rawRow.node_key),
    st: String(rawRow.stage_label ?? rawRow.stage_key ?? '开发'),
    bd: (rawRow.lane_key || 'eng') as WorkflowNode['bd'],
    s: mapNodeStatusForWorkflow(rawRow.status || 'not_started'),
    g: rawRow.node_type === 'gate' ? 1 : 0,
    t: String(rawRow.code ?? ''),
    rl: String(rawRow.owner_role ?? 'PDT'),
    ow:
      typeof rawRow.owner_name === 'string' && rawRow.owner_name.trim()
        ? rawRow.owner_name.split('、').filter(Boolean)
        : [],
    es: rawRow.planned_start ?? null,
    ef: rawRow.planned_end ?? null,
    as: rawRow.actual_start ?? null,
    af: rawRow.actual_end ?? null,
    du: null,
    dl: Number(rawRow.delay_days ?? 0),
    sp: 0,
    rc: Number(rawRow.progress_total ?? 0),
    rf: Number(rawRow.progress_done ?? 0),
    dv: [],
    pr: Array.isArray(meta.predecessors) ? meta.predecessors.map(String) : [],
    nx: Array.isArray(meta.successors) ? meta.successors.map(String) : [],
  };
}

function projectRowToRecord(
  rawRow: Record<string, any>,
  nodes: WorkflowNode[],
): { project: RdProject | null; roadmap: RoadmapItem | null; workflow: WorkflowData | null } {
  const raw = (rawRow.raw_json ?? {}) as {
    project?: RdProject | null;
    roadmap?: RoadmapItem | null;
    workflowMeta?: { stages?: string[]; hidden_dummy?: number } | null;
    phases?: Array<{ label?: string }>;
  };
  const workItemId = String(rawRow.work_item_id);
  const projectSource: 'native' | 'meegle' =
    rawRow.source === 'native' || rawRow.data_source === 'native' ? 'native' : 'meegle';
  const projectGrade: 'S' | 'A' | 'B' | undefined =
    rawRow.grade === 'S' || rawRow.grade === 'A' || rawRow.grade === 'B'
      ? rawRow.grade
      : undefined;
  const localEditedSet = parseLocalEditedFields(rawRow.local_edited_fields);
  const localEditedFields = Array.from(localEditedSet).sort();
  const lockVersion = Number(rawRow.lock_version ?? 1);

  let workflow: WorkflowData | null = null;
  if (nodes.length > 0) {
    const stagesFromMeta = raw.workflowMeta?.stages;
    const stagesFromPhases = Array.isArray(raw.phases)
      ? raw.phases.map((p) => String(p.label ?? '').trim()).filter(Boolean)
      : [];
    const derivedStages = Array.from(new Set(nodes.map((n) => n.st)));
    workflow = {
      stages:
        Array.isArray(stagesFromMeta) && stagesFromMeta.length > 0
          ? stagesFromMeta
          : stagesFromPhases.length > 0
            ? stagesFromPhases
            : derivedStages.length > 0
              ? derivedStages
              : CANONICAL_PDP_STAGES,
      hidden_dummy: Number(raw.workflowMeta?.hidden_dummy ?? 0),
      nodes,
    };
  }

  const ws = workflow ? computeWorkflowSummary(workflow) : (raw.project?.ws ?? null);

  let project: RdProject | null = null;
  if (raw.project !== null) {
    const base = raw.project;
    const computedRt =
      base?.rt !== undefined
        ? Number(base.rt)
        : ws && ws.total > 0
          ? Math.round((ws.done / ws.total) * 100)
          : 0;
    project = {
      id: workItemId,
      n: String(rawRow.name ?? base?.n ?? workItemId),
      tpl: String(rawRow.template_name ?? base?.tpl ?? '产品开发流程'),
      st: String(rawRow.stage ?? base?.st ?? '开发'),
      fin:
        rawRow.status === 'done' || rawRow.status === 'archived'
          ? 1
          : rawRow.status === 'open'
            ? 0
            : (base?.fin ?? 0),
      ln: String(rawRow.line_name ?? base?.ln ?? '光测产品线'),
      lv: rawRow.is_key_project
        ? '公司级'
        : localEditedSet.has('is_key_project')
          ? '产品线级'
          : (base?.lv ?? '产品线级'),
      rt: computedRt,
      up: String(base?.up ?? toIso(rawRow.synced_at).slice(0, 10)),
      tst: rawRow.is_test ? 1 : 0,
      hasWf: workflow ? 1 : (base?.hasWf ?? 0),
      ws,
      rel: (rawRow.planned_release_date ?? base?.rel ?? null) as string | null,
      od: Number(rawRow.overdue_days ?? base?.od ?? 0),
      source: projectSource,
      ...(projectGrade ? { grade: projectGrade } : {}),
      status:
        rawRow.status === 'done'
          ? 'done'
          : rawRow.status === 'archived'
            ? 'archived'
            : 'open',
      pvt: (rawRow.pvt_date ?? raw.roadmap?.pvt ?? null) as string | null,
      lpdtRoleCode: typeof rawRow.lpdt_role_code === 'string' ? rawRow.lpdt_role_code : null,
      planningProductCode:
        typeof rawRow.planning_product_code === 'string' ? rawRow.planning_product_code : null,
      lockVersion,
      ...(localEditedFields.length > 0 ? { localEditedFields } : {}),
    };
  }

  let roadmap: RoadmapItem | null = null;
  if (raw.roadmap) {
    roadmap = {
      ...raw.roadmap,
      id: workItemId,
      n: String(rawRow.name ?? raw.roadmap.n),
      ln: String(rawRow.line_name ?? raw.roadmap.ln),
      st: String(rawRow.stage ?? raw.roadmap.st),
      rel: (rawRow.planned_release_date ?? raw.roadmap.rel ?? null) as string | null,
      pvt: (rawRow.pvt_date ?? raw.roadmap.pvt ?? null) as string | null,
      od: Number(rawRow.overdue_days ?? raw.roadmap.od ?? 0),
      hasWf: workflow ? 1 : raw.roadmap.hasWf,
    };
  } else if (projectSource === 'native' && (rawRow.planned_release_date || (project && !project.fin && !project.tst))) {
    const relDate = project?.rel ?? rawRow.planned_release_date ?? null;
    const relMs = Date.parse(relDate ?? '');
    const leftDays = Number.isFinite(relMs)
      ? Math.ceil((relMs - Date.now()) / (24 * 60 * 60 * 1000))
      : null;
    const doingNames = (workflow?.nodes ?? [])
      .filter((n) => n.s === 'doing')
      .slice(0, 3)
      .map((n) => n.n);
    roadmap = {
      id: workItemId,
      n: String(rawRow.name ?? workItemId),
      sn: String(rawRow.name ?? workItemId).slice(0, 18),
      ln: String(rawRow.line_name ?? '便携仪器'),
      lv: rawRow.is_key_project ? '公司级' : '产品线级',
      st: String(rawRow.stage ?? '立项'),
      rt: project?.rt ?? 0,
      doing: doingNames,
      rel: relDate,
      pvt: (rawRow.pvt_date ?? null) as string | null,
      dvt: null,
      dlv: null,
      od: Number(rawRow.overdue_days ?? 0),
      left: leftDays,
      hasWf: workflow ? 1 : 0,
    };
  }

  if (roadmap) {
    const lead = nodes.find(node => /PDT经理|项目经理|LPDT/i.test(node.rl) && node.ow.length);
    const syncedOwner = projectSource === 'meegle' ? rawRow.lpdt_role_code : undefined;
    const owner = localEditedSet.has('lpdt_role_code')
      ? rawRow.lpdt_role_code
      : syncedOwner || lead?.ow.join('、') || roadmap.owner || rawRow.lpdt_role_code;
    roadmap.owner = owner || undefined;
    const start = nodes.map(node => node.es).filter((date): date is string => !!date).sort()[0];
    if (start) roadmap.start = start;
    roadmap.lockVersion = lockVersion;
    if (localEditedFields.length > 0) roadmap.localEditedFields = localEditedFields;
  }
  return { project, roadmap, workflow };
}

function mapProjectOwner(
  project: RdProject | null, roadmap: RoadmapItem | null,
  projectOwner: string | null | undefined, roadmapOwner: string | undefined,
) {
  const owner = projectOwner || (roadmapOwner ?? projectOwner);
  if (owner === undefined) return { columns: {}, project, roadmap };
  return {
    columns: { lpdt_role_code: owner },
    project: project && { ...project, lpdtRoleCode: owner },
    roadmap: roadmap && { ...roadmap, owner: owner || undefined },
  };
}

// Only release local overrides when the upstream payload actually supplied the derived field.
function mergeSyncedProject(existing: Record<string, any>, incoming: Record<string, any>,
  observed: Record<string, any>, writeback: boolean) {
  const echo = consumeEcho(existing, observed);
  const edited = parseLocalEditedFields(echo.local_edited_fields ?? existing.local_edited_fields);
  const count = edited.size;
  if (writeback) {
    for (const key of ['stage', 'status', 'planned_release_date', 'pvt_date']) {
      if (observed[key] !== undefined) edited.delete(key);
    }
  }
  const merged = applyProjectLocalEditMerge({ ...existing, local_edited_fields: edited }, incoming);
  return { ...merged, ...echo, ...(count !== edited.size && { local_edited_fields: [...edited].sort() }) };
}

function applyProjectLocalEditMerge<T extends Record<string, any>>(
  existing: Record<string, any> | null | undefined,
  incomingRow: T,
): T {
  if (!existing) return incomingRow;
  const edited = parseLocalEditedFields(existing.local_edited_fields);
  if (edited.size === 0) return incomingRow;

  const merged: Record<string, any> = { ...incomingRow };
  for (const col of edited) {
    if (Object.prototype.hasOwnProperty.call(existing, col)) {
      merged[col] = existing[col];
    }
  }
  // Never reset local edit audit columns or optimistic lock version on inbound sync
  delete merged.local_edited_fields;
  delete merged.local_edited_at;
  delete merged.local_edited_by;
  delete merged.lock_version;

  if (merged.raw_json && typeof merged.raw_json === 'object') {
    const nextRawJson: Record<string, any> = { ...merged.raw_json };
    if (nextRawJson.project && typeof nextRawJson.project === 'object') {
      const nextProj = { ...nextRawJson.project };
      if (edited.has('name')) nextProj.n = merged.name;
      if (edited.has('stage')) nextProj.st = merged.stage;
      if (edited.has('status')) {
        nextProj.fin = merged.status === 'done' || merged.status === 'archived' ? 1 : 0;
      }
      if (edited.has('line_name')) nextProj.ln = merged.line_name;
      if (edited.has('is_key_project')) {
        nextProj.lv = merged.is_key_project ? '公司级' : '产品线级';
      }
      if (edited.has('planned_release_date')) nextProj.rel = merged.planned_release_date;
      if (edited.has('lpdt_role_code')) nextProj.lpdtRoleCode = merged.lpdt_role_code;
      nextRawJson.project = nextProj;
    }
    if (nextRawJson.roadmap && typeof nextRawJson.roadmap === 'object') {
      const nextRm = { ...nextRawJson.roadmap };
      if (edited.has('name')) nextRm.n = merged.name;
      if (edited.has('stage')) nextRm.st = merged.stage;
      if (edited.has('line_name')) nextRm.ln = merged.line_name;
      if (edited.has('is_key_project')) {
        nextRm.lv = merged.is_key_project ? '公司级' : '产品线级';
      }
      if (edited.has('planned_release_date')) nextRm.rel = merged.planned_release_date;
      if (edited.has('pvt_date')) nextRm.pvt = merged.pvt_date;
      if (edited.has('lpdt_role_code')) nextRm.owner = merged.lpdt_role_code ?? undefined;
      nextRawJson.roadmap = nextRm;
    }
    merged.raw_json = nextRawJson;
  }

  return merged as T;
}

function mapRefreshRow(rawRow: Record<string, any>): RefreshRequestRecord {
  return {
    id: String(rawRow.request_id ?? rawRow.id),
    workItemId: String(rawRow.work_item_id),
    status: rawRow.status as RefreshRequestStatus,
    requestedBy: String(rawRow.requested_by),
    requestedAt: toIso(rawRow.requested_at),
    completedAt: rawRow.completed_at ? toIso(rawRow.completed_at) : null,
    errorMessage: rawRow.error_message ? String(rawRow.error_message) : null,
  };
}

// ==================== Snapshot Read ====================

export async function buildSnapshotFromDb(
  db: Database,
  nowMs = Date.now(),
  view: 'full' | 'roadmap' | 'projects' = 'full',
): Promise<RdSnapshotResponse> {
  const projModel = db.getCollection('rd_projects')!.model;
  const [projRowsRaw, nodeRowsRaw] = await Promise.all([
    projModel.findAll({ order: [['id', 'ASC']], raw: true }),
    view === 'projects'
      ? []
      : db.getCollection('rd_workflow_nodes')!.model.findAll({ order: [['id', 'ASC']], raw: true }),
  ]);

  const nodesByProj = new Map<string, WorkflowNode[]>();
  for (const r of nodeRowsRaw) {
    const plain = toPlain(r);
    // P2-2: Exclude tailored-out nodes of native A/B grade projects from swimlane & completion denominator
    if (plain.is_tailored_out === true) continue;
    const pid = String(plain.project_work_item_id);
    const list = nodesByProj.get(pid) ?? [];
    list.push(nodeRowToWorkflowNode(plain));
    nodesByProj.set(pid, list);
  }

  const projects: RdProject[] = [];
  const roadmap: RoadmapItem[] = [];
  const workflows: Record<string, WorkflowData> = {};
  let hasLive = false;
  let latestSyncedMs = 0;
  let snapshotToday: string | null = null;

  for (const r of projRowsRaw) {
    const plain = toPlain(r);
    if (plain.data_source === 'live') hasLive = true;
    const syncedMs = plain.synced_at ? Date.parse(toIso(plain.synced_at)) : 0;
    if (!Number.isNaN(syncedMs) && syncedMs > latestSyncedMs) {
      latestSyncedMs = syncedMs;
    }
    const rawToday = plain.raw_json?.snapshotToday;
    if (typeof rawToday === 'string' && rawToday && !snapshotToday) {
      snapshotToday = rawToday;
    }

    const pid = String(plain.work_item_id);
    const { project, roadmap: rm, workflow } = projectRowToRecord(
      plain,
      nodesByProj.get(pid) ?? [],
    );
    if (project) {
      if (view === 'roadmap' && !rm && workflow) {
        project.activeTasks = workflow.nodes.filter(node => node.s === 'doing').map(node => node.n);
      }
      projects.push(project);
    }
    if (view !== 'projects' && rm) roadmap.push(rm);
    // Flow owns the deep dependency graph and deliverables. The roadmap uses
    // project summaries, milestone dates and active task names only.
    if (view === 'full' && workflow) workflows[pid] = workflow;
  }

  return {
    today: snapshotToday || deriveTodayIso(nowMs),
    fetchedAt: latestSyncedMs > 0 ? new Date(latestSyncedMs).toISOString() : new Date(nowMs).toISOString(),
    roadmap,
    projects,
    workflows,
    sourceStatus: hasLive ? 'live' : 'dev-fallback',
  };
}

// ==================== Meegle Sync (Zero-PII + Atomic Tx) ====================

export async function syncMeegleToDb(
  db: Database,
  body: unknown,
  nowMs = Date.now(),
  policy?: Pick<SunsetState['flags'], 'legacySync' | 'nativeOnly'>,
): Promise<{
  ok: true;
  mode: 'full' | 'workflow_patch';
  fetchedAt: string;
  projectsCount: number;
  workflowNodesCount: number;
  archivedCount?: number;
}> {
  const piiViolations = scanMeegleSyncPii(body);
  if (piiViolations.length > 0) {
    throw new RdServiceError(
      'PII_DETECTED',
      422,
      '同步载荷包含禁止的敏感 PII 字段或格式（邮箱/手机号/个人 ID）',
      { violations: piiViolations.slice(0, 10) },
    );
  }

  const parsed = MeegleSyncBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new RdServiceError('INVALID_SYNC_PAYLOAD', 400, '同步载荷格式校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }

  if (policy && !policy.legacySync) {
    throw new RdServiceError('SYNC_PAUSED', 409, '存量项目同步已暂停');
  }
  const payload = parsed.data;
  const projModel = db.getCollection('rd_projects')!.model;
  const nodeModel = db.getCollection('rd_workflow_nodes')!.model;

  if (payload.mode === 'workflow_patch') {
    const syncedAt = new Date(payload.fetchedAt || nowMs);
    const summary = computeWorkflowSummary(payload.workflow);
    const missingDeliverables = Math.max(0, (summary?.req_t ?? 0) - (summary?.req_f ?? 0));

    await db.sequelize.transaction(async (transaction: unknown) => {
      const txOpts = { transaction };
      const existingRaw = await projModel.findOne({
        where: { work_item_id: payload.workItemId },
        lock: true,
        ...txOpts,
      });
      const existing = existingRaw ? toPlain(existingRaw) : null;
      // P1-3 Protection: NEVER overwrite or wipe workflow nodes of a native IPD project via Meegle workflow_patch
      if (
        (existing && (existing.source === 'native' || existing.data_source === 'native')) ||
        String(payload.workItemId).startsWith('NAT-')
      ) {
        throw new RdServiceError(
          'NATIVE_PROJECT_PROTECTED',
          409,
          `项目 ${payload.workItemId} 为原生 IPD 项目，禁止被飞书 workflow_patch 覆盖或重置节点`,
          { workItemId: payload.workItemId },
        );
      }
      if (!existing && policy?.nativeOnly) {
        throw new RdServiceError('NATIVE_ONLY', 409, '新项目须在研发工作台创建');
      }
      const existingJson = (existing?.raw_json ?? {}) as Record<string, any>;

      const nextProject: RdProject = payload.projectPatch ?? {
        ...(existingJson.project ?? {
          id: payload.workItemId,
          n: existing?.name ?? payload.workItemId,
          tpl: existing?.template_name ?? '产品开发流程',
          st: existing?.stage ?? '开发',
          fin: existing?.status === 'done' ? 1 : 0,
          ln: existing?.line_name ?? '光测产品线',
          lv: existing?.is_key_project ? '公司级' : '产品线级',
          rt: 0,
          up: payload.fetchedAt.slice(0, 10),
          tst: existing?.is_test ? 1 : 0,
          rel: existing?.planned_release_date ?? null,
          od: existing?.overdue_days ?? 0,
        }),
        hasWf: 1,
        ws: summary,
      };
      const nextRoadmap = payload.roadmapPatch ?? existingJson.roadmap ?? null;
      const mapped = mapProjectOwner(nextProject, nextRoadmap,
        payload.projectPatch?.lpdtRoleCode, payload.roadmapPatch?.owner);

      const projectRow = {
        work_item_id: payload.workItemId,
        ...mapped.columns,
        name: nextProject.n,
        line_name: nextProject.ln,
        template_name: nextProject.tpl,
        stage: nextProject.st,
        status: nextProject.fin === 1 ? 'done' : 'open',
        is_key_project: nextProject.lv === '公司级',
        is_test: nextProject.tst === 1,
        planned_release_date: nextProject.rel ?? nextRoadmap?.rel ?? null,
        pvt_date: nextRoadmap?.pvt ?? existing?.pvt_date ?? null,
        overdue_days: nextProject.od ?? 0,
        missing_deliverables_count: missingDeliverables,
        feishu_url: buildFeishuProjectUrl(payload.workItemId),
        data_source: 'live',
        raw_json: {
          project: mapped.project,
          roadmap: mapped.roadmap,
          workflowMeta: {
            stages: payload.workflow.stages,
            hidden_dummy: payload.workflow.hidden_dummy ?? 0,
          },
          snapshotToday: deriveTodayIso(nowMs),
        },
        synced_at: syncedAt,
      };

      if (existing) {
        const observed = projectObservation(payload.projectPatch, payload.roadmapPatch);
        const mergedProjectRow = mergeSyncedProject(existing, projectRow, observed, !!await activeRoute(db, transaction));
        await projModel.update(mergedProjectRow, {
          where: { work_item_id: payload.workItemId },
          ...txOpts,
        });
      } else {
        await projModel.create({ ...projectRow, source: 'meegle', lock_version: 1 }, txOpts);
      }

      await nodeModel.destroy({
        where: { project_work_item_id: payload.workItemId },
        ...txOpts,
      });

      const nodeRows = payload.workflow.nodes.map((node) => ({
        project_work_item_id: payload.workItemId,
        node_key: node.k,
        stage_key: node.st,
        stage_label: node.st,
        lane_key: node.bd,
        node_type: node.g === 1 ? 'gate' : 'activity',
        name: node.n,
        code: node.t || '',
        status: node.s,
        owner_role: node.rl,
        owner_name: (node.ow ?? []).join('、'),
        delay_days: node.dl ?? 0,
        progress_done: node.rf ?? 0,
        progress_total: node.rc ?? 0,
        raw_json: node,
      }));
      if (nodeRows.length > 0) {
        await nodeModel.bulkCreate(nodeRows, txOpts);
      }
    });

    return {
      ok: true,
      mode: 'workflow_patch',
      fetchedAt: payload.fetchedAt,
      projectsCount: 1,
      workflowNodesCount: payload.workflow.nodes.length,
    };
  }

  // Full snapshot upsert (atomic transaction)
  const syncedAt = new Date(payload.fetchedAt || nowMs);
  const today = payload.today || deriveTodayIso(nowMs);
  const roadmapById = new Map(payload.roadmap.map((r) => [r.id, r]));
  let totalNodes = 0;
  let archivedCount = 0;

  await db.sequelize.transaction(async (transaction: unknown) => {
    const txOpts = { transaction };
    const writeback = !!await activeRoute(db, transaction);
    const existingRowsRaw = await projModel.findAll({ ...txOpts, lock: true, order: [['work_item_id', 'ASC']] });
    const existingById = new Map<string, Record<string, any>>();
    for (const r of existingRowsRaw) {
      const plain = toPlain(r);
      existingById.set(String(plain.work_item_id), plain);
    }

    const incomingIds = new Set<string>();
    const toProcess: Array<{ id: string; project: RdProject | null; roadmap: RoadmapItem | null }> = [];
    for (const p of payload.projects) {
      incomingIds.add(p.id);
      toProcess.push({ id: p.id, project: p, roadmap: roadmapById.get(p.id) ?? null });
    }
    for (const rm of payload.roadmap) {
      if (incomingIds.has(rm.id)) continue;
      incomingIds.add(rm.id);
      toProcess.push({ id: rm.id, project: null, roadmap: rm });
    }

    if (policy?.nativeOnly && [...incomingIds, ...Object.keys(payload.workflows)].some(id => !existingById.has(id))) {
      throw new RdServiceError('NATIVE_ONLY', 409, '同步包含新外部项目，请仅同步存量项目');
    }

    // Remove stale seed/Meegle records not in full snapshot (NEVER delete native IPD projects
    // or projects referenced by frozen baselines / business cases / PLR / roadmap deps / AI runs / pilot / DFMEA!)
    for (const [oldId, oldRow] of existingById.entries()) {
      if (oldRow?.source === 'native' || oldRow?.data_source === 'native') continue;
      if (!incomingIds.has(oldId)) {
        const hasLocalEdits = parseLocalEditedFields(oldRow?.local_edited_fields).size > 0;
        const refCheck = hasLocalEdits
          ? { referenced: true, table: 'local_edited_fields' }
          : await findProjectDownstreamReference(db, oldId, oldRow, txOpts);
        if (refCheck.referenced) {
          await projModel.update(
            { status: 'archived', synced_at: syncedAt },
            { where: { work_item_id: oldId }, ...txOpts },
          );
          archivedCount += 1;
        } else {
          await projModel.destroy({ where: { work_item_id: oldId }, ...txOpts });
          await nodeModel.destroy({ where: { project_work_item_id: oldId }, ...txOpts });
        }
      }
    }

    for (const item of toProcess) {
      const existingRow = existingById.get(item.id);
      if (existingRow?.source === 'native' || existingRow?.data_source === 'native') {
        continue;
      }
      const p = item.project;
      const rm = item.roadmap;
      const mapped = mapProjectOwner(p, rm, p?.lpdtRoleCode, rm?.owner);
      const wf = payload.workflows[item.id] ?? null;
      const ws = wf ? computeWorkflowSummary(wf) : (p?.ws ?? null);
      const missingDeliverables = ws ? Math.max(0, ws.req_t - ws.req_f) : 0;

      const row = {
        work_item_id: item.id,
        name: p?.n ?? rm?.n ?? item.id,
        ...mapped.columns,
        line_name: p?.ln ?? rm?.ln ?? '',
        template_name: p?.tpl ?? '产品开发流程',
        stage: p?.st ?? rm?.st ?? '开发',
        status: p?.fin === 1 ? 'done' : 'open',
        is_key_project: (p?.lv ?? rm?.lv) === '公司级',
        is_test: p?.tst === 1,
        planned_release_date: p?.rel ?? rm?.rel ?? null,
        pvt_date: rm?.pvt ?? null,
        overdue_days: p?.od ?? rm?.od ?? 0,
        missing_deliverables_count: missingDeliverables,
        feishu_url: buildFeishuProjectUrl(item.id),
        data_source: 'live',
        source: 'meegle',
        raw_json: {
          project: mapped.project,
          roadmap: mapped.roadmap,
          workflowMeta: wf
            ? { stages: wf.stages, hidden_dummy: wf.hidden_dummy ?? 0 }
            : null,
          snapshotToday: today,
        },
        synced_at: syncedAt,
      };

      if (existingRow) {
        const mergedRow = mergeSyncedProject(existingRow, row, projectObservation(p, rm), writeback);
        await projModel.update(mergedRow, { where: { work_item_id: item.id }, ...txOpts });
      } else {
        await projModel.create({ ...row, lock_version: 1 }, txOpts);
      }
    }

    // Replace workflow nodes cleanly for synced Meegle projects only (NEVER wipe native IPD nodes!)
    for (const projId of Object.keys(payload.workflows)) {
      const existingRow = existingById.get(projId);
      if (existingRow?.source === 'native' || existingRow?.data_source === 'native') continue;
      await nodeModel.destroy({ where: { project_work_item_id: projId }, ...txOpts });
    }
    const allNodeRows: Array<Record<string, unknown>> = [];
    for (const [projId, wf] of Object.entries(payload.workflows)) {
      const existingRow = existingById.get(projId);
      if (existingRow?.source === 'native' || existingRow?.data_source === 'native') continue;
      for (const node of wf.nodes) {
        allNodeRows.push({
          project_work_item_id: projId,
          node_key: node.k,
          stage_key: node.st,
          stage_label: node.st,
          lane_key: node.bd,
          node_type: node.g === 1 ? 'gate' : 'activity',
          name: node.n,
          code: node.t || '',
          status: node.s,
          source: 'meegle',
          owner_role: node.rl,
          owner_name: (node.ow ?? []).join('、'),
          delay_days: node.dl ?? 0,
          progress_done: node.rf ?? 0,
          progress_total: node.rc ?? 0,
          raw_json: node,
        });
      }
    }
    if (allNodeRows.length > 0) {
      await nodeModel.bulkCreate(allNodeRows, txOpts);
    }
    totalNodes = allNodeRows.length;
  });

  return {
    ok: true,
    mode: 'full',
    fetchedAt: payload.fetchedAt,
    projectsCount: payload.projects.length,
    workflowNodesCount: totalNodes,
    archivedCount,
  };
}

// ==================== Single-Project Refresh Queue ====================

export async function enqueueProjectRefresh(
  db: Database,
  workItemId: string,
  requestedBy: string,
  nowMs = Date.now(),
): Promise<RefreshRequestRecord> {
  const cleanId = workItemId.trim();
  if (!cleanId) {
    throw new RdServiceError('INVALID_WORK_ITEM_ID', 400, '缺少有效的项目工作项 ID');
  }

  // P1-3 Protection: Reject Meegle refresh queue requests targeting native IPD projects
  const projCol = db.getCollection('rd_projects');
  if (cleanId.startsWith('NAT-')) {
    throw new RdServiceError(
      'NATIVE_PROJECT_PROTECTED',
      409,
      `项目 ${cleanId} 为原生 IPD 项目，无需加入飞书刷新队列`,
      { workItemId: cleanId },
    );
  }
  if (projCol) {
    const existingProjRaw = await projCol.model.findOne({ where: { work_item_id: cleanId } });
    const existingProj = existingProjRaw ? toPlain(existingProjRaw) : null;
    if (existingProj && (existingProj.source === 'native' || existingProj.data_source === 'native')) {
      throw new RdServiceError(
        'NATIVE_PROJECT_PROTECTED',
        409,
        `项目 ${cleanId} 为原生 IPD 项目，无需加入飞书刷新队列`,
        { workItemId: cleanId },
      );
    }
  }

  const refreshModel = db.getCollection('rd_refresh_requests')!.model;
  const recentRows = await refreshModel.findAll({
    where: { work_item_id: cleanId },
    order: [['requested_at', 'DESC']],
    limit: 5,
  });

  const cutoffMs = nowMs - REFRESH_DEBOUNCE_SECONDS * 1000;
  for (const r of recentRows) {
    const plain = toPlain(r);
    const reqTs = Date.parse(toIso(plain.requested_at));
    if (!Number.isNaN(reqTs) && reqTs >= cutoffMs) {
      return { ...mapRefreshRow(plain), debounced: true };
    }
  }

  const requestId = `ref_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const created = await refreshModel.create({
    request_id: requestId,
    work_item_id: cleanId,
    status: 'pending',
    requested_by: requestedBy,
    requested_at: new Date(nowMs),
    completed_at: null,
    error_message: null,
  });

  return { ...mapRefreshRow(toPlain(created)), debounced: false };
}

export async function getLatestProjectRefreshStatus(
  db: Database,
  workItemId: string,
): Promise<RefreshRequestRecord | null> {
  const cleanId = workItemId.trim();
  if (!cleanId) return null;
  const refreshModel = db.getCollection('rd_refresh_requests')!.model;
  const rows = await refreshModel.findAll({
    where: { work_item_id: cleanId },
    order: [['requested_at', 'DESC']],
    limit: 1,
  });
  return rows[0] ? mapRefreshRow(toPlain(rows[0])) : null;
}

export async function claimPendingRefreshJobs(
  db: Database,
  limit = 10,
  claim = true,
): Promise<RefreshRequestRecord[]> {
  const safeLimit = Math.max(1, Math.min(50, limit));
  const refreshModel = db.getCollection('rd_refresh_requests')!.model;

  return db.sequelize.transaction(async (transaction: any) => {
    const lockOpt = claim && transaction?.LOCK?.UPDATE ? { lock: transaction.LOCK.UPDATE } : {};
    const pendingRows = await refreshModel.findAll({
      where: { status: 'pending' },
      order: [['requested_at', 'ASC']],
      limit: safeLimit,
      transaction,
      ...lockOpt,
    });

    const claimed: RefreshRequestRecord[] = [];
    for (const r of pendingRows) {
      const plain = toPlain(r);
      if (claim) {
        await refreshModel.update(
          { status: 'running' },
          { where: { request_id: plain.request_id }, transaction },
        );
        plain.status = 'running';
      }
      claimed.push(mapRefreshRow(plain));
    }
    return claimed;
  });
}

export async function completeRefreshJob(
  db: Database,
  requestId: string,
  body: unknown,
  nowMs = Date.now(),
  policy?: Pick<SunsetState['flags'], 'legacySync' | 'nativeOnly'>,
): Promise<RefreshRequestRecord | null> {
  const piiViolations = scanMeegleSyncPii(body);
  if (piiViolations.length > 0) {
    throw new RdServiceError(
      'PII_DETECTED',
      422,
      '刷新回传载荷包含禁止的敏感 PII 字段或格式',
      { violations: piiViolations.slice(0, 10) },
    );
  }

  const parsed = RefreshCompleteBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new RdServiceError('INVALID_REFRESH_COMPLETE_BODY', 400, '刷新回传参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const input = parsed.data;
  const refreshModel = db.getCollection('rd_refresh_requests')!.model;

  const existingRaw = await refreshModel.findOne({ where: { request_id: requestId.trim() } });
  if (!existingRaw) return null;
  const existing = toPlain(existingRaw);

  if (existing.status !== 'running' && existing.status !== 'pending') {
    throw new RdServiceError(
      'INVALID_REFRESH_STATE',
      409,
      `刷新任务 ${existing.request_id} 当前状态为「${existing.status}」，仅 running/pending 状态允许回传完成`,
    );
  }

  const completedAt = new Date(nowMs);

  // Apply workflow_patch BEFORE marking the refresh job as 'done' so failed patches never leave a false 'done' status
  if (input.status === 'done' && input.workflow) {
    await syncMeegleToDb(
      db,
      {
        mode: 'workflow_patch',
        fetchedAt: input.fetchedAt ?? completedAt.toISOString(),
        workItemId: String(existing.work_item_id),
        workflow: input.workflow,
        ...(input.projectPatch ? { projectPatch: input.projectPatch } : {}),
        ...(input.roadmapPatch ? { roadmapPatch: input.roadmapPatch } : {}),
      },
      nowMs, policy,
    );
  }

  await refreshModel.update(
    {
      status: input.status,
      completed_at: completedAt,
      error_message: input.errorMessage ?? null,
    },
    { where: { request_id: existing.request_id } },
  );

  return mapRefreshRow({
    ...existing,
    status: input.status,
    completed_at: completedAt,
    error_message: input.errorMessage ?? null,
  });
}

// ==================== Zero-PII Hub Summary ====================

export function buildZeroPiiHubSummary(
  snapshot: RdSnapshotPayload,
  appBaseUrl: string,
  plm?: PlmHubSummaryCounters,
): HubRdSummary {
  const realProjects = snapshot.projects.filter((p) => p.tst === 0);
  const formalPdpOpen = realProjects.filter(
    (p) =>
      p.fin === 0 &&
      (p.tpl === '产品开发流程' ||
        p.tpl.includes('产品开发') ||
        p.tpl.toUpperCase().includes('PDP')),
  );

  const stageCounts = new Map<string, number>();
  for (const st of CANONICAL_PDP_STAGES) {
    stageCounts.set(st, 0);
  }
  for (const p of formalPdpOpen) {
    stageCounts.set(p.st, (stageCounts.get(p.st) ?? 0) + 1);
  }

  const stageDistribution = Array.from(stageCounts.entries()).map(([stage, count]) => ({
    stage,
    count,
  }));

  const overdueMilestoneCount = snapshot.roadmap.filter((r) => r.od > 0).length;
  const missingDeliverableProjects = realProjects.filter(
    (p) => p.ws !== null && p.ws.req_t > p.ws.req_f,
  ).length;

  const summary: HubRdSummary = {
    asOf: snapshot.fetchedAt,
    totalProjects: realProjects.length,
    formalPdpInProgress: formalPdpOpen.length,
    stageDistribution,
    overdueMilestoneCount,
    missingDeliverableProjects,
    linkUrl: appBaseUrl,
    ...(plm ? { plm } : {}),
  };

  const violations = scanZeroPiiStrict(summary);
  if (violations.length > 0) {
    throw new RdServiceError(
      'HUB_SUMMARY_PII_VIOLATION',
      500,
      `经营汇总零 PII 校验失败: ${violations[0]?.path}`,
    );
  }

  return summary;
}

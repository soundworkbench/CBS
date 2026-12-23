import { attachmentId, upload } from '../../../../../workbench-shell/src/shared/attachments';
import {
  filesByDeliverable,
  removeFile,
  syncMarkdownAttachment,
  type DeliverableAttachment,
} from '../../ipd/deliverable-attachments';
import { scanZeroPiiStrict } from '../../pii-guard';
import { redactFreeTextPii } from '../../ai-prereview/errors';
import { assertReviewEditable, assertUpstreamReviews } from '../../ipd/formal-review-state';
import { verificationFields } from '../../../shared/ipd/deliverableProgress';
import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { deliverableStatuses, skillKinds } from '../../ipd/agent-collections';
import { agentEvents, appendAgentEvent } from '../../ipd/agent-events';
import { buildLockTxOpts, isUniqueConstraintError, requireCollection, toPlainRow } from '../../ipd/ipd-error';
import { DRAFT_REF_PREFIX, mapDeliverableRow, normalizeIpdNodeStatus } from '../../ipd/ipd-mappers';
import { projectTemplateKey, resolveNodeDeliverables } from '../../ipd/node-deliverables';
import { criterionPrompt, indexTemplateCriteria } from '../../ipd/node-criteria';
import { loadIpdTemplate } from '../../ipd/pmo-prereview-seed';
import { reviewSeverity, syncReviewFindingToAiPrereview } from '../../ai-prereview/review-finding-sync';
import {
  AI_PREREVIEW_STAGE_LABELS,
  isReviewNodeKey,
  reviewNodeFor,
  type AiPrereviewStageCode,
} from '../../../shared/ai-prereview/types';
import type { IpdActor } from '../../../shared/ipd';
import { togglePreReviewItem } from '../../ipd/checklist-service';
import { normalizeIpdDomainRoles } from '../../ipd/feishu-card-service';
import { WRITE_INVALIDATION_NAMESPACES } from '../../read-cache';
import {
  IPD_AGENT_ROLE,
  MCP_ADMIN_GOVERNANCE_ROLES,
  MCP_WRITE_ALLOWED_ROLES,
  McpServiceError,
  type McpAuthenticatedContext,
} from '../types';
import { id, readTool, text, writeTool } from './domain-tool';

const documents = 'rd_node_deliverables';
const contexts = 'rd_ipd_project_contexts';
const skills = 'rd_ipd_node_skills';

export function normalizeNodeKey(raw: string) {
  return /^\d+(?:\.\d+)+$/.test(raw) ? 'node_' + raw.replaceAll('.', '_') : raw;
}

const nodeKey = text.transform(normalizeNodeKey).pipe(text);
const nodeSchema = z.strictObject({ project_id: text, node_key: nodeKey });
const skillKey = { flow_template_code: text, node_key: nodeKey, skill_kind: z.enum(skillKinds) };
const markdown = z.string().max(200_000);
const version = z.int().min(0).max(2147483646).optional();
const json = z.json().optional();
const deliverableId = z.union([id, z.string().trim().regex(/^[1-9]\d{0,18}$/)
  .refine(value => value.length < 19 || value <= '9223372036854775807')])
  .transform(value => Number.isSafeInteger(Number(value)) ? Number(value) : value);
const documentInput = z.strictObject({
  ...nodeSchema.shape, deliverable_name: text.optional(),
  deliverable_id: deliverableId.optional(),
  content_markdown: markdown.optional(), artifact_url: z.url({ protocol: /^https?$/ }).max(2048).optional(),
  status: z.enum(deliverableStatuses).optional(), ai_draft_meta: json, lock_version: version,
}).refine(value => !!value.deliverable_name !== !!value.deliverable_id);

type Row = Record<string, unknown>;
type NodeKey = z.infer<typeof nodeSchema>;

function nodeWhere(project_id: string, node_key?: string) {
  return { project_work_item_id: project_id, ...(node_key && { node_key }) };
}

export async function projectRow(db: Database, project_id: string, transaction?: unknown) {
  const project = toPlainRow(await requireCollection(db, 'rd_projects').model.findOne({
    where: { work_item_id: project_id }, ...buildLockTxOpts(transaction),
  }));
  if (!project.work_item_id || project.deleted_at) throw new McpServiceError('PROJECT_NOT_FOUND', 404, '项目不存在');
  if (transaction && project.status === 'archived') throw new McpServiceError('PROJECT_ARCHIVED', 409, '项目已归档');
  return project;
}

async function nodeRows(db: Database, project_id: string, node_key?: string, transaction?: unknown) {
  const rows = await requireCollection(db, 'rd_workflow_nodes').model.findAll({
    where: nodeWhere(project_id, node_key), order: [['id', 'ASC']], ...buildLockTxOpts(transaction),
  });
  const active = rows.map(toPlainRow).filter(row => !row.archived && !row.deleted_at && !row.is_tailored_out);
  if (node_key && !active.length) throw new McpServiceError('NODE_NOT_FOUND', 404, '项目中未找到有效节点');
  return active;
}

async function list(db: Database, table: string, where: Row, order = 'id') {
  const rows = await requireCollection(db, table).model.findAll({ where, order: [[order, 'ASC']] });
  return rows.map(toPlainRow);
}

// Only active files resolved by the server can produce a shell download path.
export class DeliverableDownload {
  readonly download_path: string;
  constructor(readonly id: string, readonly filename: string) {
    this.download_path = '/api/workbenchShell:attachmentsGet?id=' + encodeURIComponent(id);
  }
}

function documentView(row: Row, files: DeliverableAttachment[] = []) {
  const attachments = files.flatMap(({ id, filename }) =>
    attachmentId.safeParse({ id }).success && upload.shape.filename.safeParse(filename).success
      ? [new DeliverableDownload(id, filename)] : []);
  const url = typeof row.artifact_url === 'string' && /^https?:\/\/\S+$/i.test(row.artifact_url)
    ? row.artifact_url : null;
  return {
    deliverable_id: row.id, project_id: row.project_work_item_id, node_key: row.node_key,
    deliverable_name: row.deliverable_name, status: row.status, lock_version: row.lock_version,
    content_markdown: row.content_markdown, artifact_url: url, attachments, ai_draft_meta: row.ai_draft_meta,
    is_required: row.is_required, last_verified_status: row.last_verified_status,
  };
}

async function listDocuments(db: Database, project: Row, nodes: Row[], project_id: string, node_key?: string) {
  const rows = await list(db, documents, nodeWhere(project_id, node_key));
  const files = await filesByDeliverable(db, rows);
  const byNode = new Map<unknown, Row[]>();
  for (const row of rows) {
    const group = byNode.get(row.node_key) ?? [];
    group.push(row);
    byNode.set(row.node_key, group);
  }
  const template = projectTemplateKey(project);
  return nodes.flatMap(node => {
    const saved = byNode.get(node.node_key) ?? [];
    const { deliverables } = resolveNodeDeliverables(template, node, saved.map(mapDeliverableRow));
    const items = saved.map(row => documentView(row, files.get(String(row.id))));
    for (const item of deliverables) {
      if (item.id == null) items.push(documentView({
        project_work_item_id: project_id, node_key: node.node_key, deliverable_name: item.deliverableName,
        status: 'pending', lock_version: 0, is_required: item.isRequired, last_verified_status: item.lastVerifiedStatus,
      }));
    }
    return items;
  });
}

function conflict(): never {
  throw new McpServiceError('VERSION_CONFLICT', 409, '记录版本不符，请重新读取后再提交');
}

// Only context slots may use the locked row's version when the caller omits it.
async function save(db: Database, table: string, key: Row, patch: Row, expected: number | undefined,
  transaction: unknown, onCreate: Row = {}): Promise<Row> {
  const model = requireCollection(db, table).model;
  const column = table === documents ? 'lock_version' : 'version';
  const matches = await model.findAll({ where: key, limit: 2, ...buildLockTxOpts(transaction) });
  if (matches.length > 1) throw new McpServiceError('AMBIGUOUS_NAME', 409, '同名交付件请按编号修改');
  if (!matches.length) {
    if (key.id != null) throw new McpServiceError('DELIVERABLE_NOT_FOUND', 404, '节点下不存在该交付件');
    if (expected) conflict();
    try {
      return toPlainRow(await model.create({ ...key, ...onCreate, ...patch, [column]: 1 }, { transaction }));
    } catch (error) {
      if (isUniqueConstraintError(error)) conflict();
      throw error;
    }
  }
  const current = toPlainRow(matches[0]);
  const revision = Number(current[column]);
  if (!Number.isInteger(revision) || revision < 1 || revision >= 2147483647) conflict();
  if (expected === undefined ? table !== contexts : expected !== revision) conflict();
  const values = { ...patch, [column]: revision + 1 };
  const [updated] = await model.update(values, {
    where: { ...key, id: current.id, [column]: revision }, transaction,
  });
  if (updated !== 1) conflict();
  return { ...current, ...values };
}

function result(data: Row) {
  return { targetId: String(data.id), data };
}

async function reviewCriteria(db: Database, projectId: string, nodeKey: string, templateKey?: string) {
  const rows = await list(db, 'rd_prereview_checklists', nodeWhere(projectId, nodeKey), 'sort_order');
  if (rows.length || !templateKey) {
    return rows.map(({ id, item_key, title, stage, is_veto, check_mode, auto_rule, criteria_prompt, related_docs_json,
      is_checked, verdict, checked_at,
      cross_stage_ref, sort_order }) => ({
      criterion_id: id ?? item_key, criterion_type: is_veto ? 'veto' : 'review',
      is_checked: Boolean(is_checked), verdict: verdict ?? 'pending', checked_at: checked_at ?? null,
      item_key, title, stage: nodeKey === 'node_1_13' ? '立项' : stage, is_veto, check_mode, auto_rule,
      criteria_prompt: criterionPrompt(nodeKey, item_key, sort_order, criteria_prompt), related_docs_json, cross_stage_ref, sort_order,
    }));
  }
  const template = await loadIpdTemplate(db, templateKey);
  const node = template?.nodes.find(item => item.nodeKey === nodeKey);
  if (!template || !node) return [];
  return indexTemplateCriteria(template.criteria)(node).map(item => ({
    criterion_id: item.itemKey, criterion_type: item.isVeto ? 'veto' : 'review',
    is_checked: false, verdict: 'pending', checked_at: null,
    item_key: item.itemKey, title: item.title, stage: item.stage, is_veto: item.isVeto, check_mode: item.checkMode,
    auto_rule: item.autoRule, criteria_prompt: item.criteriaPrompt, related_docs_json: item.relatedDocs,
    cross_stage_ref: item.crossStageRef, sort_order: item.sortOrder,
  }));
}

function summaryText(raw: unknown) {
  if (typeof raw !== 'string') return '';
  const value = redactFreeTextPii(raw);
  return scanZeroPiiStrict(value).length ? '[已脱敏]' : value;
}

async function summaries(db: Database, project_id: string, table: 'rd_ipd_risks' | 'rd_ipd_requirements') {
  const risk = table === 'rd_ipd_risks';
  const fields = risk ? ['risk_code', 'risk_level', 'verification_node', 'deleted_at'] : ['req_code', 'req_layer', 'priority'];
  const rows = await requireCollection(db, table).model.findAll({
    where: { project_id }, attributes: ['id', 'project_id', 'title', 'status', ...fields], order: [['id', 'ASC']],
  });
  return rows.map(toPlainRow).filter(row => row.project_id === project_id && !row.deleted_at).map(row => ({
    id: row.id, title: summaryText(row.title), status: summaryText(row.status),
    ...(risk ? {
      risk_code: summaryText(row.risk_code), risk_level: summaryText(row.risk_level),
      verification_node: summaryText(row.verification_node),
    } : {
      req_code: summaryText(row.req_code), req_layer: summaryText(row.req_layer), priority: summaryText(row.priority),
    }),
  }));
}

async function taskPack(db: Database, { project_id, node_key }: NodeKey) {
  const project = await projectRow(db, project_id);
  const nodes = await nodeRows(db, project_id, node_key);
  const flow_template_code = projectTemplateKey(project);
  const [project_context, review_criteria, node_skills, deliverables, risks, requirements] = await Promise.all([
    list(db, contexts, { project_id }),
    reviewCriteria(db, project_id, node_key, flow_template_code),
    flow_template_code ? list(db, skills, { flow_template_code, node_key }) : [],
    listDocuments(db, project, nodes, project_id, node_key),
    summaries(db, project_id, 'rd_ipd_risks'),
    summaries(db, project_id, 'rd_ipd_requirements'),
  ]);
  const draft = node_skills.find(row => row.skill_kind === 'draft');
  return {
    project_summary: { project_id, name: project.name, stage: project.stage, status: project.status,
      line_name: project.line_name, flow_template_code },
    node_key, project_context, review_criteria, node_skills, deliverables, risks, requirements,
    skill_markdown: draft?.skill_markdown ?? null, template_markdown: draft?.template_markdown ?? null,
  };
}

const findingsTable = 'rd_ipd_review_findings';
const IPD_REVIEW_EVENT_ROLES = [
  IPD_AGENT_ROLE,
  'rd_line_owner',
  'rd_pmo',
  'rd_admin',
  'admin',
  'root',
] as const;
const cursor = z.union([z.int().nonnegative(), z.string().regex(/^(0|[1-9]\d{0,18})$/)
  .refine(value => value.length < 19 || value <= '9223372036854775807')]);

const STAGE_TO_NODE_KEY: Readonly<Record<string, string>> = {
  立项: 'node_1_13',
  概念: 'node_2_17',
  计划: 'node_3_22',
  开发: 'node_4_17',
  验证: 'node_5_24',
  发布: 'node_6_15',
};

function resolveStageToNodeKey(stage: string): string {
  const trimmed = stage.trim();
  const normalized = normalizeNodeKey(trimmed);
  if (isReviewNodeKey(normalized)) return normalized;
  const upper = trimmed.toUpperCase();
  if (Object.hasOwn(AI_PREREVIEW_STAGE_LABELS, upper)) {
    return reviewNodeFor(upper as AiPrereviewStageCode);
  }
  if (Object.hasOwn(STAGE_TO_NODE_KEY, trimmed)) {
    return STAGE_TO_NODE_KEY[trimmed];
  }
  throw new McpServiceError('INVALID_INPUT', 400, `不支持的评审阶段标识：${stage}`);
}

function resolveChecklistNodeKey(node_key?: string, stage?: string): string {
  if (node_key && stage) {
    const fromStage = resolveStageToNodeKey(stage);
    if (node_key !== fromStage) {
      throw new McpServiceError('INVALID_INPUT', 400, `node_key(${node_key}) 与 stage(${stage}) 指向不同节点`);
    }
    return node_key;
  }
  if (node_key) return node_key;
  if (stage) return resolveStageToNodeKey(stage);
  throw new McpServiceError('INVALID_INPUT', 400, '必须提供 node_key 或 stage');
}

function buildChecklistToggleActor(auth: McpAuthenticatedContext): IpdActor {
  const normalized = normalizeIpdDomainRoles(auth.roles);
  const preferred = [IPD_AGENT_ROLE, 'rd_pmo', 'rd_line_owner', 'rd_admin', 'admin', 'root'];
  const matched = preferred.find(role => auth.roles.includes(role)) ?? auth.roles[0] ?? IPD_AGENT_ROLE;
  const displayRole =
    matched === 'rd_pmo' ? 'PMO'
      : matched === 'rd_line_owner' ? '产线负责人'
        : matched;
  return {
    userId: auth.userId,
    role: displayRole,
    // Caller already passed IPD_REVIEW_EVENT_ROLES MCP RBAC gate; grant TR评审专家 capability for togglePreReviewItem.
    authorizedRoles: Array.from(new Set([...normalized, displayRole, 'TR评审专家'])),
  };
}

const checklistStatus = z.enum(['pending', 'pass', 'fail', 'conditional_pass']);
const checklistNote = z.string().trim().max(1000).nullable().optional();
const checklistItemInput = z.strictObject({
  item_key: text,
  status: checklistStatus,
  note: checklistNote,
});
const checklistToggleInput = z.strictObject({
  project_id: text,
  node_key: nodeKey.optional(),
  stage: text.optional(),
  item_key: text.optional(),
  status: checklistStatus.optional(),
  note: checklistNote,
  items: z.array(checklistItemInput).min(1).max(100).optional(),
  expected_lock_version: z.int().min(1).max(2147483646).optional(),
}).refine(value => Boolean(value.node_key || value.stage))
  .refine(value =>
    (value.items !== undefined && value.item_key === undefined && value.status === undefined && value.note === undefined) ||
    (value.items === undefined && value.item_key !== undefined && value.status !== undefined));

export const ipdReviewEventTools = [
  readTool({
    name: 'ipd_review_criteria_get', description: '查询节点评审要素、判定口径和人工核验状态。',
    targetEntity: 'rd_prereview_checklists',
  }, nodeSchema, async (db, { project_id, node_key }) => {
    const project = await projectRow(db, project_id);
    await nodeRows(db, project_id, node_key);
    const items = await reviewCriteria(db, project_id, node_key, projectTemplateKey(project));
    return { items, total: items.length };
  }),

  writeTool({
    name: 'ipd_prereview_checklist_toggle',
    description: '单条或批量勾选节点预评审常规要素与一票否决项，写入完整操作人与备注审计留痕，网页端人工可随时二次覆盖。',
    allowedRoles: IPD_REVIEW_EVENT_ROLES,
    targetEntity: 'rd_prereview_checklists',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdPreReviewToggle,
  }, checklistToggleInput, async (db, input, auth, transaction) => {
    const resolvedNodeKey = resolveChecklistNodeKey(input.node_key, input.stage);
    const entries = input.items ?? [{ item_key: input.item_key!, status: input.status!, note: input.note }];
    const actor = buildChecklistToggleActor(auth);
    let nextLockVersion = input.expected_lock_version;
    const results = [];
    for (const entry of entries) {
      const toggled = await togglePreReviewItem(
        db,
        {
          projectId: input.project_id,
          nodeKey: resolvedNodeKey,
          itemKey: entry.item_key,
          verdict: entry.status,
          ...(entry.note !== undefined ? { evidenceNote: entry.note } : {}),
          ...(nextLockVersion !== undefined ? { expectedLockVersion: nextLockVersion } : {}),
        },
        actor,
        { transaction, sourceChannel: 'mcp' },
      );
      nextLockVersion = toggled.nodeLockVersion;
      results.push(toggled);
    }
    const items = results.map(({ criterion }) => ({
      item_key: criterion.itemKey,
      title: criterion.title,
      is_veto: criterion.isVeto,
      status: criterion.verdict,
      verdict: criterion.verdict,
      is_checked: criterion.isChecked,
      note: criterion.evidenceNote,
      checked_by_user_id: criterion.checkedByUserId,
      checked_by_role: criterion.checkedByRole,
      checked_at: criterion.checkedAt,
    }));
    const single = items.length === 1 ? items[0] : undefined;
    return {
      targetId: single ? `${input.project_id}:${resolvedNodeKey}:${single.item_key}` : `${input.project_id}:${resolvedNodeKey}`,
      data: {
        project_id: input.project_id,
        node_key: resolvedNodeKey,
        node_lock_version: results.at(-1)!.nodeLockVersion,
        updated_count: items.length,
        items,
        ...(single ?? {}),
      },
    };
  }),

  writeTool({
    name: 'ipd_review_findings_submit', description: '按项目、节点和运行编号保存独立质询单，重放返回首次记录。',
    allowedRoles: IPD_REVIEW_EVENT_ROLES, targetEntity: findingsTable, invalidateNamespaces: ['ipd'],
  }, z.strictObject({
    ...nodeSchema.shape, run_id: text, verdict_suggestion: z.enum(['ready', 'conditional_pass', 'veto_blocked']),
    summary_markdown: markdown.trim().min(1), findings: z.array(z.record(z.string(), z.json())).max(500),
  }), async (db, { project_id, node_key, run_id, verdict_suggestion, summary_markdown, findings }, auth, transaction) => {
    // Serialize the first insert on the existing project/node, even when the run has no record yet.
    const project = await projectRow(db, project_id, transaction);
    await nodeRows(db, project_id, node_key, transaction);
    const model = requireCollection(db, findingsTable).model;
    const key = { project_id, node_key, run_id };
    const prior = await model.findOne({ where: key, transaction });
    const createdAt = new Date();
    const blocked = findings.some(item => reviewSeverity(item) === 'veto');
    const status = blocked ? 'returned_for_fix' : 'pending_ipmt_review';
    const stored = prior ?? await model.create({
      ...key, status, verdict_suggestion, summary_markdown, findings_json: findings,
      created_by: auth.userId, created_at: createdAt,
    }, { transaction });
    const row = toPlainRow(stored);
    if (!prior) {
      await syncReviewFindingToAiPrereview(db, transaction, {
        project,
        projectId: project_id,
        nodeKey: node_key,
        runId: run_id,
        verdictSuggestion: blocked ? 'veto_blocked' : verdict_suggestion,
        summaryMarkdown: summary_markdown,
        findings,
        findingRowId: row.id,
        actorUserId: auth.userId,
        actorRoles: auth.roles,
        createdAt,
      });
    }
    return result({ ...key, id: row.id, status: row.status, verdict_suggestion: row.verdict_suggestion,
      summary_markdown: row.summary_markdown, findings: row.findings_json, created_at: row.created_at });
  }),

  readTool({
    name: 'ipd_events_poll', description: '按递增游标读取可见的未确认事件，下一次传入 next_cursor。',
    allowedRoles: IPD_REVIEW_EVENT_ROLES, targetEntity: agentEvents,
  }, z.strictObject({
    since_cursor: cursor.default(0), project_id: text.optional(), event_types: z.array(text).min(1).max(50).optional(),
    node_key: nodeKey.optional(), limit: id.max(100).default(20),
  }), async (db, { since_cursor, project_id, node_key, event_types, limit }) => {
    if (project_id && node_key) await nodeRows(db, project_id, node_key);
    const rows = await requireCollection(db, agentEvents).model.findAll({
      where: { acked_at: null, id: { [Symbol.for('gt')]: since_cursor },
        ...(project_id && { project_id }), ...(node_key && { node_key }), ...(event_types && { event_type: event_types }) },
      order: [['id', 'ASC']], limit,
    });
    const items = rows.map(toPlainRow).map(({ id, project_id, node_key, event_type, payload_json, created_at }) =>
      ({ event_id: id, cursor: id, project_id, node_key, event_type, payload_json, created_at }));
    return { items, next_cursor: items.at(-1)?.cursor ?? since_cursor };
  }),

  writeTool({
    name: 'ipd_event_ack', description: '确认已消费事件，重复确认保留首次时间和摘要。',
    allowedRoles: IPD_REVIEW_EVENT_ROLES, targetEntity: agentEvents, invalidateNamespaces: ['ipd'],
  }, z.strictObject({
    event_id: cursor.refine(value => Number(value) > 0), ack_summary: z.string().trim().max(4000).optional(),
  }), async (db, { event_id, ack_summary }, _auth, transaction) => {
    const model = requireCollection(db, agentEvents).model;
    const row = toPlainRow(await model.findOne({ where: { id: event_id }, ...buildLockTxOpts(transaction) }));
    if (!row.id) throw new McpServiceError('EVENT_NOT_FOUND', 404, '事件不存在');
    const data = { event_id: row.id, acked_at: row.acked_at ?? new Date(),
      ack_summary: row.acked_at ? row.ack_summary : ack_summary ?? null };
    if (!row.acked_at) {
      const [count] = await model.update({ acked_at: data.acked_at, ack_summary: data.ack_summary }, {
        where: { id: row.id, acked_at: null }, transaction,
      });
      if (count !== 1) conflict();
    }
    return { data, targetId: String(row.id) };
  }),
];

export const ipdAgentTools = [
  readTool({
    name: 'ipd_deliverables_list', description: '列出项目或节点的已存交付件和待起草项。', targetEntity: documents,
  }, nodeSchema.partial({ node_key: true }), async (db, { project_id, node_key }) => {
    const project = await projectRow(db, project_id);
    const nodes = await nodeRows(db, project_id, node_key);
    const items = await listDocuments(db, project, nodes, project_id, node_key);
    return { items, total: items.length };
  }),

  writeTool({
    name: 'ipd_deliverable_upsert', description: '按名称新建，按名称或编号带 lock_version 更新交付件，提交时记录事件。',
    allowedRoles: [...MCP_WRITE_ALLOWED_ROLES, 'rd_line_owner', IPD_AGENT_ROLE],
    targetEntity: documents, invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdDeliverableBind,
  }, documentInput, async (db, input, auth, transaction) => {
    const { project_id, node_key, deliverable_id, deliverable_name, lock_version, ...patch } = input;
    const project = await projectRow(db, project_id, transaction);
    const [node] = await nodeRows(db, project_id, node_key, transaction);
    await assertReviewEditable(db, project_id, node_key, transaction);
    if (project.source !== 'native' || ['done', 'skipped'].includes(normalizeIpdNodeStatus(node.status))) {
      throw new McpServiceError('NODE_READONLY', 409, '仅可修改原生项目未完成节点的交付件');
    }
    if (patch.status === 'submitted' || patch.status === 'verified') {
      await assertUpstreamReviews(db, project_id, { nodeKey: node_key }, transaction);
    }
    const key = { ...nodeWhere(project_id, node_key), ...(deliverable_id ? { id: deliverable_id } : { deliverable_name }) };
    const changes = patch.status ? { ...patch, ...verificationFields(patch.status) } : patch;
    const row = await save(db, documents, key, changes, lock_version, transaction, {
      artifact_kind: 'document', artifact_ref_id: DRAFT_REF_PREFIX + deliverable_name,
      bound_by_user_id: auth.userId, bound_by_role: auth.roles[0], status: 'draft',
    });
    let mdSync: Awaited<ReturnType<typeof syncMarkdownAttachment>> = null;
    if (typeof patch.content_markdown === 'string' && patch.content_markdown.trim()) {
      const syntheticCtx = { state: {
        currentUser: { id: auth.userId },
        currentRole: auth.roles.length > 1 ? '__union__' : auth.roles[0],
        currentRoles: [...auth.roles],
      } };
      mdSync = await syncMarkdownAttachment(db, syntheticCtx, auth.userId, row, patch.content_markdown, transaction);
      if (mdSync) {
        try {
          const [changed] = await requireCollection(db, documents).model.update(
            { active_attachment_ids: mdSync.activeIds },
            { where: { id: row.id, lock_version: row.lock_version }, transaction },
          );
          if (changed !== 1) conflict();
          row.active_attachment_ids = mdSync.activeIds;
        } catch (err) {
          await mdSync.uploaded.rollback();
          throw err;
        }
      }
    }
    if (patch.status === 'submitted') {
      try {
        await appendAgentEvent(db, transaction, project_id, node_key, {
          event_type: 'deliverable_submitted',
          payload_json: { deliverable_id: row.id, deliverable_name: row.deliverable_name, lock_version: row.lock_version },
        });
      } catch (err) {
        await mdSync?.uploaded.rollback();
        throw err;
      }
    }
    const files = await filesByDeliverable(db, [row], transaction);
    const listForRow = files.get(String(row.id)) ?? [];
    if (mdSync && !listForRow.some(item => item.id === mdSync!.uploaded.file.id)) {
      listForRow.unshift(mdSync.uploaded.file);
    }
    const onRollback = mdSync ? () => mdSync!.uploaded.rollback() : undefined;
    const onCommit = mdSync && mdSync.retiredIds.length
      ? async () => {
          await Promise.allSettled(mdSync!.retiredIds.map(id =>
            removeFile(db, mdSync!.effectiveCtx, auth.userId, String(row.id), id)));
        }
      : undefined;
    return { data: documentView(row, listForRow), targetId: String(row.id), onCommit, onRollback };
  }),

  readTool({
    name: 'ipd_project_context_get', description: '读取项目全部定稿基线或指定槽位。', targetEntity: contexts,
  }, z.strictObject({ project_id: text, slot_key: text.optional() }), async (db, args) => {
    await projectRow(db, args.project_id);
    const items = await list(db, contexts, args);
    return { items, total: items.length };
  }),

  writeTool({
    name: 'ipd_project_context_upsert', description: '保存项目定稿基线，省略 version 时递增当前版本，传入时校验版本。',
    targetEntity: contexts, invalidateNamespaces: ['ipd', 'projects'],
  }, z.strictObject({
    project_id: text, slot_key: text, content_markdown: markdown.optional(), payload_json: json, version,
  }).refine(v => !!v.content_markdown?.trim() || v.payload_json != null),
  async (db, { project_id, slot_key, version, ...patch }, auth, transaction) => {
    await projectRow(db, project_id, transaction);
    await assertUpstreamReviews(db, project_id, { slotKey: slot_key }, transaction);
    return result(await save(db, contexts, { project_id, slot_key },
      { ...patch, updated_by: auth.userId, updated_at: new Date() }, version, transaction));
  }),

  readTool({
    name: 'ipd_node_skills_list', description: '按模板、节点和类型查询共用技能。', targetEntity: skills,
  }, z.strictObject(skillKey).partial(), async (db, args) => {
    const items = await list(db, skills, args);
    return { items, total: items.length };
  }),

  writeTool({
    name: 'ipd_node_skill_upsert', description: '维护节点起草或评审技能，更新时传入当前 version。',
    targetEntity: skills, invalidateNamespaces: ['ipd'],
    allowedRoles: [...MCP_ADMIN_GOVERNANCE_ROLES, 'rd_pmo', 'pmo', 'rd_line_owner'],
  }, z.strictObject({
    ...skillKey, skill_markdown: markdown.trim().min(1), template_markdown: markdown.optional(), rules_json: json, version,
  }), async (db, { flow_template_code, node_key, skill_kind, version, ...patch }, auth, transaction) => {
    return result(await save(db, skills, { flow_template_code, node_key, skill_kind },
      { ...patch, updated_by: auth.userId, updated_at: new Date() }, version, transaction));
  }),

  readTool({
    name: 'ipd_node_task_pack_get', description: '汇总项目基线、节点评审要素、起草及评审技能与交付件。',
    targetEntity: 'rd_workflow_nodes',
  }, nodeSchema, taskPack),
];

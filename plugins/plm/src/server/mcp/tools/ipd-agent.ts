import { plmConstraints } from '../../rbac-policy';
import { attachmentId, upload } from '../../../../../workbench-shell/src/shared/attachments';
import {
  attachmentDownloadPath, fileDetailsByDeliverable,
  filesByDeliverable,
  precheckMeta,
  readDeliverableFileForMcp,
  removeFile,
  syncMarkdownAttachment,
  type DeliverableAttachment,
} from '../../ipd/deliverable-attachments';
import { projectScope } from '../../project-scope';
import { appendMcpAuditLog } from '../key-service';
import { scanZeroPiiStrict } from '../../pii-guard';
import { parseSafeBigIntId, redactFreeTextPii, sanitizeAiPrereviewActorName } from '../../ai-prereview/errors';
import { reviewNodeCommentId } from '../../../shared/collab-ops/reviewNode';
import { commentStorageKey, listComments, normalizeAndDedupeMentions } from '../../collab-ops/comments-service';
import { notifyReviewComment, reviewCommentAuthor } from '../../collab-ops/review-comment-notices';
import { sanitizePlainText } from '../../plain-text';
import { assertReviewEditable, assertUpstreamReviews, latestRound } from '../../ipd/formal-review-state';
import { evaluateSingleAutoPlmRule } from '../../ipd/plm-link-verifier';
import type { IpdAutoCheckRule } from '../../../shared/ipd';
import { verificationFields } from '../../../shared/ipd/deliverableProgress';
import { currentReviewText } from '../../../shared/ipd/reviewRenames';
import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { deliverableStatuses, skillKinds } from '../../ipd/agent-collections';
import { agentEvents, appendAgentEvent } from '../../ipd/agent-events';
import { assertZeroPiiPayload, buildLockTxOpts, isUniqueConstraintError, requireCollection, toPlainRow } from '../../ipd/ipd-error';
import { DRAFT_REF_PREFIX, mapDeliverableRow, normalizeIpdNodeStatus } from '../../ipd/ipd-mappers';
import { projectTemplateKey, resolveNodeDeliverables } from '../../ipd/node-deliverables';
import { criterionPrompt, indexTemplateCriteria } from '../../ipd/node-criteria';
import { loadIpdTemplate } from '../../ipd/pmo-prereview-seed';
import { reviewSeverity, syncReviewFindingToAiPrereview } from '../../ai-prereview/review-finding-sync';
import { WRITE_INVALIDATION_NAMESPACES } from '../../read-cache';
import { runtimeSettings } from '../../admin-config/runtime';
import type { McpRolePolicy } from '../../../shared/adminConfig';
import { IPD_AGENT_ROLE, McpServiceError, type McpActionKind, type McpAuthenticatedContext } from '../types';
import { id, readTool, text, writeTool } from './domain-tool';
import { maxDeliverableBytes } from '../../../shared/ipd/deliverableFiles';
import { issueTransfer } from '../attachment-grants';
import { initNodeAttachment, uploadNodeAttachment } from './node-attachment-upload';

const documents = 'rd_node_deliverables';
const contexts = 'rd_ipd_project_contexts';
const skills = 'rd_ipd_node_skills';

const IPD_AGENT_MINIMAL_WRITE_TOOLS = new Set([
  'ipd_deliverable_upsert',
  'ipd_review_findings_submit',
  'ipd_event_ack',
  'ipd_prereview_checklist_toggle',
  'ipd_node_comment_create',
]);
const IPD_AGENT_MINIMAL_READ_TOOLS = new Set([
  'ipd_events_poll',
  'ipd_node_attachment_read',
  'ipd_node_comments_list',
]);
const GOVERNANCE_TOOL_NAMES = new Set(['ipd_node_skill_upsert', 'plm_standup_focus_save']);
const PREREVIEW_WRITE_TOOL_NAMES = new Set([
  'ipd_review_findings_submit',
  'ipd_prereview_checklist_toggle',
  'ipd_event_ack',
  'ipd_events_poll',
  'ipd_node_attachment_read',
  'ipd_node_comments_list',
  'ipd_node_comment_create',
]);

export type McpToolGroup = keyof McpRolePolicy['toolGroupRoles'];

export function mcpToolGroupFor(tool: { name: string; actionKind: McpActionKind }): McpToolGroup {
  if (GOVERNANCE_TOOL_NAMES.has(tool.name)) return 'governance_tools';
  if (PREREVIEW_WRITE_TOOL_NAMES.has(tool.name)) return 'prereview_write_tools';
  if (tool.actionKind === 'write') return 'draft_write_tools';
  return 'read_tools';
}

function isMissingConfigStorageError(error: unknown): boolean {
  const e = error as { original?: { code?: string }; parent?: { code?: string }; code?: string; message?: string } | null | undefined;
  if (!e || typeof e !== 'object') return false;
  const code = e.original?.code ?? e.parent?.code ?? e.code ?? '';
  return ['42P01', '42703'].includes(code)
    || /does not exist|no such (table|column)|not registered|unknown (table|collection)/i.test(e.message ?? '');
}

export async function loadRuntimeAiPrereviewPolicy(
  db: Database,
  transaction?: unknown,
): Promise<Awaited<ReturnType<typeof runtimeSettings>>['ipd_ai_prereview_policy']> {
  try {
    const settings = await runtimeSettings(db, transaction);
    return settings.ipd_ai_prereview_policy;
  } catch (error) {
    throw new McpServiceError(
      'MCP_POLICY_LOAD_FAILED',
      503,
      'AI 预审策略读取失败，已拒绝执行',
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }
}

export async function loadRuntimeMcpRolePolicy(
  db: Database,
  transaction?: unknown,
): Promise<{ policy: McpRolePolicy; configured: boolean }> {
  let settings: Awaited<ReturnType<typeof runtimeSettings>>;
  try {
    settings = await runtimeSettings(db, transaction);
  } catch (error) {
    throw new McpServiceError(
      'MCP_POLICY_LOAD_FAILED',
      503,
      'MCP 权限策略读取失败，已拒绝执行',
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }
  let configured = false;
  try {
    const col = db.getCollection?.('rd_admin_configs');
    if (col?.model?.findOne) {
      const row = await col.model.findOne({
        where: { module: 'mcp_role_policy' },
        attributes: ['module'],
        raw: true,
        transaction,
      });
      configured = Boolean(row);
    } else if (col?.model?.findAll) {
      const rows = await col.model.findAll({
        where: { module: 'mcp_role_policy' },
        attributes: ['module'],
        raw: true,
        transaction,
      });
      configured = Array.isArray(rows) && rows.length > 0;
    }
  } catch (error) {
    if (!isMissingConfigStorageError(error)) {
      throw new McpServiceError(
        'MCP_POLICY_LOAD_FAILED',
        503,
        'MCP 权限策略读取失败，已拒绝执行',
        { cause: error instanceof Error ? error.message : String(error) },
      );
    }
    configured = false;
  }
  return { policy: settings.mcp_role_policy, configured };
}

export function evaluateMcpRolePolicyAccess(
  tool: {
    name: string;
    actionKind: McpActionKind;
    accessTier: 'read' | 'financial_read' | 'write' | 'product_write';
    allowedRoles?: readonly string[];
  },
  auth: {
    roles?: readonly string[];
    canRead: boolean;
    canWrite: boolean;
    canWriteProduct: boolean;
    canViewFinancials: boolean;
  },
  policy: McpRolePolicy,
): { allowed: true } | { allowed: false; code: string; message: string } {
  const callerRoles = (auth.roles ?? []).map(r => String(r ?? '').trim()).filter(Boolean);
  const group = mcpToolGroupFor(tool);
  const isWriteOrGov = tool.actionKind === 'write'
    || group === 'draft_write_tools'
    || group === 'prereview_write_tools'
    || group === 'governance_tools';

  // Dedicated ipd_agent service key remains strictly bound to its minimal scope.
  if (callerRoles.includes(IPD_AGENT_ROLE)) {
    const inAgentScope = IPD_AGENT_MINIMAL_WRITE_TOOLS.has(tool.name)
      || IPD_AGENT_MINIMAL_READ_TOOLS.has(tool.name)
      || (tool.accessTier === 'read' && tool.name.startsWith('ipd_'));
    if (inAgentScope) return { allowed: true };
    if (callerRoles.every(r => r === IPD_AGENT_ROLE)) {
      return {
        allowed: false,
        code: 'FORBIDDEN_DOMAIN_ROLE',
        message: 'ipd_agent 服务密钥仅限专用最小权限域，无权调用该工具',
      };
    }
  }

  const rawAllowed = policy.toolGroupRoles[group] ?? [];
  const effectiveAllowed = isWriteOrGov
    ? rawAllowed.filter(r => !plmConstraints.neverWrite.has(r) && r !== IPD_AGENT_ROLE)
    : rawAllowed;
  const candidateRoles = isWriteOrGov
    ? callerRoles.filter(r => !plmConstraints.neverWrite.has(r) && r !== IPD_AGENT_ROLE)
    : callerRoles;

  if (!candidateRoles.some(r => effectiveAllowed.includes(r))) {
    return isWriteOrGov
      ? { allowed: false, code: 'FORBIDDEN_WRITE_ROLE', message: `当前角色无权调用写入或治理工具 ${tool.name}` }
      : { allowed: false, code: 'FORBIDDEN_READ_ROLE', message: `当前角色无权调用只读工具 ${tool.name}` };
  }

  if (tool.accessTier === 'financial_read' && !auth.canViewFinancials) {
    return {
      allowed: false,
      code: 'FORBIDDEN_FINANCIAL_ROLE',
      message: `工具 ${tool.name} 属于受控财务域，当前角色无财务视图权限`,
    };
  }
  if (tool.accessTier === 'product_write' && !auth.canWriteProduct) {
    return {
      allowed: false,
      code: 'FORBIDDEN_PRODUCT_WRITE_ROLE',
      message: `当前角色无权调用产品主档写入工具 ${tool.name}`,
    };
  }
  if (tool.actionKind === 'write' && !policy.allowPersonalKeyDirectWrite) {
    const passesOriginalBoundary = auth.canWrite
      || Boolean(tool.allowedRoles && candidateRoles.some(r => tool.allowedRoles!.includes(r)));
    if (!passesOriginalBoundary) {
      return {
        allowed: false,
        code: 'FORBIDDEN_WRITE_ROLE',
        message: `未开启个人密钥直提写开关，当前角色无权调用写入工具 ${tool.name}`,
      };
    }
  }

  return { allowed: true };
}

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
  constructor(readonly id: string, readonly filename: string, row: Row, large?: boolean) {
    this.download_path = attachmentDownloadPath(id, String(row.project_work_item_id), String(row.id), large);
  }
}

function documentView(row: Row, files: DeliverableAttachment[] = []) {
  const meta = precheckMeta(row);
  const attachments = files.flatMap(({ id, filename, large }) =>
    attachmentId.safeParse({ id }).success && upload.shape.filename.safeParse(filename).success
      ? [new DeliverableDownload(id, filename, row, large)] : []);
  const url = typeof row.artifact_url === 'string' && /^https?:\/\/\S+$/i.test(row.artifact_url)
    ? row.artifact_url : null;
  return {
    deliverable_id: row.id, project_id: row.project_work_item_id, node_key: row.node_key,
    deliverable_name: row.deliverable_name, status: row.status, lock_version: row.lock_version,
    content_markdown: row.content_markdown, artifact_url: url, attachments, ai_draft_meta: row.ai_draft_meta,
    is_required: row.is_required, last_verified_status: row.last_verified_status,
    ...(meta.quickPrecheck && { quick_precheck: meta.quickPrecheck }),
    ...(meta.verificationSource && { verification_source: meta.verificationSource }),
    ...(meta.uploadedAt && { uploaded_at: meta.uploadedAt }),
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
  const templateKey = projectTemplateKey(project);
  const loadedTemplate = templateKey ? await loadIpdTemplate(db, templateKey) : null;
  return nodes.flatMap(node => {
    const saved = byNode.get(node.node_key) ?? [];
    const { deliverables } = resolveNodeDeliverables(templateKey, node, saved.map(mapDeliverableRow), loadedTemplate);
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
const checklistsTable = 'rd_prereview_checklists';
const commentsTable = 'rd_comments';
const MCP_PREREVIEW_ROLE = 'mcp_prereview';
const AI_REVIEW_COMMENT_PREFIX = '[AI 评审意见]';
const UTF8_ATTACHMENT_EXT_RE = /\.(md|markdown|txt|json|csv|tsv|yml|yaml|log)$/i;
const UTF8_ATTACHMENT_MIME_SET = new Set([
  'text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values',
  'application/json', 'application/csv', 'application/x-yaml', 'text/yaml',
]);

function isUtf8Attachment(filename: string, mimeType: string): boolean {
  const cleanMime = mimeType.split(';')[0].trim().toLowerCase();
  return UTF8_ATTACHMENT_EXT_RE.test(filename) || UTF8_ATTACHMENT_MIME_SET.has(cleanMime);
}

function formatReviewCommentBody(rawBody: string): string {
  const trimmed = sanitizePlainText(rawBody);
  if (!trimmed || trimmed === AI_REVIEW_COMMENT_PREFIX) {
    throw new McpServiceError('INVALID_INPUT', 400, '评审意见正文不能为空');
  }
  const prefixed = trimmed.startsWith(AI_REVIEW_COMMENT_PREFIX)
    ? trimmed
    : `${AI_REVIEW_COMMENT_PREFIX} ${trimmed}`;
  if (prefixed.length > 2000) {
    throw new McpServiceError('COMMENT_TOO_LONG', 400, '评论内容含来源标记后超过 2000 字符上限');
  }
  return prefixed;
}

const inlineReadLimit = 3 * 1024 * 1024;
const attachmentReadInput = z.strictObject({
  ...nodeSchema.shape,
  attachment_id: text,
  deliverable_id: deliverableId.optional(),
});

export async function resolveNodeAttachment(
  db: Database, input: z.infer<typeof attachmentReadInput>, auth: McpAuthenticatedContext,
) {
  const { project_id, node_key, attachment_id, deliverable_id } = input;
  await projectScope(db)?.requireProject(project_id);
  await projectRow(db, project_id);
  await nodeRows(db, project_id, node_key);

  const delivWhere = {
    ...nodeWhere(project_id, node_key),
    ...(deliverable_id !== undefined ? { id: deliverable_id } : {}),
  };
  const delivRows = (await list(db, documents, delivWhere)).filter(row =>
    row.project_work_item_id === project_id
    && row.node_key === node_key
    && (deliverable_id === undefined || String(row.id) === String(deliverable_id)),
  );
  if (deliverable_id !== undefined && !delivRows.length) {
    throw new McpServiceError('DELIVERABLE_NOT_FOUND', 404, '节点下不存在该交付件');
  }
  if (!delivRows.length) {
    throw new McpServiceError('ATTACHMENT_NOT_FOUND', 404, '节点交付件下未找到指定附件');
  }

  const detailsByDeliv = await fileDetailsByDeliverable(db, delivRows);
  let matchedDeliverable: Row | undefined;
  let matchedFile: { id: string; filename: string; mimeType: string; sizeBytes: number; createdAt: string | null } | undefined;
  for (const deliv of delivRows) {
    const found = (detailsByDeliv.get(String(deliv.id)) ?? []).find(item => item.id === attachment_id);
    if (found) {
      matchedDeliverable = deliv;
      matchedFile = found;
      break;
    }
  }
  if (!matchedDeliverable || !matchedFile) {
    throw new McpServiceError('ATTACHMENT_NOT_FOUND', 404, '节点交付件下未找到指定附件');
  }
  if (matchedFile.sizeBytes > maxDeliverableBytes) {
    throw new McpServiceError('ATTACHMENT_TOO_LARGE', 413, '附件体积超过 MCP 只读上限（200 MB）');
  }

  if (matchedDeliverable.artifact_kind === 'vault_file_3d' || matchedDeliverable.auto_check_rule === 'vault_released') {
    throw new McpServiceError('ATTACHMENT_FORBIDDEN', 403, '受控图档不可通过节点附件读取');
  }
  const syntheticCtx = {
    state: {
      currentUser: { id: auth.userId },
      currentRole: auth.roles.length > 1 ? '__union__' : auth.roles[0],
      currentRoles: [...auth.roles],
    },
  };
  const file = await readDeliverableFileForMcp(
    db,
    syntheticCtx,
    auth.userId,
    String(matchedDeliverable.id),
    matchedFile.id,
  );
  const { record } = file;
  if (
    record.domain !== 'rd_deliverables'
    || record.entityType !== 'node_deliverable'
    || String(record.entityId) !== String(matchedDeliverable.id)
  ) {
    throw new McpServiceError('ATTACHMENT_FORBIDDEN', 403, '仅允许读取当前项目流程节点的交付件附件');
  }
  if (file.size > maxDeliverableBytes) {
    throw new McpServiceError('ATTACHMENT_TOO_LARGE', 413, '附件体积超过 MCP 只读上限（200 MB）');
  }

  if (file.size !== matchedFile.sizeBytes) {
    throw new McpServiceError('INVALID_ATTACHMENT', 409, '附件长度不符');
  }
  const filename = String(record.filename || matchedFile.filename || 'attachment');
  const mimeType = String(record.mimeType || matchedFile.mimeType || 'application/octet-stream');
  return { file, filename, mimeType, matchedFile, matchedDeliverable };
}

export class SignedNodeRead {
  constructor(readonly data: Record<string, unknown>, readonly download_url: string, readonly sha256: string) {}
}

const attachmentUploadInput = z.strictObject({
  project_id: text.max(120), node_key: nodeKey, deliverable_id: deliverableId,
  status: z.enum(['submitted', 'draft']).optional(),
  file_name: z.string().min(1).max(180), content_base64: z.string().min(1),
  mime_type: text.optional(), note: z.string().trim().max(500).optional(), lock_version: version,
});

const attachmentInitInput = attachmentUploadInput.pick({
  project_id: true, node_key: true, deliverable_id: true, file_name: true, mime_type: true,
}).extend({
  file_size: z.int().min(1).max(maxDeliverableBytes),
  status: z.enum(['submitted', 'draft']).default('submitted'),
});

const commentNode = { project_id: text.max(128), node_key: nodeKey };
const nodeCommentCreateInput = z.strictObject({
  ...commentNode,
  body: z.string().trim().min(1).max(2000),
  mention_roles: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
});
const cursor = z.union([z.int().nonnegative(), z.string().regex(/^(0|[1-9]\d{0,18})$/)
  .refine(value => value.length < 19 || value <= '9223372036854775807')]);

const checklistToggleItemSchema = z.strictObject({
  item_key: text,
  status: text,
  note: z.string().trim().max(2000).optional(),
  is_checked: z.boolean().optional(),
  // Accepted only so caller-supplied type claims are ignored and verified server-side.
  is_veto: z.boolean().optional(),
  criterion_type: text.optional(),
});

const checklistToggleInput = z.strictObject({
  ...nodeSchema.shape,
  run_id: text.optional(),
  item_key: text.optional(),
  status: text.optional(),
  note: z.string().trim().max(2000).optional(),
  is_checked: z.boolean().optional(),
  is_veto: z.boolean().optional(),
  criterion_type: text.optional(),
  items: z.array(checklistToggleItemSchema).min(1).max(200).optional(),
}).refine(value => {
  const hasBatch = value.items !== undefined;
  const hasSingle = value.item_key !== undefined || value.status !== undefined
    || value.note !== undefined || value.is_checked !== undefined
    || value.is_veto !== undefined || value.criterion_type !== undefined;
  if (hasBatch) return !hasSingle;
  return value.item_key !== undefined && value.status !== undefined;
});

function toTimestamp(raw: unknown): number {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? 0 : raw.getTime();
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function isItemPassedInFinding(finding: Row, row: Row, itemKey: string): boolean {
  const verdictSuggestion = String(finding.verdict_suggestion ?? '').trim().toLowerCase();
  const findingStatus = String(finding.status ?? '').trim().toLowerCase();
  if (verdictSuggestion === 'veto_blocked' || findingStatus === 'returned_for_fix') {
    return false;
  }
  const findingsList = Array.isArray(finding.findings_json)
    ? (finding.findings_json as Record<string, unknown>[])
    : [];
  const rowIdStr = row.id != null ? String(row.id) : null;
  const matched = findingsList.filter(entry => {
    if (!entry || typeof entry !== 'object') return false;
    const entryKey = String(entry.item_key ?? entry.itemKey ?? '').trim();
    const entryCritId = entry.criterion_id ?? entry.criterionId;
    return (entryKey && entryKey === itemKey)
      || (rowIdStr !== null && entryCritId != null && String(entryCritId) === rowIdStr);
  });
  if (matched.length > 0) {
    return matched.every(entry => {
      const sev = reviewSeverity(entry);
      if (sev === 'veto' || sev === 'critical') return false;
      const st = String(entry.verdict ?? entry.status ?? '').trim().toLowerCase();
      if (entry.passed === true && (!st || st === 'pass')) return true;
      return st === 'pass';
    });
  }
  return verdictSuggestion === 'ready' || verdictSuggestion === 'conditional_pass';
}

function hasHumanChecklistDecision(row: Row, itemKey: string, auditRows: Row[]): boolean {
  const hasHumanAudit = auditRows.some(entry => {
    const after = (entry.after_json ?? {}) as Record<string, unknown>;
    const before = (entry.before_json ?? {}) as Record<string, unknown>;
    const entryKey = after.itemKey ?? after.item_key ?? before.itemKey ?? before.item_key;
    return entryKey === itemKey && entry.source_channel !== 'mcp';
  });
  if (hasHumanAudit) return true;
  const checkedByRole = typeof row.checked_by_role === 'string' ? row.checked_by_role.trim() : '';
  if (checkedByRole === MCP_PREREVIEW_ROLE) return false;
  const verdict = String(row.verdict ?? 'pending').trim().toLowerCase();
  if (verdict && verdict !== 'pending') return true;
  if (row.is_checked === true || row.is_checked === 1) return true;
  if (checkedByRole || (typeof row.checked_by_user_id === 'string' && row.checked_by_user_id.trim()) || row.checked_at) {
    return true;
  }
  return false;
}

export const ipdReviewEventTools = [
  readTool({
    name: 'ipd_review_criteria_get', description: '查询任务书评审、市场评审、研发评审、验证评审、发布评审等节点的评审要素、判定口径和人工核验状态。',
    targetEntity: 'rd_prereview_checklists',
  }, nodeSchema, async (db, { project_id, node_key }) => {
    const project = await projectRow(db, project_id);
    await nodeRows(db, project_id, node_key);
    const items = await reviewCriteria(db, project_id, node_key, projectTemplateKey(project));
    return { items, total: items.length };
  }),

  writeTool({
    name: 'ipd_review_findings_submit', description: '按项目、节点和运行编号保存独立质询单，重放返回首次记录。',
    policyAction: 'mcp.review.event', targetEntity: findingsTable, invalidateNamespaces: ['ipd'],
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
    policyAction: 'mcp.review.event', targetEntity: agentEvents,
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
    policyAction: 'mcp.review.event', targetEntity: agentEvents, invalidateNamespaces: ['ipd'],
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

  writeTool({
    name: 'ipd_prereview_checklist_toggle',
    description: '将本轮已预审通过的常规评审要素（非一票否决项）单条或批量预勾为 pass，服务端强校验要素类型并保护人工核验结果。',
    policyAction: 'mcp.review.event',
    targetEntity: checklistsTable,
    invalidateNamespaces: ['ipd', 'projects'],
  }, checklistToggleInput, async (db, input, auth, transaction) => {
    const { project_id, node_key, run_id } = input;
    const requestedItems = input.items ?? [{
      item_key: input.item_key!,
      status: input.status!,
      note: input.note,
      is_checked: input.is_checked,
    }];
    const seenKeys = new Set<string>();
    for (const item of requestedItems) {
      if (seenKeys.has(item.item_key)) {
        throw new McpServiceError('DUPLICATE_ITEM_KEY', 400, `批量请求包含重复的评审要素键：${item.item_key}`);
      }
      seenKeys.add(item.item_key);
    }

    const prereviewPolicy = await loadRuntimeAiPrereviewPolicy(db, transaction);
    if (prereviewPolicy.autoPrecheckMode === 'off') {
      throw new McpServiceError(
        'AUTO_PRECHECK_DISABLED',
        403,
        'AI 自动预勾策略已关闭，预审回写仅记录意见与质询项，禁止自动预勾评审要素',
      );
    }
    const allowVetoPrecheck = prereviewPolicy.autoPrecheckMode === 'include_veto'
      && prereviewPolicy.vetoAlwaysManual === false;

    const project = await projectRow(db, project_id, transaction);
    const [node] = await nodeRows(db, project_id, node_key, transaction);
    if (normalizeIpdNodeStatus(node.status) === 'done') {
      throw new McpServiceError('NODE_ALREADY_DONE', 409, '阶段评审节点已放行完成，禁止修改预评审要素');
    }
    await assertReviewEditable(db, project_id, node_key, transaction);

    const checklistCol = requireCollection(db, checklistsTable);
    const checklistRows = (await checklistCol.model.findAll({
      where: nodeWhere(project_id, node_key),
      ...buildLockTxOpts(transaction),
    })).map(toPlainRow).filter(r => r.project_work_item_id === project_id && r.node_key === node_key);
    const byItemKey = new Map<string, Row>(checklistRows.map(r => [String(r.item_key), r]));

    const templateKey = projectTemplateKey(project);
    const template = templateKey ? await loadIpdTemplate(db, templateKey) : null;
    const templateNode = template?.nodes.find(item => item.nodeKey === node_key);
    const templateCriteriaByKey = new Map(
      template && templateNode
        ? indexTemplateCriteria(template.criteria)(templateNode).map(item => [item.itemKey, item] as const)
        : [],
    );

    const auditCol = db.getCollection?.('rd_node_audit_logs');
    const auditRows = auditCol?.model
      ? (await auditCol.model.findAll({
          where: { project_work_item_id: project_id, node_key, action: 'checklist_toggled' },
          order: [['id', 'DESC']],
          transaction,
        })).map(toPlainRow).filter(r =>
          r.project_work_item_id === project_id && r.node_key === node_key && r.action === 'checklist_toggled',
        )
      : [];

    const findingRows = (await requireCollection(db, findingsTable).model.findAll({
      where: { project_id, node_key },
      order: [['id', 'DESC']],
      transaction,
    })).map(toPlainRow).filter(r => r.project_id === project_id && r.node_key === node_key);
    findingRows.sort((a, b) => {
      const timeDiff = toTimestamp(b.created_at) - toTimestamp(a.created_at);
      if (timeDiff !== 0) return timeDiff;
      return Number(b.id ?? 0) - Number(a.id ?? 0);
    });
    const latestFinding = findingRows[0];

    // Phase 1: Full atomic validation of every requested item before any write.
    // Veto check runs first so any attempt to touch a veto item returns 403 for all callers (including admin/root).
    const validated: Array<{ reqItem: (typeof requestedItems)[number]; row: Row }> = [];
    for (const reqItem of requestedItems) {
      const row = byItemKey.get(reqItem.item_key);
      const templateItem = templateCriteriaByKey.get(reqItem.item_key);
      const dbIsVeto = row?.is_veto === true || row?.is_veto === 1 || row?.is_veto === 'true';
      const isVetoItem = dbIsVeto || templateItem?.isVeto === true;
      if (isVetoItem && !allowVetoPrecheck) {
        throw new McpServiceError(
          'VETO_ITEM_FORBIDDEN',
          403,
          `一票否决项 ${reqItem.item_key} 禁止通过 MCP 勾选、取消或变更`,
        );
      }
      if (!row) {
        throw new McpServiceError(
          'CHECKLIST_ITEM_NOT_FOUND',
          404,
          `项目 ${project_id} 节点 ${node_key} 下未找到评审要素 ${reqItem.item_key}`,
        );
      }
      const dbIsExplicitRegular = row.is_veto === false || row.is_veto === 0;
      if (!dbIsExplicitRegular && !(allowVetoPrecheck && dbIsVeto)) {
        throw new McpServiceError(
          'CRITERION_TYPE_UNKNOWN',
          409,
          `评审要素 ${reqItem.item_key} 类型不明，拒绝通过 MCP 写入`,
        );
      }
      if (reqItem.status !== 'pass' || reqItem.is_checked === false) {
        throw new McpServiceError(
          'INVALID_CHECKLIST_STATUS',
          400,
          `评审要素 ${reqItem.item_key} 仅允许通过 MCP 预勾为 pass`,
        );
      }
      if (prereviewPolicy.protectManualChecks && hasHumanChecklistDecision(row, reqItem.item_key, auditRows)) {
        throw new McpServiceError(
          'HUMAN_DECISION_PROTECTED',
          409,
          `评审要素 ${reqItem.item_key} 已有人工核验结果，禁止通过 MCP 覆盖或反转`,
        );
      }
      validated.push({ reqItem, row });
    }

    if (!latestFinding) {
      throw new McpServiceError('PREREVIEW_REQUIRED', 409, '当前节点尚无有效预审记录，禁止通过 MCP 预勾评审要素');
    }
    if (run_id && latestFinding.run_id !== run_id) {
      throw new McpServiceError('PREREVIEW_STALE', 409, '指定的预审批次已过期或与当前节点最新预审记录不匹配');
    }
    const latestFindingTime = toTimestamp(latestFinding.created_at);
    const round = await latestRound(db, project_id, node_key, transaction);
    if (round) {
      const roundTime = Math.max(toTimestamp(round.closed_at), toTimestamp(round.started_at));
      if (roundTime > latestFindingTime) {
        throw new McpServiceError('PREREVIEW_STALE', 409, '当前预审结果早于最新正式评审轮次，已过期');
      }
    }
    const submitEvents = (await requireCollection(db, agentEvents).model.findAll({
      where: { project_id, node_key, event_type: 'deliverable_submitted' },
      order: [['id', 'DESC']],
      transaction,
    })).map(toPlainRow).filter(e =>
      e.project_id === project_id && e.node_key === node_key && e.event_type === 'deliverable_submitted',
    );
    const latestSubmitTime = submitEvents.reduce((max, e) => Math.max(max, toTimestamp(e.created_at)), 0);
    if (latestSubmitTime > latestFindingTime) {
      throw new McpServiceError('PREREVIEW_STALE', 409, '节点交付件在预审后已重新提交，当前预审结果已过期');
    }

    for (const { reqItem, row } of validated) {
      if (!isItemPassedInFinding(latestFinding, row, reqItem.item_key)) {
        throw new McpServiceError(
          'PREREVIEW_NOT_PASSED',
          409,
          `评审要素 ${reqItem.item_key} 未通过本轮预审，禁止通过 MCP 预勾`,
        );
      }
      const autoRule = row.auto_rule as IpdAutoCheckRule | null;
      const isAutoPlm = Boolean(autoRule) || row.check_mode === 'auto_plm';
      if (isAutoPlm) {
        if (!autoRule) {
          throw new McpServiceError('AUTO_RULE_MISCONFIGURED', 409, `评审要素 ${reqItem.item_key} 缺少自动核验规则配置，禁止预勾`);
        }
        const liveEval = await evaluateSingleAutoPlmRule(db, project, node, autoRule, { transaction });
        if (!liveEval.passed) {
          throw new McpServiceError('AUTO_RULE_BLOCKED', 409, `评审要素 ${reqItem.item_key} 实时自动核验未通过：${liveEval.detail}`);
        }
      }
    }

    // Phase 2: All items passed validation; perform atomic writes.
    const now = new Date();
    const currentLockVersion = Number(node.lock_version ?? 1);
    let updatedCount = 0;
    const itemResults: Row[] = [];

    for (const { reqItem, row } of validated) {
      const nextNote = reqItem.note !== undefined
        ? reqItem.note
        : typeof row.evidence_note === 'string'
          ? row.evidence_note
          : null;
      const alreadyMcpPassed = row.checked_by_role === MCP_PREREVIEW_ROLE
        && row.verdict === 'pass'
        && Boolean(row.is_checked)
        && (reqItem.note === undefined || reqItem.note === row.evidence_note);
      if (alreadyMcpPassed) {
        itemResults.push({
          item_key: reqItem.item_key,
          verdict: 'pass',
          is_checked: true,
          checked_by_role: MCP_PREREVIEW_ROLE,
          checked_at: row.checked_at ?? now,
          evidence_note: row.evidence_note ?? null,
          replayed: true,
        });
        continue;
      }

      const patch = {
        verdict: 'pass',
        is_checked: true,
        checked_by_role: MCP_PREREVIEW_ROLE,
        checked_by_user_id: auth.userId,
        checked_at: now,
        evidence_note: nextNote,
      };
      await checklistCol.model.update(patch, {
        where: { project_work_item_id: project_id, node_key, item_key: reqItem.item_key },
        transaction,
      });
      updatedCount += 1;

      if (auditCol?.model && typeof auditCol.model.create === 'function') {
        await auditCol.model.create({
          project_work_item_id: project_id,
          node_key,
          action: 'checklist_toggled',
          actor_user_id: auth.userId,
          actor_role: auth.roles[0] ?? IPD_AGENT_ROLE,
          source_channel: 'mcp',
          before_json: {
            itemKey: reqItem.item_key,
            verdict: row.verdict ?? 'pending',
            isChecked: Boolean(row.is_checked),
            nodeLockVersion: currentLockVersion,
          },
          after_json: {
            itemKey: reqItem.item_key,
            verdict: 'pass',
            isChecked: true,
            evidenceNote: nextNote,
            prereviewRunId: latestFinding.run_id,
            nodeLockVersion: currentLockVersion + 1,
          },
          idempotency_key: null,
        }, { transaction });
      }

      itemResults.push({
        item_key: reqItem.item_key,
        verdict: 'pass',
        is_checked: true,
        checked_by_role: MCP_PREREVIEW_ROLE,
        checked_at: now,
        evidence_note: nextNote,
        replayed: false,
      });
    }

    let nextLockVersion = currentLockVersion;
    if (updatedCount > 0) {
      nextLockVersion = currentLockVersion + 1;
      const nodeCol = requireCollection(db, 'rd_workflow_nodes');
      const whereLock = node.lock_version != null
        ? { project_work_item_id: project_id, node_key, lock_version: currentLockVersion }
        : { project_work_item_id: project_id, node_key };
      const [affected] = await nodeCol.model.update({ lock_version: nextLockVersion }, {
        where: whereLock,
        transaction,
      });
      if (affected !== 1) conflict();
    }

    return {
      targetId: `${project_id}:${node_key}`,
      data: {
        project_id,
        node_key,
        run_id: latestFinding.run_id,
        updated_count: updatedCount,
        node_lock_version: nextLockVersion,
        items: itemResults,
      },
    };
  }),

  {
    name: 'ipd_node_attachment_read',
    description: '按项目与节点读取交付件附件，最多 200 MB，下载链接有效期 10 分钟。3 MB 以内同时返回 UTF-8 文本或 base64。',
    actionKind: 'read' as const,
    accessTier: 'read' as const,
    policyAction: 'mcp.review.event' as const,
    targetEntity: 'sw_attachments',
    inputSchema: z.toJSONSchema(attachmentReadInput, { io: 'input', target: 'draft-7' }),
    async execute(db: Database, rawArgs: Record<string, unknown>, auth: McpAuthenticatedContext) {
      const start = Date.now();
      const parsed = attachmentReadInput.safeParse(rawArgs);
      if (!parsed.success) {
        throw new McpServiceError('INVALID_INPUT', 400, '工具参数不符合输入约束');
      }
      const { project_id, node_key } = parsed.data;
      const { file, filename, mimeType, matchedDeliverable, matchedFile } = await resolveNodeAttachment(db, parsed.data, auth);
      const body = file.inline && file.size <= inlineReadLimit ? Buffer.from(file.inline) : undefined;
      const { url, expires_at } = issueTransfer(db, auth, { method: 'GET', input: {
        project_id, node_key, attachment_id: matchedFile.id, deliverable_id: matchedDeliverable.id as string | number,
        sha256: file.sha256,
      } });
      const isText = isUtf8Attachment(filename, mimeType);
      const targetId = `${project_id}:${node_key}:${matchedFile.id}`;

      let auditRecorded = false;
      try {
        await appendMcpAuditLog(db, {
          keyId: auth.keyId,
          userId: auth.userId,
          actionKind: 'read',
          toolName: 'ipd_node_attachment_read',
          targetEntity: 'sw_attachments',
          targetId,
          status: 'ok',
          deniedReason: '',
          durationMs: Date.now() - start,
        }, start);
        auditRecorded = true;
      } catch {
        // Degraded mock DB without rd_mcp_audit_logs falls back to protocol-handler audit.
      }

      return {
        targetEntity: 'sw_attachments',
        targetId,
        auditRecorded,
        data: new SignedNodeRead({
          project_id,
          node_key,
          deliverable_id: matchedDeliverable.id,
          deliverable_name: matchedDeliverable.deliverable_name ?? null,
          attachment_id: matchedFile.id,
          filename,
          mime_type: mimeType,
          size_bytes: file.size, expires_at,
          created_at: matchedFile.createdAt,
          ...(!body ? { inline_omitted_reason: '附件超过 3 MB，请使用签名链接下载' }
            : isText ? { encoding: 'utf-8', content_text: body.toString('utf8') }
            : { encoding: 'base64', content_base64: body.toString('base64') }),
        }, url, file.sha256),
      };
    },
  },

  readTool({
    name: 'ipd_node_comments_list',
    description: '按创建时间升序读取指定项目节点的协同讨论。page 从 1 开始，limit 每页 1 至 100 条，默认 50 条。隐藏作者和提及人身份。',
    policyAction: 'mcp.review.event',
    targetEntity: commentsTable,
  }, z.strictObject({
    ...commentNode, page: id.max(1000).default(1), limit: id.max(100).default(50),
  }), async (db, { project_id, node_key, page, limit }) => {
    await projectScope(db)?.requireProject(project_id);
    await projectRow(db, project_id);
    await nodeRows(db, project_id, node_key);
    const { items, total, hasMore } = await listComments(db, {
      entityType: 'review_node', entityId: reviewNodeCommentId(project_id, node_key), page, pageSize: limit,
    });
    return {
      project_id, node_key, page, limit, total, has_more: hasMore,
      items: items.map(comment => ({
        comment_id: comment.id, parent_comment_id: comment.parentCommentId,
        body: summaryText(comment.body).replace(/@[\p{L}\p{N}_-]+/gu, '@[已脱敏]'),
        created_at: comment.createdAt, is_deleted: comment.isDeleted,
      })),
    };
  }),

  writeTool({
    name: 'ipd_node_comment_create',
    description: '将草稿预检或审图反馈写入节点协同讨论，自动附带 [AI 评审意见] 来源标记并执行零 PII 校验与审计留痕。',
    policyAction: 'mcp.review.event',
    targetEntity: commentsTable,
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.commentsCreate,
  }, nodeCommentCreateInput, async (db, { project_id, node_key, body, mention_roles }, auth, transaction, app) => {
    const mentionRoles = mention_roles ?? [];
    const formattedBody = formatReviewCommentBody(body);
    assertZeroPiiPayload({ body: formattedBody, mentionRoles }, '节点协作评论');

    await projectScope(db)?.requireProject(project_id);
    const project = await projectRow(db, project_id, transaction);
    if (project.source !== 'native') {
      throw new McpServiceError('PROJECT_READONLY_MEEGLE', 409, '外部同步项目只读，不能发表节点评论');
    }
    const [node] = await nodeRows(db, project_id, node_key, transaction);

    const commentCol = requireCollection(db, commentsTable);
    const authorRole = auth.roles[0] ?? IPD_AGENT_ROLE;
    const authorId = parseSafeBigIntId(auth.userId);
    if (!authorId) throw new McpServiceError('INVALID_AUTHOR', 403, '评论作者身份无效');
    const authorName = await reviewCommentAuthor(db, authorId, transaction) ?? sanitizeAiPrereviewActorName(null, auth.roles);
    const mentions = normalizeAndDedupeMentions([], formattedBody);
    const entityId = reviewNodeCommentId(project_id, node_key);
    const now = new Date();
    const created = await commentCol.model.create({
      entity_type: 'review_node',
      entity_id: commentStorageKey('review_node', entityId, project_id),
      project_id,
      parent_comment_id: null,
      author_user_id: authorId,
      author_name: authorName,
      mentions_json: mentions,
      body: formattedBody,
      is_deleted: false,
      created_at: now,
      updated_at: now,
    }, { transaction });
    const row = toPlainRow(created);

    const auditCol = db.getCollection?.('rd_node_audit_logs');
    if (auditCol?.model && typeof auditCol.model.create === 'function') {
      await auditCol.model.create({
        project_work_item_id: project_id,
        node_key,
        action: 'comment_added',
        actor_user_id: auth.userId,
        actor_role: authorRole,
        source_channel: 'mcp',
        before_json: null,
        after_json: {
          commentId: row.id ?? null,
          mentionRoles,
          bodyPreview: formattedBody.slice(0, 120),
        },
        idempotency_key: null,
      }, { transaction });
    }

    const response = result({
      id: row.id,
      comment_id: row.id,
      project_id,
      node_key,
      author_user_id: auth.userId,
      author_role: authorRole,
      mention_roles: mentionRoles,
      body: row.body,
      source_channel: 'mcp',
      created_at: now.toISOString(),
    });
    return { ...response, onCommit: () => notifyReviewComment(db, {
      project, node, nodeKey: node_key, commentId: String(row.id), authorId: String(authorId),
      authorName, body: formattedBody, mentions,
    }, app) };
  }),
];

export const ipdAgentTools = [
  writeTool({
    name: 'ipd_node_attachment_upload_init',
    description: '为已有节点交付件签发一次性 PUT 链接，10 分钟有效，最多 200 MB。默认 submitted，可指定 draft。',
    policyAction: 'mcp.deliverable', targetEntity: 'sw_attachments', invalidateNamespaces: [],
  }, attachmentInitInput, initNodeAttachment),

  writeTool({
    name: 'ipd_node_attachment_upload',
    description: '个人密钥按项目写权限向已有节点交付件上传附件。Base64 或 data URI 解码后最多 3.5 MB。默认 submitted，传 draft 可在上游未签批时保存草稿。不会自动核验通过。',
    policyAction: 'mcp.deliverable',
    targetEntity: 'sw_attachments', invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdDeliverableBind,
  }, attachmentUploadInput, uploadNodeAttachment),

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
    policyAction: 'mcp.deliverable',
    targetEntity: documents, invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdDeliverableBind,
  }, documentInput, async (db, input, auth, transaction) => {
    const { project_id, node_key, deliverable_id, lock_version, deliverable_name: givenName, ...patch } = input;
    const deliverable_name = givenName && currentReviewText(givenName);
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
    policyAction: 'mcp.governance',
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

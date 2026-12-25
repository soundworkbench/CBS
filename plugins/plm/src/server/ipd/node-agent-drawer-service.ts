import type { AttachmentContext } from '../../../../workbench-shell/src/shared/server-registry';
import { deliverableMime } from '../../shared/ipd/deliverableFiles';
import { verificationFields } from '../../shared/ipd/deliverableProgress';
import { runtimeSettings } from '../admin-config/runtime';
import { assertSpotReviewer, deliverableFormats, hasUploadedContent, nodeTemplate } from './non-gate-deliverables';
import { applyDeliverableDecision } from './workflow-node-service';
import { currentReviewText } from '../../shared/ipd/reviewRenames';
import {
  attachFile,
  fileInput,
  filesByDeliverable,
  precheckMeta,
  runQuickDeliverablePrecheck,
  type DeliverablePrecheckMeta,
  type QuickPrecheck,
  removeFile,
  syncMarkdownAttachment,
  type DeliverableAttachment,
} from './deliverable-attachments';
import { isReviewNodeKey } from '../../shared/ai-prereview';
import { assertReviewEditable, assertUpstreamReviews, latestRound } from './formal-review-state';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { IpdActor } from '../../shared/ipd/index';
import { projectScope } from '../project-scope';
import { deliverableStatuses } from './agent-collections';
import { appendAgentEvent } from './agent-events';
import {
  assertZeroPiiPayload,
  buildLockTxOpts,
  IpdServiceError,
  isUniqueConstraintError,
  parseJsonArray,
  parseJsonObject,
  requireCollection,
  toIsoString,
  toPlainRow,
} from './ipd-error';
import { DRAFT_REF_PREFIX, mapDeliverableRow, normalizeIpdNodeStatus } from './ipd-mappers';
import { applyReviewReferences, isLocalOrdinaryNode, projectTemplateKey, resolveNodeDeliverables, reviewDeliverables, slotName, supportsLocalDeliverables } from './node-deliverables';
import { loadIpdTemplate } from './pmo-prereview-seed';
import { archiveSlots } from './review-archive';

export type AgentDeliverableStatus = (typeof deliverableStatuses)[number];
export type ReviewVerdictSuggestion = 'ready' | 'conditional_pass' | 'veto_blocked';

export interface NodeAgentDeliverableDto extends DeliverablePrecheckMeta {
  referenceTemplate?: import('../../shared/ipd/templateTypes').ReviewReferenceTemplate;
  id: number | string | null;
  projectId: string;
  nodeKey: string;
  deliverableName: string;
  artifactKind: string;
  artifactRefId: string;
  isRequired: boolean;
  status: AgentDeliverableStatus;
  contentMarkdown: string | null;
  artifactUrl: string | null;
  attachments?: DeliverableAttachment[];
  aiDraftMeta: Record<string, unknown> | null;
  lockVersion: number;
  lastVerifiedStatus: string;
  updatedAt: string | null;
}

export interface NodeReviewFindingDto {
  id: number | string | null;
  projectId: string;
  nodeKey: string;
  runId: string;
  status: string | null;
  verdictSuggestion: ReviewVerdictSuggestion;
  summaryMarkdown: string;
  findings: Record<string, unknown>[];
  createdBy: string;
  createdAt: string;
}

export interface NodeAgentDrawerDto {
  projectId: string;
  nodeKey: string;
  nodeReadonly: boolean;
  deliverables: NodeAgentDeliverableDto[];
  latestReviewFinding: NodeReviewFindingDto | null;
}

export interface SaveDeliverableContentResultDto {
  quickPrecheck?: QuickPrecheck;
  cleanupPending?: boolean;
  deliverable: NodeAgentDeliverableDto;
  eventEmitted: boolean;
}

export interface TriggerNodeAgentEventResultDto {
  ok: true;
  projectId: string;
  nodeKey: string;
  eventType: 'draft_requested' | 'review_requested';
  createdAt: string;
}

const VALID_DELIVERABLE_STATUSES = new Set<string>(deliverableStatuses);
const SAFE_HTTP_URL_RE = /^https?:\/\/\S+$/i;

const NodeQuerySchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    nodeKey: z.string().trim().min(1).max(120),
  })
  .strict();

const SaveDeliverableContentSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    nodeKey: z.string().trim().min(1).max(120),
    deliverableId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d{0,18}$/)]).optional(),
    // A page opened before the review rename still sends the former title.
    deliverableName: z.string().trim().min(1).max(240).transform(currentReviewText).optional(),
    file: fileInput.optional(),
    deleteAttachmentId: z.string().uuid().optional(),
    contentMarkdown: z.string().max(200_000).optional(),
    artifactUrl: z.string().trim().max(2048).nullable().optional(),
    status: z.enum(deliverableStatuses).optional(),
    rejectionReason: z.string().trim().min(1).max(1000).optional(),
    expectedLockVersion: z.number().int().min(0).max(2147483646).optional(),
  })
  .strict()
  .refine((v) => v.deliverableId != null || Boolean(v.deliverableName), {
    message: '必须提供 deliverableId 或 deliverableName',
  })
  .refine(v => !v.deleteAttachmentId || (isReviewNodeKey(v.nodeKey) && !v.file && !v.status &&
    v.contentMarkdown === undefined && v.artifactUrl === undefined), {
    message: '请单独删除评审节点附件',
  });

const TriggerNodeAgentEventSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    nodeKey: z.string().trim().min(1).max(120),
    eventType: z.enum(['draft_requested', 'review_requested']),
    deliverableId: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d{0,18}$/)]).optional(),
    deliverableName: z.string().trim().max(240).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

function normalizeDeliverableStatus(raw: unknown): AgentDeliverableStatus {
  const val = String(raw ?? 'pending').trim();
  return VALID_DELIVERABLE_STATUSES.has(val) ? (val as AgentDeliverableStatus) : 'pending';
}

function normalizeVerdictSuggestion(raw: unknown): ReviewVerdictSuggestion {
  if (raw === 'ready' || raw === 'conditional_pass' || raw === 'veto_blocked') {
    return raw;
  }
  return 'conditional_pass';
}

function mapAgentDeliverableRow(row: Record<string, unknown>): NodeAgentDeliverableDto {
  const meta = parseJsonObject<Record<string, unknown>>(row.ai_draft_meta);
  const rawUrl = typeof row.artifact_url === 'string' && row.artifact_url.trim() ? row.artifact_url.trim() : null;
  return {
    id: (row.id as number | string | null | undefined) ?? null,
    projectId: String(row.project_work_item_id ?? ''),
    nodeKey: String(row.node_key ?? ''),
    deliverableName: String(row.deliverable_name ?? ''),
    artifactKind: String(row.artifact_kind ?? 'document'),
    artifactRefId: String(row.artifact_ref_id ?? ''),
    isRequired: row.is_required !== false,
    status: normalizeDeliverableStatus(row.status),
    contentMarkdown: typeof row.content_markdown === 'string' ? row.content_markdown : null,
    artifactUrl: rawUrl && SAFE_HTTP_URL_RE.test(rawUrl) ? rawUrl : null,
    aiDraftMeta: meta,
    ...precheckMeta(row),
    lockVersion: typeof row.lock_version === 'number' && Number.isFinite(row.lock_version) ? row.lock_version : 1,
    lastVerifiedStatus: String(row.last_verified_status ?? 'pending'),
    updatedAt: toIsoString(row.updatedAt ?? row.updated_at) || null,
  };
}

function mapReviewFindingRow(row: Record<string, unknown>): NodeReviewFindingDto {
  const rawFindings = parseJsonArray<Record<string, unknown>>(row.findings_json).filter(
    (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)),
  );
  return {
    id: (row.id as number | string | null | undefined) ?? null,
    projectId: String(row.project_id ?? ''),
    nodeKey: String(row.node_key ?? ''),
    runId: String(row.run_id ?? ''),
    status: typeof row.status === 'string' ? row.status : null,
    verdictSuggestion: normalizeVerdictSuggestion(row.verdict_suggestion),
    summaryMarkdown: String(row.summary_markdown ?? ''),
    findings: rawFindings,
    createdBy: String(row.created_by ?? ''),
    createdAt: toIsoString(row.created_at),
  };
}

export async function loadProjectAndActiveNode(
  db: Database,
  projectId: string,
  nodeKey: string,
  transaction?: unknown,
): Promise<{ project: Record<string, unknown>; node: Record<string, unknown> }> {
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
    throw new IpdServiceError('PROJECT_ARCHIVED', 409, '项目已归档');
  }

  const rows = await requireCollection(db, 'rd_workflow_nodes').model.findAll({
    where: { project_work_item_id: projectId, node_key: nodeKey },
    order: [['id', 'ASC']],
    ...buildLockTxOpts(transaction),
  });
  const active = rows.map(toPlainRow).filter((r) => !r.archived && !r.deleted_at && !r.is_tailored_out);
  if (!active.length) {
    throw new IpdServiceError('NODE_NOT_FOUND', 404, '项目中未找到有效节点');
  }
  return { project, node: active[0] };
}

function requireActorUserId(actor: IpdActor): string {
  const userId = String(actor.userId ?? '').trim();
  if (!userId) {
    throw new IpdServiceError('UNAUTHENTICATED', 401, '请先登录后再执行操作');
  }
  return userId;
}

export async function loadNodeAgentDrawer(
  db: Database,
  rawInput: unknown,
): Promise<NodeAgentDrawerDto> {
  const parsed = NodeQuerySchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError('INVALID_INPUT', 400, '缺少有效的 projectId 或 nodeKey');
  }
  const { projectId, nodeKey } = parsed.data;
  await projectScope(db)?.requireProject(projectId);

  const { project, node } = await loadProjectAndActiveNode(db, projectId, nodeKey);
  const savedRows = (
    await requireCollection(db, 'rd_node_deliverables').model.findAll({
      where: { project_work_item_id: projectId, node_key: nodeKey },
      order: [['id', 'ASC']],
    })
  ).map(toPlainRow);

  const templateKey = projectTemplateKey(project);
  const template = isReviewNodeKey(nodeKey) || node.node_type === 'gate'
    ? await loadIpdTemplate(db, templateKey) : null;
  const { deliverables: resolved } = resolveNodeDeliverables(
    templateKey,
    node,
    savedRows.map(mapDeliverableRow),
    template,
  );

  const items: NodeAgentDeliverableDto[] = savedRows.map(mapAgentDeliverableRow);
  const files = await filesByDeliverable(db, savedRows);
  for (const item of items) item.attachments = files.get(String(item.id)) ?? [];
  // Only suppress placeholders. A signed decision is already in savedRows with its attachments.
  const skipPlaceholders = new Set(items.map(item => slotName(item.deliverableName)));
  if (template) {
    for (const slot of archiveSlots(reviewDeliverables(template, node))) skipPlaceholders.add(slotName(slot.name));
  }
  for (const item of resolved) {
    if (item.id == null && !skipPlaceholders.has(slotName(item.deliverableName))) {
      items.push({
        id: null,
        projectId,
        nodeKey,
        deliverableName: item.deliverableName,
        artifactKind: item.artifactKind,
        artifactRefId: item.artifactRefId,
        isRequired: item.isRequired,
        status: 'pending',
        contentMarkdown: null,
        artifactUrl: null,
        aiDraftMeta: null,
        lockVersion: 0,
        lastVerifiedStatus: item.lastVerifiedStatus,
        updatedAt: null,
      });
    }
  }

  applyReviewReferences(template, node, items);
  let latestReviewFinding: NodeReviewFindingDto | null = null;
  const findingsCol = db.getCollection('rd_ipd_review_findings');
  if (findingsCol?.model) {
    const findingRows = await findingsCol.model.findAll({
      where: { project_id: projectId, node_key: nodeKey },
      order: [
        ['created_at', 'DESC'],
        ['id', 'DESC'],
      ],
      limit: 1,
    });
    if (findingRows.length > 0) {
      latestReviewFinding = mapReviewFindingRow(toPlainRow(findingRows[0]));
    }
  }

  const nodeReadonly =
    projectScope(db)?.canWriteDeliverables() === false ||
    !supportsLocalDeliverables(project) ||
    ['done', 'skipped'].includes(normalizeIpdNodeStatus(node.status)) ||
    (isReviewNodeKey(nodeKey) && (await latestRound(db, projectId, nodeKey))?.status === 'pending');

  return {
    projectId,
    nodeKey,
    nodeReadonly,
    deliverables: items,
    latestReviewFinding,
  };
}

export async function saveNodeDeliverableContent(
  db: Database,
  rawInput: unknown,
  actor: IpdActor,
  ctx?: AttachmentContext,
): Promise<SaveDeliverableContentResultDto> {
  const userId = requireActorUserId(actor);
  const parsed = SaveDeliverableContentSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `交付件保存参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
    );
  }
  const input = parsed.data;
  const normalizedUrl =
    input.artifactUrl === undefined
      ? undefined
      : input.artifactUrl === null || input.artifactUrl === ''
        ? null
        : input.artifactUrl;
  if (normalizedUrl && !SAFE_HTTP_URL_RE.test(normalizedUrl)) {
    throw new IpdServiceError('INVALID_INPUT', 400, '产物链接仅支持 http:// 或 https:// 地址');
  }

  await projectScope(db)?.requireProject(input.projectId);

  if (projectScope(db)?.canWriteDeliverables(userId) === false) {
    throw new IpdServiceError('FORBIDDEN_WRITE_ROLE', 403, '无权修改项目交付件');
  }

  let uploaded: Awaited<ReturnType<typeof attachFile>> | undefined;
  let cleanupCtx: AttachmentContext | undefined = ctx;
  const retired = new Set<string>();
  const result = await db.sequelize.transaction(async (transaction: unknown) => {
    const { project, node } = await loadProjectAndActiveNode(db, input.projectId, input.nodeKey, transaction);
    const ordinary = isLocalOrdinaryNode(project, node);
    const decision = ordinary && (input.status === 'blocked' || input.status === 'verified');
    const nodeStatus = normalizeIpdNodeStatus(node.status);
    if (!supportsLocalDeliverables(project) || nodeStatus === 'skipped' || (nodeStatus === 'done' && !decision)) {
      throw new IpdServiceError('NODE_READONLY', 409, '仅可修改有效项目未完成节点的交付件');
    }
    if (input.rejectionReason && (!ordinary || input.status !== 'blocked')) {
      throw new IpdServiceError('INVALID_INPUT', 400, '整改意见仅用于退回普通节点交付件');
    }
    if (decision) {
      assertSpotReviewer(project, actor);
      if (input.file || input.contentMarkdown !== undefined || input.artifactUrl !== undefined) {
        throw new IpdServiceError('INVALID_INPUT', 400, '抽查时不可修改交付内容');
      }
      if (input.status === 'blocked') {
        if (!input.rejectionReason) throw new IpdServiceError('INVALID_INPUT', 400, '退回时请填写整改意见');
        assertZeroPiiPayload(input.rejectionReason, '整改意见');
      }
    }

    await assertReviewEditable(db, input.projectId, input.nodeKey, transaction);
    const model = requireCollection(db, 'rd_node_deliverables').model;
    const key: Record<string, unknown> = {
      project_work_item_id: input.projectId,
      node_key: input.nodeKey,
      ...(input.deliverableId != null ? { id: input.deliverableId } : { deliverable_name: input.deliverableName }),
    };
    const matches = await model.findAll({ where: key, limit: 2, ...buildLockTxOpts(transaction) });
    if (matches.length > 1) {
      throw new IpdServiceError('AMBIGUOUS_NAME', 409, '同名交付件请按编号修改');
    }

    const current = toPlainRow(matches[0]);
    if (input.deliverableName && matches.length
      && currentReviewText(String(current.deliverable_name)) !== input.deliverableName) {
      throw new IpdServiceError('INVALID_INPUT', 400, '交付件名称与编号不匹配');
    }
    const manageFiles = (ordinary || isReviewNodeKey(input.nodeKey)) && !!(input.file || input.deleteAttachmentId);
    const previous = manageFiles && matches.length
      ? (await filesByDeliverable(db, [current], transaction)).get(String(current.id)) ?? [] : [];
    for (const file of previous) {
      if (input.deleteAttachmentId === file.id || input.file?.filename === file.filename) retired.add(file.id);
    }
    if (input.deleteAttachmentId && !retired.size) {
      throw new IpdServiceError('ATTACHMENT_NOT_FOUND', 404, '该交付件下未找到附件');
    }
    let status = input.deleteAttachmentId
      ? 'draft'
      : input.file
        ? (input.status ?? 'draft')
        : (input.status ?? normalizeDeliverableStatus(current.status ?? 'draft'));
    const uploading = ordinary && !!(input.file || input.contentMarkdown !== undefined);
    const template = uploading ? await nodeTemplate(db, project, transaction) : null;
    const meta = precheckMeta(current);
    let quickPrecheck: QuickPrecheck | undefined;
    let autoVerify = false;
    if (uploading) {
      const name = String(current.deliverable_name ?? input.deliverableName ?? '');
      quickPrecheck = runQuickDeliverablePrecheck({
        file: input.file, contentMarkdown: input.contentMarkdown,
        allowedExtensions: deliverableFormats(node, name, template),
      });
      if (quickPrecheck.passed && !current.auto_check_rule) {
        const policy = (await runtimeSettings(db, transaction)).ipd_ai_prereview_policy;
        autoVerify = policy.autoCompleteNonGateNodeOnDeliverablePass;
      }
      status = autoVerify ? 'verified' : quickPrecheck.passed && input.status === 'submitted' ? 'submitted' : 'draft';
    } else if (decision) {
      const existingFiles = (await filesByDeliverable(db, [current], transaction)).get(String(current.id));
      if (!matches.length || !hasUploadedContent(current, existingFiles?.length ?? 0)) {
        throw new IpdServiceError('DELIVERABLE_NOT_UPLOADED', 409, '请先上传交付件');
      }
      if (status === 'verified' && (meta.quickPrecheck?.passed === false || current.auto_check_rule)) {
        throw new IpdServiceError('PRECHECK_REQUIRED', 409, '请先完成交付件整改与核验');
      }
    } else if (ordinary && normalizedUrl !== undefined) {
      status = input.status ?? 'draft';
    }
    if (status === 'submitted' || status === 'verified') {
      await assertUpstreamReviews(db, input.projectId, input, transaction);
    }
    const patch: Record<string, unknown> = verificationFields(status);
    if (ordinary && (uploading || normalizedUrl !== undefined)) {
      patch.bound_by_user_id = userId;
      patch.bound_by_role = actor.role;
      patch.precheck_meta = {
        uploadedBy: userId, uploadedAt: new Date().toISOString(), quickPrecheck,
        ...(autoVerify && { verificationSource: 'auto_precheck' }),
      };
    } else if (decision) {
      patch.precheck_meta = {
        ...meta, verificationSource: 'manual', rejectionReason: input.rejectionReason,
        uploadedBy: meta.uploadedBy ?? current.bound_by_user_id,
        uploadedAt: meta.uploadedAt ?? toIsoString(current.updatedAt ?? current.updated_at),
      };
    }
    if (manageFiles) {
      patch.bound_by_user_id = userId;
      patch.bound_by_role = actor.role;
      if (previous.some(f => retired.has(f.id) && deliverableMime(f.filename) === 'text/plain')) patch.content_markdown = '';
    }
    if (input.file && deliverableMime(input.file.filename) === 'text/plain') {
      const text = Buffer.from(input.file.contentBase64, 'base64').toString('utf8');
      if (text.length <= 200_000) patch.content_markdown = text;
    } else if (input.contentMarkdown !== undefined) patch.content_markdown = input.contentMarkdown;
    if (normalizedUrl !== undefined) patch.artifact_url = normalizedUrl;

    let savedRow: Record<string, unknown>;
    if (!matches.length) {
      if (input.deliverableId != null) {
        throw new IpdServiceError('DELIVERABLE_NOT_FOUND', 404, '节点下不存在该交付件');
      }
      if (input.expectedLockVersion && input.expectedLockVersion > 0) {
        throw new IpdServiceError('VERSION_CONFLICT', 409, '记录版本不符，请刷新后再提交');
      }
      const preset = resolveNodeDeliverables(projectTemplateKey(project), node, [], template).deliverables
        .find(item => slotName(item.deliverableName) === slotName(input.deliverableName ?? ''));
      if (input.file && !preset) throw new IpdServiceError('DELIVERABLE_NOT_FOUND', 404, '未找到预设交付件');
      try {
        savedRow = toPlainRow(
          await model.create(
            {
              project_work_item_id: input.projectId,
              node_key: input.nodeKey,
              deliverable_name: input.deliverableName,
              artifact_kind: 'document',
              artifact_ref_id: DRAFT_REF_PREFIX + String(input.deliverableName ?? ''),
              bound_by_user_id: userId,
              bound_by_role: actor.role || '研发工程师',
              is_required: preset?.isRequired ?? true,
              content_markdown: '',
              artifact_url: null,
              ...patch,
              lock_version: 1,
            },
            { transaction },
          ),
        );
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          throw new IpdServiceError('VERSION_CONFLICT', 409, '交付件已被并发创建，请刷新后重试');
        }
        throw err;
      }
    } else {
      const currentVersion = Number(current.lock_version ?? 1);
      if (!input.expectedLockVersion || input.expectedLockVersion !== currentVersion) {
        throw new IpdServiceError('VERSION_CONFLICT', 409, '交付件已被其他人修改，请刷新后再提交', {
          actualLockVersion: currentVersion,
          expectedLockVersion: input.expectedLockVersion,
        });
      }
      const nextValues = { ...patch, lock_version: currentVersion + 1 };
      const [updated] = await model.update(nextValues, {
        where: {
          project_work_item_id: input.projectId,
          node_key: input.nodeKey,
          id: current.id,
          lock_version: currentVersion,
        },
        transaction,
      });
      if (updated !== 1) {
        throw new IpdServiceError('VERSION_CONFLICT', 409, '交付件版本冲突，请刷新后重试');
      }
      savedRow = { ...current, ...nextValues };
    }

    if (input.file) uploaded = await attachFile(db, ctx, userId, String(savedRow.id), input.file);
    if (manageFiles) {
      const active = previous.filter(f => !retired.has(f.id)).map(f => f.id);
      if (uploaded) active.push(uploaded.file.id);
      const [changed] = await model.update({ active_attachment_ids: active }, {
        where: { id: savedRow.id, lock_version: savedRow.lock_version }, transaction,
      });
      if (changed !== 1) throw new IpdServiceError('VERSION_CONFLICT', 409, '附件版本冲突');
      savedRow.active_attachment_ids = active;
    } else if (!input.file && !input.deleteAttachmentId && typeof input.contentMarkdown === 'string' && input.contentMarkdown.trim()) {
      const synced = await syncMarkdownAttachment(db, ctx, userId, savedRow, input.contentMarkdown, transaction);
      if (synced) {
        uploaded = synced.uploaded;
        cleanupCtx = synced.effectiveCtx;
        for (const id of synced.retiredIds) retired.add(id);
        const [changed] = await model.update({ active_attachment_ids: synced.activeIds }, {
          where: { id: savedRow.id, lock_version: savedRow.lock_version }, transaction,
        });
        if (changed !== 1) throw new IpdServiceError('VERSION_CONFLICT', 409, '附件版本冲突');
        savedRow.active_attachment_ids = synced.activeIds;
      }
    }
    if (autoVerify || (decision && status === 'blocked')) {
      await applyDeliverableDecision(db, transaction, project, node, actor, savedRow, template);
    }
    const eventEmitted = !input.deleteAttachmentId && (status === 'submitted' || autoVerify) && input.status === 'submitted';
    if (eventEmitted) {
      await appendAgentEvent(db, transaction, input.projectId, input.nodeKey, {
        event_type: 'deliverable_submitted',
        payload_json: {
          deliverable_id: savedRow.id,
          deliverable_name: savedRow.deliverable_name,
          lock_version: savedRow.lock_version,
        },
      });
    }

    const auditCol = requireCollection(db, 'rd_node_audit_logs');
    if (auditCol?.model) {
      await auditCol.model.create(
        {
          project_work_item_id: input.projectId,
          node_key: input.nodeKey,
          action: 'deliverable_bound',
          actor_user_id: userId,
          actor_role: actor.role || '研发工程师',
          source_channel: 'workbench',
          before_json: { retiredAttachmentIds: [...retired], lockVersion: current.lock_version ?? 0 },
          after_json: {
            deliverableId: savedRow.id,
            deliverableName: savedRow.deliverable_name,
            status: savedRow.status,
            lastVerifiedStatus: savedRow.last_verified_status,
            ...(ordinary && precheckMeta(savedRow)),
            ...(uploaded && { attachmentId: uploaded.file.id }),
            lockVersion: savedRow.lock_version,
          },
          idempotency_key: null,
        },
        { transaction },
      );
    }

    const deliverable = mapAgentDeliverableRow(savedRow);
    if (isReviewNodeKey(input.nodeKey) || node.node_type === 'gate') {
      applyReviewReferences(await loadIpdTemplate(db, projectTemplateKey(project), transaction), node, [deliverable]);
    }
    const files = await filesByDeliverable(db, [savedRow], transaction);
    deliverable.attachments = files.get(String(savedRow.id)) ?? [];
    if (uploaded && !deliverable.attachments.some(item => item.id === uploaded?.file.id)) {
      deliverable.attachments.unshift(uploaded.file);
    }
    return { deliverable, eventEmitted, ...(quickPrecheck && { quickPrecheck }) };
  }).catch(async error => {
    // Shell storage commits independently of the node transaction.
    await uploaded?.rollback();
    throw error;
  });
  // Never remove an old file before the new version and its audit have committed.
  const cleanup = await Promise.allSettled([...retired].map(async id =>
    removeFile(db, cleanupCtx, userId, String(result.deliverable.id), id)));
  return cleanup.some(r => r.status === 'rejected') ? { ...result, cleanupPending: true } : result;
}

export async function triggerNodeAgentEvent(
  db: Database,
  rawInput: unknown,
  actor: IpdActor,
): Promise<TriggerNodeAgentEventResultDto> {
  const userId = requireActorUserId(actor);
  const parsed = TriggerNodeAgentEventSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `事件触发参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
    );
  }
  const input = parsed.data;
  await projectScope(db)?.requireProject(input.projectId);

  const createdAt = new Date().toISOString();
  await db.sequelize.transaction(async (transaction: unknown) => {
    const { project, node } = await loadProjectAndActiveNode(db, input.projectId, input.nodeKey, transaction);
    if (project.source !== 'native' || ['done', 'skipped'].includes(normalizeIpdNodeStatus(node.status))) {
      throw new IpdServiceError('NODE_READONLY', 409, '仅可在原生项目未完成节点触发请求');
    }
    if (input.eventType === 'draft_requested') {
      await appendAgentEvent(db, transaction, input.projectId, input.nodeKey, {
        event_type: 'draft_requested',
        payload_json: {
          requested_by: userId,
          ...(input.deliverableId != null ? { deliverable_id: input.deliverableId } : {}),
          ...(input.deliverableName ? { deliverable_name: input.deliverableName } : {}),
          ...(input.note ? { note: input.note } : {}),
        },
      });
    } else {
      await assertUpstreamReviews(db, input.projectId, input, transaction);
      await appendAgentEvent(db, transaction, input.projectId, input.nodeKey, {
        event_type: 'review_requested',
        payload_json: {
          requested_by: userId,
          ...(input.note ? { note: input.note } : {}),
        },
      });
    }
  });

  return {
    ok: true,
    projectId: input.projectId,
    nodeKey: input.nodeKey,
    eventType: input.eventType,
    createdAt,
  };
}

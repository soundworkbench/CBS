import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { AttachmentContext } from '../../../../workbench-shell/src/shared/server-registry';
import type { IpdActor } from '../../shared/ipd/index';
import { verificationFields } from '../../shared/ipd/deliverableProgress';
import { projectScope } from '../project-scope';
import { appendAgentEvent } from './agent-events';
import { fileDetailsByDeliverable, getDeliverableFile } from './deliverable-attachments';
import { assertReviewEditable, assertUpstreamReviews } from './formal-review-state';
import { buildLockTxOpts, IpdServiceError, requireCollection, toPlainRow } from './ipd-error';
import { mapWorkflowNodeRow, normalizeIpdNodeStatus } from './ipd-mappers';
import { supportsLocalDeliverables } from './node-deliverables';
import { hasDeliverablePayload, matchesNodeStage } from './project-docs-service';

const DANGEROUS_INLINE_EXTS = new Set([
  '.html', '.htm', '.xhtml', '.svg', '.svgz', '.js', '.mjs', '.cjs', '.xml', '.swf', '.mht', '.mhtml',
]);
const DANGEROUS_INLINE_MIME_RE = /(?:html|svg|javascript|ecmascript|xml)/i;

const INLINE_TEXT_EXT_MIME: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
};

const INLINE_BINARY_EXT_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const DeliverableIdSchema = z
  .union([
    z.number().int().positive(),
    z
      .string()
      .trim()
      .regex(/^[1-9]\d{0,18}$/)
      .refine((v) => v.length < 19 || v <= '9223372036854775807'),
  ])
  .transform((v) => (Number.isSafeInteger(Number(v)) ? Number(v) : String(v)));

const DeliverablePreviewQuerySchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    deliverableId: DeliverableIdSchema,
    attachmentId: z.string().uuid().optional(),
    download: z.boolean().optional(),
  })
  .strict();

const BatchSubmitInputSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    stage: z.string().trim().min(1).max(80).optional(),
    deliverableIds: z.array(DeliverableIdSchema).min(1).max(200).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.stage) || Boolean(v.deliverableIds?.length), {
    message: '必须提供 stage 或 deliverableIds',
  });

export interface DeliverablePreviewResponseDto {
  contentType: string;
  disposition: 'inline' | 'attachment';
  filename: string;
  body: Buffer;
  sandboxCsp: boolean;
}

export interface BatchSubmitSkippedItemDto {
  deliverableId: number | string | null;
  nodeKey?: string;
  deliverableName?: string;
  status?: string;
  reason: string;
}

export interface BatchSubmitStageResultDto {
  projectId: string;
  stage: string | null;
  submittedIds: Array<number | string>;
  submittedCount: number;
  skipped: BatchSubmitSkippedItemDto[];
  skippedCount: number;
  eventsEmitted: number;
}

function fileExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

function safeDispositionName(raw: string, fallback = 'document'): string {
  const cleaned = raw.replace(/[\r\n"\\/]+/g, '_').trim();
  return cleaned || fallback;
}

export async function previewProjectDeliverable(
  db: Database,
  rawInput: unknown,
  ctx?: AttachmentContext,
): Promise<DeliverablePreviewResponseDto> {
  const parsed = DeliverablePreviewQuerySchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `预览参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
    );
  }
  const { projectId, deliverableId, attachmentId } = parsed.data;
  await projectScope(db)?.requireProject(projectId);

  const projRow = await requireCollection(db, 'rd_projects').model.findOne({
    where: { work_item_id: projectId },
  });
  const project = toPlainRow(projRow);
  if (!project.work_item_id || project.deleted_at) {
    throw new IpdServiceError('PROJECT_NOT_FOUND', 404, '项目不存在');
  }

  const delivRow = await requireCollection(db, 'rd_node_deliverables').model.findOne({
    where: { id: deliverableId, project_work_item_id: projectId },
  });
  const deliverable = toPlainRow(delivRow);
  if (!deliverable.id) {
    throw new IpdServiceError('DELIVERABLE_NOT_FOUND', 404, '项目中未找到该交付件');
  }

  if (!attachmentId) {
    const md = typeof deliverable.content_markdown === 'string' ? deliverable.content_markdown : '';
    if (md.trim()) {
      const name = safeDispositionName(String(deliverable.deliverable_name ?? 'document')) + '.md';
      return {
        contentType: 'text/markdown; charset=utf-8',
        disposition: 'inline',
        filename: name,
        body: Buffer.from(md, 'utf8'),
        sandboxCsp: false,
      };
    }
  }

  const filesMap = await fileDetailsByDeliverable(db, [deliverable]);
  const activeFiles = filesMap.get(String(deliverable.id)) ?? [];
  const target = attachmentId
    ? activeFiles.find((f) => f.id === attachmentId)
    : activeFiles[0];
  if (!target) {
    throw new IpdServiceError(
      attachmentId ? 'ATTACHMENT_NOT_FOUND' : 'PREVIEW_CONTENT_EMPTY',
      404,
      attachmentId ? '该交付件下未找到指定附件' : '该交付件暂无可预览的正文或附件',
    );
  }

  const { record, content } = await getDeliverableFile(db, ctx, target.id);
  const filename = safeDispositionName(record.filename || target.filename, 'attachment');
  const ext = fileExtension(filename);
  const declaredMime = String(record.mimeType || target.mimeType || '').toLowerCase();
  const body = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (parsed.data.download) {
    return { contentType: 'application/octet-stream', disposition: 'attachment', filename, body, sandboxCsp: true };
  }

  // Stored XSS defense: NEVER return inline for html/svg/js/xml
  if (DANGEROUS_INLINE_EXTS.has(ext) || DANGEROUS_INLINE_MIME_RE.test(declaredMime)) {
    return {
      contentType: 'application/octet-stream',
      disposition: 'attachment',
      filename,
      body,
      sandboxCsp: true,
    };
  }

  if (INLINE_TEXT_EXT_MIME[ext]) {
    return {
      contentType: INLINE_TEXT_EXT_MIME[ext],
      disposition: 'inline',
      filename,
      body,
      sandboxCsp: false,
    };
  }

  if (INLINE_BINARY_EXT_MIME[ext]) {
    return {
      contentType: INLINE_BINARY_EXT_MIME[ext],
      disposition: 'inline',
      filename,
      body,
      sandboxCsp: true,
    };
  }

  return {
    contentType: 'application/octet-stream',
    disposition: 'attachment',
    filename,
    body,
    sandboxCsp: true,
  };
}

export async function batchSubmitStageDeliverables(
  db: Database,
  rawInput: unknown,
  actor: IpdActor,
): Promise<BatchSubmitStageResultDto> {
  const userId = String(actor.userId ?? '').trim();
  if (!userId) {
    throw new IpdServiceError('UNAUTHENTICATED', 401, '请先登录后再执行操作');
  }
  const parsed = BatchSubmitInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `批量提审参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
    );
  }
  const { projectId, stage, deliverableIds } = parsed.data;
  await projectScope(db)?.requireProject(projectId);
  if (projectScope(db)?.canWriteDeliverables(userId) === false) {
    throw new IpdServiceError('FORBIDDEN_WRITE_ROLE', 403, '无权修改项目交付件');
  }

  const eligibleStatuses = new Set(['draft', 'pending', 'returned']);

  return db.sequelize.transaction(async (transaction: unknown) => {
    const lockOpts = buildLockTxOpts(transaction);
    const projRow = await requireCollection(db, 'rd_projects').model.findOne({
      where: { work_item_id: projectId },
      ...lockOpts,
    });
    const project = toPlainRow(projRow);
    if (!project.work_item_id || project.deleted_at) {
      throw new IpdServiceError('PROJECT_NOT_FOUND', 404, '项目不存在');
    }
    if (project.status === 'archived') {
      throw new IpdServiceError('PROJECT_ARCHIVED', 409, '项目已归档');
    }
    if (!supportsLocalDeliverables(project)) {
      throw new IpdServiceError('NODE_READONLY', 409, '当前项目不支持提交交付件');
    }

    const rawNodes = await requireCollection(db, 'rd_workflow_nodes').model.findAll({
      where: { project_work_item_id: projectId },
      order: [['id', 'ASC']],
      ...lockOpts,
    });
    const activeNodes = rawNodes
      .map(toPlainRow)
      .filter((r) => !r.archived && !r.deleted_at && !r.is_tailored_out);
    const nodeByKey = new Map(activeNodes.map((n) => [String(n.node_key), n]));

    const stageNodeKeys = new Set<string>();
    if (stage) {
      for (const n of activeNodes) {
        if (matchesNodeStage(mapWorkflowNodeRow(n), stage)) {
          stageNodeKeys.add(String(n.node_key));
        }
      }
      if (!stageNodeKeys.size) {
        throw new IpdServiceError('STAGE_NOT_FOUND', 404, `项目中未找到阶段 ${stage} 的有效节点`);
      }
    }

    const delivModel = requireCollection(db, 'rd_node_deliverables').model;
    const allDelivRows = (
      await delivModel.findAll({
        where: { project_work_item_id: projectId },
        order: [['id', 'ASC']],
        ...lockOpts,
      })
    ).map(toPlainRow);

    const filesMap = await fileDetailsByDeliverable(db, allDelivRows, transaction);
    const skipped: BatchSubmitSkippedItemDto[] = [];
    const candidates: Record<string, unknown>[] = [];

    if (deliverableIds?.length) {
      const byId = new Map(allDelivRows.map((r) => [String(r.id), r]));
      const seen = new Set<string>();
      for (const reqId of deliverableIds) {
        const key = String(reqId);
        if (seen.has(key)) continue;
        seen.add(key);
        const row = byId.get(key);
        if (!row) {
          skipped.push({ deliverableId: reqId, reason: 'not_found' });
          continue;
        }
        if (stage && !stageNodeKeys.has(String(row.node_key))) {
          skipped.push({
            deliverableId: row.id as number | string,
            nodeKey: String(row.node_key),
            deliverableName: String(row.deliverable_name ?? ''),
            status: String(row.status ?? ''),
            reason: 'stage_mismatch',
          });
          continue;
        }
        candidates.push(row);
      }
    } else {
      for (const row of allDelivRows) {
        if (stageNodeKeys.has(String(row.node_key))) {
          candidates.push(row);
        }
      }
    }

    const toSubmit: Record<string, unknown>[] = [];
    const distinctNodesToCheck = new Set<string>();

    for (const row of candidates) {
      const id = row.id as number | string;
      const nodeKey = String(row.node_key ?? '');
      const deliverableName = String(row.deliverable_name ?? '');
      const status = String(row.status ?? 'pending');
      const node = nodeByKey.get(nodeKey);

      if (!node || ['done', 'skipped'].includes(normalizeIpdNodeStatus(node.status))) {
        skipped.push({ deliverableId: id, nodeKey, deliverableName, status, reason: 'node_readonly' });
        continue;
      }
      if (!eligibleStatuses.has(status)) {
        skipped.push({
          deliverableId: id,
          nodeKey,
          deliverableName,
          status,
          reason: status === 'submitted' || status === 'verified' ? 'already_submitted' : 'status_not_eligible',
        });
        continue;
      }
      const files = filesMap.get(String(id)) ?? [];
      if (!hasDeliverablePayload(row, files.length)) {
        skipped.push({ deliverableId: id, nodeKey, deliverableName, status, reason: 'empty_content' });
        continue;
      }
      toSubmit.push(row);
      distinctNodesToCheck.add(nodeKey);
    }

    for (const nodeKey of distinctNodesToCheck) {
      await assertReviewEditable(db, projectId, nodeKey, transaction);
      await assertUpstreamReviews(db, projectId, { nodeKey }, transaction);
    }

    const auditCol = db.getCollection('rd_node_audit_logs');
    const submittedIds: Array<number | string> = [];

    for (const row of toSubmit) {
      const id = row.id as number | string;
      const nodeKey = String(row.node_key ?? '');
      const currentVersion = Number(row.lock_version ?? 1);
      const nextVersion = currentVersion + 1;
      const patch = { ...verificationFields('submitted'), lock_version: nextVersion };

      const [updated] = await delivModel.update(patch, {
        where: {
          id,
          project_work_item_id: projectId,
          node_key: nodeKey,
          lock_version: currentVersion,
        },
        transaction,
      });
      if (updated !== 1) {
        throw new IpdServiceError('VERSION_CONFLICT', 409, `交付件 ${String(row.deliverable_name ?? id)} 版本冲突，请刷新后重试`);
      }

      await appendAgentEvent(db, transaction, projectId, nodeKey, {
        event_type: 'deliverable_submitted',
        payload_json: {
          deliverable_id: id,
          deliverable_name: row.deliverable_name,
          lock_version: nextVersion,
        },
      });

      if (auditCol?.model) {
        await auditCol.model.create(
          {
            project_work_item_id: projectId,
            node_key: nodeKey,
            action: 'deliverable_bound',
            actor_user_id: userId,
            actor_role: actor.role || '研发工程师',
            source_channel: 'workbench',
            before_json: { status: row.status, lockVersion: currentVersion },
            after_json: {
              deliverableId: id,
              deliverableName: row.deliverable_name,
              status: 'submitted',
              lockVersion: nextVersion,
              batch: true,
            },
            idempotency_key: null,
          },
          { transaction },
        );
      }

      submittedIds.push(id);
    }

    return {
      projectId,
      stage: stage ?? null,
      submittedIds,
      submittedCount: submittedIds.length,
      skipped,
      skippedCount: skipped.length,
      eventsEmitted: submittedIds.length,
    };
  });
}

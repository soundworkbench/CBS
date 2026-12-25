import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import type { Database } from '@nocobase/database';
import { MAX_ATTACHMENT_BYTES, upload } from '../../../../../workbench-shell/src/shared/attachments';
import { deliverableMime, maxDeliverableBytes } from '../../../shared/ipd/deliverableFiles';
import { verificationFields } from '../../../shared/ipd/deliverableProgress';
import { appendAgentEvent } from '../../ipd/agent-events';
import { attachFile, filesByDeliverable, removeFile, runQuickDeliverablePrecheck } from '../../ipd/deliverable-attachments';
import { assertReviewEditable, assertUpstreamReviews } from '../../ipd/formal-review-state';
import { assertZeroPiiPayload, buildLockTxOpts, requireCollection, toPlainRow } from '../../ipd/ipd-error';
import { normalizeIpdNodeStatus } from '../../ipd/ipd-mappers';
import { refreshDeliverableProgress } from '../../ipd/ipd-node-collab-service';
import { loadProjectAndActiveNode } from '../../ipd/node-agent-drawer-service';
import { isLocalOrdinaryNode, supportsLocalDeliverables } from '../../ipd/node-deliverables';
import { deliverableFormats, nodeTemplate } from '../../ipd/non-gate-deliverables';
import { projectScope } from '../../project-scope';
import { McpServiceError, type McpAuthenticatedContext } from '../types';

interface AttachmentInput {
  project_id: string;
  node_key: string;
  deliverable_id: number | string;
  file_name: string;
  content_base64: string;
  mime_type?: string;
  note?: string;
  lock_version?: number;
}

const maxEncodedLength = 4 * Math.ceil(maxDeliverableBytes / 3);
const dataPrefix = /^data:(?:[\w.+-]+\/[\w.+-]+)?(?:;charset=[\w-]+)?;base64,/i;

function invalid(message: string): never {
  throw new McpServiceError('INVALID_INPUT', 400, message);
}

function checkedFile(input: AttachmentInput) {
  const filename = input.file_name.normalize('NFKC').trim();
  assertZeroPiiPayload({ filename, mimeType: input.mime_type, note: input.note }, '附件信息');
  // Reject path components instead of silently overwriting a file with the same basename.
  if (!upload.shape.filename.safeParse(filename).success || /[:*?"<>|]|\p{Cf}/u.test(filename) ||
      !/^.+\.(pptx|xlsx|docx|pdf|csv|zip|md|txt|png|jpe?g)$/i.test(filename)) {
    invalid('附件文件名或扩展名不合法');
  }
  const raw = input.content_base64;
  const prefix = dataPrefix.exec(raw.slice(0, 256))?.[0] ?? '';
  if (raw.length - prefix.length > maxEncodedLength) {
    throw new McpServiceError('ATTACHMENT_TOO_LARGE', 413, '附件不能超过 30 MB');
  }
  const contentBase64 = raw.slice(prefix.length);
  if (!contentBase64 || contentBase64.length % 4 !== 0) invalid('附件 Base64 无效');
  const buffer = Buffer.from(contentBase64, 'base64');
  if (!buffer.byteLength || buffer.byteLength > maxDeliverableBytes || buffer.toString('base64') !== contentBase64) {
    invalid('附件为空、超过 30 MB 或 Base64 无效');
  }
  // Use the same MIME mapping as the web uploader, never a caller-supplied media type.
  const mime = deliverableMime(filename);
  const head = buffer.toString('hex', 0, 8);
  const valid = mime === 'application/pdf' ? head.startsWith('255044462d')
    : mime === 'application/octet-stream' ? head.startsWith('504b0304') || head.startsWith('504b0506')
    : mime === 'image/png' ? head === '89504e470d0a1a0a'
    : mime === 'image/jpeg' ? head.startsWith('ffd8ff')
    : mime === 'text/plain' && !buffer.includes(0) && isUtf8(buffer);
  if (!valid) invalid('附件格式与文件名不符');
  if (buffer.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new McpServiceError('ATTACHMENT_TOO_LARGE', 413, '超过共享附件服务上限（' + MAX_ATTACHMENT_BYTES + ' 字节）');
  }
  return {
    file: { filename, contentBase64 }, sizeBytes: buffer.byteLength,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    text: mime === 'text/plain' && buffer.byteLength <= 200_000 ? buffer.toString('utf8') : undefined,
  };
}

export async function uploadNodeAttachment(
  db: Database, input: AttachmentInput, auth: McpAuthenticatedContext, transaction: unknown,
) {
  const { project_id, node_key, deliverable_id, note } = input;
  await projectScope(db)?.requireProject(project_id);
  const { project, node } = await loadProjectAndActiveNode(db, project_id, node_key, transaction);
  const model = requireCollection(db, 'rd_node_deliverables').model;
  const where = { project_work_item_id: project_id, node_key, id: deliverable_id };
  const row = toPlainRow(await model.findOne({ where, ...buildLockTxOpts(transaction) }));
  if (String(row.id) !== String(deliverable_id) || row.project_work_item_id !== project_id || row.node_key !== node_key) {
    throw new McpServiceError('DELIVERABLE_NOT_FOUND', 404, '节点下不存在该交付件');
  }
  if (row.artifact_kind === 'vault_file_3d' || row.auto_check_rule === 'vault_released') {
    throw new McpServiceError('ATTACHMENT_FORBIDDEN', 403, '受控图档不可通过节点附件上传');
  }
  if (!supportsLocalDeliverables(project) || ['done', 'skipped'].includes(normalizeIpdNodeStatus(node.status))) {
    throw new McpServiceError('NODE_READONLY', 409, '仅可修改有效项目未完成节点的交付件');
  }
  const version = Number(row.lock_version ?? 1);
  if (input.lock_version !== undefined && input.lock_version !== version) {
    throw new McpServiceError('VERSION_CONFLICT', 409, '交付件版本冲突');
  }
  await assertReviewEditable(db, project_id, node_key, transaction);
  const { file, sizeBytes, sha256, text } = checkedFile(input);
  const template = await nodeTemplate(db, project, transaction);
  const quickPrecheck = isLocalOrdinaryNode(project, node) ? runQuickDeliverablePrecheck({
    file, allowedExtensions: deliverableFormats(node, String(row.deliverable_name), template),
  }) : undefined;
  const status = quickPrecheck?.passed === false ? 'draft' : 'submitted';
  if (status === 'submitted') await assertUpstreamReviews(db, project_id, { nodeKey: node_key }, transaction);

  const entityId = String(row.id);
  const previous = (await filesByDeliverable(db, [row], transaction)).get(entityId) ?? [];
  const retired = previous.filter(item => item.filename === file.filename);
  const active = previous.filter(item => item.filename !== file.filename).map(item => item.id);
  const ctx = { state: {
    currentUser: { id: auth.userId }, currentRoles: [...auth.roles],
    currentRole: auth.roles.length > 1 ? '__union__' : auth.roles[0],
  } };
  const uploaded = await attachFile(db, ctx, auth.userId, entityId, file);
  const attachmentId = uploaded.file.id;
  try {
    const [affected] = await model.update({
      ...verificationFields(status), active_attachment_ids: [...active, attachmentId],
      bound_by_user_id: auth.userId, bound_by_role: auth.roles[0], lock_version: version + 1,
      precheck_meta: { uploadedBy: auth.userId, uploadedAt: new Date().toISOString(), quickPrecheck },
      ...(note !== undefined && { note }),
      ...(text !== undefined && { content_markdown: text }),
      ...(text === undefined && retired.length && deliverableMime(file.filename) === 'text/plain' && { content_markdown: '' }),
    }, { where: { ...where, lock_version: version }, transaction });
    if (affected !== 1) throw new McpServiceError('VERSION_CONFLICT', 409, '交付件版本冲突');
    const progress = await refreshDeliverableProgress(db, project, node, transaction, template);
    if (status === 'submitted') {
      await appendAgentEvent(db, transaction, project_id, node_key, {
        event_type: 'deliverable_submitted',
        payload_json: { deliverable_id: row.id, deliverable_name: row.deliverable_name, lock_version: version + 1 },
      });
    }
    await requireCollection(db, 'rd_node_audit_logs').model.create({
      project_work_item_id: project_id, node_key, actor_user_id: auth.userId, actor_role: auth.roles[0],
      source_channel: 'mcp', action: 'deliverable_bound', idempotency_key: null,
      before_json: { lockVersion: version, retiredAttachmentIds: retired.map(item => item.id) },
      after_json: {
        deliverableId: row.id, attachmentId, filename: file.filename, sizeBytes, sha256,
        status, lockVersion: version + 1, progressDone: progress.progressDone,
      },
    }, { transaction });
    return {
      targetId: attachmentId,
      data: {
        project_id, node_key, deliverable_id: row.id, attachment_id: attachmentId,
        filename: file.filename, size_bytes: sizeBytes, status, lock_version: version + 1,
        progress_done: progress.progressDone, progress_total: progress.progressTotal,
        node_lock_version: progress.nextLockVersion, quick_precheck: quickPrecheck,
      },
      onRollback: uploaded.rollback,
      onCommit: () => Promise.allSettled(retired.map(item => removeFile(db, ctx, auth.userId, entityId, item.id))),
    };
  } catch (error) {
    // The shell commits independently, before writeTool has received the rollback hook.
    await uploaded.rollback();
    throw error;
  }
}

import { canPlmAction } from '../rbac-policy';
import { createHash } from 'node:crypto';
import { parseReviewNodeCommentId } from '../../shared/collab-ops/reviewNode';
import { notifyReviewComment } from './review-comment-notices';
import type { Database } from '@nocobase/database';
import { buildLockTxOpts, runInTransaction } from '../ipd/ipd-error';
import {
  buildEntityDeepLink,
  COMMENT_DELETED_PLACEHOLDER,
  COMMENT_MAX_BODY_LENGTH,
  CommentCreateRequestSchema,
  CommentListRequestSchema,
  type CollabCommentRecord,
  type CollabEntityType,
  type CommentCreateResponse,
  type CommentDeleteResponse,
  type CommentListResponse,
  type CommentMention,
  type FeishuDispatchOutcome,
} from '../../shared/collab-ops/index';
import {
  assertNoContactPii,
  CollabOpsError,
  containsEmailOrPhonePii,
  requireCollabCollection,
  resolveSafeAuthorName,
  sanitizePlainText,
  toIsoTimestamp,
  toPlainRow,
} from './errors';
import {
  buildMentionFeishuCard,
  dispatchFeishuCardSafely,
  readFeishuGuardPolicy,
  toPolicySnapshot,
  type FeishuDispatchOptions,
} from './feishu-dispatch-guard';

export interface CollabActor {
  userId: string;
  name: string;
  roles: string[];
}

const TEXT_MENTION_RE = /(?:^|[\s,，。；;、:：(（])@([A-Za-z0-9_\u4e00-\u9fa5-]{1,40})/g;

/**
 * Extracts `@name` / `@role` display tokens from plain comment text without matching email addresses.
 */
export function extractTextMentionTokens(plainText: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  TEXT_MENTION_RE.lastIndex = 0;
  while ((match = TEXT_MENTION_RE.exec(plainText)) !== null) {
    const token = (match[1] ?? '').trim();
    if (!token || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

/**
 * Normalizes and deduplicates structured + text-parsed mentions.
 * Strictly persists ONLY `{ userId, displayName, feishuOpenId }` — never emails or phone numbers.
 */
export function normalizeAndDedupeMentions(
  structured: Array<{ userId: string; displayName: string; feishuOpenId?: string | null }>,
  plainBody: string,
): CommentMention[] {
  const result: CommentMention[] = [];
  const seenKeys = new Set<string>();
  const seenNames = new Set<string>();

  for (const item of structured) {
    const cleanName = sanitizePlainText(item.displayName).slice(0, 80);
    if (!cleanName) continue;
    assertNoContactPii(cleanName, '被 @ 人员称谓');
    const cleanUserId = String(item.userId).trim();
    if (!cleanUserId) continue;
    assertNoContactPii(cleanUserId, '被 @ 人员标识');

    const rawOpenId =
      typeof item.feishuOpenId === 'string' && item.feishuOpenId.trim()
        ? item.feishuOpenId.trim()
        : null;
    if (rawOpenId) {
      assertNoContactPii(rawOpenId, '飞书接收标识');
    }

    const dedupeKey = rawOpenId ? `open:${rawOpenId}` : `uid:${cleanUserId}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    seenNames.add(cleanName);

    result.push({
      userId: cleanUserId,
      displayName: cleanName,
      feishuOpenId: rawOpenId,
    });
  }

  for (const token of extractTextMentionTokens(plainBody)) {
    if (seenNames.has(token)) continue;
    if (containsEmailOrPhonePii(token)) continue;
    const dedupeKey = `name:${token}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    seenNames.add(token);
    result.push({
      userId: `mention:${token}`,
      displayName: token,
      feishuOpenId: null,
    });
  }

  return result;
}

function parseMentionsFromRow(raw: unknown): CommentMention[] {
  if (!Array.isArray(raw)) return [];
  const out: CommentMention[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const userId = typeof e.userId === 'string' || typeof e.userId === 'number' ? String(e.userId).trim() : '';
    const displayName = typeof e.displayName === 'string' ? e.displayName.trim() : '';
    const feishuOpenId =
      typeof e.feishuOpenId === 'string' && e.feishuOpenId.trim()
        ? e.feishuOpenId.trim()
        : null;
    if (!userId || !displayName) continue;
    if (containsEmailOrPhonePii(displayName)) continue;
    out.push({ userId, displayName, feishuOpenId });
  }
  return out;
}

function mapCommentRow(rawRow: unknown): CollabCommentRecord {
  const row = toPlainRow(rawRow);
  const isDeleted = Boolean(row.is_deleted);
  const createdAt = toIsoTimestamp(row.created_at ?? row.createdAt);
  const updatedAt = toIsoTimestamp(row.updated_at ?? row.updatedAt ?? createdAt);
  const parentRaw = row.parent_comment_id;
  const parentCommentId =
    parentRaw !== undefined && parentRaw !== null && Number.isFinite(Number(parentRaw))
      ? Number(parentRaw)
      : null;

  return {
    id: Number(row.id),
    entityType: String(row.entity_type) as CollabEntityType,
    entityId: String(row.entity_id),
    parentCommentId,
    body: isDeleted ? COMMENT_DELETED_PLACEHOLDER : String(row.body ?? ''),
    mentions: isDeleted ? [] : parseMentionsFromRow(row.mentions_json),
    authorUserId: String(row.author_user_id ?? ''),
    authorName: resolveSafeAuthorName({ nickname: String(row.author_name ?? '') }, String(row.author_user_id ?? '')),
    isDeleted,
    createdAt,
    updatedAt,
  };
}

function toDbUserId(userId: string): number | string {
  const trimmed = userId.trim();
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isSafeInteger(num) && num > 0) return num;
  }
  return trimmed;
}

export function commentStorageKey(type: CollabEntityType, id: string, projectId?: string): string {
  if (type === 'review_node') {
    const parts = parseReviewNodeCommentId(id);
    if (!parts || (projectId !== undefined && parts[0] !== projectId)) {
      throw new CollabOpsError('INVALID_COMMENT_SCOPE', 400, '节点评论必须指定所属项目与节点');
    }
    // Keep the combined key within the existing 128-character storage limit.
    if (id.length > 128) return createHash('sha256').update(id).digest('hex');
  } else if (id.length > 128) {
    throw new CollabOpsError('INVALID_COMMENT_INPUT', 400, '评论对象标识过长');
  }
  return id;
}

async function assertReviewProjectWritable(db: Database, projectId: string, transaction?: unknown) {
  const project = await requireCollabCollection(db, 'rd_projects').model.findOne({
    where: { work_item_id: projectId },
    ...buildLockTxOpts(transaction),
  });
  if (!project) throw new CollabOpsError('PROJECT_NOT_FOUND', 404, '未找到所属项目');
  const row = toPlainRow(project);
  if (row.source !== 'native') {
    throw new CollabOpsError('PROJECT_READONLY_MEEGLE', 409, '外部同步项目只读，不能发表或撤回节点评论');
  }
  return row;
}

export async function listComments(
  db: Database,
  rawInput: unknown,
): Promise<CommentListResponse> {
  const parsed = CommentListRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new CollabOpsError(
      'INVALID_COMMENT_QUERY',
      400,
      `评论查询参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues.slice(0, 6) },
    );
  }
  const { entityType, entityId, page, pageSize } = parsed.data;
  const storageKey = commentStorageKey(entityType, entityId);
  const col = requireCollabCollection(db, 'rd_comments');

  const rows = await col.model.findAll({
    where: {
      entity_type: entityType,
      entity_id: storageKey,
    },
  });

  const mapped = rows
    .map(row => ({ ...mapCommentRow(row), entityId }))
    .sort((a, b) => {
      const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      if (timeDiff !== 0) return timeDiff;
      return a.id - b.id;
    });

  const total = mapped.length;
  const start = (page - 1) * pageSize;
  const items = mapped.slice(start, start + pageSize);

  return {
    items,
    total,
    page,
    pageSize,
    hasMore: start + items.length < total,
  };
}

export async function createComment(
  db: Database,
  rawInput: unknown,
  actor: CollabActor,
  options: FeishuDispatchOptions & { baseUrl?: string; transaction?: unknown } = {},
): Promise<CommentCreateResponse> {
  if (!actor.userId) {
    throw new CollabOpsError('UNAUTHORIZED', 401, '请先登录后再发表评论');
  }

  // Enforce raw length check before stripping tags so excessively large payloads fail fast with 400
  if (rawInput && typeof rawInput === 'object' && typeof (rawInput as any).body === 'string') {
    const rawTrimmed = (rawInput as any).body.trim();
    if (rawTrimmed.length > COMMENT_MAX_BODY_LENGTH) {
      throw new CollabOpsError(
        'COMMENT_BODY_TOO_LONG',
        400,
        `评论内容不得超过 ${COMMENT_MAX_BODY_LENGTH} 字`,
        { maxLength: COMMENT_MAX_BODY_LENGTH, actualLength: rawTrimmed.length },
      );
    }
  }

  const parsed = CommentCreateRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new CollabOpsError(
      'INVALID_COMMENT_INPUT',
      400,
      `发表评论参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues.slice(0, 6) },
    );
  }
  const input = parsed.data;
  const storageKey = commentStorageKey(input.entityType, input.entityId, input.projectId);
  let reviewProject;
  if (input.entityType === 'review_node') {
    if (!input.projectId) throw new CollabOpsError('INVALID_COMMENT_SCOPE', 400, '节点评论必须指定所属项目');
    reviewProject = await assertReviewProjectWritable(db, input.projectId, options.transaction);
  }

  // Reject PII in raw input before sanitization so email/phone inside tags cannot bypass audit
  assertNoContactPii(input.body, '评论内容');

  const cleanBody = sanitizePlainText(input.body);
  if (!cleanBody) {
    throw new CollabOpsError('INVALID_COMMENT_INPUT', 400, '评论纯文本内容不能为空（禁止纯脚本或空标签）');
  }
  if (cleanBody.length > COMMENT_MAX_BODY_LENGTH) {
    throw new CollabOpsError(
      'COMMENT_BODY_TOO_LONG',
      400,
      `评论内容不得超过 ${COMMENT_MAX_BODY_LENGTH} 字`,
    );
  }
  assertNoContactPii(cleanBody, '评论内容');

  const safeAuthorName = resolveSafeAuthorName({ nickname: actor.name }, actor.userId);
  // Node notifications use host accounts. Never persist or route to a caller-supplied channel ID.
  const mentions = normalizeAndDedupeMentions(reviewProject
    ? input.mentions.map(({ userId, displayName }) => ({ userId, displayName })) : input.mentions, cleanBody);

  const col = requireCollabCollection(db, 'rd_comments');

  if (input.parentCommentId !== undefined && input.parentCommentId !== null) {
    const parentRow = await col.model.findOne({ where: { id: input.parentCommentId } });
    if (!parentRow) {
      throw new CollabOpsError('PARENT_COMMENT_NOT_FOUND', 404, '回复的父评论不存在');
    }
    const parentPlain = toPlainRow(parentRow);
    if (
      String(parentPlain.entity_type) !== input.entityType ||
      String(parentPlain.entity_id) !== storageKey
    ) {
      throw new CollabOpsError(
        'PARENT_COMMENT_MISMATCH',
        400,
        '父评论不属于当前对象，禁止跨对象回复',
      );
    }
  }

  const now = options.now ?? new Date();
  const created = await col.model.create({
    entity_type: input.entityType,
    entity_id: storageKey,
    // Long node keys are hashed, so their project cannot be recovered from entity_id.
    project_id: input.entityType === 'review_node' ? input.projectId : null,
    parent_comment_id: input.parentCommentId ?? null,
    body: cleanBody,
    mentions_json: mentions,
    author_user_id: toDbUserId(actor.userId),
    author_name: safeAuthorName,
    is_deleted: false,
    created_at: now,
    updated_at: now,
  }, { transaction: options.transaction });

  const comment = { ...mapCommentRow(created), entityId: input.entityId };
  if (reviewProject) {
    const notify = () => notifyReviewComment(db, {
      project: reviewProject, nodeKey: parseReviewNodeCommentId(input.entityId)![1],
      commentId: String(comment.id), authorId: comment.authorUserId, authorName: comment.authorName,
      body: cleanBody, mentions, dryRun: input.dryRun,
    });
    const tx = options.transaction as { afterCommit?: (callback: () => void) => void } | undefined;
    if (tx?.afterCommit) tx.afterCommit(notify);
    else notify();
    return { comment, dispatches: [], policySnapshot: toPolicySnapshot(readFeishuGuardPolicy(options.env)) };
  }
  const deepLink = buildEntityDeepLink(comment.entityType, comment.entityId, {
    baseUrl: options.baseUrl,
    projectId: input.projectId,
    commentId: comment.id,
  });

  const dispatches: FeishuDispatchOutcome[] = [];
  for (let i = 0; i < mentions.length; i++) {
    const mention = mentions[i]!;
    const card = buildMentionFeishuCard({
      entityType: comment.entityType,
      entityId: storageKey,
      entityTitle: input.entityTitle,
      authorName: comment.authorName,
      recipientName: mention.displayName,
      commentExcerpt: comment.body,
      deepLink,
    });
    const targetKey = mention.feishuOpenId ?? mention.userId;
    const dedupeKey = `comment:${comment.id}:mention:${targetKey}`;
    const outcome = await dispatchFeishuCardSafely(
      db,
      {
        dedupeKey,
        entityType: comment.entityType,
        entityId: storageKey,
        escalationLevel: 'L1_soon',
        recipientName: mention.displayName,
        recipientOpenId: mention.feishuOpenId,
        deepLink,
        card,
        dryRun: input.dryRun,
        metadata: {
          kind: 'comment_mention',
          commentId: comment.id,
          authorUserId: comment.authorUserId,
          authorName: comment.authorName,
        },
      },
      options,
    );
    dispatches.push(outcome);
  }

  const policy = readFeishuGuardPolicy(options.env);
  return {
    comment,
    dispatches,
    policySnapshot: toPolicySnapshot(policy),
  };
}

export async function deleteComment(
  db: Database,
  commentId: number,
  actor: CollabActor,
): Promise<CommentDeleteResponse> {
  if (!actor.userId) {
    throw new CollabOpsError('UNAUTHORIZED', 401, '请先登录后再撤回评论');
  }
  if (!Number.isInteger(commentId) || commentId <= 0) {
    throw new CollabOpsError('INVALID_COMMENT_ID', 400, '评论 ID 无效');
  }

  return runInTransaction(db, async transaction => {
    const col = requireCollabCollection(db, 'rd_comments');
    const existing = await col.model.findOne({ where: { id: commentId }, ...buildLockTxOpts(transaction) });
    if (!existing) {
      throw new CollabOpsError('COMMENT_NOT_FOUND', 404, `未找到评论 #${commentId}`);
    }

    const plain = toPlainRow(existing);
    const isAuthor = String(plain.author_user_id) === String(actor.userId);
    const hasPrivilegedRole = canPlmAction('collab.delete', actor.roles);

    if (!isAuthor && !hasPrivilegedRole) {
      throw new CollabOpsError(
        'FORBIDDEN',
        403,
        '仅评论作者本人或具备 rd_builder 权限的管理员可撤回该评论',
        { commentId },
      );
    }

    if (plain.entity_type === 'review_node') {
      const legacyOwner = parseReviewNodeCommentId(String(plain.entity_id))?.[0];
      const owner = plain.project_id ?? legacyOwner;
      if (!owner || (legacyOwner && owner !== legacyOwner)) {
        throw new CollabOpsError('INVALID_COMMENT_SCOPE', 409, '无法确认节点评论所属项目，不能撤回');
      }
      await assertReviewProjectWritable(db, owner, transaction);
    }

    if (Boolean(plain.is_deleted)) {
      return {
        comment: mapCommentRow(plain),
        retracted: false,
      };
    }

    const now = new Date();
    await col.model.update(
      {
        is_deleted: true,
        updated_at: now,
      },
      { where: { id: commentId }, transaction },
    );

    const updated = await col.model.findOne({ where: { id: commentId }, transaction });
    return {
      comment: mapCommentRow(updated ?? { ...plain, is_deleted: true, updated_at: now }),
      retracted: true,
    };
  });
}

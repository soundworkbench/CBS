import type { Database } from '@nocobase/database';
import type { CommentMention } from '../../shared/collab-ops';
import { redactFreeTextPii } from '../ai-prereview/errors';
import { readAccountLookup } from '../ipd/employee-directory-service';
import { parseJsonObject, toPlainRow } from '../ipd/ipd-error';
import { sendFeishuNotice, workItemNotificationApp, type NotificationApp } from '../ipd-ops/work-item-notices';
import { safeDisplayName } from '../pii-guard';
import { plmConstraints } from '../rbac-policy';

type Row = Record<string, unknown>;
type Recipient = { userId?: string; displayName?: string };
interface ReviewComment {
  project: Row;
  nodeKey: string;
  node?: Row;
  commentId: string;
  authorId: string;
  authorName: string;
  body: string;
  mentions: CommentMention[];
  dryRun?: boolean;
}

export async function reviewCommentAuthor(db: Database, id: number | string, transaction: unknown) {
  const user = await db.getCollection('users')?.model.findOne({
    where: { id }, attributes: ['nickname'], transaction,
  });
  return safeDisplayName(String(toPlainRow(user).nickname ?? ''));
}

function people(id: unknown, names: unknown): Recipient[] {
  if (id != null && String(id).trim()) return [{ userId: String(id).trim() }];
  return (Array.isArray(names) ? names : [names]).flatMap(value => typeof value === 'string'
    ? value.split(/[、,，;；/]/).map(name => name.trim()).filter(Boolean).map(displayName => ({ displayName }))
    : []);
}

function managers(project: Row): Recipient[] {
  const raw = parseJsonObject(project.raw_json);
  const snapshot = parseJsonObject(raw?.project);
  const id = project.project_manager_user_id ?? raw?.project_manager_user_id ?? snapshot?.project_manager_user_id;
  const name = project.lpdt_role_code ?? project.project_manager_name ?? snapshot?.lpdtRoleCode
    ?? parseJsonObject(raw?.roadmap)?.owner;
  const assigned = people(id, name).filter(p => !p.displayName || !plmConstraints.projectOwners.includes(p.displayName));
  if (assigned.length) return assigned;
  const members = project.project_members ?? raw?.project_members ?? snapshot?.projectMembers;
  return Array.isArray(members) ? members.flatMap(m => plmConstraints.projectOwners.includes(m?.role ?? m?.roleCode)
    ? people(m.userId ?? m.user_id, m.displayName ?? m.name) : []) : [];
}

function recipients(comment: ReviewComment, node: Row): Recipient[] {
  // Choose the explicit branch before resolution. An unknown or self mention never widens the audience.
  if (comment.mentions.length) return comment.mentions.map(m => m.userId.startsWith('mention:')
    ? { displayName: m.displayName } : { userId: m.userId });
  const raw = parseJsonObject(node.raw_json);
  const owners = people(node.owner_user_id ?? raw?.owner_user_id, node.owner_name ?? raw?.ow)
    .filter(p => !p.displayName || p.displayName !== node.owner_role);
  return [...owners, ...managers(comment.project)];
}

async function deliver(db: Database, comment: ReviewComment, app?: NotificationApp) {
  const { project, nodeKey, commentId, authorId, authorName, body, mentions } = comment;
  const projectId = String(project.work_item_id);
  const skip = async (reason: string, deliveryId?: string) => {
    await db.getCollection('rd_workbox_audit_logs')?.model.create({
      action: 'ipd_node_comment_delivery', actor_name: '评审节点评论通知', actor_user_id: 0,
      created_at: new Date(), detail_json: {
        commentId, trigger: 'comment', channel: 'feishu', result: 'skipped', reason, ...(deliveryId && { deliveryId }),
      },
    });
  };
  if (comment.dryRun) return skip('dry_run');
  const node = comment.node ?? toPlainRow(await db.getCollection('rd_workflow_nodes')?.model.findOne({
    where: { project_work_item_id: projectId, node_key: nodeKey },
  }));
  if (project.deleted_at || !node.node_key || node.archived || node.deleted_at || node.is_tailored_out) {
    return skip('node_unavailable');
  }

  const lookup = await readAccountLookup(db);
  const ids = new Set<string>();
  for (const ref of recipients(comment, node)) {
    const id = ref.userId ?? lookup.resolve(ref);
    if (id && id !== authorId && lookup.isEnabled(id)) ids.add(id);
  }
  if (!ids.size) return skip('missing_recipient_user_id');
  if (!app?.resourceManager) return skip('channel_unavailable');

  const label = [node.stage_label, node.name || nodeKey].filter(Boolean).join(' · ');
  const excerpt = body.length > 240 ? body.slice(0, 237) + '...' : body;
  const summary = [
    '项目：' + String(project.name || projectId).slice(0, 160),
    '节点：' + label.slice(0, 240),
    '评论人：' + authorName,
    '评论：' + excerpt,
  ].map(redactFreeTextPii).join('\n');
  const query = new URLSearchParams({ projectId, node: nodeKey, commentId });
  const actionUrl = '/plm/ipd/projects/' + encodeURIComponent(projectId) + '?' + query;
  const objectId = 'node-comment:' + commentId;
  for (const recipientUserId of ids) {
    try {
      const skipped = await sendFeishuNotice(app, {
        domain: 'rd', channel: 'feishu', eventType: mentions.length ? 'mention' : 'status_change',
        objectId, recipientUserId, dedupeKey: 'rd:' + objectId + ':' + recipientUserId,
        title: mentions.length ? '有人在阶段评审评论中提到了你' : '阶段评审节点有新评论',
        summary, actionUrl,
      });
      if (skipped) await skip(skipped.reason, skipped.deliveryId);
    } catch {
      await skip('channel_unavailable');
    }
  }
}

// Both callers invoke this after the comment commits. A slow channel must not delay or fail a write.
export function notifyReviewComment(db: Database, comment: ReviewComment, app = workItemNotificationApp(db)) {
  void deliver(db, comment, app).catch(() => console.warn('评审节点评论通知处理失败'));
}

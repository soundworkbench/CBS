import type { Database } from '@nocobase/database';
import { serverNotifications } from '../../../../workbench-shell/src/shared/notifications';
import type { CommentMention } from '../../shared/collab-ops';
import { singlePersonName } from '../../shared/ipd-ops/person';
import { redactFreeTextPii } from '../ai-prereview/errors';
import { readAccountLookup } from '../ipd/employee-directory-service';
import type { NotificationApp } from '../ipd/formal-review-materials';
import { parseJsonObject } from '../ipd/ipd-error';
import { safeDisplayName } from '../pii-guard';
import { snapshotNode } from '../project-snapshot';
import { plmConstraints } from '../rbac-policy';
import { requireCollabCollection, toPlainRow } from './errors';

type Row = Record<string, any>;
type Accounts = Awaited<ReturnType<typeof readAccountLookup>>;
interface ReviewComment {
  project: Row;
  nodeKey: string;
  node?: Row;
  storageKey: string;
  parentId?: number | null;
  authorId: string | number;
  fallbackName: string;
  body: string;
  mentions: CommentMention[];
  now: Date;
  dryRun?: boolean;
  app?: NotificationApp;
}

async function discussionNodes(db: Database, input: ReviewComment, transaction: unknown) {
  const { project, nodeKey } = input;
  // The flow drawer uses a stage/track/package key. Never match a package across projects.
  const packaged = !input.node && nodeKey.includes('|');
  const rows: unknown[] = input.node ? [input.node] : await requireCollabCollection(db, 'rd_workflow_nodes').model.findAll({
    where: { project_work_item_id: project.work_item_id, ...(!packaged && { node_key: nodeKey }) }, transaction,
  });
  const nodes = rows.map(toPlainRow).filter(r => !r.archived && !r.deleted_at && !r.is_tailored_out)
    .map(row => ({ row, node: snapshotNode(row) })).filter(({ node }) => !packaged ||
      [node.st, node.g === 1 ? 'gate' : node.bd, node.pk].join('|') === nodeKey);
  return { nodes, packaged };
}

function recipients(accounts: Accounts, input: ReviewComment, nodes: Awaited<ReturnType<typeof discussionNodes>>['nodes']) {
  const ids = new Set<string>();
  const add = (id: string | null) => {
    if (id && id !== String(input.authorId)) ids.add(id);
  };
  if (input.mentions.length) {
    for (const mention of input.mentions) {
      add(mention.userId.startsWith('mention:') ? accounts.resolve(mention) : accounts.activeId(mention.userId));
    }
    // An unresolved or self-only mention must never expand the audience.
    return ids;
  }

  function assignment(id: unknown, names: unknown) {
    if (id != null && id !== '') return add(accounts.activeId(id));
    for (const value of Array.isArray(names) ? names : [names]) {
      if (typeof value !== 'string') continue;
      for (const token of value.split(/[、,，;；/]+/)) {
        const displayName = singlePersonName(token);
        if (displayName) add(accounts.resolve({ displayName }));
      }
    }
  }
  for (const { row, node } of nodes) assignment(row.owner_user_id, node.ow);
  const project = input.project;
  const raw = parseJsonObject<Row>(project.raw_json);
  const manager = project.project_manager_user_id ?? raw?.project_manager_user_id;
  const members = Array.isArray(project.project_members) ? project.project_members : [];
  const assigned = members.filter(m => plmConstraints.projectOwners.includes(m?.role ?? m?.roleCode));
  if (manager) assignment(manager, null);
  else if (assigned.length) {
    for (const member of assigned) assignment(member.userId ?? member.user_id, member.displayName ?? member.name);
  } else {
    assignment(null, project.project_manager_name || project.lpdt_role_code || raw?.project?.lpdtRoleCode || raw?.roadmap?.owner);
  }
  return ids;
}

/** Persist the comment and routing decision together. Only the caller that commits may start delivery. */
export async function createReviewComment(db: Database, input: ReviewComment, transaction: unknown) {
  const { project, nodeKey, authorId, mentions, body, now, app } = input;
  const accounts = await readAccountLookup(db, transaction);
  const authorName = safeDisplayName(accounts.nickname(String(authorId)) ?? '') ?? input.fallbackName;
  const { nodes, packaged } = await discussionNodes(db, input, transaction);
  const ids = recipients(accounts, input, nodes);
  const row = toPlainRow(await requireCollabCollection(db, 'rd_comments').model.create({
    entity_type: 'review_node', entity_id: input.storageKey, project_id: project.work_item_id,
    parent_comment_id: input.parentId ?? null, author_user_id: authorId, author_name: authorName,
    body, mentions_json: mentions, is_deleted: false, created_at: now, updated_at: now,
  }, { transaction }));
  const reason = !ids.size ? 'no_recipient' : input.dryRun ? 'dry_run' : !app?.resourceManager ? 'no_channel' : null;
  await requireCollabCollection(db, 'rd_workbox_audit_logs').model.create({
    action: 'review_comment_notice', actor_user_id: authorId, actor_name: authorName, created_at: now,
    detail_json: { commentId: row.id, kind: mentions.length ? 'mention' : 'assignment',
      status: reason ? 'skipped' : 'pending', reason, recipientCount: ids.size },
  }, { transaction });

  function onCommit() {
    if (reason || !app) return;
    const node = nodes[0]?.node;
    const label = [node?.st, packaged ? node?.pk : node?.n].filter(Boolean).join(' · ') || nodeKey;
    const excerpt = redactFreeTextPii(body).replace(/\s+/g, ' ');
    const summary = [
      '项目：' + String(project.name || project.work_item_id).slice(0, 160),
      '阶段评审节点：' + label.slice(0, 200),
      '评论人：' + authorName,
      excerpt.length > 240 ? excerpt.slice(0, 239) + '…' : excerpt,
    ].join('\n');
    const path = '/plm/ipd/projects/' + encodeURIComponent(project.work_item_id);
    const target = packaged ? 'reviewPackage' : 'nodeKey';
    const actionUrl = path + '?' + target + '=' + encodeURIComponent(nodeKey) + '&commentId=' + row.id;
    const objectId = 'review-comment:' + row.id;
    // The shell resolves channel identities and enforces its dry-run and allowlist policy.
    async function send(recipientUserId: string, host: NotificationApp) {
      await serverNotifications(host).send({
        channel: 'feishu', domain: 'rd', eventType: 'mention', objectId, recipientUserId,
        dedupeKey: 'rd:' + objectId + ':' + recipientUserId,
        title: mentions.length ? '阶段评审评论中有人提到了你' : '阶段评审有新评论',
        summary: redactFreeTextPii(summary), actionUrl,
      });
    }
    for (const id of ids) void send(id, app).catch(() => console.warn('阶段评审评论通知发送失败'));
  }
  return { row, onCommit };
}

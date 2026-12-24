import type { Database } from '@nocobase/database';
import type {
  IpdLinkEntityType, IpdUnclosedLinksResult, IpdWorkItemLink, IpdWorkItemLinksResponse,
} from '../../shared/ipd-ops/links';
import { ENTITY_LINKS } from './entity-link-schema';
import { IpdOpsServiceError, toPlain } from './errors';
import { mapIssueRow } from './issue-list';

type Row = Record<string, any>;
type Entity = Omit<IpdWorkItemLink, 'linkId'>;

export const linkTables = { task: 'rd_ipd_tasks', risk: 'rd_ipd_risks', issue: 'rd_ipd_issues' } as const;
const labels = { task: '任务', risk: '风险', issue: '问题' };

export function isClosedStatus(type: IpdLinkEntityType, status: unknown) {
  if (type === 'task') return status === 'done' || status === 'cancelled';
  return status === 'closed' || (type === 'issue' && status === '已关闭');
}

function describe(type: IpdLinkEntityType, row: Row): Entity {
  const base = { entityType: type, entityId: Number(row.id), title: String(row.title ?? '') };
  if (type === 'issue') {
    // Complaints mask their owner and carry an extra "temporarily closed" state.
    const issue = mapIssueRow(row);
    return { ...base, code: issue.issueCode, status: issue.status, assigneeName: issue.ownerName,
      stageName: issue.stageName ?? '', isClosed: isClosedStatus(type, issue.status) || !!issue.temporarilyClosed };
  }
  const status = String(row.status ?? '');
  const isClosed = isClosedStatus(type, status);
  return type === 'task'
    ? { ...base, code: String(row.task_code ?? ''), status, isClosed,
      assigneeName: String(row.assignee_name || row.owner_name || ''), stageName: String(row.phase ?? '') }
    : { ...base, code: String(row.risk_code ?? ''), status, isClosed,
      assigneeName: String(row.owner_name ?? ''), stageName: String(row.verification_node ?? '') };
}

async function linkRows(db: Database, type: IpdLinkEntityType, ids: number[], transaction?: unknown) {
  const model = db.getCollection(ENTITY_LINKS)?.model;
  if (!model || !ids.length) return [];
  const id = ids.length === 1 ? ids[0] : ids;
  const read = async (where: Row): Promise<Row[]> => (await model.findAll({
    where, order: [['id', 'ASC']], ...(transaction ? { transaction, lock: 'UPDATE' } : {}),
  })).map(toPlain);
  const outbound = await read({ source_type: type, source_id: id });
  const inbound = await read({ target_type: type, target_id: id });
  return [
    ...outbound.map(row => ({ outbound: true, linkId: Number(row.id), ownId: Number(row.source_id),
      type: row.target_type as IpdLinkEntityType, id: Number(row.target_id) })),
    ...inbound.map(row => ({ outbound: false, linkId: Number(row.id), ownId: Number(row.target_id),
      type: row.source_type as IpdLinkEntityType, id: Number(row.source_id) })),
  ];
}

async function loadLinks(db: Database, type: IpdLinkEntityType, ids: number[], transaction?: unknown) {
  const links = await linkRows(db, type, ids, transaction);
  const found = new Map<string, Entity>();
  for (const kind of Object.keys(linkTables) as IpdLinkEntityType[]) {
    const wanted = new Set(links.filter(link => link.type === kind).map(link => link.id));
    if (!wanted.size) continue;
    // An ID list makes the project scope drop foreign records instead of rejecting the whole request.
    const rows: Row[] = (await db.getCollection(linkTables[kind])!.model.findAll({
      where: { id: [...wanted] }, ...(transaction ? { transaction } : {}),
    })).map(toPlain);
    for (const row of rows) {
      if (!row.deleted_at && wanted.has(Number(row.id))) found.set(kind + ':' + Number(row.id), describe(kind, row));
    }
  }
  return links.flatMap(link => {
    const entity = found.get(link.type + ':' + link.id);
    return entity ? [{ ...link, view: { linkId: link.linkId, ...entity } }] : [];
  });
}

export async function requireEntity(db: Database, type: IpdLinkEntityType, id: number) {
  if (!Number.isSafeInteger(id) || id < 1) throw new IpdOpsServiceError('INVALID_ID', 400, '记录 ID 无效');
  // The scoped model rejects a record from another project with 403.
  const row = toPlain(await db.getCollection(linkTables[type])!.model.findOne({ where: { id } }));
  if (!row.id || row.deleted_at) throw new IpdOpsServiceError('NOT_FOUND', 404, `${labels[type]}不存在或已删除`);
}

export async function getWorkItemLinks(
  db: Database, type: IpdLinkEntityType, id: number,
): Promise<IpdWorkItemLinksResponse> {
  await requireEntity(db, type, id);
  const links = await loadLinks(db, type, [id]);
  const outboundLinks = links.filter(link => link.outbound).map(link => link.view);
  const tasks = type === 'task' ? []
    : outboundLinks.filter(link => link.entityType === 'task' && link.status !== 'cancelled');
  return {
    entityType: type, entityId: id, outboundLinks,
    inboundLinks: links.filter(link => !link.outbound).map(link => link.view),
    derivedTaskTotal: tasks.length, derivedTaskDone: tasks.filter(task => task.status === 'done').length,
  };
}

/** Unclosed linked records per item. Items without any are absent from the result. */
export async function unclosedLinksOf(
  db: Database, type: IpdLinkEntityType, ids: number[], transaction?: unknown,
): Promise<Map<number, IpdWorkItemLink[]>> {
  const result = new Map<number, IpdWorkItemLink[]>();
  for (const { ownId, view } of await loadLinks(db, type, ids, transaction)) {
    if (!view.isClosed) result.set(ownId, [...result.get(ownId) ?? [], view]);
  }
  return result;
}

export async function checkUnclosedLinks(
  db: Database, type: IpdLinkEntityType, id: number,
): Promise<IpdUnclosedLinksResult> {
  await requireEntity(db, type, id);
  const unclosedLinks = (await unclosedLinksOf(db, type, [id])).get(id) ?? [];
  return { hasUnclosedLinks: unclosedLinks.length > 0, unclosedLinks };
}

export const unclosedLinksMessage = (count: number) => `尚有 ${count} 项关联单未关闭，请确认后再关闭`;

export async function assertLinksClosed(db: Database, type: IpdLinkEntityType, id: number, transaction: unknown) {
  const unclosedLinks = (await unclosedLinksOf(db, type, [id], transaction)).get(id);
  if (!unclosedLinks) return;
  throw new IpdOpsServiceError('UNCLOSED_LINKS', 409, unclosedLinksMessage(unclosedLinks.length),
    { hasUnclosedLinks: true, unclosedLinks });
}

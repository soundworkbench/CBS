import type { Database } from '@nocobase/database';
import { currentReviewName, currentReviewText, RENAMED_REVIEW_KEYS } from '../../shared/ipd/reviewRenames';
import type { IpdTemplate } from '../../shared/ipd/types';
import { isPostgresDb } from '../sap-plm-service';
import { buildLockTxOpts, parseJsonObject, runInTransaction, toPlainRow } from './ipd-error';
import { DRAFT_REF_PREFIX, normalizeIpdNodeStatus } from './ipd-mappers';
import {
  currentArchiveMarkdown, currentNames, currentReviewSnapshot, isRetiredPreReview, relink,
  RETIRED_PRE_REVIEWS, upgradeReviewTemplate,
} from './review-stage-upgrade';
import { findEligibleSuccessorsToActivate } from './tr-gate-service';

type Row = Record<string, unknown>;
type Change = { table: string; row: Row; patch: Row };

const flowKeys = [...new Set([...RENAMED_REVIEW_KEYS, ...Object.entries(RETIRED_PRE_REVIEWS)
  .flatMap(([key, links]) => [key, ...links.predecessors, ...links.successors])])];
const legacyPattern = '(市场|方案|研发|验证|推广)立项';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

function changed(table: string, row: Row, next: Row): Change[] {
  const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => !same(row[key], value)));
  return Object.keys(patch).length ? [{ table, row, patch }] : [];
}

async function read(db: Database, table: string, transaction: unknown, where: Row = {}, legacyColumns: string[] = []) {
  const model = db.getCollection(table)?.model;
  if (typeof model?.findAll !== 'function') return [];
  // Snapshots are large, so let PostgreSQL discard the ones without a former name.
  const filter = legacyColumns.length && isPostgresDb(db) && typeof db.sequelize.literal === 'function'
    ? { [Symbol.for('and')]: db.sequelize.literal('(' + legacyColumns
      .map(column => `"${column}"::text ~ '${legacyPattern}'`).join(' OR ') + ')') } : {};
  const rows = await model.findAll({ where: { ...where, ...filter }, order: [['id', 'ASC']], ...buildLockTxOpts(transaction) });
  return (rows ?? []).map(toPlainRow);
}

function templateChanges(rows: Row[]) {
  return rows.flatMap(row => {
    const { nodes_schema_json: nodes, deliverables_schema_json: deliverables, criteria_schema_json: criteria } = row;
    if (!Array.isArray(nodes)) return [];
    const next = upgradeReviewTemplate({
      nodes, deliverables: Array.isArray(deliverables) ? deliverables : [], criteria: Array.isArray(criteria) ? criteria : [],
    } as Pick<IpdTemplate, 'nodes' | 'deliverables' | 'criteria'>);
    const [change] = changed('rd_ipd_templates', row, {
      nodes_schema_json: next.nodes,
      ...(Array.isArray(deliverables) && { deliverables_schema_json: next.deliverables }),
      ...(Array.isArray(criteria) && { criteria_schema_json: next.criteria }),
    });
    if (!change) return [];
    // A form opened before the upgrade must not save the former flow back.
    const rules = parseJsonObject<Row>(row.guardrails_json);
    if (rules && !Array.isArray(rules) && typeof rules.lockVersion === 'number') {
      change.patch.guardrails_json = { ...rules, lockVersion: rules.lockVersion + 1 };
    }
    return [change];
  });
}

function nodeChanges(rows: Row[]) {
  const projects = new Map<string, Row[]>();
  for (const row of rows) {
    if (row.archived === true) continue;
    const id = String(row.project_work_item_id);
    projects.set(id, [...projects.get(id) ?? [], row]);
  }
  return [...projects.values()].flatMap(nodes => {
    const raws = new Map(nodes.map(row => [row, parseJsonObject<Row>(row.raw_json)]));
    const isRetired = (row: Row) => isRetiredPreReview(row.node_key, row.name, raws.get(row)?.reviewType);
    const retired = new Map(nodes.filter(isRetired).map(row => {
      const key = String(row.node_key);
      const raw = raws.get(row);
      const own = (value: unknown, fallback: string[]) => strings(value) && value.length ? value : fallback;
      return [key, {
        predecessors: own(raw?.predecessors, RETIRED_PRE_REVIEWS[key].predecessors),
        successors: own(raw?.successors, RETIRED_PRE_REVIEWS[key].successors),
      }] as const;
    }));
    return nodes.flatMap(row => {
      // Keep the retired node, its own links and files as history. It only leaves the active flow.
      if (isRetired(row)) {
        return row.is_tailored_out === true ? []
          : changed('rd_workflow_nodes', row, { is_tailored_out: true, lock_version: Number(row.lock_version ?? 1) + 1 });
      }
      const key = String(row.node_key);
      const raw = raws.get(row);
      const next: Row = { ...raw };
      for (const field of ['n', 'pk']) {
        if (typeof next[field] === 'string') next[field] = currentReviewName(key, next[field]);
      }
      if (strings(next.deliverables)) next.deliverables = currentNames(next.deliverables);
      if (Array.isArray(next.dv)) next.dv = currentReviewLabels(next.dv);
      for (const [field, side] of [['predecessors', 'predecessors'], ['pr', 'predecessors'],
        ['successors', 'successors'], ['nx', 'successors']] as const) {
        const links = next[field];
        if (strings(links) && links.some(link => retired.has(link))) next[field] = relink(links, side, retired, key);
      }
      return changed('rd_workflow_nodes', row, {
        ...(typeof row.name === 'string' && { name: currentReviewName(key, row.name) }),
        ...(raw && !same(raw, next) && { raw_json: next }),
      });
    });
  });
}

function currentReviewLabels(items: unknown[]) {
  return items.map(item => item && typeof item === 'object' && typeof (item as Row).n === 'string'
    ? { ...item, n: currentReviewText(String((item as Row).n)) } : item);
}

function deliverableChanges(rows: Row[]) {
  const slot = (row: Row, value: unknown) => JSON.stringify([row.project_work_item_id, row.node_key, value]);
  const names = new Set(rows.map(row => slot(row, row.deliverable_name)));
  const refs = new Set(rows.map(row => slot(row, [row.artifact_kind, row.artifact_ref_id])));
  return rows.flatMap(row => {
    const former = String(row.deliverable_name ?? '');
    const name = currentReviewText(former);
    const next: Row = typeof row.content_markdown === 'string'
      ? { content_markdown: currentArchiveMarkdown(row.content_markdown, row.node_key) } : {};
    // Someone may already have added the new name by hand. Keep both rows and their files.
    if (name !== former && !names.has(slot(row, name))) {
      next.deliverable_name = name;
      const prefix = [former, DRAFT_REF_PREFIX + former].includes(String(row.artifact_ref_id))
        ? String(row.artifact_ref_id).slice(0, -former.length) : null;
      if (prefix !== null && !refs.has(slot(row, [row.artifact_kind, prefix + name]))) next.artifact_ref_id = prefix + name;
    }
    return changed('rd_node_deliverables', row, next);
  });
}

function snapshotChanges(table: string, rows: Row[], columns: string[], textColumn?: string) {
  return rows.flatMap(row => changed(table, row, {
    ...Object.fromEntries(columns.filter(column => row[column] && typeof row[column] === 'object')
      .map(column => [column, currentReviewSnapshot(row[column])])),
    ...(textColumn && typeof row[textColumn] === 'string' && { [textColumn]: currentReviewText(row[textColumn]) }),
  }));
}

async function plan(db: Database, transaction?: unknown): Promise<Change[]> {
  const rounds = 'rd_ipd_formal_review_rounds';
  const runs = 'rd_ai_prereview_runs';
  // Same lock order as a review decision: template, node, deliverable, round.
  return [
    ...templateChanges(await read(db, 'rd_ipd_templates', transaction)),
    ...nodeChanges(await read(db, 'rd_workflow_nodes', transaction, { node_key: flowKeys })),
    ...deliverableChanges(await read(db, 'rd_node_deliverables', transaction, { node_key: [...RENAMED_REVIEW_KEYS] })),
    ...snapshotChanges(rounds, await read(db, rounds, transaction, {}, ['snapshot_json', 'report_json']),
      ['snapshot_json', 'report_json']),
    ...snapshotChanges(runs, await read(db, runs, transaction, {}, ['snapshot_json', 'findings_json', 'brief_markdown']),
      ['snapshot_json', 'findings_json'], 'brief_markdown'),
  ];
}

async function audit(db: Database, transaction: unknown, row: Row, action: string, before: Row, after: Row) {
  await db.getCollection('rd_node_audit_logs')?.model.create({
    project_work_item_id: row.project_work_item_id, node_key: row.node_key, action,
    actor_user_id: null, actor_role: '系统升级', source_channel: 'system_guard',
    before_json: before, after_json: { ...after, reason: '重复预评审节点已并入后续正式评审' }, idempotency_key: null,
  }, { transaction });
}

/** A pre-review that was under way can no longer be approved, so hand over to the review after it. */
async function activateSuccessors(db: Database, transaction: unknown, retired: Row) {
  if (!['in_progress', 'pre_review', 'blocked'].includes(normalizeIpdNodeStatus(retired.status))) return 0;
  const project = toPlainRow(await db.getCollection('rd_projects')?.model.findOne({
    where: { work_item_id: retired.project_work_item_id }, transaction,
  }));
  if (!project.work_item_id || project.deleted_at || project.status === 'archived') return 0;
  const model = db.getCollection('rd_workflow_nodes')!.model;
  const nodes = (await model.findAll({
    where: { project_work_item_id: retired.project_work_item_id }, transaction,
  })).map(toPlainRow).filter((row: Row) => row.archived !== true);
  let count = 0;
  for (const row of findEligibleSuccessorsToActivate(String(retired.node_key), nodes)) {
    // Upstream owns the status of a synced node.
    if (row.source === 'meegle') continue;
    const lock = Number(row.lock_version ?? 1);
    await model.update({ status: 'in_progress', actual_start: new Date().toISOString().slice(0, 10), lock_version: lock + 1 },
      { where: { id: row.id }, transaction });
    await audit(db, transaction, row, 'status_changed', { status: row.status, lock_version: lock },
      { status: 'in_progress', lock_version: lock + 1 });
    count++;
  }
  return count;
}

export interface ReviewStageMigrationResult {
  updated: Record<string, number>;
  tailoredOut: number;
  activated: number;
}

/**
 * Renames the five stage reviews in stored data and retires the four duplicate pre-reviews.
 * Runs on every start: one unlocked scan when nothing is left to do, otherwise a single
 * transaction that re-reads under row locks. Never deletes rows or attachments.
 */
export async function migrateReviewStages(db: Database): Promise<ReviewStageMigrationResult> {
  const result: ReviewStageMigrationResult = { updated: {}, tailoredOut: 0, activated: 0 };
  if (!(await plan(db)).length) return result;
  return runInTransaction(db, async transaction => {
    const changes = await plan(db, transaction);
    const retired = changes.filter(change => change.patch.is_tailored_out === true);
    for (const { table, row, patch } of changes) {
      // Keep the original modification time. This is a rename, not an edit by a person.
      await db.getCollection(table)!.model.update(patch, { where: { id: row.id }, transaction, silent: true });
      result.updated[table] = (result.updated[table] ?? 0) + 1;
    }
    for (const { row, patch } of retired) {
      await audit(db, transaction, row, 'node_updated',
        { is_tailored_out: false, lock_version: row.lock_version ?? 1 }, patch);
      result.activated += await activateSuccessors(db, transaction, row);
    }
    result.tailoredOut = retired.length;
    return result;
  });
}

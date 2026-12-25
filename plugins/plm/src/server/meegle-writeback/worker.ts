import { mergeLocalEditedFields, parseLocalEditedFields } from '../../shared/local-edit-fields';
import { isWorkItem, itemKinds, itemScope, workItems } from './work-items';
import type { WritebackRoute } from './contract';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { scanZeroPiiStrict } from '../pii-guard';
import { ITEM_CONTRACT_VERSION, fingerprint, identifier, MEEGLE_WRITEBACK_CONTRACT_VERSION, dispatchFields, localFields, validateEnvelope, type Row } from './contract';
import { weeklyColumns } from '../weekly';
import { enabledRoute, nodeWritebackProjects, weeklyWritebackEnabled } from './enqueue';
import { isNodeSpace } from './node-space';

const table = 'rd_meegle_writeback_outbox';
const config = 'rd_meegle_writeback_config';
const receipt = z.object({
  id: z.union([z.string().regex(/^[1-9]\d{0,17}$/), z.number().int().positive().safe()]),
  claimToken: z.string().uuid(),
}).strict();
const contractVersion = z.enum([MEEGLE_WRITEBACK_CONTRACT_VERSION, ITEM_CONTRACT_VERSION]).optional();
const capabilities = { contractVersion, supportsWeekly: z.boolean().optional(), supportsNode: z.boolean().optional() };
const claim = z.union([
  receipt.extend(capabilities),
  z.object({ ...capabilities, limit: z.number().int().min(1).max(50).default(10) }).strict(),
]);
const ack = receipt.extend({
  success: z.boolean(), durationMs: z.number().int().min(0).max(86400000),
  externalId: identifier.optional(),
  errorCode: z.enum(['RATE_LIMIT', 'TIMEOUT', 'REMOTE_ERROR', 'REJECTED', 'UNKNOWN_RESULT']).optional(),
}).strict();
const toggle = z.object({
  enabled: z.boolean(), version: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(200).refine(s => !scanZeroPiiStrict(s).length),
}).strict();

export class WritebackConflict extends Error {}
function queryFor(db: Database, transaction: unknown) {
  return async (sql: string, ...bind: unknown[]): Promise<Row[]> => {
    const [rows] = await db.sequelize.query(sql, { bind, transaction });
    return rows;
  };
}
type Query = ReturnType<typeof queryFor>;

export async function toggleWriteback(db: Database, input: unknown, actor: string) {
  const { enabled, version, reason } = toggle.parse(input);
  return db.sequelize.transaction(async tx => {
    const query = queryFor(db, tx);
    const [state] = await query(`UPDATE ${config} SET enabled=$1, version=version+1, updated_by=$2,
      reason=$3, updated_at=now() WHERE id=1 AND version=$4 AND enabled<>$1
      RETURNING enabled,version`, enabled, identifier.parse(actor), reason, version);
    if (!state) throw new WritebackConflict();
    if (!enabled) {
      const cancelled = await query(`UPDATE ${table} SET status='cancelled',updated_at=now(),
        claim_token=CASE WHEN entity_type NOT IN ('project','task','subtask') AND
          (status<>'claimed' OR permitted_at IS NULL) THEN NULL ELSE claim_token END
        WHERE status IN ('pending','failed','claimed') RETURNING *`);
      for (const job of cancelled) {
        if (isWorkItem(job.entity_type) && !job.claim_token) await releaseFailedFields(query, job);
      }
    }
    return { ...state, effective: !!enabledRoute() && enabled };
  });
}

export async function writebackStatus(db: Database) {
  return db.sequelize.transaction(async tx => {
    const query = queryFor(db, tx);
    const [state] = await query(`SELECT enabled,version,updated_at FROM ${config} WHERE id=1`);
    const counts = await query(`SELECT status,count(*)::int AS count FROM ${table} GROUP BY status`);
    const deadLetters = await query(`SELECT id,entity_type,local_id,external_id,operation,retry_count,
      last_error,updated_at FROM ${table} WHERE status='dead_letter' ORDER BY updated_at DESC LIMIT 50`);
    const route = enabledRoute();
    const extended = itemScope()?.entities.some(kind => route?.types[kind]);
    return {
      ...state, contractVersion: MEEGLE_WRITEBACK_CONTRACT_VERSION,
      ...(extended && { itemContractVersion: ITEM_CONTRACT_VERSION }),
      effective: !!route && !!state?.enabled, counts, deadLetters,
    };
  });
}

async function audit(query: Query, row: Row, status: string, duration: number) {
  await query(`INSERT INTO rd_meegle_writeback_audit
    (outbox_id,actor_user_id,source_channel,entity_type,external_id,diff_json,meegle_status,duration_ms)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)`, row.id, row.actor_user_id, row.source_channel,
    row.entity_type, row.external_id, JSON.stringify({ before: row.before_json, after: row.after_json }),
    status, duration);
}

function activeTarget(table: string, prefix = '') {
  return ['rd_projects', 'rd_workflow_nodes', 'rd_ipd_tasks', 'rd_ipd_issues', 'rd_ipd_risks'].includes(table)
    ? `AND ${prefix}deleted_at IS NULL` : '';
}

// Reconcile only the failed snapshot. A newer edit can return to the same value.
async function releaseFailedFields(query: Query, job: Row) {
  if (job.operation !== 'update' || job.entity_type === 'risk') return;
  const kind = job.entity_type;
  const item = isWorkItem(kind) ? workItems[kind] : undefined;
  const project = kind === 'project';
  const target = project ? 'rd_projects' : item?.table ?? 'rd_ipd_tasks';
  const key = project ? 'work_item_id' : 'id';
  const [row] = await query(`SELECT * FROM ${target} WHERE ${key}=$1 ${activeTarget(target)} FOR UPDATE`, job.local_id);
  if (!row || (project ? row.source !== 'meegle' || row.data_source !== 'live' :
    row.source_system !== 'meegle' || row.external_work_item_id !== job.external_id ||
    row.external_item_type !== (item?.code ?? (kind === 'task' ? '04' : '12')) ||
    (item && 'source' in item && row.source_type !== item.source))) return;
  const dirty = parseLocalEditedFields(row.local_edited_fields);
  const newer = await query(`SELECT changed_fields_json FROM ${table}
    WHERE entity_type=$1 AND local_id=$2 AND id>$3 AND status IN ('pending','failed','claimed','succeeded')`,
    kind, job.local_id, job.id);
  const protectedKeys = new Set(newer.flatMap(event => event.changed_fields_json));
  const pending = { ...row.last_pushed_fields_json };
  let changed = false;
  for (const column of job.changed_fields_json) {
    const value = column === 'hours' ? Number(row[column]) : row[column];
    if (protectedKeys.has(column) || value !== job.after_json[column] || !dirty.delete(column)) continue;
    delete pending[column];
    changed = true;
  }
  if (changed) {
    await query(`UPDATE ${target} SET local_edited_fields=$2::jsonb, last_pushed_fields_json=$3::jsonb,
      last_echo_fingerprint=$4 WHERE ${key}=$1 ${activeTarget(target)}`, job.local_id, JSON.stringify([...dirty].sort()),
      JSON.stringify(pending), Object.keys(pending).length ? fingerprint(pending) : null);
  }
}

async function fail(query: Query, row: Row, error: string, duration: number) {
  const count = row.retry_count + 1;
  const terminal = count >= 5 || error === 'UNKNOWN_RESULT' ||
    (['create', 'create_subtask'].includes(row.operation) && ['TIMEOUT', 'LEASE_EXPIRED'].includes(error));
  const status = terminal ? 'dead_letter' : 'failed';
  await query(`UPDATE ${table} SET retry_count=$2,status=$3,last_error=$4,
    next_retry_at=now()+($5::integer * interval '1 second'),updated_at=now()
    WHERE id=$1`, row.id, count, status, error, 2 ** (count - 1));
  if (terminal) await releaseFailedFields(query, row);
  await audit(query, row, error, duration);
  return { status, retryCount: count };
}

// Recheck the persisted target, including the two separate task types. No host-supplied routing.
function bindingCheck(route: WritebackRoute, extended: boolean) {
  const items = itemKinds.filter(kind => extended && route.types[kind]).map(kind => {
    const spec = workItems[kind];
    const source = 'source' in spec ? `AND t.source_type='${spec.source}'` : '';
    const project = kind === 'risk' ? "AND NOT coalesce(jsonb_exists(t.local_edited_fields,'project_id'),false)" : '';
    return `(o.entity_type='${kind}' AND EXISTS (SELECT 1 FROM ${spec.table} t
      WHERE t.id::text=o.local_id AND t.project_id=o.project_id ${activeTarget(spec.table, 't.')} ${source} ${project} AND (
        (o.operation='update' AND t.source_system='meegle' AND t.external_item_type='${spec.code}'
          AND t.external_work_item_id=o.external_id)
        OR (${route.items[kind].create ? 'TRUE' : 'FALSE'} AND o.operation='create'
          AND t.source_system='native' AND t.external_work_item_id IS NULL))))`;
  });
  const live = `EXISTS (SELECT 1 FROM rd_projects p WHERE p.work_item_id=o.project_id
  AND p.deleted_at IS NULL AND p.source='meegle' AND p.data_source='live')`;
  if (extended) return items.length ? `${live} AND (${items.join(' OR ')})` : 'FALSE';
  return `${live} AND (o.entity_type='project' OR
    (o.entity_type='node' AND EXISTS (SELECT 1 FROM rd_workflow_nodes n
      WHERE n.id::text=o.local_id AND n.project_work_item_id=o.project_id AND n.source='meegle' AND n.deleted_at IS NULL
        AND n.node_key=o.external_id AND n.lock_version>=o.local_version))
    OR (o.entity_type IN ('task','subtask') AND EXISTS (SELECT 1 FROM rd_ipd_tasks t
    WHERE t.id::text=o.local_id AND t.project_id=o.project_id AND t.deleted_at IS NULL AND (
      (o.operation='update' AND t.source_system='meegle' AND t.external_work_item_id=o.external_id
        AND t.external_item_type=CASE WHEN o.entity_type='task' THEN '04' ELSE '12' END)
      OR (o.operation='create_subtask' AND t.source_system='native' AND t.external_work_item_id IS NULL
        AND EXISTS (SELECT 1 FROM rd_ipd_tasks parent WHERE parent.id=t.parent_task_id
          AND parent.deleted_at IS NULL AND parent.source_system='meegle' AND parent.external_item_type='04'
          AND parent.project_id=t.project_id AND parent.external_work_item_id=o.parent_external_id))))))`;
}

export async function claimWriteback(db: Database, input: unknown) {
  const request = claim.parse(input);
  const route = enabledRoute();
  if (!route) return [];
  const extended = request.contractVersion === ITEM_CONTRACT_VERSION;
  const items = extended ? itemScope() : undefined;
  if (extended && !items?.entities.some(kind => route.types[kind])) return [];
  // Apply the same capability check before reserving, permitting or expiring a lease.
  const columns = `ARRAY['${weeklyColumns.join("','")}']`;
  const weeklyEligible = request.supportsWeekly && weeklyWritebackEnabled() ? 'TRUE' :
    `(o.entity_type <> 'project' OR NOT (
      jsonb_exists_any(o.changed_fields_json, ${columns}) OR
      jsonb_exists_any(o.before_json, ${columns}) OR jsonb_exists_any(o.after_json, ${columns})))`;
  const projects = !extended && request.supportsNode && isNodeSpace(route.space) ? nodeWritebackProjects() : [];
  const scope = items ? JSON.stringify({ ...items, space: route.space, types: route.types })
    : projects === null ? null : JSON.stringify(projects);
  const eligible = extended ? `o.space_key=($1::jsonb->>'space')
    AND jsonb_exists($1::jsonb->'entities',o.entity_type)
    AND o.meegle_type_key=($1::jsonb->'types'->>o.entity_type)
    AND jsonb_exists($1::jsonb->'projects',o.project_id)
    AND (($1::jsonb->'externalIds') IS NULL OR jsonb_exists($1::jsonb->'externalIds',o.external_id))`
    : `${weeklyEligible} AND (o.entity_type <> 'node' OR
    (o.operation='update_node' AND ($1::jsonb IS NULL OR jsonb_exists($1::jsonb, o.project_id))))`;
  const bound = `${eligible} AND ${bindingCheck(route, extended)}`;
  const expirable = extended ? bound : `entity_type IN ('project','task','subtask','node') AND ${eligible}`;
  return db.sequelize.transaction(async tx => {
    const query = queryFor(db, tx);
    if (!(await query(`SELECT id FROM ${config} WHERE id=1 AND enabled FOR SHARE`)).length) return [];
    let jobs: Row[];
    if ('claimToken' in request) {
      // A lease reserves work, not dispatch authority. Require a fresh preflight per HTTP attempt.
      jobs = await query(`UPDATE ${table} o SET permitted_at=clock_timestamp()
        WHERE id=$2 AND claim_token=$3 AND status='claimed' AND permitted_at IS NULL
          AND lease_until>clock_timestamp()+interval '500 milliseconds' AND ${bound} RETURNING o.*`, scope, request.id, request.claimToken);
    } else {
      const expired = await query(`SELECT * FROM ${table} o WHERE ${expirable} AND status='claimed' AND lease_until<=now()
        ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED`, scope);
      for (const job of expired) await fail(query, job, 'LEASE_EXPIRED', 0);
      jobs = await query(`WITH due AS (
        SELECT o.id FROM ${table} o WHERE o.status IN ('pending','failed') AND o.next_retry_at<=now()
          AND NOT EXISTS (SELECT 1 FROM ${table} prior WHERE prior.entity_type=o.entity_type
            AND prior.local_id=o.local_id AND prior.id<o.id AND prior.status IN ('pending','failed','claimed'))
          AND ($3::boolean OR o.operation<>'create_subtask') AND ${bound}
        ORDER BY o.next_retry_at,o.id LIMIT $2 FOR UPDATE SKIP LOCKED)
        UPDATE ${table} o SET status='claimed',claim_token=gen_random_uuid(),permitted_at=NULL,
          lease_until=now()+interval '60 seconds',updated_at=now()
        FROM due WHERE o.id=due.id RETURNING o.*`, scope, request.limit, !!route.relationKey);
    }
    const result = [];
    for (const job of jobs) {
      try {
        validateEnvelope(job, route);
      } catch (error) {
        if (!extended || !(error instanceof Error) || error.message !== 'INVALID_WRITEBACK_ENVELOPE') throw error;
        await query(`UPDATE ${table} SET status='dead_letter',last_error='INVALID_ENVELOPE',updated_at=now()
          WHERE id=$1`, job.id);
        await releaseFailedFields(query, job);
        continue;
      }
      result.push({
        id: job.id, idempotency_key: job.idempotency_key, space_key: job.space_key,
        project_id: job.project_id, entity_type: job.entity_type, meegle_type_key: job.meegle_type_key,
        external_id: job.external_id, parent_external_id: job.parent_external_id, operation: job.operation,
        ...dispatchFields(job, route),
        echo_fingerprint: job.echo_fingerprint, source_channel: job.source_channel, retry_count: job.retry_count,
        claim_token: job.claim_token, lease_until: job.lease_until, permit_ms: 'claimToken' in request ? 500 : 0,
      });
    }
    return result;
  });
}

async function recordPush(query: Query, job: Row, externalId: string) {
  const project = job.entity_type === 'project';
  const create = job.operation === 'create' || job.operation === 'create_subtask';
  const item = isWorkItem(job.entity_type) ? workItems[job.entity_type] : undefined;
  const node = job.entity_type === 'node';
  const target = node ? 'rd_workflow_nodes' : project ? 'rd_projects' : item?.table ?? 'rd_ipd_tasks';
  const key = project ? 'work_item_id' : 'id';
  const [row] = await query(`SELECT * FROM ${target} WHERE ${key}=$1 ${activeTarget(target)} FOR UPDATE`, job.local_id);
  if (!row || (node ? row.source !== 'meegle' || row.node_key !== externalId ||
    row.project_work_item_id !== job.project_id || row.lock_version < job.local_version
    : project ? row.source !== 'meegle' || row.data_source !== 'live'
    : row.project_id !== job.project_id || (item && 'source' in item && row.source_type !== item.source) || (create ? row.source_system !== 'native' || row.external_work_item_id
      : row.source_system !== 'meegle' || row.external_work_item_id !== externalId ||
        row.external_item_type !== (item?.code ?? (job.entity_type === 'task' ? '04' : '12'))))) {
    throw new WritebackConflict();
  }
  const pending = { ...row.last_pushed_fields_json, ...job.after_json };
  const bind: unknown[] = [job.local_id, JSON.stringify(pending), fingerprint(pending)];
  let binding = '';
  if (create && item) {
    binding = `,source_system='meegle',external_item_type=$4,external_work_item_id=$5,
      local_edited_fields=$6::jsonb,local_edited_at=now(),local_edited_by=$7,lock_version=lock_version+1`;
    bind.push(item.code, externalId, JSON.stringify(mergeLocalEditedFields(row.local_edited_fields, Object.keys(pending))), job.actor_user_id);
  } else if (create) {
    // Persist the returned ID on the original local child. Protect edits made during dispatch.
    const dirty = localFields.subtask.filter(k => Object.hasOwn(job.after_json, k));
    // Newly linked children keep local notes outside the outbound field allow-list.
    for (const key of ['description', 'progress']) {
      if (row[key] != null) dirty.push(key);
    }
    binding = `,source_system='meegle',external_item_type='12',external_work_item_id=$4,
      external_parent_work_item_id=$5,local_edited_fields=$6::jsonb,lock_version=lock_version+1`;
    bind.push(externalId, job.parent_external_id, JSON.stringify(dirty));
  }
  await query(`UPDATE ${target} SET last_pushed_fields_json=$2::jsonb,last_pushed_at=now(),
    last_echo_fingerprint=$3${binding} WHERE ${key}=$1 ${activeTarget(target)}`, ...bind);
}

// A completed external attempt still needs accounting when dispatch has been switched off.
export async function ackWriteback(db: Database, input: unknown) {
  const request = ack.parse(input);
  return db.sequelize.transaction(async tx => {
    const query = queryFor(db, tx);
    const [job] = await query(`SELECT * FROM ${table} WHERE id=$1 AND claim_token=$2 FOR UPDATE`,
      request.id, request.claimToken);
    if (!job) throw new WritebackConflict();
    if (job.status !== 'claimed' && job.status !== 'cancelled') return { status: job.status };
    if (request.success && (job.entity_type === 'node' || isWorkItem(job.entity_type)) && !job.permitted_at) throw new WritebackConflict();
    validateEnvelope(job);
    if (job.status === 'cancelled' && !request.success) {
      await releaseFailedFields(query, job);
      await audit(query, job, 'CANCELLED', request.durationMs);
      await query(`UPDATE ${table} SET claim_token=NULL WHERE id=$1`, job.id);
      return { status: job.status };
    }
    if (!request.success) return fail(query, job, request.errorCode ?? 'REMOTE_ERROR', request.durationMs);
    const externalId = request.externalId ?? job.external_id;
    if (!externalId || (job.external_id && externalId !== job.external_id)) throw new WritebackConflict();
    await recordPush(query, job, externalId);
    await query(`UPDATE ${table} SET status='succeeded',external_id=$2,updated_at=now(),last_error=NULL
      WHERE id=$1`, job.id, externalId);
    await audit(query, { ...job, external_id: externalId }, 'SUCCEEDED', request.durationMs);
    return { status: 'succeeded' };
  });
}

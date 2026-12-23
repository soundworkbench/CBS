import type { Database } from '@nocobase/database';

// Sequelize's operators use the global symbol registry. Keep the host ORM external.
const and = Symbol.for('and');
const or = Symbol.for('or');
const notIn = Symbol.for('notIn');

export const CLOSED_NODE_STATUSES = ['skipped', 'not_applicable', 'finished', 'completed', 'done', 'archived'];

export function unarchivedNodes(db?: Database) {
  // Match the PG partial index predicate exactly, retaining legacy NULL rows.
  if (db?.sequelize?.literal && db.sequelize.getDialect?.() === 'postgres') {
    return { [and]: db.sequelize.literal('archived IS NOT TRUE') };
  }
  return { [or]: [{ archived: false }, { archived: null }] };
}

export function openNodes(gatesOnly = false) {
  const excluded = gatesOnly ? [...CLOSED_NODE_STATUSES, 'not_started'] : CLOSED_NODE_STATUSES;
  return {
    [and]: [
      unarchivedNodes(),
      { [or]: [{ is_tailored_out: false }, { is_tailored_out: null }] },
      { [or]: [{ status: { [notIn]: excluded } }, { status: null }] },
      ...(gatesOnly ? [{ [or]: [{ node_type: 'gate' }, { lane_key: 'gate' }] }] : []),
    ],
  };
}

// Legacy node fields still participate in response mapping. Select only those keys.
// Keys are internal constants, never request parameters.
export function nodeAttributes(db: Database, fields: string[], legacy: string[]) {
  if (!db.sequelize?.literal || db.sequelize.getDialect?.() !== 'postgres') return [...fields, 'raw_json'];
  const pairs = legacy.map(key => `'${key}', raw_json->'${key}'`).join(', ');
  return [...fields, [db.sequelize.literal(`jsonb_build_object(${pairs})`), 'raw_json']];
}

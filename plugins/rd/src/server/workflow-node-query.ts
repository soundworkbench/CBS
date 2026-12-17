// Sequelize's operators use the global symbol registry. Keep the host ORM external.
const and = Symbol.for('and');
const or = Symbol.for('or');
const notIn = Symbol.for('notIn');

export const CLOSED_NODE_STATUSES = ['skipped', 'not_applicable', 'finished', 'completed', 'done', 'archived'];

export function unarchivedNodes() {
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

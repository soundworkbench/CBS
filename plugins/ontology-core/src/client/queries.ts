// Only retain bounded list pages and summary queries. Search terms, decision
// lookups, full attributes, permissions and audit records stay out of memory.
export const directoryQuery = { offset: 0, include_total: true };
export const countQuery = { limit: 1, include_total: true };
export const latestSyncQuery = { limit: 1 };
export const pendingQueries = ['new', 'ack', 'assigned'].map(state => ({ state, ...countQuery }));

const landing = [{}, { offset: 0 }];
const queries = new Map([
  ['listEntities', [...landing, directoryQuery, countQuery]],
  ['listConflicts', [...landing, ...pendingQueries]],
  ['listCrosswalk', [...landing, countQuery]],
  ['listSyncRuns', [...landing, latestSyncQuery]],
]);

function encode(input: object) {
  return JSON.stringify(input, Object.keys(input).sort());
}

const keys = new Set(Array.from(queries, ([action, inputs]) =>
  inputs.map(input => action + ':' + encode(input))).flat());

export function listKey(action: string, input: object) {
  if (!queries.has(action)) return;
  const key = action + ':' + encode(input);
  return keys.has(key) ? key : undefined;
}

import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import { fingerprint, type Fields, type Row } from './contract';

// Compare only observations present on the wire, before fallback values or local projections.
export function consumeEcho(existing: Row, observed: Row) {
  const pending: Fields = { ...existing.last_pushed_fields_json };
  const edited = parseLocalEditedFields(existing.local_edited_fields);
  let changed = false;
  for (const [key, value] of Object.entries(pending)) {
    if (!Object.hasOwn(observed, key) || observed[key] !== value) continue;
    delete pending[key];
    changed = true;
    // A newer local edit may have committed between the push and its echo.
    if (existing[key] === value) edited.delete(key);
  }
  if (!changed) return {};
  return {
    last_pushed_fields_json: pending,
    last_echo_fingerprint: Object.keys(pending).length ? fingerprint(pending) : null,
    local_edited_fields: [...edited].sort(),
  };
}

export function projectObservation(project?: Row | null, roadmap?: Row | null): Row {
  const source = project ?? roadmap;
  if (!source) return {};
  return {
    name: source.n, stage: source.st,
    ...(project && { status: project.fin === 1 ? 'done' : 'open' }),
    planned_release_date: source.rel,
    ...(roadmap && { pvt_date: roadmap.pvt }),
    ...(project && Object.hasOwn(project, 'lpdtRoleCode') && { lpdt_role_code: project.lpdtRoleCode }),
  };
}

const taskKeys = {
  title: 'title', status: 'status', priority: 'priority', owner_role: 'ownerRole',
  planned_start: 'plannedStart', planned_end: 'plannedEnd', actual_end: 'actualEnd',
};
export function taskObservation(raw: Row, values: Row): Row {
  return Object.fromEntries(Object.entries(taskKeys)
    .filter(([, wire]) => Object.hasOwn(raw, wire))
    .map(([column]) => [column, values[column]]));
}

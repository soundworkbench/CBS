import type { Database } from '@nocobase/database';
import { projectScope } from '../project-scope';
import { buildTxOpts, toPlain } from './errors';

// Only pass IDs from already-scoped batch rows. Project choices and new links
// still go through the normal project membership check.
export async function boundProjectCodes(db: Database, batches: { project_id?: unknown }[], tx?: unknown) {
  const codes = new Map<number, string>();
  const ids = [...new Set(batches.map(row => Number(row.project_id)).filter(id => id > 0))];
  if (!ids.length) return codes;
  const projects = (projectScope(db)?.source ?? db).getCollection('rd_projects')?.model;
  if (!projects) return codes;
  const rows = await projects.findAll({ attributes: ['id', 'work_item_id'], where: { id: ids }, ...buildTxOpts(tx) });
  for (const row of rows) {
    const project = toPlain(row);
    const code = String(project.work_item_id ?? '').trim();
    if (code) codes.set(Number(project.id), code);
  }
  return codes;
}

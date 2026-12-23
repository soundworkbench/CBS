import type { Database } from '@nocobase/database';

export interface BusinessDataRowCounts {
  tasks: number;
  requirements: number;
  issues: number;
  risks: number;
  reviews: number;
  timesheets: number;
  bomAndFiles: number;
  weeklySnapshots: number;
}

async function countCollectionRows(
  db: Database,
  collectionName: string,
  where: Record<string, unknown>,
  txOpts: { transaction?: unknown },
): Promise<number> {
  const col = db.getCollection(collectionName);
  if (!col?.model) return 0;
  try {
    if (typeof col.model.count === 'function') {
      return Number(await col.model.count({ where, ...txOpts }));
    }
    const rows = await col.model.findAll({ where, ...txOpts });
    return Array.isArray(rows) ? rows.length : 0;
  } catch {
    return 0;
  }
}

async function countWeeklySnapshots(
  db: Database,
  projectId: string,
  txOpts: { transaction?: unknown },
): Promise<number> {
  const col = db.getCollection('rd_project_weekly_snapshots');
  if (col?.model) {
    return countCollectionRows(db, 'rd_project_weekly_snapshots', { project_id: projectId }, txOpts);
  }
  if (db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      const [rows] = await db.sequelize.query(
        `SELECT COUNT(*)::int AS cnt FROM rd_project_weekly_snapshots WHERE project_id = $1`,
        { bind: [projectId], ...(txOpts.transaction ? { transaction: txOpts.transaction as any } : {}) },
      );
      const first = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
      return Number(first?.cnt ?? 0);
    } catch {
      return 0;
    }
  }
  return 0;
}

export async function collectProjectBusinessDataCounts(
  db: Database,
  projectId: string,
  planningProductCode: string | null,
  txOpts: { transaction?: unknown } = {},
): Promise<BusinessDataRowCounts> {
  const [tasks, requirements, issues, risks, reviews, timesheets, links, baselines, files, weeklySnapshots] =
    await Promise.all([
      countCollectionRows(db, 'rd_ipd_tasks', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_ipd_requirements', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_ipd_issues', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_ipd_risks', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_prereview_runs', { project_work_item_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_ipd_timesheets', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_product_project_links', { project_work_item_id: projectId }, txOpts),
      planningProductCode
        ? countCollectionRows(db, 'rd_plm_bom_baselines', { product_id: planningProductCode }, txOpts)
        : Promise.resolve(0),
      planningProductCode
        ? countCollectionRows(db, 'rd_plm_files', { sap_code: planningProductCode }, txOpts)
        : Promise.resolve(0),
      countWeeklySnapshots(db, projectId, txOpts),
    ]);

  return {
    tasks,
    requirements,
    issues,
    risks,
    reviews,
    timesheets,
    bomAndFiles: links + baselines + files,
    weeklySnapshots,
  };
}

export function countsEqual(a: BusinessDataRowCounts, b: BusinessDataRowCounts): boolean {
  return (
    a.tasks === b.tasks &&
    a.requirements === b.requirements &&
    a.issues === b.issues &&
    a.risks === b.risks &&
    a.reviews === b.reviews &&
    a.timesheets === b.timesheets &&
    a.bomAndFiles === b.bomAndFiles &&
    a.weeklySnapshots === b.weeklySnapshots
  );
}

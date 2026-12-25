import type { CollectionFieldOptions, Database } from '@nocobase/database';
import { IpdOpsServiceError, toPlain } from './errors';

const tables = ['rd_projects', 'rd_workflow_nodes', 'rd_ipd_tasks', 'rd_ipd_risks', 'rd_ipd_issues'];

export function softDeleteFields(): CollectionFieldOptions[] {
  return [
    { name: 'created_by_user_id', type: 'string', allowNull: true, interface: 'input', uiSchema: { title: '创建人 ID', readOnly: true } },
    { name: 'deleted_by_user_id', type: 'string', allowNull: true, interface: 'input', uiSchema: { title: '删除人 ID', readOnly: true } },
    { name: 'deleted_at', type: 'date', allowNull: true, interface: 'datetime', uiSchema: { title: '删除时间', readOnly: true } },
  ];
}

// Workbox can be created after the IPD migration on a fresh database.
export const auditGuardDdl = `DO $install$ BEGIN
   CREATE OR REPLACE FUNCTION rd_guard_deletion_audit() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF OLD.action = 'ecr_department_notice' THEN RAISE EXCEPTION 'immutable ECR department notice'; END IF;
     IF OLD.action IN ('project_deleted','project_restored','ipd_task_deleted','ipd_issue_deleted','ipd_risk_deleted',
       'ipd_task_assignment','ipd_task_delivery') THEN RAISE EXCEPTION 'immutable deletion or assignment event'; END IF;
     IF starts_with(OLD.action, 'work_item_') THEN RAISE EXCEPTION 'immutable work item history'; END IF;
     IF OLD.action IN ('plmEcrNodeSignoff','ecr_department_delivery') THEN RAISE EXCEPTION 'immutable ECR audit'; END IF;
     IF TG_OP='DELETE' THEN RETURN OLD; END IF;
     RETURN NEW;
   END $$;
  ${['rd_node_audit_logs', 'rd_workbox_audit_logs'].map(table => `
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger WHERE tgname='rd_guard_deletion_audit' AND tgrelid=to_regclass('${table}')
    ) AND to_regclass('${table}') IS NOT NULL THEN
      CREATE TRIGGER rd_guard_deletion_audit BEFORE UPDATE OR DELETE ON "${table}"
        FOR EACH ROW EXECUTE FUNCTION rd_guard_deletion_audit();
    END IF;`).join('\n')}
  END $install$`;

export const softDeleteDdl = [...tables.map(table => `ALTER TABLE IF EXISTS "${table}"
  ADD COLUMN IF NOT EXISTS created_by_user_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS deleted_by_user_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`),
  auditGuardDdl,
];

// Apply before pagination, aggregates and membership projections, including native host reads.
export function installActiveScopes(db: Database) {
  for (const name of tables) {
    const model = db.getCollection(name)?.model;
    if (!model?.addScope) continue;
    const base = model.options?.defaultScope ?? {};
    model.addScope('defaultScope', { ...base, where: { ...base.where, deleted_at: null } }, { override: true });
  }

  // Serialize new links with the project delete lock. Unknown legacy codes may still be imported.
  const projects = db.getCollection('rd_projects')?.model;
  if (!projects?.unscoped) return;
  for (const name of ['rd_ipd_tasks', 'rd_ipd_risks', 'rd_ipd_issues', 'rd_ipd_timesheets',
    'rd_ipd_requirements', 'rd_ipd_formal_review_rounds', 'rd_ipd_formal_review_items',
    'rd_ipd_project_contexts', 'rd_ipd_review_findings', 'rd_plm_draft_boms',
    'rd_gtm_launch_plans', 'rd_gtm_value_propositions', 'rd_gtm_sales_kits', 'rd_gtm_first_orders',
    'rd_node_deliverables', 'rd_prereview_runs', 'rd_node_comments', 'rd_product_project_links']) {
    const model = db.getCollection(name)?.model;
    if (!model?.addHook) continue;
    const internal = name.startsWith('rd_gtm_');
    const key = internal || name.startsWith('rd_ipd_') || name === 'rd_plm_draft_boms'
      ? 'project_id' : 'project_work_item_id';
    async function check(code: unknown, transaction: unknown) {
      if (!code) return;
      const row = await projects!.unscoped().findOne({ where: { [internal ? 'id' : 'work_item_id']: code },
        attributes: ['deleted_at'], transaction, lock: transaction ? 'SHARE' : false });
      if (toPlain(row).deleted_at) throw new IpdOpsServiceError('PROJECT_DELETED', 409, '该项目已删除');
    }
    model.addHook('beforeCreate', 'activeProject', (row: any, opts: any) => check(row[key], opts.transaction));
    model.addHook('beforeBulkCreate', 'activeProject', async (rows: any[], opts: any) => {
      for (const code of new Set(rows.map(row => row[key]))) await check(code, opts.transaction);
    });
    model.addHook('beforeBulkUpdate', 'activeProject', (opts: any) => check(opts.attributes[key], opts.transaction));
  }
}

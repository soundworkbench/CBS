import { hasPilotPosition } from '../shared/doc-rma-pilot/field-policy';
import { plmConstraints } from './rbac-policy';
import { COMPLAINT_ALL_VIEW_ROLES, WORKBENCH_WRITE_ALLOWED_ROLES } from '../shared/access-control/roles';
import type { Database } from '@nocobase/database';
import { openNodes, unarchivedNodes } from './workflow-node-query';
import { parseReviewNodeCommentId } from '../shared/collab-ops/reviewNode';
import { IpdOpsServiceError, toPlain } from './ipd-ops/errors';

type Row = Record<string, any>;
export interface ProjectViewer {
  userId: string;
  displayName?: string;
  loadDisplayName?: () => Promise<string>;
  roles: readonly string[];
  pendingOnly?: boolean;
  tenantId?: string;
}

export const allProjects = (viewer: ProjectViewer) =>
  !!viewer.userId && viewer.roles.some(role => plmConstraints.fullProjectAccess.has(role));

const projectKeys = new Map<string, string>([
  ['rd_projects', 'work_item_id'], ['rd_refresh_requests', 'work_item_id'],
  ...['rd_workflow_nodes', 'rd_node_deliverables', 'rd_node_comments', 'rd_node_audit_logs',
    'rd_prereview_checklists', 'rd_prereview_runs', 'rd_product_project_links',
    'rd_plm_quality_issues'].map(name => [name, 'project_work_item_id'] as const),
  ...['rd_ipd_tasks', 'rd_ipd_issues', 'rd_ipd_requirements', 'rd_ipd_risks', 'rd_ipd_timesheets',
    'rd_ipd_project_contexts', 'rd_ipd_review_findings', 'rd_ipd_agent_events',
    'rd_plan_change_requests', 'rd_ipd_formal_review_rounds', 'rd_ipd_formal_review_items', 'rd_ipd_project_team_members',
    'rd_tasks', 'rd_issues', 'rd_test_plans'].map(name => [name, 'project_id'] as const),
]);
const internalKeys = new Set(['rd_project_schedule_baselines', 'rd_ai_prereview_runs',
  'rd_pilot_batches', 'rd_plm_dfmea_items', 'rd_plm_lab_test_metrics']);
const related = new Set(['rd_test_plan_runs', 'rd_test_plan_rounds', 'rd_test_cases', 'rd_defect_bridge_links', 'rd_comments',
  'rd_escalation_logs', 'rd_feishu_approval_cards', 'rd_roadmap_dependencies']);

const scopeFields = new Map<string, string[]>([
  ['rd_test_plan_runs', ['plan_id']],
  ['rd_test_plan_rounds', ['plan_id']],
  ['rd_test_cases', ['project_id', 'deleted_at']],
  ['rd_feishu_approval_cards', ['target_id', 'target_type']],
  ['rd_ipd_issues', ['pilot_batch_id', 'source_type', 'owner_user_id', 'owner_name', 'owner_department_name', 'collaborators']],
  ['rd_ipd_tasks', ['deleted_at', 'assignee_user_id', 'assignee_name', 'assignee_department_name']],
  ['rd_workflow_nodes', ['archived']],
]);

function modelFields(attributes: object | undefined, fields: string[]) {
  return attributes ? fields.filter(key => Object.hasOwn(attributes, key)) : fields;
}

export function projectCollection(name: string) {
  return projectKeys.has(name) || internalKeys.has(name) || related.has(name);
}

const str = (value: unknown) => String(value ?? '').trim();
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const complaint = (row: Row) => row.source_type === 'customer_complaint';

const assignments = ['owner', 'assignee', 'manager', 'project_manager', 'product_manager', 'tester'];
const legacyIdentityKeys = [
  ...assignments.flatMap(field => [field, field + '_user_id', field + '_name']),
  'pm', 'lpdt_role_code', 'lpdtRoleCode', 'executed_by', 'owner_id', 'project_members',
  'managerNames', 'ow', 'collaborator_names', 'collaborator_user_ids', 'collaborators',
  'line_owner_user_id', 'project_owner_user_id',
];

function participates(row: Row, viewer: ProjectViewer) {
  const id = viewer.userId;
  const display = str(viewer.displayName);
  const name = /^[\p{L}\p{M} .·'’-]{1,80}$/u.test(display) ? display : '';
  const named = (v: unknown): boolean => !!name && typeof v === 'string'
    && v.split(/[、,，;；]/).some(part => part.trim() === name);
  const person = (v: any) => v && typeof v === 'object'
    ? str(v.userId ?? v.user_id) ? str(v.userId ?? v.user_id) === id : named(v.name)
    : named(v);
  for (const field of assignments) {
    const uid = str(row[field + '_user_id']);
    // An unlinked directory member cannot grant access to a namesake host account.
    if (!uid && row[field + '_department_name']) continue;
    if (uid ? uid === id : named(row[field + '_name']) || named(row[field])) return true;
  }
  return named(row.pm) || named(row.lpdt_role_code) || named(row.lpdtRoleCode)
    || str(row.executed_by) === id || str(row.owner_id) === id
    || [...array(row.project_members), ...array(row.managerNames), ...array(row.ow), ...array(row.collaborator_names)].some(person)
    || array(row.collaborator_user_ids).some(v => str(v) === id)
    || array(row.collaborators).some(v => str(v) === id || person(v));
}

// Project records carry identities in columns, synced snapshots and legacy roadmap owners.
export function participatesInProject(project: Row, viewer: ProjectViewer): boolean {
  const raw = project.raw_json ?? {};
  const snapshot = raw.project ?? {};
  const lineOwner = project.line_owner_user_id ?? raw.line_owner_user_id ?? snapshot.line_owner_user_id;
  const owner = project.project_owner_user_id ?? raw.project_owner_user_id ?? snapshot.project_owner_user_id;
  return str(project.created_by_user_id) === viewer.userId || str(owner) === viewer.userId
    || (viewer.roles.includes('rd_line_owner') && str(lineOwner) === viewer.userId)
    || participates(project, viewer) || participates(raw, viewer) || participates({
      ...snapshot, project_members: project.project_members ?? snapshot.projectMembers ?? snapshot.project_members,
      lpdtRoleCode: project.lpdt_role_code ?? snapshot.lpdtRoleCode ?? raw.roadmap?.owner,
    }, viewer);
}

async function readMembership(db: Database, viewer: ProjectViewer) {
  const codes = new Set<string>();
  const internal = new Set<string>();
  const plans = new Map<string, string>();
  if (!viewer.userId) return { codes, internal, plans, displayName: viewer.displayName };
  if (!viewer.displayName && viewer.loadDisplayName) {
    viewer = { ...viewer, displayName: await viewer.loadDisplayName() };
  }
  // Select only identity and relation columns present on the host model.
  async function rows(table: string, fields: string[]) {
    const model = db.getCollection?.(table)?.model;
    if (!model?.findAll) return [];
    const attributes = model.rawAttributes;
    const projection: (string | [unknown, string])[] = modelFields(attributes, fields);
    const query: Row = { raw: true, attributes: projection };
    if (table === 'rd_projects' && attributes?.raw_json && db.sequelize?.literal
        && db.sequelize.getDialect?.() === 'postgres') {
      const identity = (path: string, keys: string[]) =>
        `jsonb_build_object(${keys.map(key => `'${key}', ${path}->'${key}'`).join(', ')})`;
      const snapshot = identity("raw_json->'project'", [...legacyIdentityKeys, 'projectMembers']);
      const sql = `${identity('raw_json', legacyIdentityKeys)} || jsonb_build_object(
        'project', ${snapshot}, 'roadmap', jsonb_build_object('owner', raw_json->'roadmap'->'owner'))`;
      const rawIndex = projection.indexOf('raw_json');
      if (rawIndex >= 0) projection.splice(rawIndex, 1, [db.sequelize.literal(sql), 'raw_json']);
    }
    if (table === 'rd_workflow_nodes') {
      query.where = viewer.pendingOnly ? openNodes() : unarchivedNodes(db);
      // Legacy unassigned rows can carry owners in the snapshot. Extract only
      // the keys consumed by participates, never the full node document.
      if (attributes?.raw_json && db.sequelize?.literal && db.sequelize.getDialect?.() === 'postgres') {
        const pairs = legacyIdentityKeys.map(key => `'${key}', raw_json->'${key}'`).join(', ');
        const identity = `CASE WHEN COALESCE(owner_name, '') = '' THEN jsonb_strip_nulls(jsonb_build_object(${pairs})) END`;
        projection.push([db.sequelize.literal(identity), 'legacy_identity']);
      }
    }
    return (await model.findAll(query)).map(toPlain);
  }
  const identities = ['owner_user_id', 'owner_id', 'owner_name', 'assignee_user_id', 'assignee_name',
    'collaborators', 'collaborator_names', 'collaborator_user_ids', 'tester_name', 'tester_user_id'];
  const [projects, nodes, risks, issues, defects, tests, runs, teamMembers] = await Promise.all([
    rows('rd_projects', ['id', 'work_item_id', 'deleted_at', 'lpdt_role_code', 'project_members', 'raw_json',
      'project_manager', 'product_manager', 'project_manager_name', 'product_manager_name',
      'project_manager_user_id', 'product_manager_user_id', 'line_owner_user_id', 'project_owner_user_id',
      'created_by_user_id', 'owner', 'pm', ...identities]),
    rows('rd_workflow_nodes', ['project_work_item_id', 'archived', 'deleted_at', 'owner_role', ...identities]),
    rows('rd_ipd_risks', ['project_id', 'deleted_at', 'owner_department_name', ...identities]),
    rows('rd_ipd_issues', ['pilot_batch_id', 'project_id', 'deleted_at', 'source_type', 'owner_department_name', ...identities]),
    rows('rd_plm_quality_issues', ['project_work_item_id', ...identities]),
    rows('rd_test_plans', ['id', 'project_id', 'plan_code', 'owner_role', ...identities]),
    rows('rd_test_plan_runs', ['plan_id', 'executed_by', ...identities]),
    rows('rd_ipd_project_team_members', ['project_id', 'user_id']),
  ]);
  for (const member of teamMembers) {
    if (str(member.user_id) === viewer.userId && str(member.project_id)) {
      codes.add(str(member.project_id));
    }
  }
  for (const plan of tests) plans.set(str(plan.id), str(plan.project_id));
  for (const row of [...risks, ...issues, ...nodes.filter(node => !node.archived), ...defects, ...tests]) {
    // A pilot issue's creator may collaborate across projects without joining the project.
    if (row.deleted_at || complaint(row) || row.pilot_batch_id != null) continue;
    // Template-generated nodes copy the role label into owner_name before assignment.
    const assigned = row.owner_role && row.owner_name === row.owner_role ? { ...row, owner_name: '' } : row;
    if (participates(assigned, viewer) || (!row.owner_name && participates(row.legacy_identity ?? row.raw_json ?? {}, viewer))
        || (row.plan_code && !row.owner_user_id && !row.owner_name && row.owner_role !== '测试负责人' && participates({ owner: row.owner_role }, viewer))) {
      codes.add(str(row.project_id ?? row.project_work_item_id));
    }
  }
  for (const run of runs) {
    if (participates(run, viewer)) codes.add(plans.get(str(run.plan_id)) ?? '');
  }
  const existing = new Set<string>();
  for (const project of projects) {
    if (project.deleted_at) continue;
    const code = str(project.work_item_id);
    if (!code) continue;
    existing.add(code);
    if (participatesInProject(project, viewer)) codes.add(code);
    if (codes.has(code) && project.id != null) internal.add(str(project.id));
  }
  for (const code of codes) if (!existing.has(code)) codes.delete(code);
  return { codes, internal, plans, displayName: viewer.displayName };
}

// Cache only the assignment data. Roles are resolved on every request by the host.
let membershipGeneration = 0;
let nextEntryId = 0;
interface MembershipEntry {
  id: number;
  generation: number;
  expires: number;
  result?: ReturnType<typeof readMembership>;
}
let memberships = new WeakMap<Database, Map<string, MembershipEntry>>();
export function invalidateMembership() {
  membershipGeneration++;
  memberships = new WeakMap();
}

function membershipEntry(db: Database, viewer: ProjectViewer) {
  let entries = memberships.get(db);
  if (!entries) memberships.set(db, entries = new Map());
  const key = JSON.stringify([viewer.userId, membershipGeneration, viewer.tenantId,
    !!viewer.pendingOnly, viewer.displayName, !!viewer.loadDisplayName, viewer.roles.includes('rd_line_owner')]);
  const now = Date.now();
  const hit = entries.get(key);
  if (hit && hit.expires > now) return hit;
  entries.delete(key);
  if (entries.size >= 500) entries.delete(entries.keys().next().value!);
  const entry = { id: ++nextEntryId, generation: membershipGeneration, expires: now + 15_000 };
  entries.set(key, entry);
  return entry;
}

const scopes = new WeakMap<Database, ProjectScope>();
export const projectScope = (db: Database) => scopes.get(db);
export const membershipCacheKey = (db: Database) => projectScope(db)?.cacheKey() ?? [membershipGeneration, 'full'];

// A request owns one lazy membership snapshot. Shared host models are never mutated.
export class ProjectScope {
  private entry?: MembershipEntry;
  private membership?: ReturnType<typeof readMembership>;
  // Uncommitted inserts belong only to this request and the transaction that made them.
  private readonly txCreatedProjectCodes = new WeakMap<object, Set<string>>();
  private readonly txCreatedPlans = new WeakMap<object, Set<string>>();
  private references = new Map<string, Promise<Set<string>>>();
  denied = false;
  constructor(readonly source: Database, private viewer: ProjectViewer) {}

  // Deleted projects are intentionally absent from the active membership cache.
  async allowsDeletedProject(project: Row) {
    const { displayName } = await this.visible();
    return participatesInProject(project, { ...this.viewer, displayName }) ||
      str(project.deleted_by_user_id) === this.viewer.userId;
  }

  canWriteDeliverables(userId = this.viewer.userId) {
    return userId === this.viewer.userId && WORKBENCH_WRITE_ALLOWED_ROLES.some(role => this.viewer.roles.includes(role));
  }

  private currentEntry() {
    if (this.entry?.generation !== membershipGeneration || this.entry.expires <= Date.now()) {
      this.entry = membershipEntry(this.source, this.viewer);
      this.membership = undefined;
      this.references.clear();
    }
    return this.entry;
  }

  // A new entry after expiry also retires longer-lived action and snapshot results.
  cacheKey() {
    const entry = this.currentEntry();
    return [entry.generation, entry.id, this.viewer.userId, this.viewer.roles];
  }

  expireViewerMembership() {
    membershipEntry(this.source, this.viewer).expires = 0;
  }

  visible() {
    const entry = this.currentEntry();
    if (!entry.result) {
      entry.result = readMembership(this.source, this.viewer);
      void entry.result.catch(() => { entry.expires = 0; });
    }
    return this.membership ??= entry.result.then(({ codes, internal, plans, displayName }) => ({
      codes: new Set(codes), internal: new Set(internal), plans: new Map(plans), displayName,
    }));
  }

  deny(): never {
    this.denied = true;
    throw new IpdOpsServiceError('PROJECT_FORBIDDEN', 403, '无权访问该研发项目或关联记录');
  }

  private async linked(table: string, id: unknown) {
    if (!str(id)) return false;
    this.currentEntry();
    let ids = this.references.get(table);
    if (!ids) {
      ids = (async () => {
        const rows = await this.source.getCollection(table)?.model.findAll({
          raw: true,
          ...(table === 'rd_workflow_nodes' && {
            attributes: ['id', 'project_work_item_id', 'archived'], where: unarchivedNodes(this.source),
          }),
        }) ?? [];
        const allowed = new Set<string>();
        for (const row of rows.map(toPlain)) {
          if (await this.allows(table, row)) allowed.add(str(row.id));
        }
        return allowed;
      })();
      this.references.set(table, ids);
    }
    return (await ids).has(str(id));
  }

  async allows(table: string, row: Row, transaction?: object): Promise<boolean> {
    if (table === 'rd_workflow_nodes' && row.archived === true) return false;
    if ((table === 'rd_pilot_batches' || (table === 'rd_ipd_issues' && row.pilot_batch_id != null))
        && this.viewer.userId && hasPilotPosition(this.viewer.roles)) return true;
    const key = projectKeys.get(table);
    if (transaction && key && this.txCreatedProjectCodes.get(transaction)?.has(str(row[key]))) return true;
    const { codes, internal, plans, displayName } = await this.visible();
    const viewer = displayName && !this.viewer.displayName ? { ...this.viewer, displayName } : this.viewer;
    if (table === 'rd_ipd_tasks') {
      return codes.has(str(row.project_id)) || (!row.deleted_at && participates(row, viewer));
    }
    if (table === 'rd_ipd_issues' && complaint(row)) {
      return !!this.viewer.userId && (COMPLAINT_ALL_VIEW_ROLES.some(role => this.viewer.roles.includes(role))
        || codes.has(str(row.project_id)) || participates(row, viewer));
    }
    if (internalKeys.has(table)) return row.project_id == null || internal.has(str(row.project_id));
    if (table === 'rd_roadmap_dependencies') {
      return internal.has(str(row.upstream_project_id)) && internal.has(str(row.downstream_project_id));
    }
    if (table === 'rd_test_cases') return !str(row.project_id) || codes.has(str(row.project_id));
    if (table === 'rd_test_plan_runs' || table === 'rd_test_plan_rounds') {
      return !!(transaction && this.txCreatedPlans.get(transaction)?.has(str(row.plan_id)))
        || codes.has(plans.get(str(row.plan_id)) ?? '');
    }
    if (table === 'rd_defect_bridge_links') {
      return (row.ipd_issue_id == null || await this.linked('rd_ipd_issues', row.ipd_issue_id))
        && (row.plm_defect_id == null || await this.linked('rd_plm_quality_issues', row.plm_defect_id));
    }
    if (table === 'rd_comments' || table === 'rd_escalation_logs') {
      const key = str(row.entity_id);
      switch (row.entity_type) {
        case 'project': return codes.has(key);
        case 'task': return this.linked('rd_ipd_tasks', key);
        case 'issue': return this.linked('rd_ipd_issues', key);
        case 'timesheet': return this.linked('rd_ipd_timesheets', key);
        case 'review_node': return codes.has(str(row.project_id ?? parseReviewNodeCommentId(key)?.[0]));
        default: return true;
      }
    }
    if (table === 'rd_feishu_approval_cards') {
      if (row.target_type !== 'ipd_review') return true;
      const target = str(row.target_id);
      const separator = target.search(/[:/]/);
      return separator > 0 ? codes.has(target.slice(0, separator)) : this.linked('rd_workflow_nodes', target);
    }
    const code = str(row[projectKeys.get(table)!]);
    return codes.has(code) || (table === 'rd_plm_quality_issues' && !code);
  }

  async requireProject(code: unknown, transaction?: object) {
    const id = str(code);
    if (!id || (transaction && this.txCreatedProjectCodes.get(transaction)?.has(id))) return;
    if (!(await this.visible()).codes.has(id)) this.deny();
  }

  async requireRecord(table: string, id: unknown) {
    if (str(id) && !await this.linked(table, id)) this.deny();
  }

  private async assertWrite(table: string, row: Row, isCreate: boolean, transaction?: object) {
    // ECNs can be submitted without a project. Only the internal hook may append
    // this unassigned notice. Reads and acknowledgements remain project-scoped.
    if (isCreate && table === 'rd_ipd_agent_events' && row.project_id === '' && row.event_type === 'ecn_submitted') return;
    if (table === 'rd_ipd_tasks' && isCreate) {
      if (!str(row.project_id)) this.deny();
      await this.requireProject(row.project_id, transaction);
    } else if (!await this.allows(table, row, transaction)) this.deny();
    if (table === 'rd_ipd_timesheets' && row.task_id != null && !await this.linked('rd_ipd_tasks', row.task_id)) this.deny();
    if (table === 'rd_ipd_tasks' && row.parent_task_id != null && !await this.linked(table, row.parent_task_id)) this.deny();
    if (table === 'rd_ipd_requirements' && row.parent_req_id != null && !await this.linked(table, row.parent_req_id)) this.deny();
  }

  model(table: string, model: any) {
    const select = async (options: Row = {}, single = false) => {
      const { attributes, limit, offset, ...query } = options;
      const key = projectKeys.get(table);
      const value = key && query.where?.[key];
      if (typeof value === 'string' && table !== 'rd_projects') await this.requireProject(value, query.transaction);
      if (Array.isArray(attributes) && (key || scopeFields.has(table))) {
        const extra = scopeFields.get(table) ?? [];
        const fields = modelFields(model.rawAttributes, key ? [key, ...extra] : extra);
        query.attributes = [...new Set([...attributes, ...fields])];
      }
      const targeted = single || (query.where?.id != null && typeof query.where.id !== 'object');
      // Push the allow-list down for ordinary Sequelize lists. Keep direct lookups
      // intact so access to a known foreign record returns 403, not a false 404.
      if (!targeted && key && !value && model.rawAttributes?.[key]
          && table !== 'rd_ipd_issues' && table !== 'rd_ipd_tasks' && table !== 'rd_plm_quality_issues') {
        const created = this.txCreatedProjectCodes.get(query.transaction);
        query.where = { ...query.where, [key]: [...(await this.visible()).codes, ...(created ?? [])] };
      }
      const rows = single ? [await model.findOne(query)].filter(Boolean) : await model.findAll(query);
      const visible = [];
      for (const record of rows) {
        const row = toPlain(record);
        if (await this.allows(table, row, query.transaction)) {
          visible.push(record);
        } else if (targeted) this.deny();
      }
      const start = offset ?? 0;
      return visible.slice(start, limit == null ? undefined : start + limit);
    };
    const mutate = async (method: 'update' | 'destroy', patch: Row, options: Row) => {
      const rows = await model.findAll({ where: options.where, transaction: options.transaction,
        ...(options.transaction && { lock: true }) });
      for (const record of rows) {
        const row = toPlain(record);
        if (!await this.allows(table, row, options.transaction)) this.deny();
        if (method === 'update') {
          if (['rd_ipd_tasks', 'rd_ipd_risks', 'rd_ipd_issues'].includes(table) &&
              patch.project_id !== undefined && str(patch.project_id) !== str(row.project_id)) {
            // Assignment can grant access to one record without membership of its project.
            if (!str(row.project_id) || !str(patch.project_id)) this.deny();
            await this.requireProject(row.project_id, options.transaction);
            await this.requireProject(patch.project_id, options.transaction);
          }
          await this.assertWrite(table, { ...row, ...patch }, false, options.transaction);
        }
      }
      if (!rows.length) return method === 'update' ? [0] : 0;
      // Bind the mutation to the rows checked above, preserving the caller's optimistic lock.
      const ids = rows.map((row: any) => toPlain(row).id);
      const where = { ...options.where, id: ids.length === 1 ? ids[0] : ids };
      const key = projectKeys.get(table);
      if (key && ids.length === 1) where[key] = toPlain(rows[0])[key];
      return method === 'update' ? model.update(patch, { ...options, where }) : model.destroy({ ...options, where });
    };
    return new Proxy(model, {
      get: (target, prop) => {
        switch (prop) {
          case 'findAll': return select;
          case 'findOne': return async (options: Row) => (await select(options, true))[0] ?? null;
          case 'findByPk': return async (id: unknown, options: Row) => (await select({ ...options, where: { id } }, true))[0] ?? null;
          case 'count': return async (options: Row) => (await select(options)).length;
          case 'update': return (patch: Row, opts: Row) => mutate('update', patch, opts);
          case 'destroy': return (opts: Row) => mutate('destroy', {}, opts);
          case 'create': return async (row: Row, options: Row) => {
            if (table === 'rd_projects' && row.source === 'native') {
              if (!this.viewer.userId || str(row.created_by_user_id) !== this.viewer.userId) this.deny();
              const created = await model.create(row, options);
              const tx = options?.transaction;
              const code = str(row.work_item_id);
              if (tx && code) {
                let codes = this.txCreatedProjectCodes.get(tx);
                if (!codes) this.txCreatedProjectCodes.set(tx, codes = new Set());
                codes.add(code);
              }
              return created;
            }
            await this.assertWrite(table, row, true, options?.transaction);
            const created = await model.create(row, options);
            const tx = options?.transaction;
            if (table === 'rd_test_plans' && tx) {
              let ids = this.txCreatedPlans.get(tx);
              if (!ids) this.txCreatedPlans.set(tx, ids = new Set());
              ids.add(str(toPlain(created).id));
            }
            return created;
          };
          case 'bulkCreate': return async (rows: Row[], options: Row) => {
            for (const row of rows) await this.assertWrite(table, row, true, options?.transaction);
            return model.bulkCreate(rows, options);
          };
          default: return Reflect.get(target, prop);
        }
      },
    });
  }
}

export function forProjectViewer(db: Database, viewer: ProjectViewer): Database {
  if (allProjects(viewer)) return db;
  const scope = new ProjectScope(db, viewer);
  const scoped = new Proxy(db, {
    get(target, prop) {
      if (prop === 'getCollection') return (table: string) => {
        const collection = target.getCollection(table);
        if (!collection?.model || !projectCollection(table)) return collection;
        const model = scope.model(table, collection.model);
        return new Proxy(collection, { get: (obj, key) => key === 'model' ? model : Reflect.get(obj, key) });
      };
      if (prop === 'getRepository') return (table: string) =>
        projectCollection(table) ? undefined : target.getRepository?.(table);
      return Reflect.get(target, prop);
    },
  });
  scopes.set(scoped, scope);
  return scoped;
}

// Business numbers have global unique constraints. Read only the code column for allocation.
export async function allocationCodes(db: Database, table: string, column: string, options = {}) {
  const model = (projectScope(db)?.source ?? db).getCollection(table)!.model;
  const rows = await (model.unscoped?.() ?? model).findAll({ ...options, attributes: [column], raw: true });
  return rows.map((row: Row) => str(toPlain(row)[column]));
}

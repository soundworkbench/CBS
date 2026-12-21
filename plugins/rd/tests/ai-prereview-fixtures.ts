import { CANONICAL_STAGE_NODE_KEYS } from '../src/server/ai-prereview/audit-ipd-dimensions';
import { PMO_PREREVIEW_DELIVERABLES } from '../src/server/ipd/pmo-prereview-data';
import { CANONICAL_NINE_VETOS, registerAiPrereviewCollections } from '../src/server/ai-prereview/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.map(String).includes(String(row[k]))) return false;
    } else if (String(row[k]) !== String(v)) {
      return false;
    }
  }
  return true;
}

export function createMockDb(options: {
  dialect?: 'postgres' | 'sqlite';
  userRoles?: Array<{ userId: number | string; roleName: string }>;
  usersFallback?: Array<{ id: number | string; roles: Array<string | { name: string }> }>;
  omitRolesCollection?: boolean;
  seedTables?: Record<string, Array<Record<string, any>>>;
  uncreatedTables?: string[];
  missingPhysicalTables?: string[];
  errorTables?: string[];
  createDelayMs?: number;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const uncreated = new Set<string>(options.uncreatedTables ?? []);
  const missingPhysical = new Set<string>(options.missingPhysicalTables ?? []);
  const errorTables = new Set<string>(options.errorTables ?? []);
  const executedSql: string[] = [];
  const findAllCalls: Array<{ table: string; opts: Record<string, any> }> = [];
  let autoId = 1;

  if (options.userRoles) tables.set('rolesUsers', options.userRoles.map((r) => ({ ...r })));
  if (options.seedTables) {
    for (const [t, rows] of Object.entries(options.seedTables)) {
      tables.set(t, rows.map((r) => structuredClone(r)));
    }
  }

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({ ...row, toJSON: () => structuredClone(row) });
    const assertHealthy = () => {
      if (missingPhysical.has(name)) {
        const err: any = new Error(`relation "${name}" does not exist`);
        err.code = '42P01';
        throw err;
      }
      if (errorTables.has(name)) throw new Error(`simulated DB error on ${name}`);
    };

    return {
      async findAll(opts: Record<string, any> = {}) {
        assertHealthy();
        findAllCalls.push({ table: name, opts: structuredClone(opts) });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field] instanceof Date ? a[field].getTime() : a[field];
              const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
              const m = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av == null) return 1 * m;
              if (bv == null) return -1 * m;
              return (av > bv ? 1 : -1) * m;
            }
            return 0;
          });
        }
        const offset = typeof opts.offset === 'number' ? opts.offset : 0;
        const limit = typeof opts.limit === 'number' ? opts.limit : rows.length;
        return rows.slice(offset, offset + limit).map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        assertHealthy();
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async count(opts: Record<string, any> = {}) {
        assertHealthy();
        return getRows().filter((r) => matchesWhere(r, opts.where)).length;
      },
      async create(values: Record<string, any>) {
        assertHealthy();
        if (options.createDelayMs) await new Promise((r) => setTimeout(r, options.createDelayMs));
        const row = {
          id: autoId++,
          createdAt: new Date('2031-12-10T09:00:00.000Z'),
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
    };
  }

  for (const name of new Set<string>([
    'rd_projects',
    'rd_workflow_nodes',
    'rd_node_deliverables',
    'rd_prereview_checklists',
    'rd_ipd_issues',
    'rd_plm_quality_issues',
    'rd_plm_ecrs',
    'rd_plm_substitute_audits',
    'rd_plm_compliance_certs',
    'rd_plm_hw_fw_compat',
    ...Object.keys(options.seedTables ?? {}),
  ])) {
    if (!uncreated.has(name)) collections.set(name, { name, model: makeModel(name) });
  }
  if (!options.omitRolesCollection) {
    collections.set('rolesUsers', { name: 'rolesUsers', model: makeModel('rolesUsers') });
  }

  const db: any = {
    collection(def: any) {
      if (!collections.has(def.name)) collections.set(def.name, { ...def, model: makeModel(def.name) });
      return collections.get(def.name);
    },
    getCollection: (name: string) => collections.get(name),
    getRepository(name: string) {
      if (name === 'users' && options.usersFallback) {
        return {
          async findOne(opts: { filterByTk: number | string }) {
            const found = options.usersFallback!.find((u) => String(u.id) === String(opts.filterByTk));
            return found ? { ...found, toJSON: () => structuredClone(found) } : null;
          },
        };
      }
      const col = collections.get(name);
      return col ? { find: (opts: any = {}) => col.model.findAll({ where: opts.filter }) } : undefined;
    },
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string) {
        executedSql.push(sql);
        return [[], {}];
      },
    },
    _tables: tables,
    _executedSql: executedSql,
    _findAllCalls: findAllCalls,
  };
  registerAiPrereviewCollections(db);
  return db;
}

export function makeCtx(options: {
  db: any;
  user?: Record<string, any> | null;
  headers?: Record<string, string>;
  body?: Record<string, any>;
  query?: Record<string, string>;
}): any {
  return {
    db: options.db,
    headers: options.headers ?? {},
    request: { method: 'POST', headers: options.headers ?? {}, body: options.body ?? {}, query: options.query ?? {} },
    action: { params: {} },
    state: { ...(options.user !== undefined ? { currentUser: options.user } : {}) },
    status: 200,
    body: undefined as any,
  };
}

function makeDvtRequiredDeliverables(projectCode: string) {
  return PMO_PREREVIEW_DELIVERABLES.filter((d) => d.stage === 'DVT' && d.isRequired).map((d, idx) => ({
    id: 500 + idx,
    project_work_item_id: projectCode,
    node_key: 'gate_tr5',
    deliverable_name: d.name,
    artifact_kind: d.suggestedArtifactKind,
    artifact_ref_id: `ART-${d.key}`,
    is_required: true,
    last_verified_status: 'pass',
    bound_by_role: '研发工程师',
  }));
}

function makeCanonicalVetoPassRows(projectCode: string, includeMp = false) {
  return CANONICAL_NINE_VETOS.filter((v) => includeMp || v.stage !== 'MP').map((v, idx) => ({
    id: 200 + idx,
    project_work_item_id: projectCode,
    node_key: CANONICAL_STAGE_NODE_KEYS[v.stage][0],
    item_key: v.itemKey,
    stage: v.stage,
    title: v.title,
    is_veto: true,
    verdict: 'pass',
    is_checked: true,
    checked_by_role: 'PMO评审员',
    evidence_note: '包含敏感自由文本 SyntheticNotePerson 不可泄露',
  }));
}

export function makeReadySeedTables() {
  return {
    rd_projects: [
      {
        id: 101,
        work_item_id: 'PRJ-UNIT8637',
        name: 'UNIT8637 新一代防爆光学成像仪',
        source: 'native',
        stage: '验证',
        line_name: '工业光测仪',
        planning_product_code: '5011008500',
      },
    ],
    rd_workflow_nodes: [
      {
        id: 1,
        project_work_item_id: 'PRJ-UNIT8637',
        node_key: 'gate_tr5',
        stage_label: '验证',
        name: 'DVT 研发交付评审',
        status: 'done',
        owner_role: 'TR评审专家',
        delay_days: 5,
        is_tailored_out: false,
      },
    ],
    rd_node_deliverables: makeDvtRequiredDeliverables('PRJ-UNIT8637'),
    rd_prereview_checklists: [
      ...makeCanonicalVetoPassRows('PRJ-UNIT8637'),
      {
        id: 222,
        project_work_item_id: 'PRJ-UNIT8637',
        node_key: 'gate_tr5',
        item_key: 'crit_dvt_06',
        stage: 'DVT',
        title: 'BOM清单完善',
        is_veto: false,
        verdict: 'pass',
        is_checked: true,
        checked_by_role: '硬件工程师',
      },
    ],
    rd_ipd_issues: [
      {
        id: 31,
        issue_code: 'ISS-001',
        source_type: 'hardware_dvt',
        severity: 'S0',
        project_id: 'PRJ-UNIT8637',
        product_code: '5011008500',
        title: '电源纹波超标',
        status: 'closed',
        owner_name: '硬件工程师',
      },
    ],
    rd_plm_quality_issues: [
      {
        id: 41,
        issue_no: 'Q-DVT-001',
        project_work_item_id: 'PRJ-UNIT8637',
        material: '5011008500',
        stage: 'DVT',
        severity: 'S0致命',
        status: 'closed',
        owner_name: '测试负责人',
      },
    ],
    rd_plm_ecrs: [
      {
        id: 51,
        ecr_no: 'ECR-2026-001',
        reason_type: '工艺优化',
        affected_products_json: [{ material: '5011008500', name: 'UNIT8637' }],
        target_materials_json: ['5016001122'],
        safety_impact_flag: false,
        status: 'converted',
        evaluator: '结构工程师',
      },
    ],
    rd_plm_substitute_audits: [
      {
        id: 61,
        action: 'add_substitute',
        parent_sap_code: '5011008500',
        primary_sap_code: '30010011',
        result: 'allowed',
      },
    ],
    rd_plm_compliance_certs: [
      {
        id: 71,
        cert_no: 'EX-2026-8500',
        cert_type: '防爆Ex',
        material: '5011008500',
        expires_at: '2029-12-31T00:00:00.000Z',
        safety_critical: true,
        status: 'valid',
      },
    ],
    rd_plm_hw_fw_compat: [
      {
        id: 81,
        product_sap_code: '5011008500',
        hw_board_sap_code: '5016008501',
        hw_rev: 'RevC',
        firmware_release_id: 9,
        compat_status: 'default_ship',
      },
    ],
  };
}

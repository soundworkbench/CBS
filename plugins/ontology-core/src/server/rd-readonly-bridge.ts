import { z } from 'zod';
import { ActionError, READ_ROLES, requireRole, type Actor } from './authorization';
import { rdSchemaName } from './config';
import type { HostDatabase } from './store';
import { parse } from './validation';

const EVIDENCE_LIMIT = 100;

interface TableSpec {
  readonly keys: readonly string[];
  readonly fields: readonly string[];
  readonly aliases?: Readonly<Record<string, readonly string[]>>;
  readonly naturalId?: string;
  readonly schema?: string;
  readonly tableName?: string;
}

const TABLES: Record<string, TableSpec> = {
  rd_plm_parts: {
    keys: ['sap_code', 'id'], naturalId: 'sap_code',
    fields: ['name', 'rev', 'category', 'lifecycle', 'data_source'],
  },
  rd_plm_bom_headers: {
    keys: ['bom_key', 'material', 'id'], naturalId: 'bom_key',
    aliases: { sap_code: ['material', 'sap_code', 'parent_material'] },
    fields: ['material_name', 'plant', 'bom_usage', 'bom_no', 'bom_version_status'],
  },
  rd_plm_bom_rows: {
    keys: ['sap_code', 'parent_material', 'child_material', 'bom_key', 'id'],
    aliases: { sap_code: ['sap_code', 'parent_material', 'child_material'] },
    fields: ['qty', 'unit', 'item_no', 'plant'],
  },
  rd_plm_files: {
    keys: ['file_id', 'sap_code', 'id', 'drawing_package_id'], naturalId: 'file_id',
    fields: ['file_name', 'version', 'file_category', 'lifecycle', 'sha256', 'uploaded_at'],
  },
  rd_plm_drawing_packages: {
    keys: ['package_code', 'product_code', 'id'], naturalId: 'package_code',
    aliases: { sap_code: ['product_code', 'sap_code'], model_code: ['product_code'] },
    fields: ['product_name', 'package_name', 'version', 'status', 'released_at'],
  },
  rd_insights_issues: {
    keys: ['issue_code', 'sap_code', 'model_code', 'id'], naturalId: 'issue_code',
    fields: ['category', 'severity', 'status'],
  },
  rd_projects: {
    keys: ['project_code', 'work_item_id', 'id'], naturalId: 'work_item_id',
    aliases: { project_code: ['project_code', 'work_item_id'] },
    fields: ['name', 'line_name', 'stage', 'status'],
  },
  rd_plm_compliance_certs: {
    keys: ['sap_code', 'material', 'id'], aliases: { sap_code: ['material', 'sap_code'] },
    fields: ['cert_no', 'cert_type', 'issued_at', 'expires_at', 'status'],
  },
  // Optional legacy views. Never substitute a different physical table if absent.
  rd_product_tree_nodes: {
    keys: ['sap_code', 'node_key', 'model_code', 'id'], naturalId: 'node_key',
    fields: ['parent_id', 'name', 'status'],
  },
  rd_plm_boms: {
    keys: ['bom_key', 'parent_material', 'sap_code', 'id'], naturalId: 'bom_key',
    aliases: { sap_code: ['parent_material', 'sap_code'] }, fields: ['plant', 'usage', 'alternative', 'rev'],
  },
  rd_plm_vault_files: {
    keys: ['file_id', 'sap_code', 'material', 'id'], naturalId: 'file_id',
    aliases: { sap_code: ['material', 'sap_code'] }, fields: ['rev', 'file_kind', 'status', 'sha256', 'released_at'],
  },
  // Mirror identities are (section, source_id). Do not load the upstream JSON.
  ins_products: {
    keys: ['id', 'source_id', 'section'], fields: ['changed_at', 'company_id'],
    aliases: { sap_code: ['source_id', 'sap_code'], model_code: ['source_id', 'model_code'] },
  },
  ins_companies: {
    keys: ['id', 'source_id', 'section'], fields: ['changed_at'],
    aliases: { company_code: ['source_id', 'company_code'] },
  },
  ins_markets: {
    keys: ['id', 'source_id', 'section'], fields: ['changed_at'],
    aliases: { market_code: ['source_id', 'market_code'] },
  },
  'planning.planning_lines': {
    schema: 'planning', tableName: 'planning_lines',
    keys: ['line_id', 'record_id', 'product_line_id'], fields: ['name', 'status', 'is_active'],
    aliases: { line_code: ['line_id', 'line_code'], id: ['line_id'] },
  },
  'planning.plan_catalog_versions': {
    schema: 'planning', tableName: 'plan_catalog_versions',
    keys: ['_row_id', 'line_id', 'product_line', 'revision'], fields: ['updated_at'],
    aliases: { id: ['_row_id'], line_code: ['line_id', 'line_code'], version_code: ['revision', 'version_code'] },
  },
  'planning.plan_architecture_versions': {
    schema: 'planning', tableName: 'plan_architecture_versions',
    keys: ['_row_id', 'line_id', 'view', 'revision'], fields: ['updated_at'],
    aliases: { id: ['_row_id'], line_code: ['line_id', 'line_code'], version_code: ['revision', 'version_code'] },
  },
};
const sources = Object.keys(TABLES) as [string, ...string[]];
const querySchema = z.object({
  table: z.enum(sources),
  key: z.string().min(1).max(63),
  value: z.string().trim().min(1).max(180),
}).strict();

function identifier(name: string) {
  return '"' + name + '"';
}

// Preserve the manual cert_no and expose only the display number and its origin,
// never the upstream record identifiers, links or attachments.
function certificateProjection(present: ReadonlySet<string>) {
  const external = present.has('external_cert_no') ? '"external_cert_no"' : 'NULL';
  const manual = present.has('cert_no') ? '"cert_no"' : 'NULL';
  // A partial view cannot establish that a report really has no number.
  const missing = present.has('external_cert_no') && present.has('cert_no') ? 'unnumbered' : 'restricted';
  return [
    `COALESCE(${external}, ${manual}) AS "effective_cert_no"`,
    `CASE WHEN ${external} IS NOT NULL THEN 'external' WHEN ${manual} IS NOT NULL THEN 'manual' ELSE '${missing}' END AS "cert_no_source"`,
  ];
}

type EvidenceRow = Record<string, unknown>;
type EvidenceRows = EvidenceRow[] & { readonly truncated: boolean };

function evidence(rows: EvidenceRow[] = []): EvidenceRows {
  const truncated = rows.length > EVIDENCE_LIMIT;
  // Keep legacy row flags for JSON array consumers. The action also serializes
  // the array's non-enumerable flag in meta, including for zero or exactly 100 rows.
  const result = truncated
    ? rows.slice(0, EVIDENCE_LIMIT).map(row => ({ ...row, truncated, limit: EVIDENCE_LIMIT }))
    : rows;
  return Object.defineProperty(result, 'truncated', { value: truncated }) as EvidenceRows;
}

function queryColumns(spec: TableSpec, key: string) {
  if (spec.aliases && Object.hasOwn(spec.aliases, key)) return spec.aliases[key]!;
  if (spec.keys.includes(key)) return [key];
  throw new ActionError(400, 'Unsupported evidence key for this table');
}

// PLM project-scope.ts uses work_item_id for IPD team membership, never a
// display name, material, or product line. Only active fullProjectAccess roles
// can bypass membership. Neither the grants nor the actor come from input.
const fullProjectAccess = new Set(['root', 'admin', 'rd_builder', 'rd_pmo']);
const teamTable = 'rd_ipd_project_team_members';
const projectLinks = ['project_work_item_id', 'project_id', 'project_code', 'feishu_proj_id'];

export class RdReadonlyBridge {
  constructor(private readonly sql: HostDatabase['sequelize'], private readonly schema: string) {
    if (!rdSchemaName.safeParse(schema).success) throw new Error('Invalid read-only RD schema');
  }

  private async columns(schema: string, table: string) {
    const query = this.sql.getDialect() === 'postgres'
      ? 'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = :schema AND table_name = :table'
      : 'SELECT name FROM pragma_table_info(:table, :schema)';
    const columns = await this.sql.query(query, { type: 'SELECT', replacements: { schema, table } });
    return new Set((columns as { name: string }[]).map(row => row.name));
  }

  private async projectScope(
    table: string, present: ReadonlySet<string>, actor: Actor | undefined, replacements: Record<string, string>,
  ): Promise<string> {
    const direct = table === 'rd_projects';
    const links = direct ? [] : projectLinks.filter(key => present.has(key));
    if (!direct && !links.length) return 'TRUE';

    const sqlite = this.sql.getDialect() === 'sqlite';
    const schema = sqlite && this.schema === 'public' ? 'main' : this.schema;
    const prefix = identifier(schema) + '.';
    // SAP master BOM rows have an empty Feishu link. Never infer that an
    // orphaned, deleted or inaccessible nonempty project link is master data.
    const globalRow = table === 'rd_plm_bom_rows' && links.length === 1 && links[0] === 'feishu_proj_id'
      ? `COALESCE(e."feishu_proj_id", '') = ''` : 'FALSE';
    const projects = direct ? present : await this.columns(schema, 'rd_projects');
    if (!projects.has('deleted_at')) {
      console.warn('[ontology-core] RD project visibility unavailable', { table });
      return globalRow;
    }

    if (!actor) {
      // Legacy internal SQLite readers predate team collections. This exception
      // is unavailable to HTTP callers and stops working once the team table exists.
      if (!direct || !sqlite) return globalRow;
      console.warn('[ontology-core] RD scope exception: internal SQLite without team collection', { table });
      return `e."deleted_at" IS NULL AND NOT EXISTS (SELECT 1 FROM ${prefix}sqlite_master WHERE lower(name) = '${teamTable}')`;
    }

    const project = direct ? 'e' : 'p';
    const predicates = [`${project}."deleted_at" IS NULL`];
    for (const link of links) {
      const target = link === 'project_code' && projects.has('project_code') ? 'project_code' : 'work_item_id';
      if (!projects.has(target)) return globalRow;
      predicates.push(`p.${identifier(target)} = CAST(e.${identifier(link)} AS TEXT)`);
    }
    const role = actor.roles.find(name => fullProjectAccess.has(name));
    if (role) {
      console.warn('[ontology-core] RD scope exception: full project access', { table, role });
    } else {
      const team = await this.columns(schema, teamTable);
      if (!projects.has('work_item_id') || !team.has('project_id') || !team.has('user_id')) {
        console.warn('[ontology-core] RD project membership unavailable', { table });
        return globalRow;
      }
      const active = ['deleted_at', 'revoked_at'].filter(name => team.has(name))
        .map(name => ` AND m.${identifier(name)} IS NULL`).join('');
      replacements.actorId = actor.id;
      predicates.push(`${project}."work_item_id" <> ''`,
        `EXISTS (SELECT 1 FROM ${prefix}"${teamTable}" m WHERE m."project_id" = ${project}."work_item_id" ` +
        `AND CAST(m."user_id" AS TEXT) = :actorId${active})`);
    }
    // Re-evaluate the grant in the same statement as the read, before LIMIT.
    const visible = predicates.join(' AND ');
    return direct ? visible : `(${globalRow} OR EXISTS (SELECT 1 FROM ${prefix}"rd_projects" p WHERE ${visible}))`;
  }

  async lookup(input: unknown, actor?: Actor): Promise<EvidenceRows> {
    if (actor !== undefined) requireRole(actor, ...READ_ROLES);
    const { table, key, value } = parse(querySchema, input);
    const definition = TABLES[table];
    if (!definition) throw new ActionError(400, 'Unknown evidence table');
    const candidates = queryColumns(definition, key);
    const dialect = this.sql.getDialect();
    if (!['postgres', 'sqlite'].includes(dialect)) throw new ActionError(503, 'Unsupported evidence database');
    const rawSchema = definition.schema ?? this.schema;
    const schema = dialect === 'sqlite' && rawSchema === 'public' ? 'main' : rawSchema;
    const physicalTable = definition.tableName ?? table;
    const target = identifier(schema) + '.' + identifier(physicalTable);
    try {
      const present = await this.columns(schema, physicalTable);
      if (!present.size) {
        console.warn('[ontology-core] RD evidence table has no visible columns', { table });
        return evidence();
      }
      const searchable = candidates.filter(column => present.has(column));
      if (!searchable.length && key === 'id' && definition.naturalId && present.has(definition.naturalId)) {
        searchable.push(definition.naturalId);
      }
      if (!searchable.length) throw new ActionError(400, 'No matching evidence column for ' + table + '.' + key);
      const fields = [...new Set([...definition.keys, ...definition.fields, ...searchable])].filter(column => present.has(column));
      const projection = fields.map(identifier);
      if (table === 'rd_plm_compliance_certs') projection.push(...certificateProjection(present));
      const replacements = { value };
      const scope = await this.projectScope(table, present, actor, replacements);
      if (scope === 'FALSE') return evidence();
      const match = searchable.map(column => 'CAST(' + identifier(column) + ' AS TEXT) = :value').join(' OR ');
      const predicates = ['(' + match + ')', scope];
      if (present.has('deleted_at') && table !== 'rd_projects') predicates.push('e."deleted_at" IS NULL');
      if (present.has('deleted')) predicates.push('e."deleted" = FALSE');
      const order = (present.has('id') ? ['id'] : definition.keys.filter(column => present.has(column)));
      const rows = await this.sql.query('SELECT ' + projection.join(', ') + ' FROM ' + target +
        ' e WHERE ' + predicates.join(' AND ') + ' ORDER BY ' + (order.length ? order : searchable).map(identifier).join(', ') +
        ' LIMIT ' + (EVIDENCE_LIMIT + 1), { type: 'SELECT', replacements }) as EvidenceRow[];
      return evidence(rows);
    } catch (error) {
      const driver = (error as { original?: { code?: string; message?: string } } | null)?.original;
      if (driver?.code === '42P01' || (driver?.code === 'SQLITE_ERROR' && /^no such table/i.test(driver.message ?? ''))) {
        console.warn('[ontology-core] RD evidence source unavailable', { table });
        return evidence();
      }
      throw error;
    }
  }
}

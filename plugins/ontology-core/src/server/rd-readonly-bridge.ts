import { z } from 'zod';
import { rdSchemaName } from './config';
import type { HostDatabase } from './store';
import { parse } from './validation';

interface TableSpec {
  readonly keys: readonly string[];
  readonly fields: readonly string[];
  readonly schema?: string;
  readonly tableName?: string;
}

const TABLES: Record<string, TableSpec> = {
  // Real RD PLM / project / insights tables
  rd_plm_parts: { keys: ['sap_code', 'id'], fields: ['name', 'rev', 'category', 'lifecycle', 'data_source'] },
  rd_plm_bom_headers: { keys: ['sap_code', 'parent_material', 'id'], fields: ['bom_key', 'plant', 'usage', 'alternative', 'rev', 'status'] },
  rd_plm_bom_rows: { keys: ['sap_code', 'parent_material', 'child_material', 'id'], fields: ['bom_key', 'qty', 'unit', 'item_no', 'plant'] },
  rd_plm_files: { keys: ['sap_code', 'material', 'id'], fields: ['file_name', 'rev', 'file_kind', 'status', 'sha256', 'released_at'] },
  rd_plm_drawing_packages: { keys: ['sap_code', 'material', 'id'], fields: ['package_code', 'rev', 'status', 'released_at', 'title'] },
  rd_insights_issues: { keys: ['sap_code', 'id'], fields: ['issue_code', 'category', 'severity', 'status', 'model_code'] },
  rd_projects: { keys: ['project_code', 'work_item_id', 'id'], fields: ['name', 'line_name', 'stage', 'status'] },
  // Legacy RD table names retained for backward compatibility
  rd_product_tree_nodes: { keys: ['sap_code', 'id'], fields: ['node_key', 'parent_id', 'model_code', 'name', 'status'] },
  rd_plm_boms: { keys: ['sap_code', 'parent_material', 'id'], fields: ['bom_key', 'plant', 'usage', 'alternative', 'rev'] },
  rd_plm_compliance_certs: { keys: ['sap_code', 'material', 'id'], fields: ['cert_no', 'cert_type', 'issued_at', 'expires_at', 'status'] },
  rd_plm_vault_files: { keys: ['sap_code', 'material', 'id'], fields: ['rev', 'file_kind', 'status', 'sha256', 'released_at'] },
  // Controlled read-only cross-workbench tables
  ins_products: { keys: ['sap_code', 'model_code', 'id'], fields: ['name', 'product_line', 'category', 'status'] },
  ins_companies: { keys: ['company_code', 'id'], fields: ['name', 'region', 'industry', 'status'] },
  ins_markets: { keys: ['market_code', 'id'], fields: ['name', 'region', 'segment', 'status'] },
  'planning.planning_lines': {
    schema: 'planning', tableName: 'planning_lines',
    keys: ['line_code', 'id'], fields: ['name', 'owner', 'status'],
  },
  'planning.plan_catalog_versions': {
    schema: 'planning', tableName: 'plan_catalog_versions',
    keys: ['version_code', 'line_code', 'id'], fields: ['name', 'status', 'effective_at'],
  },
  'planning.plan_architecture_versions': {
    schema: 'planning', tableName: 'plan_architecture_versions',
    keys: ['version_code', 'line_code', 'id'], fields: ['name', 'status', 'effective_at'],
  },
};
const sources = Object.keys(TABLES) as [string, ...string[]];
const querySchema = z.object({
  table: z.enum(sources),
  key: z.enum(['sap_code', 'project_code', 'id', 'model_code', 'company_code', 'market_code', 'line_code', 'version_code']),
  value: z.string().trim().min(1).max(180),
}).strict();

function identifier(name: string) {
  return '"' + name + '"';
}

export class RdReadonlyBridge {
  constructor(private readonly sql: HostDatabase['sequelize'], private readonly schema: string) {
    if (!rdSchemaName.safeParse(schema).success) throw new Error('Invalid read-only RD schema');
  }

  async lookup(input: unknown) {
    const { table, key, value } = parse(querySchema, input);
    const dialect = this.sql.getDialect();
    const definition = TABLES[table];
    if (!definition) return [];
    const candidates: readonly string[] = definition.keys;
    const matchingColumns = candidates.filter((column) => column === key ||
      (key === 'sap_code' && ['parent_material', 'child_material', 'material'].includes(column)) ||
      (key === 'project_code' && column === 'work_item_id'));
    if (!matchingColumns.length || !['postgres', 'sqlite'].includes(dialect)) return [];
    const rawSchema = definition.schema ?? this.schema;
    const schema = dialect === 'sqlite' && rawSchema === 'public' ? 'main' : rawSchema;
    const physicalTable = definition.tableName ?? table;
    const target = identifier(schema) + '.' + identifier(physicalTable);
    try {
      const metadataQuery = dialect === 'postgres'
        ? 'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = :schema AND table_name = :table'
        : 'SELECT name FROM pragma_table_info(:table, :schema)';
      const columns = await this.sql.query(metadataQuery, { type: 'SELECT', replacements: { schema, table: physicalTable } });
      const present = new Set((columns as { name: string }[]).map((row) => row.name));
      const searchable = matchingColumns.filter((column) => present.has(column));
      if (!searchable.length) return [];
      const fields = [...new Set([...definition.keys, ...definition.fields])].filter((column) => present.has(column));
      const projection = fields.map(identifier).join(', ');
      const match = searchable.map((column) => 'CAST(' + identifier(column) + ' AS TEXT) = :value').join(' OR ');
      const predicate = table === 'rd_projects' ? '(' + match + ') AND deleted_at IS NULL' : match;
      const order = (present.has('id') ? ['id'] : searchable).map(identifier).join(', ');
      return await this.sql.query('SELECT ' + projection + ' FROM ' + target +
        ' WHERE ' + predicate + ' ORDER BY ' + order + ' LIMIT 100', { type: 'SELECT', replacements: { value } });
    } catch (error) {
      const driver = (error as { original?: { code?: string; message?: string } } | null)?.original;
      if (driver?.code === '42P01' || (driver?.code === 'SQLITE_ERROR' && /^no such table/i.test(driver.message ?? ''))) return [];
      throw error;
    }
  }
}

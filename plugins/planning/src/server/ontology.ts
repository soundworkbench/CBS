import { readCatalog, productLabels, searchProducts } from './workbench/rd-catalog';
import { readTechTree, type OptionalRead } from './workbench/rd-tech';
import type { CbbShelf } from '../shared/panels';
import { sapCoreCbb, type ShelfSearch } from './workbench/cbb';
import { quote } from './collections';
import type { Row, Query } from './database';

type KeyType = 'text' | 'uuid';
type Column<K extends string, R extends Row> = { keys: Record<K, KeyType>; fields: readonly (keyof R & string)[] };

type Model = {
  entity_id: string; sap_code: string | null; planning_node_key: string | null;
  rd_product_tree_key: string | null; model_code: string; product_line: string; status: string;
  valid_at: Date | string; invalid_at: Date | string | null; expired_at: Date | string | null;
  lock_version: number;
};
type Link = {
  model_id: string; sap_code: string | null; source_system: string; source_sku: string; match_confidence: number;
  match_method: string; valid_at: Date | string; invalid_at: Date | string | null; expired_at: Date | string | null;
};
type Crosswalk = { urn: string; entity_id: string; entity_type: string; source_system: string; native_id: string; is_primary: boolean };
type Conflict = { candidate_a_urn: string; candidate_b_urn: string; state: string; conflict_kind: string; entity_type: string; match_probability: number };
type Audit = { target_entity_id: string; target_entity_type: string; seq_id: string; action_name: string };
type Confirmation = { target_ref: string; operation: string; status: string; expires_at: Date | string; consumed_at: Date | string | null };
type Part = { sap_code: string; name: string; rev: string; lifecycle: string; reuse_grade?: string; category?: string };
type Bom = { bom_key: string; material?: string; parent_material?: string; plant: string; bom_no?: string; usage?: string; bom_usage?: string };
type BomRow = { bom_key: string; parent_material: string; child_material: string; item_no: string; sap_code: string; qty: string | number; unit: string };
type Project = { project_code?: string; work_item_id: string; name: string; stage: string; status: string; planning_product_code?: string };
type Review = { run_key: string; project_work_item_id: string; node_key: string; stage: string; status: string; verdict: string };
type Product = { id: string; product_code: string; planning_product_id: string; display_name: string; primary_sap_code: string };
type Version = { product_id: string; version_code: string; status: string };
type Cbb = { cbb_code?: string; sap_code: string; part_name?: string; reuse_grade?: string; new_reuse_grade?: string; cbb_note?: string };

const contract = <R extends Row>() => <K extends keyof R & string>(columns: Column<K, R>) => columns;

const ontology = {
  ont_product_models: contract<Model>()({
    keys: { entity_id: 'uuid', model_code: 'text', sap_code: 'text', planning_node_key: 'text', rd_product_tree_key: 'text' },
    fields: ['entity_id', 'sap_code', 'planning_node_key', 'rd_product_tree_key', 'model_code', 'product_line', 'status', 'valid_at', 'invalid_at', 'expired_at', 'lock_version'],
  }),
  ont_product_sku_links: contract<Link>()({
    keys: { model_id: 'uuid', sap_code: 'text', source_sku: 'text' },
    fields: ['model_id', 'sap_code', 'source_system', 'source_sku', 'match_confidence', 'match_method', 'valid_at', 'invalid_at', 'expired_at'],
  }),
  ont_entity_urn_crosswalk: contract<Crosswalk>()({
    keys: { urn: 'text', entity_id: 'uuid', native_id: 'text' },
    fields: ['urn', 'entity_id', 'entity_type', 'source_system', 'native_id', 'is_primary'],
  }),
  ont_entity_conflict_queue: contract<Conflict>()({
    keys: { candidate_a_urn: 'text', candidate_b_urn: 'text' },
    fields: ['candidate_a_urn', 'candidate_b_urn', 'state', 'conflict_kind', 'entity_type', 'match_probability'],
  }),
  ont_action_audit_logs: contract<Audit>()({
    keys: { target_entity_id: 'text' },
    fields: ['target_entity_id', 'target_entity_type', 'seq_id', 'action_name'],
  }),
  ont_mcp_confirmations: contract<Confirmation>()({
    keys: { target_ref: 'text' },
    fields: ['target_ref', 'operation', 'status', 'expires_at', 'consumed_at'],
  }),
};

const rd = {
  rd_plm_parts: contract<Part>()({ keys: { sap_code: 'text' }, fields: ['sap_code', 'name', 'rev', 'lifecycle', 'reuse_grade', 'category'] }),
  rd_products: contract<Product>()({
    keys: { planning_product_id: 'text', product_code: 'text' },
    fields: ['id', 'product_code', 'planning_product_id', 'display_name', 'primary_sap_code'],
  }),
  rd_product_versions: contract<Version>()({ keys: { product_id: 'text' }, fields: ['product_id', 'version_code', 'status'] }),
  rd_cbb_shelf: contract<Cbb>()({ keys: { cbb_code: 'text', sap_code: 'text' }, fields: ['cbb_code', 'sap_code', 'part_name', 'reuse_grade'] }),
  rd_plm_cbb_tag_audits: contract<Cbb>()({ keys: { sap_code: 'text' }, fields: ['sap_code', 'part_name', 'new_reuse_grade', 'cbb_note'] }),
  rd_plm_boms: contract<Bom>()({ keys: { bom_key: 'text', parent_material: 'text' }, fields: ['bom_key', 'parent_material', 'plant', 'usage'] }),
  rd_plm_bom_headers: contract<Bom>()({ keys: { bom_key: 'text', material: 'text' }, fields: ['bom_key', 'material', 'plant', 'bom_no', 'bom_usage'] }),
  rd_plm_bom_rows: contract<BomRow>()({
    keys: { bom_key: 'text', parent_material: 'text', child_material: 'text', sap_code: 'text' },
    fields: ['bom_key', 'parent_material', 'child_material', 'item_no', 'sap_code', 'qty', 'unit'],
  }),
  rd_projects: contract<Project>()({
    keys: { work_item_id: 'text', project_code: 'text' },
    fields: ['work_item_id', 'project_code', 'name', 'stage', 'status', 'planning_product_code'],
  }),
  rd_prereview_runs: contract<Review>()({
    keys: { run_key: 'text', project_work_item_id: 'text' },
    fields: ['run_key', 'project_work_item_id', 'node_key', 'stage', 'status', 'verdict'],
  }),
  rd_ipd_reviews: contract<Review>()({
    keys: { run_key: 'text', project_work_item_id: 'text' },
    fields: ['run_key', 'project_work_item_id', 'node_key', 'stage', 'status', 'verdict'],
  }),
};

export const ontologyRelations = Object.keys(ontology);
export const rdRelations = [...Object.keys(rd), 'rd_product_families', 'rd_product_series', 'rd_tech_tree_nodes',
  'rd_tech_tree_platforms', 'rd_tech_tree_links', 'rd_tech_trl_assessments', 'rd_product_project_links'];
const relations = { ...ontology, ...rd };
export type Relation = keyof typeof relations;
export type Key<T extends Relation> = keyof typeof relations[T]['keys'] & string;
type Shapes = {
  ont_product_models: Model; ont_product_sku_links: Link; ont_entity_urn_crosswalk: Crosswalk;
  ont_entity_conflict_queue: Conflict; ont_action_audit_logs: Audit; ont_mcp_confirmations: Confirmation;
  rd_plm_parts: Part; rd_products: Product; rd_product_versions: Version; rd_cbb_shelf: Cbb; rd_plm_cbb_tag_audits: Cbb;
  rd_plm_boms: Bom; rd_plm_bom_headers: Bom; rd_plm_bom_rows: BomRow;
  rd_projects: Project; rd_prereview_runs: Review; rd_ipd_reviews: Review;
};

export type Lookup<T extends Relation> = { available: true; rows: Partial<Shapes[T]>[] } | { available: false; rows: [] };
export interface PlanningReferences {
  catalog?(line: string, codes?: string[]): ReturnType<typeof readCatalog>;
  searchProducts?(pattern: string, limit: number): ReturnType<typeof searchProducts>;
  techTree?(): ReturnType<typeof readTechTree>;
  productLabels?(codes?: string[]): ReturnType<typeof productLabels>;
  componentLabels?(ids: string[]): Promise<{ id: string; name: string }[]>;
  coreCbb?(productSap?: readonly string[], search?: ShelfSearch): Promise<CbbShelf>;
  lookup<T extends Relation>(table: T, key: Key<T>, value: string): Promise<Lookup<T>>;
}
export const unavailableReferences: PlanningReferences = { async lookup() { return { available: false, rows: [] }; } };

const absent = (error: unknown) => {
  const driver = error as { code?: string; original?: { code?: string }; parent?: { code?: string } } | null;
  return ['42P01', '3F000', '42703'].includes(driver?.code ?? driver?.original?.code ?? driver?.parent?.code ?? '');
};

export function directPlanningReferences(
  query: Query,
  { ontologySchema = 'public', rdSchema = 'public' } = {},
): PlanningReferences {
  for (const schema of [ontologySchema, rdSchema]) {
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid references schema');
  }
  const schema = quote(rdSchema);
  const optional: OptionalRead = async (load) => {
    if (process.env.PLANNING_USE_RD_SSOT === '0') return null;
    try {
      return await load();
    } catch (error) {
      if (absent(error)) return null;
      throw error;
    }
  };
  return {
    catalog: (line, codes) => optional(() => readCatalog(query, schema, line, codes)),
    searchProducts: (pattern, limit) => optional(() => searchProducts(query, schema, pattern, limit)),
    techTree: () => optional(() => readTechTree(query, schema, optional)),
    productLabels: async codes => await optional(() => productLabels(query, schema, codes)) ?? [],
    componentLabels: async ids => await optional(() => query<{ id: string; name: string }>(
      `SELECT sap_code AS id, name FROM ${schema}.rd_plm_parts WHERE sap_code = ANY($1::text[])`, [ids],
    )) ?? [],
    async coreCbb(productSap, search) {
      try {
        return await sapCoreCbb(query, rdSchema, productSap, search);
      } catch (error) {
        if (absent(error)) return { available: false, items: [] };
        throw error;
      }
    },
    async lookup<T extends Relation>(table: T, key: Key<T>, value: string): Promise<Lookup<T>> {
      if (!Object.hasOwn(relations, table) || !Object.hasOwn(relations[table].keys, key)) throw new TypeError('Unknown reference key');
      const normalized = typeof value === 'string' ? value.trim() : '';
      if (!normalized || normalized.length > 255) throw new TypeError('Invalid reference value');
      const isOntology = Object.hasOwn(ontology, table);
      const schema = isOntology ? ontologySchema : rdSchema;
      const definition = relations[table] as Column<string, Row>;
      const keyType = definition.keys[key];
      if (keyType === 'uuid' && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(normalized)) throw new TypeError('Invalid UUID');
      try {
        const columns = await query<{ column_name: string }>(
          'SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2', [schema, table],
        );
        const present = new Set(columns.map((row) => row.column_name));
        const candidates = table === 'rd_projects' && key === 'project_code' ? [key, 'work_item_id'] : [key];
        const searchable = candidates.filter((name) => present.has(name));
        if (!searchable.length) return { available: false, rows: [] };
        const fields = definition.fields.filter((name) => present.has(name));
        const projection = [...new Set([...searchable, ...fields])].map(quote).join(', ');
        const orderColumns = fields.filter((name) => ['lock_version', 'seq_id', 'item_no', 'node_key', 'urn', 'source_system', 'source_sku'].includes(name));
        const order = (orderColumns.length ? orderColumns : searchable).map(quote).join(', ');
        const match = searchable.map((name) => `${quote(name)} = $1`).join(' OR ');
        const predicate = table === 'rd_projects' ? `(${match}) AND deleted_at IS NULL` : match;
        const rows = await query<Partial<Shapes[T]>>(
          `SELECT ${projection} FROM ${quote(schema)}.${quote(table)} WHERE ${predicate} ORDER BY ${order} LIMIT 100`, [normalized],
        );
        return { available: true, rows };
      } catch (error) {
        if (absent(error)) return { available: false, rows: [] };
        throw error;
      }
    },
  };
}

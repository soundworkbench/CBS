import type { TechStatus, TechTree } from '../../shared/panels';
import type { Query } from '../database';

type TechNode = {
  id: string; name: string; node_kind: string; parent_code: string | null; domain_code: string;
  statuses: TechStatus[]; trl_tech_code: string | null; archived_at: string | null;
};
type Platform = { id: string; name: string; scope: string; archived_at: string | null };
type Link = { link_type: string; source_code: string; target_code: string };
type Assessment = { tech_code: string; current_trl: number; linked_project_codes_json: string[] };
type Project = { project_work_item_id: string; product_code: string };

export type OptionalRead = <T>(load: () => Promise<T>) => Promise<T | null>;

function add(map: Map<string, Set<string>>, key: string, value: string) {
  const members = map.get(key) ?? new Set<string>();
  members.add(value);
  map.set(key, members);
}

export async function readTechTree(query: Query, schema: string, optional: OptionalRead) {
  const nodes = await query<TechNode>(`SELECT node_code AS id, display_name AS name, node_kind, parent_code, domain_code,
    statuses_json AS statuses, trl_tech_code, archived_at FROM ${schema}.rd_tech_tree_nodes ORDER BY sort_order, node_code`);
  const platforms = await query<Platform>(`SELECT platform_code AS id, display_name AS name, technical_scope AS scope, archived_at
    FROM ${schema}.rd_tech_tree_platforms ORDER BY sort_order, platform_code`);
  if (!nodes.length && !platforms.length) return null;
  const active = nodes.filter(node => !node.archived_at);
  const names = new Map(active.map(node => [node.id, node.name]));
  const technologies = new Map<string, Set<string>>();
  const products = new Map<string, Set<string>>();
  const components = new Map<string, Set<string>>();
  const links = await query<Link>(`SELECT link_type, source_code, target_code FROM ${schema}.rd_tech_tree_links
    ORDER BY source_code, target_code`);
  for (const { link_type, source_code, target_code } of links) {
    if (link_type === 'platform_tech' && names.has(target_code)) add(technologies, source_code, target_code);
    if (link_type === 'tech_product') add(products, source_code, target_code);
    if (link_type === 'tech_cbb' && names.has(source_code)) add(components, target_code, source_code);
  }
  const trls = await optional(() => query<Assessment>(`SELECT tech_code, current_trl, linked_project_codes_json
    FROM ${schema}.rd_tech_trl_assessments`));
  const assessments = new Map(trls?.map(row => [row.tech_code.toUpperCase(), row]));
  const projects = new Map<string, Set<string>>();
  const codes = [...new Set(trls?.flatMap(row => row.linked_project_codes_json.map(code => code.toUpperCase())))];
  if (codes.length) {
    const rows = await optional(() => query<Project>(`SELECT l.project_work_item_id, p.product_code
      FROM ${schema}.rd_product_project_links l JOIN ${schema}.rd_products p ON p.id = l.product_id
      WHERE upper(l.project_work_item_id) = ANY($1::text[])`, [codes]));
    for (const row of rows ?? []) add(projects, row.project_work_item_id.toUpperCase(), row.product_code);
  }
  const levels = new Map<string, number>();
  for (const node of active) {
    const assessment = assessments.get(node.trl_tech_code?.toUpperCase() ?? '') ?? assessments.get(node.id.toUpperCase());
    if (!assessment) continue;
    levels.set(node.id, assessment.current_trl);
    for (const code of assessment.linked_project_codes_json) {
      for (const product of projects.get(code.toUpperCase()) ?? []) add(products, node.id, product);
    }
  }

  const domains = new Map<string, TechTree['domains'][number]>();
  const children = new Map<string, TechNode[]>();
  for (const node of active) {
    if (node.node_kind === 'domain') domains.set(node.id, { id: node.id, name: node.name, technologies: [] });
    if (node.node_kind === 'subtechnology' && node.parent_code) {
      const list = children.get(node.parent_code) ?? [];
      list.push(node);
      children.set(node.parent_code, list);
      for (const code of products.get(node.id) ?? []) add(products, node.parent_code, code);
    }
  }
  const branch = ({ id, name, statuses }: TechNode) => ({
    id, name, statuses, trl: levels.get(id), productCount: products.get(id)?.size ?? 0,
  });
  for (const node of active) {
    if (node.node_kind !== 'technology') continue;
    const domain = domains.get(node.domain_code);
    if (!domain) continue;
    domain.technologies.push({ ...branch(node), subtechnologies: (children.get(node.id) ?? []).map(branch) });
    for (const code of products.get(node.id) ?? []) add(products, domain.id, code);
  }
  const count = (ids?: Set<string>) => new Set([...ids ?? []].flatMap(id => [...products.get(id) ?? []])).size;
  const tree: TechTree = {
    domains: [...domains.values()].map(domain => ({ ...domain, productCount: products.get(domain.id)?.size ?? 0 })),
    platforms: platforms.filter(row => !row.archived_at).map(({ id, name, scope }) => ({
      id, name, scope, technologies: [...technologies.get(id) ?? []].map(code => names.get(code)!),
      productCount: count(technologies.get(id)),
    })),
  };
  return { tree, componentCounts: new Map([...components].map(([id, ids]) => [id, count(ids)])) };
}

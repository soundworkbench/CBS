import { annualLink, planningApproverRoles, planningPath } from '../../shared/workbench';
import { shellSearchResultSchema, type ShellAdapterActor, type ShellPendingItem, type ShellPendingSummary, type ShellSearchResult } from '../../../../workbench-shell/src/shared/registration';
import type { Query } from '../database';
import { sectionConfirmed } from '../section-confirmation';
import type { PlanningReferences } from '../ontology';
import { assistantCellsPending, liveLines, scopeExpression } from './annual';
import { cbb } from './products';
import { annualQueue } from './review';
import { searchCatalog } from './catalog-search';
import { searchContactPatterns } from './search-visibility';

const withQuery = (path: string, query: Record<string, string>) => planningPath + path + '?' + new URLSearchParams(query);

export async function searchPlanning(query: Query, references: PlanningReferences, text: string, limit = 30): Promise<ShellSearchResult[]> {
  const needle = text.trim().slice(0, 100).toLocaleLowerCase();
  if (!needle || !Number.isInteger(limit) || limit <= 0) return [];
  limit = Math.min(limit, 30);
  const pattern = '%' + needle.replace(/[\\%_]/g, '\\$&') + '%';
  const results: ShellSearchResult[] = [];
  // Each group runs at most once. SQL excludes contacts before LIMIT and the
  // shell remains the final authority on the formatted result and its path.
  async function collect(cap: number, load: (take: number) => Promise<Required<ShellSearchResult>[]>) {
    const take = Math.min(cap, limit - results.length);
    if (take <= 0) return;
    for (const { id, label, path, detail } of await load(take)) {
      const item = shellSearchResultSchema.safeParse({
        id: id.slice(0, 300), label: label.trim().slice(0, 100), path, detail: detail.slice(0, 300),
      });
      if (item.success) results.push(item.data);
    }
  }

  await collect(8, async (take) => {
    const units = await query<{ id: string; name: string }>(`SELECT l.line_id AS id, l.name FROM planning.planning_lines l WHERE ${liveLines}
      AND (l.name ILIKE $1 OR l.line_id ILIKE $1 OR l.product_line_id ILIKE $1 OR EXISTS
        (SELECT 1 FROM jsonb_array_elements_text(l.aliases) AS alias WHERE alias ILIKE $1))
      AND l.line_id ~ '^[a-zA-Z0-9_-]+$' AND l.line_id !~ ALL($3::text[])
      AND btrim(l.name) <> '' AND left(btrim(l.name), 100) !~ ALL($3::text[])
      ORDER BY l.position, l.line_id LIMIT $2`, [pattern, take, searchContactPatterns]);
    return units.map(({ id, name }) => ({ id: 'unit:' + id, label: name, path: annualLink(id), detail: '规划单元' }));
  });
  await collect(12, async (take) => {
    const products = await searchCatalog(query, pattern, take, references);
    return products.map(({ line, id, name, code }) => ({
      id: 'model:' + line + ':' + id, label: name, path: withQuery('/products/catalog', { line, model: id }), detail: code || '产品型号',
    }));
  });
  await collect(8, async (take) => {
    const components = await cbb(query, references, { pattern, limit: take });
    return components.items.map(({ id, name, sap }) => ({
      id: 'cbb:' + id, label: name, path: withQuery('/products/catalog/cbb', { q: sap ?? id }), detail: sap ?? 'CBB',
    }));
  });
  await collect(8, async (take) => {
    const chapters = await query<{ line: string; name: string; section: string; title: string }>(
      `SELECT l.line_id AS line, l.name, s.section_number AS section, s.title
      FROM planning.planning_lines l JOIN planning.plan_sections s ON s.scope = ${scopeExpression}
      WHERE ${liveLines} AND (s.title ILIKE $1 OR replace(s.section_number, '〇', '0') ILIKE replace($1, '〇', '0'))
      AND l.line_id ~ '^[a-zA-Z0-9_-]+$' AND l.line_id !~ ALL($3::text[]) AND s.section_number !~ ALL($3::text[])
      AND btrim(s.title) <> '' AND left(btrim(s.title), 100) !~ ALL($3::text[])
      AND left(l.name || ' · ' || s.section_number, 300) !~ ALL($3::text[])
      ORDER BY l.position, l.line_id, s.position, s.section_number LIMIT $2`, [pattern, take, searchContactPatterns]);
    return chapters.map(({ line, name, section, title }) => ({
      id: 'chapter:' + line + ':' + section, label: title, path: annualLink(line, section), detail: name + ' · ' + section,
    }));
  });
  return results;
}

const planningEditorRoles = ['root', 'planning_admin', 'planning_editor'];

export async function pendingPlanning(query: Query, actor?: ShellAdapterActor): Promise<ShellPendingSummary> {
  const roles = actor?.roles;
  const canReview = !roles || roles.some((role) => planningApproverRoles.includes(role));
  const canConfirm = !roles || roles.some((role) => planningEditorRoles.includes(role));

  const reviews = canReview ? await annualQueue(query) : [];
  const sections = canConfirm
    ? await query<{ total: string }>(`SELECT count(*)::text AS total FROM planning.plan_sections s
      JOIN planning.planning_lines l ON s.scope = ${scopeExpression}
      LEFT JOIN planning.plan_line_owner_state owner ON owner.product_line_id = coalesce(l.product_line_id, l.line_id)
      LEFT JOIN planning.plan_section_statuses status ON status.product_line_id = coalesce(l.product_line_id, l.line_id)
        AND s.section_number = status.section_number AND s.scope = status.scope
      WHERE ${liveLines} AND NOT ${sectionConfirmed}
        AND (coalesce(status.status, s.status) IN ('待确认','待审','待审核','待处理','已预填','已有数据') OR
          ${assistantCellsPending('l.line_id')})`)
    : [];

  const scopedUser = actor?.userId ? { actionableByUserId: actor.userId } : {};
  const candidates: ShellPendingItem[] = [
    {
      id: 'draft-review',
      label: '规划草稿待审核',
      path: planningPath + '/budget?status=review',
      count: reviews.length,
      dedupeKey: 'planning:draft-review',
      ...scopedUser,
    },
    {
      id: 'section-confirmation',
      label: '填报板块待确认',
      path: planningPath + '/budget?status=confirmation',
      count: Number(sections[0]?.total ?? 0),
      dedupeKey: 'planning:section-confirmation',
      ...scopedUser,
    },
  ];
  const items = candidates.filter(({ count }) => count > 0);
  return { count: items.reduce((sum, item) => sum + item.count, 0), items };
}

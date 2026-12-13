import type { AnnualDraft, AnnualHistory, AnnualWorkspace } from '../../shared/panels';
import type { Database, Query } from '../database';
import { chapters, editor, readLine, readSections, recordOf, summarize, type Actor, type LineRow } from './annual';
import { annualLock, annualStage, frozenAnnualChapters, requireAnnualDraft } from './annual-state';
import { WorkbenchError } from './errors';

const pageSize = 20;
const unitDrafts = `FROM planning.plan_working_versions
  WHERE kind = 'draft' AND stage IS DISTINCT FROM $4
    AND (record_id = $1 OR product_line_id IN ($2, $3) OR product_line_id = ANY($5::text[]))`;
const draftAddress = (line: LineRow) => [line.recordId, line.productLine, line.id, annualStage, line.covered];
const draftFields: Record<string, string> = {
  parameters: '1.6', baseline_metrics: '2.1', targets: '3.1', targets_3y: '3.1', sections: '3.2',
  growth_paths: '3.3', control_points: '3.3', market_choices: '3.4', competition: '3.9',
  roadmap_items: '3.10', selling_points: '3.11', technology_requirements: '3.12', risks: '6.1', checks: '7',
};

export async function annualWorkspace(query: Query, lineId: string): Promise<AnnualWorkspace> {
  const line = await readLine(query, lineId);
  const [frozen, sections, [count]] = await Promise.all([
    frozenAnnualChapters(query, line.recordId), readSections(query, line),
    query<{ total: number }>('SELECT count(*)::int AS total ' + unitDrafts, draftAddress(line)),
  ]);
  return {
    unit: { id: line.id, name: line.name, scope: line.scope }, owner: line.owner || null,
    sections: frozen?.map(({ number, title, group, deadline, tableCount, status }) =>
      ({ number, title, group, deadline, tableCount, status })) ?? sections.map(summarize),
    draftCount: count.total,
  };
}

export async function annualDrafts(query: Query, actor: Actor, lineId: string, page: number) {
  const line = await readLine(query, lineId);
  const [items, [count]] = await Promise.all([
    query<AnnualDraft>(`SELECT legacy_id::text AS id, coalesce(status, '草稿') AS status, created_at AS at,
      CASE WHEN union_id = $8 THEN $9 ELSE coalesce(nullif(body->>'actor', ''), '姓名未登记') END AS submitter,
      ARRAY(SELECT DISTINCT coalesce($10::text::jsonb->>key, substring(key FROM '^(?:section[_-]?)?([0-7](?:[.][0-9]+)?)$'))
        FROM jsonb_each(CASE WHEN jsonb_typeof(body) = 'object' THEN body ELSE '{}'::jsonb END)
        WHERE value IS DISTINCT FROM $11::text::jsonb->key
          AND ($10::text::jsonb ? key OR key ~ '^(?:section[_-]?)?[0-7](?:[.][0-9]+)?$')
      ) AS sections
      ` + unitDrafts + ` ORDER BY created_at DESC, legacy_id DESC LIMIT $6 OFFSET $7`, [
      ...draftAddress(line), pageSize, (page - 1) * pageSize, actor.unionId ?? null, actor.name,
      JSON.stringify(line.scope === 'product_line' ? draftFields : {}), JSON.stringify(recordOf(line)),
    ]),
    query<{ total: number }>('SELECT count(*)::int AS total ' + unitDrafts, draftAddress(line)),
  ]);
  for (const item of items) item.sections.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  return { items, total: count.total, pageSize };
}

export async function annualHistory(query: Query, lineId: string, section: string, page: number) {
  const line = await readLine(query, lineId);
  if (!(await readSections(query, line, [section])).length) throw new WorkbenchError(404, '填报板块不存在');
  const items = await query<AnnualHistory>(`SELECT * FROM (
    SELECT 'table:' || id AS id, created_at AS at, 'table' AS kind, actor_name AS actor, operation,
      table_index AS "table", revision::text, before_value AS before, after_value AS after
    FROM planning.plan_table_content_audit WHERE line_id = $1 AND scope = $2 AND section_number = $3
    UNION ALL
    SELECT 'template:' || revision_id, created_at, 'template', NULL, 'template_update', NULL, revision_id::text, before_body, after_body
    FROM planning.plan_section_revisions WHERE scope = $2 AND section_number = $3
    UNION ALL
    SELECT 'section:' || id, created_at, 'section', actor_name, operation, NULL, revision::text, before_value, after_value
    FROM planning.plan_line_owner_audit WHERE product_line_id = $4 AND section_number = $3 AND operation = 'confirm_section'
  ) history ORDER BY at DESC, id DESC LIMIT $5 OFFSET $6`, [line.id, line.scope, section, line.productLine ?? line.id,
    pageSize + 1, (page - 1) * pageSize]);
  return { items: items.slice(0, pageSize).map((item) => item.kind === 'table'
    ? { ...item, before: publicAuditValue(item.before), after: publicAuditValue(item.after) } : item),
  more: items.length > pageSize, pageSize };
}

function publicAuditValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicAuditValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== 'by' && key !== 'union_id' && key !== 'credential_id')
    .map(([key, item]) => [key, publicAuditValue(item)]));
}

export async function confirmChapter(db: Database, actor: Actor, lineId: string, section: string, revisions: number[]) {
  return db.transaction(async (query) => {
    await query("SELECT pg_advisory_xact_lock_shared(hashtextextended('planning-workbench-import', 0))");
    await annualLock(query, 'exclusive');
    const line = await readLine(query, lineId);
    if (!await editor(query, line, actor)) throw new WorkbenchError(403, '当前规划单元无确认权限');
    await requireAnnualDraft(query, line.recordId);
    const [chapter] = await chapters(query, line, actor, [section]);
    if (!chapter) throw new WorkbenchError(404, '填报板块不存在');
    if (chapter.status === '已确认') return chapter;
    if (revisions.length !== chapter.tables.length || chapter.tables.some((table, index) => table.revision !== revisions[index])) {
      throw new WorkbenchError(409, '本章表格已更新，请刷新后再确认');
    }
    if (!chapter.canConfirm) throw new WorkbenchError(400, '本章暂无可确认的内容');
    const ownerKey = line.productLine ?? line.id;
    const [state] = await query<{ revision: string }>(`INSERT INTO planning.plan_line_owner_state AS current
      (product_line_id, revision, confirmed_sections, question_answers, market_positions, planning_confirmed_sections, updated_at)
      VALUES ($1, 1, '[]', '{}', '{}', jsonb_build_array($2::text), CURRENT_TIMESTAMP)
      ON CONFLICT (product_line_id) DO UPDATE SET revision = current.revision + 1,
        planning_confirmed_sections = current.planning_confirmed_sections || EXCLUDED.planning_confirmed_sections,
        updated_at = CURRENT_TIMESTAMP, _migration_owned = false RETURNING revision::text`, [ownerKey, section]);
    await query(`INSERT INTO planning.plan_line_owner_audit
      (product_line_id, union_id, actor_name, operation, section_number, row_ids, before_value, after_value, revision, created_at)
      VALUES ($1, $2, $3, 'confirm_section', $4, '[]', jsonb_build_object('status', $5::text),
        '{"status":"已确认"}', $6, CURRENT_TIMESTAMP)`, [ownerKey, actor.unionId ?? 'nocobase:' + actor.id,
      actor.name, section, chapter.status, state.revision]);
    const [confirmed] = await chapters(query, line, actor, [section]);
    return confirmed;
  });
}

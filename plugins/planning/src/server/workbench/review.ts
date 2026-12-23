import type {
  AnnualContent, AnnualDocument, AnnualOperation, AnnualRelease, AnnualSnapshot, AnnualState,
  AnnualTransition, AnnualTransitionResult, AnnualView,
} from '../../shared/annual-review';
import type { Database, Query } from '../database';
import { canPlanningAction, readPlanningRbacPolicies } from './access-policy';
import { chapters, checksOf, editor, liveLines, readLine, readSections, recordOf, type Actor, type LineRow } from './annual';
import { annualLock, annualStage, annualState, frozenAnnualChapters } from './annual-state';
import { WorkbenchError } from './errors';
import { validateAnnual } from './review-validation';

const transitions = {
  submit: { from: 'draft', to: 'in_review' },
  return: { from: 'in_review', to: 'draft' },
  approve: { from: 'in_review', to: 'locked' },
  reopen: { from: 'locked', to: 'draft' },
} as const;
const snapshotFields = `legacy_id::text AS id, (body->>'version')::integer AS version, created_at AS at,
  body->>'actor' AS actor, body->>'sha256' AS sha256`;
const annualVersionKey = "1000000000000 + nextval(pg_get_serial_sequence('planning.plan_working_versions', '_row_id'))";
const digest = (expression: string) => `encode(sha256(convert_to((${expression})::text, 'UTF8')), 'hex')`;

type Audit = {
  product_line_id: string; union_id: string; actor_name: string; operation: `annual_${AnnualOperation}`;
  section_number: string; row_ids: string[]; before_value: object; after_value: object; revision: number; created_at: Date;
};
export type NativeAuditWriter = (values: Audit, transaction: unknown) => Promise<unknown>;

async function reviewAccess(query: Query, line: LineRow, actor: Actor) {
  const policies = await readPlanningRbacPolicies(query);
  return {
    submit: await editor(query, line, actor, [], 'review.submit'),
    approve: canPlanningAction(actor.roles, policies, 'review.approve'),
    reopen: canPlanningAction(actor.roles, policies, 'review.reopen'),
  };
}

function view(state: AnnualState, access: Awaited<ReturnType<typeof reviewAccess>>): AnnualView {
  return { ...state, canSubmit: state.status === 'draft' && access.submit,
    canReview: state.status === 'in_review' && access.approve, canReopen: state.status === 'locked' && access.reopen };
}

export async function readAnnual(query: Query, actor: Actor, lineId: string): Promise<AnnualView> {
  const line = await readLine(query, lineId);
  const [{ state }, access] = await Promise.all([annualState(query, line.recordId), reviewAccess(query, line, actor)]);
  return view(state, access);
}

async function reviewContent(query: Query, line: LineRow, actor: Actor): Promise<AnnualContent> {
  const sections = await readSections(query, line);
  const address = [line.id, line.productLine, line.recordId];
  const [current, documents, sectionStatuses, [ownerState], tables] = await Promise.all([
    chapters(query, line, actor, sections.map(({ number }) => number)),
    query<AnnualDocument>(`SELECT legacy_key AS key, title, markdown, updated_at AS "updatedAt" FROM planning.plan_assets
      WHERE kind = 'document' AND (upper(unit_id) IN (upper($1), upper($3))
        OR upper(product_line_id) IN (upper($1), upper($2))
        OR upper(legacy_key) IN (upper($1), upper($2), upper($3))
        OR (unit_id IS NULL AND product_line_id IS NULL AND template_scope IS NULL
          AND upper(legacy_key) = 'THREE-YEAR'))
      ORDER BY legacy_key`, address),
    query(`SELECT section_number, status, updated_at FROM planning.plan_section_statuses
      WHERE product_line_id = coalesce($2::text, $1) AND scope = $3 ORDER BY section_number`, [line.id, line.productLine, line.scope]),
    query(`SELECT confirmed_sections, planning_confirmed_sections, revision, question_answers, market_positions
      FROM planning.plan_line_owner_state WHERE product_line_id = coalesce($2::text, $1)`, [line.id, line.productLine]),
    query(`SELECT section_number, table_index, revision, rows, updated_at FROM planning.plan_table_contents
      WHERE line_id = $1 AND scope = $2 ORDER BY section_number, table_index`, [line.id, line.scope]),
  ]);
  return { record: recordOf(line), documents, sectionStatuses, ownerState: ownerState ?? null, tables,
    chapters: current.map((chapter) => ({ ...chapter, canConfirm: false,
      tables: chapter.tables.map((table) => ({ ...table, editable: false, free: false })),
    })),
  };
}

export async function annualPreflight(db: Database, actor: Actor, lineId: string) {
  return db.transaction(async (query) => {
    await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const line = await readLine(query, lineId);
    if (!await editor(query, line, actor, [], 'review.submit')) throw new WorkbenchError(403, '当前规划单元无提交权限');
    const { state } = await annualState(query, line.recordId);
    if (state.status !== 'draft') throw new WorkbenchError(409, '当前年度规划已提交');
    const sections = await readSections(query, line);
    return { revision: state.revision, summary: await validateAnnual(query, line,
      await chapters(query, line, actor, sections.map(({ number }) => number))) };
  });
}

export async function annualQueue(query: Query) {
  return query<{ line: string; name: string }>(`SELECT l.line_id AS line, l.name
    FROM planning.planning_lines l JOIN planning.plan_working_versions v ON v.record_id = l.record_id
    WHERE v.kind = 'draft' AND v.stage = $1 AND v.status = 'in_review' AND ${liveLines}
    ORDER BY l.position, l.line_id`, [annualStage]);
}

export async function listAnnualReleases(query: Query, lineId: string): Promise<AnnualRelease[]> {
  const line = await readLine(query, lineId);
  return query<AnnualRelease>(`SELECT ${snapshotFields} FROM planning.plan_working_versions
    WHERE kind = 'snapshot' AND stage = $2 AND record_id = $1 ORDER BY legacy_id DESC`, [line.recordId, annualStage]);
}

export async function readAnnualRelease(query: Query, lineId: string, id: string): Promise<AnnualSnapshot> {
  const line = await readLine(query, lineId);
  const [snapshot] = await query<AnnualSnapshot & { valid: boolean }>(`SELECT ${snapshotFields},
    body->'review'->'content' AS content, body->'review'->'summary' AS summary,
    body->>'sha256' = ${digest("body->'review'")} AS valid
    FROM planning.plan_working_versions WHERE kind = 'snapshot' AND stage = $2 AND record_id = $1 AND legacy_id::text = $3`,
  [line.recordId, annualStage, id]);
  if (!snapshot) throw new WorkbenchError(404, '年度发布版本不存在');
  const { valid, ...data } = snapshot;
  if (!valid) throw new WorkbenchError(500, '年度发布版本校验失败');
  return data;
}

export function annualChapterChecks(line: LineRow, state: AnnualState, number: string) {
  if (number !== '7' || line.scope !== 'product_line') return;
  return state.status === 'draft' ? checksOf(line) : state.summary?.checks ?? [];
}

export async function readAnnualChapter(query: Query, actor: Actor, unit: string | LineRow, number: string) {
  const line = typeof unit === 'string' ? await readLine(query, unit) : unit;
  const [frozen, { state }] = await Promise.all([frozenAnnualChapters(query, line.recordId), annualState(query, line.recordId)]);
  const chapter = frozen ? frozen.find((item) => item.number === number) : (await chapters(query, line, actor, [number]))[0];
  if (!chapter) throw new WorkbenchError(404, '填报板块不存在');
  const checks = annualChapterChecks(line, state, number);
  const providers = chapter.providers ?? (await readSections(query, line, [number]))[0]?.providers ?? [];
  return { ...chapter, providers, ...(checks && { checks }), ...(state.status !== 'draft' && {
    canConfirm: false, tables: chapter.tables.map((table) => ({ ...table, editable: false })),
  }) };
}

async function writeAudit(query: Query, values: Audit) {
  await query(`INSERT INTO planning.plan_line_owner_audit
    (product_line_id, union_id, actor_name, operation, section_number, row_ids, before_value, after_value, revision, created_at)
    VALUES ($1, $2, $3, $4, $5, $6::text::jsonb, $7::text::jsonb, $8::text::jsonb, $9, $10::timestamptz) RETURNING id`, [
    values.product_line_id, values.union_id, values.actor_name, values.operation, values.section_number,
    JSON.stringify(values.row_ids), JSON.stringify(values.before_value), JSON.stringify(values.after_value), values.revision, values.created_at.toISOString(),
  ]);
}

export async function transitionAnnual(db: Database, actor: Actor, input: AnnualTransition,
  nativeAudit?: NativeAuditWriter): Promise<AnnualTransitionResult> {
  return db.transaction(async (query, transaction) => {
    await query("SELECT pg_advisory_xact_lock_shared(hashtextextended('planning-workbench-import', 0))");
    await annualLock(query, 'exclusive');
    const line = await readLine(query, input.line);
    const access = await reviewAccess(query, line, actor);
    if (!access[input.operation === 'return' ? 'approve' : input.operation]) throw new WorkbenchError(403, '无此年度规划流转权限');
    const reason = input.reason?.trim() || null;
    if ((input.operation === 'return' || input.operation === 'reopen') && !reason) throw new WorkbenchError(400, '请填写原因');
    const current = await annualState(query, line.recordId, true);
    const { from, to } = transitions[input.operation];
    if (current.state.status !== from || current.state.revision !== input.revision) {
      throw new WorkbenchError(409, '年度规划状态已变化，请刷新');
    }

    const state: AnnualState = { ...current.state, status: to, revision: current.state.revision + 1, reason };
    let content: AnnualContent | undefined;
    if (input.operation === 'submit') {
      content = await reviewContent(query, line, actor);
      state.summary = await validateAnnual(query, line, content.chapters);
      if (state.summary.blockers.length) return { applied: false, summary: state.summary };
    } else if (input.operation === 'approve') {
      if (!current.content || !current.state.summary) throw new WorkbenchError(409, '评审正文缺失，请退回后重新提交');
      state.version++;
      const [snapshot] = await query<{ id: string }>(`INSERT INTO planning.plan_working_versions
        (kind, legacy_id, record_id, product_line_id, union_id, stage, status, body, created_at)
        VALUES ('snapshot', ${annualVersionKey}, $1, $2, $3, $4, 'locked', jsonb_build_object(
          'version', $5::integer, 'actor', $6::text, 'review', $7::text::jsonb, 'sha256', ${digest('$7::text::jsonb')}), CURRENT_TIMESTAMP)
        RETURNING legacy_id::text AS id`, [line.recordId, line.productLine, actor.unionId ?? null, annualStage, state.version, actor.name,
        JSON.stringify({ content: current.content, summary: state.summary })]);
      state.snapshotId = snapshot.id;
    }

    await query(`INSERT INTO planning.plan_working_versions AS current
      (kind, legacy_id, record_id, product_line_id, union_id, stage, status, resolution_note, body, created_at)
      VALUES ('draft', coalesce($1::bigint, ${annualVersionKey}), $2, $3, $4, $5, $6, $7, $8::text::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (kind, legacy_id) DO UPDATE SET union_id = EXCLUDED.union_id, status = EXCLUDED.status,
        resolution_note = EXCLUDED.resolution_note, body = EXCLUDED.body RETURNING legacy_id`, [
      current.id, line.recordId, line.productLine, actor.unionId ?? null, annualStage, state.status, reason,
      JSON.stringify({ state, content }),
    ]);
    const { summary: _beforeSummary, ...before } = current.state;
    const { summary: _afterSummary, ...after } = state;
    const audit: Audit = {
      product_line_id: line.productLine ?? line.id, union_id: actor.unionId ?? actor.id ?? actor.name,
      actor_name: actor.name, operation: `annual_${input.operation}`, section_number: '',
      row_ids: [line.recordId], revision: state.revision, before_value: before, created_at: new Date(),
      after_value: { ...after, line: line.id, recordId: line.recordId, actorId: actor.id ?? null, roles: actor.roles, reason },
    };
    if (nativeAudit) await nativeAudit(audit, transaction);
    else await writeAudit(query, audit);
    return { applied: true, state: view(state, access) };
  });
}

import { z } from 'zod';
import { edits, line, revision, section, tableIndex } from './table-input';
import { readPlatformProductLines, resolveCatalogLineCodes } from './platform-lines';
import type { RbacPolicies } from '../../../../workbench-shell/src/shared/platform-config';
import type { Database } from '../database';
import type { PlanningReferences } from '../ontology';
import { canPlanningAction, readPlanningRbacPolicies } from './access-policy';
import { aiPackage, budget, budgetVersion, listUnits, saveBudgetVersion, saveTable, type Actor } from './annual';
import { annualDrafts, annualHistory, annualWorkspace, confirmChapter } from './annual-workspace';
import { annualMaterial, annualMaterials, annualMy, targetComparison } from './annual-views';
import { annualExport } from './annual-export';
import { pendingPlanning, searchPlanning } from './adapters';
import { WorkbenchError } from './errors';
import { architecture, catalog, cbb, companyArchitecture, productReference } from './products';
import { boundIdentity, issueCredential, listCredentials, revokeCredential } from './credentials';
import { noPlanningAccess, resolveWorkbenchRoles, validUserId, type RoleReader, type RoleState } from './roles';
import { growth, targets } from './strategy';
import { createReadCache } from './read-cache';
import { createOverviewCache } from './overview';
import { marketCells, marketDetail, techTree } from './landscape';
import { annualPreflight, annualQueue, listAnnualReleases, readAnnual, readAnnualChapter, readAnnualRelease, transitionAnnual,
  type NativeAuditWriter } from './review';

export const resource = 'planWorkbench';
// Keep the previous resource for seven days after rollout for cached clients.
export const resources = [resource, 'planningWorkbench'] as const;

interface Context {
  state?: RoleState;
  request: { method: string };
  query?: object;
  action?: { params?: { values?: unknown } };
  body: unknown;
  withoutDataWrapping?: boolean;
  set(name: string, value: string): void;
  throw(status: number, message: string): never;
}
export type WorkbenchAction = (ctx: Context, next: () => Promise<unknown>) => Promise<unknown>;

const sectionInput = z.object({ line, section });
const productIdentifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const page = z.union([z.number(), z.string().regex(/^\d{1,5}$/).transform(Number)]).pipe(z.number().int().min(1).max(10000)).default(1);
const exportTableIndex = z.union([tableIndex, z.string().regex(/^\d{1,2}$/).transform(Number).pipe(tableIndex)]);
const marketLevel = z.union([z.literal(1), z.literal(2), z.literal('1'), z.literal('2')])
  .transform((level) => level === 1 || level === '1' ? 1 : 2);

export function createWorkbenchActions(db: Database, references: PlanningReferences, readRoles: RoleReader, nativeAudit?: NativeAuditWriter,
  readUnionId: (id: string) => string | undefined = () => undefined) {
  const summary = createOverviewCache(db.query);
  const reads = createReadCache<unknown>();
  type Run<Input> = (actor: Actor, values: Input, policies: RbacPolicies) => Promise<unknown>;
  const action = <Input>(method: 'GET' | 'POST', schema: z.ZodType<Input, z.ZodTypeDef, unknown>, run: Run<Input>,
    exports = false): WorkbenchAction =>
    async (ctx, next) => {
      ctx.set('Cache-Control', 'private, no-store');
      if (ctx.request.method !== method) ctx.throw(405, '请求方法无效');
      const user = ctx.state?.currentUser;
      const id = user?.id;
      if (!validUserId(id)) return ctx.throw(401, '请先登录');
      const roles = await resolveWorkbenchRoles(id, ctx.state, readRoles);
      if (!roles.length) ctx.throw(403, noPlanningAccess);
      // Invalid input must be rejected before any storage access, including the policy lookup.
      const input = schema.safeParse(method === 'GET' ? ctx.query ?? {} : ctx.action?.params?.values);
      if (!input.success) return ctx.throw(400, '请求参数无效');
      const policies = await readPlanningRbacPolicies(db.query);
      if (!canPlanningAction(roles, policies, 'read')) ctx.throw(403, noPlanningAccess);
      if (exports && !canPlanningAction(roles, policies, 'export')) ctx.throw(403, '无规划导出权限');
      try {
        const actor = {
          id: String(id), roles, name: String(user?.nickname || user?.username || id).slice(0, 255),
          unionId: boundIdentity(ctx.state, readUnionId),
          username: typeof user?.username === 'string' ? user.username : undefined,
        };
        const data = await run(actor, input.data, policies);
        if (method === 'POST') {
          reads.invalidate();
          summary.invalidate();
        }
        ctx.body = { data };
        ctx.withoutDataWrapping = true;
      } catch (error) {
        if (error instanceof WorkbenchError) ctx.throw(error.status, error.message);
        throw error;
      }
      return next();
    };
  const get = <Input>(schema: z.ZodType<Input, z.ZodTypeDef, unknown>, run: Run<Input>) => action('GET', schema, run);
  const exported = <Input>(schema: z.ZodType<Input, z.ZodTypeDef, unknown>, run: Run<Input>) => action('GET', schema, run, true);
  const treeRead = <Input>(schema: z.ZodType<Input, z.ZodTypeDef, unknown>, run: (values: Input) => Promise<unknown>): WorkbenchAction => {
    const read = get(schema, (_actor, input) => run(input));
    return (ctx, next) => {
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(ctx.request.method)) {
        ctx.set('Cache-Control', 'private, no-store');
        return ctx.throw(409, 'MOVED_TO_PRODUCT_WORKBENCH_SSOT');
      }
      return read(ctx, next);
    };
  };
  // Only validated, read-only projections are reusable. Include the ownership
  // identity and policies in addition to the effective roles for editable cells and annualMy.
  const cached = <Input>(name: string, schema: z.ZodType<Input, z.ZodTypeDef, unknown>,
    run: (actor: Actor, values: Input) => Promise<unknown>) =>
    get(schema, (actor, values, policies) => reads.read(JSON.stringify([
      name, actor.id, actor.unionId, actor.username, [...actor.roles].sort(), policies.rules, values,
    ]), () => run(actor, values)));
  return {
    mcpCredentials: get(z.object({}), (actor) => listCredentials(db.query, actor)),
    issueMcpCredential: action('POST', z.object({ label: z.string().trim().min(1).max(80) }).strict(), issueCredential),
    revokeMcpCredential: action('POST', z.object({ id: z.string().trim().min(1).max(255) }).strict(),
      (actor, { id }) => revokeCredential(db, actor, id)),
    units: get(z.object({}), () => listUnits(db.query)),
    overview: get(z.object({}), () => summary.read()),
    productLines: get(z.object({}), () => readPlatformProductLines(db.query)),
    companyArchitecture: get(z.object({}), () => companyArchitecture(db.query, references)),
    techTree: treeRead(z.object({}), () => techTree(db.query, references)),
    marketCells: get(z.object({ level: marketLevel }), (_actor, { level }) => marketCells(db.query, level)),
    marketDetail: get(z.object({ level: marketLevel, cell: line }), (_actor, { level, cell }) => marketDetail(db.query, level, cell)),
    targets: cached('targets', z.object({ line }), (actor, input) => targets(db.query, actor, input.line)),
    architecture: get(z.object({ view: productIdentifier }), async (_actor, { view }) => {
      const selected = (await readPlatformProductLines(db.query)).find(item => item.view === view);
      if (!selected) throw new WorkbenchError(400, '请求参数无效');
      return architecture(db.query, view, references, selected.code);
    }),
    catalog: treeRead(z.object({ productLine: productIdentifier }), async ({ productLine }) => {
      const codes = await resolveCatalogLineCodes(db.query);
      if (!codes.includes(productLine)) throw new WorkbenchError(400, '请求参数无效');
      return catalog(db.query, productLine, references, codes);
    }),
    productReference: cached('productReference', z.object({ key: z.string().min(1).max(255), code: z.string().max(255).default('') }),
      (_actor, input) => productReference(references, input)),
    cbb: cached('cbb', z.object({}), () => cbb(db.query, references)),
    growth: cached('growth', z.object({ line }), (actor, input) => growth(db.query, actor, input.line)),
    budget: get(z.object({ line }), (actor, input) => budget(db.query, actor, input.line)),
    budgetVersion: get(z.object({ line, id: z.string().regex(/^\d{1,19}$/) }),
      (_actor, input) => budgetVersion(db.query, input.line, input.id)),
    saveBudgetVersion: action('POST', z.object({ line, phase: z.enum(['estimate', 'budget', 'accounting', 'final']) }).strict(),
      (actor, input) => saveBudgetVersion(db, actor, input.line, input.phase)),
    aiPackage: exported(z.object({ line }), (actor, input) => aiPackage(db.query, actor, input.line)),
    chapter: get(sectionInput, (actor, input) => readAnnualChapter(db.query, actor, input.line, input.section)),
    annualMy: cached('annualMy', z.object({}), (actor) => annualMy(db.query, actor)),
    targetComparison: get(z.object({}), () => targetComparison(db.query)),
    annualMaterials: get(z.object({}), () => annualMaterials(db.query)),
    annualMaterial: get(z.object({ kind: z.enum(['document', 'foundation']), id: line }),
      (_actor, { kind, id }) => annualMaterial(db.query, kind, id)),
    annualWorkspace: get(z.object({ line }), (_actor, input) => annualWorkspace(db.query, input.line)),
    annualDrafts: get(z.object({ line, page }), (actor, input) => annualDrafts(db.query, actor, input.line, input.page)),
    annualHistory: get(sectionInput.extend({ page }), (_actor, input) => annualHistory(db.query, input.line, input.section, input.page)),
    annualExport: exported(z.discriminatedUnion('mode', [
      sectionInput.extend({ mode: z.literal('chapter') }).strict(),
      sectionInput.extend({ mode: z.literal('markdown') }).strict(),
      sectionInput.extend({ mode: z.literal('table'), table: exportTableIndex }).strict(),
      sectionInput.extend({ mode: z.literal('template'), table: exportTableIndex }).strict(),
      z.object({ line, mode: z.literal('unit') }).strict(),
      sectionInput.extend({ mode: z.literal('lines') }).strict(),
    ]), (actor, input) => annualExport(db, actor, input)),
    confirmChapter: action('POST', sectionInput.extend({ revisions: z.array(revision).max(32) }).strict(),
      (actor, input) => confirmChapter(db, actor, input.line, input.section, input.revisions)),
    annualQueue: get(z.object({}), () => annualQueue(db.query)),
    annualState: get(z.object({ line }), (actor, input) => readAnnual(db.query, actor, input.line)),
    annualPreflight: get(z.object({ line }), (actor, input) => annualPreflight(db, actor, input.line)),
    annualReleases: get(z.object({ line }), (_actor, input) => listAnnualReleases(db.query, input.line)),
    annualRelease: get(z.object({ line, id: z.string().regex(/^\d{1,19}$/) }),
      (_actor, input) => readAnnualRelease(db.query, input.line, input.id)),
    annualTransition: action('POST', z.object({ line, revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
      operation: z.enum(['submit', 'return', 'approve', 'reopen']), reason: z.string().trim().max(2000).optional(),
    }).strict(), (actor, input) => transitionAnnual(db, actor, input, nativeAudit)),
    saveTable: action('POST', sectionInput.extend({
      table: tableIndex, revision, edit: edits, via: z.literal('upload').optional(),
    }).strict().refine((input) => !input.via || input.edit.operation === 'set_cells'), (actor, input) => saveTable(db, actor, input)),
    search: get(z.object({ q: z.string().trim().max(100), limit: z.coerce.number().int().min(0).optional() }),
      (_actor, input) => searchPlanning(db.query, references, input.q, input.limit)),
    pendingCount: get(z.object({}), () => pendingPlanning(db.query)),
  };
}

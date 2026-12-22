import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { isTrlBlockedForNpi } from '../../shared/cbb-trl-score/index';
import {
  DEFAULT_TECH_TREE_DOMAINS,
  TECH_TREE_LINK_TYPES,
  TECH_TREE_NODE_KINDS,
  TECH_TREE_STATUSES,
  type TechTreeCbbLinkSummary,
  type TechTreeDomainNode,
  type TechTreeLinkType,
  type TechTreeNodeKind,
  type TechTreePlatformNode,
  type TechTreeResponse,
  type TechTreeStatus,
  type TechTreeSubtechnologyNode,
  type TechTreeTechnologyNode,
  type TechTreeTrlSummary,
} from '../../shared/tech-tree/index';
import {
  assertCasUpdated,
  assertNoPii,
  extractSqlRows,
  isUniqueConstraintError,
  ProductWorkbenchError,
  requireModel,
  runInTx,
  toIso,
  toNullableInt,
  toNullableString,
  toPlainRow,
  txOpts,
  type ProductWorkbenchActor,
} from '../product-workbench/errors';
import { isPostgresDb } from '../sap-plm-service';

const SafePositiveIdSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const CodeSchema = z
  .string()
  .trim()
  .min(1, '编码不能为空')
  .max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/, '编码仅允许字母、数字及 . _ : -');

const TechTreeNodeMutationSchema = z.object({
  node_kind: z.enum(TECH_TREE_NODE_KINDS),
  id: SafePositiveIdSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  node_code: CodeSchema,
  parent_code: CodeSchema.nullable().optional(),
  domain_code: CodeSchema.optional(),
  display_name: z.string().trim().min(1, '节点名称不能为空').max(200),
  statuses: z.array(z.enum(TECH_TREE_STATUSES)).max(8).optional(),
  trl_tech_code: z.string().trim().max(80).nullable().optional(),
  owner_role: z.string().trim().min(1).max(120).default('研发架构师'),
  summary: z.string().trim().max(2000).default(''),
  sort_order: z.coerce.number().int().min(0).max(100000).default(0),
});

const TechTreePlatformMutationSchema = z.object({
  node_kind: z.literal('platform'),
  id: SafePositiveIdSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  platform_code: CodeSchema,
  display_name: z.string().trim().min(1, '技术平台名称不能为空').max(200),
  technical_scope: z.string().trim().max(2000).default(''),
  owner_role: z.string().trim().min(1).max(120).default('系统架构师'),
  sort_order: z.coerce.number().int().min(0).max(100000).default(0),
  technology_codes: z.array(CodeSchema).max(100).optional(),
});

const TechTreeUpsertSchema = z.discriminatedUnion('node_kind', [
  TechTreeNodeMutationSchema.extend({ node_kind: z.literal('domain') }),
  TechTreeNodeMutationSchema.extend({ node_kind: z.literal('technology') }),
  TechTreeNodeMutationSchema.extend({ node_kind: z.literal('subtechnology'), parent_code: CodeSchema }),
  TechTreePlatformMutationSchema,
]);

const TechTreeLinkCbbSchema = z.object({
  link_type: z.enum(TECH_TREE_LINK_TYPES).default('tech_cbb'),
  operation: z.enum(['link', 'unlink']).default('link'),
  source_code: z.string().trim().min(1, '源节点编码 source_code 不能为空').max(128),
  target_code: z.string().trim().min(1, '目标编码 target_code 不能为空').max(128),
  note: z.string().trim().max(1000).default(''),
  trl_tech_code: z.string().trim().max(80).nullable().optional(),
});

const PlanningTechTreeImportSchema = z.object({
  domains: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        name: z.string().trim().min(1).max(200),
        technologies: z
          .array(
            z.object({
              id: z.string().trim().min(1).max(80),
              name: z.string().trim().min(1).max(200),
              statuses: z.array(z.string().trim()).optional(),
              subtechnologies: z
                .array(
                  z.object({
                    id: z.string().trim().min(1).max(80),
                    name: z.string().trim().min(1).max(200),
                  }),
                )
                .optional(),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
  platforms: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        name: z.string().trim().min(1).max(200),
        scope: z.string().trim().max(2000).optional(),
        technologies: z.array(z.string().trim().min(1).max(200)).default([]),
      }),
    )
    .default([]),
});

type PlanningSource = 'explicit_payload' | 'planning_assets' | 'seed_file';
type PlanningTechTreePayload = z.infer<typeof PlanningTechTreeImportSchema>;

function parseNumericActorId(userId: string): number | null {
  const trimmed = String(userId ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseJsonArraySafe(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeStatuses(raw: unknown): TechTreeStatus[] {
  const out = new Set<TechTreeStatus>();
  for (const item of parseJsonArraySafe(raw)) {
    const s = String(item ?? '').trim();
    if ((TECH_TREE_STATUSES as readonly string[]).includes(s)) {
      out.add(s as TechTreeStatus);
    }
  }
  return Array.from(out);
}

function isMissingTable(error: unknown): boolean {
  const err = error as { code?: string; original?: { code?: string }; parent?: { code?: string } } | null;
  return (err?.original?.code ?? err?.parent?.code ?? err?.code) === '42P01';
}

function unavailable(source: string) {
  return new ProductWorkbenchError('TECH_TREE_UNAVAILABLE', 503, '技术树数据暂不可用', { source });
}

async function readPrimaryRows(db: Database, source: string): Promise<Record<string, any>[]> {
  try {
    const model = db.getCollection(source)?.model;
    if (!model) return [];
    const rows = await model.findAll({ order: [['id', 'ASC']], raw: true });
    return rows.map(toPlainRow);
  } catch (err) {
    if (isMissingTable(err)) return [];
    throw unavailable(source);
  }
}

async function readPlanningTechTreeAsset(db: Database, tx?: unknown): Promise<PlanningTechTreePayload | null> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return null;
  }
  try {
    const raw = await db.sequelize.query(
      `SELECT "projection" FROM "planning"."plan_assets" WHERE "kind" = 'compatibility' AND "legacy_key" = 'tech-tree' LIMIT 1`,
      txOpts(tx),
    );
    if (!Array.isArray(raw)) throw unavailable('planning.plan_assets');
    const rows = extractSqlRows(raw);
    const proj = rows[0]?.projection;
    if (!proj) return null;
    const obj = typeof proj === 'string' ? JSON.parse(proj) : proj;
    const data = PlanningTechTreeImportSchema.parse(obj);
    return data.domains.length || data.platforms.length ? data : null;
  } catch (err) {
    // A missing optional planning table is safe only outside an aborted PG transaction.
    if (!tx && isMissingTable(err)) return null;
    throw unavailable('planning.plan_assets');
  }
}

function loadEnvSeedTechTree(
  env: Record<string, string | undefined> = process.env,
): PlanningTechTreePayload | null {
  const filePath = (env.RD_TECH_TREE_SEED_FILE ?? '').trim();
  if (!filePath) return null;
  const resolved = path.resolve(filePath);
  if (!existsSync(resolved)) return null;
  const raw = JSON.parse(readFileSync(resolved, 'utf8'));
  const parsed = PlanningTechTreeImportSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_TECH_TREE_SEED',
      400,
      `技术树种子文件结构不合法：${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
    );
  }
  return parsed.data;
}

async function recordTechTreeAudit(
  db: Database,
  tx: unknown,
  entry: {
    entityType: string;
    entityCode: string;
    actionType: string;
    beforeJson: unknown;
    afterJson: unknown;
    actor: ProductWorkbenchActor;
  },
): Promise<void> {
  const auditCol = db.getCollection('rd_tech_tree_audits');
  if (!auditCol?.model || typeof auditCol.model.create !== 'function') return;
  await auditCol.model.create(
    {
      entity_type: entry.entityType,
      entity_code: entry.entityCode,
      action_type: entry.actionType,
      before_json: entry.beforeJson ?? null,
      after_json: entry.afterJson ?? null,
      actor_user_id: parseNumericActorId(entry.actor.userId),
      actor_role: entry.actor.roleLabel,
      created_at: new Date(),
    },
    txOpts(tx),
  );
}

/**
 * Reads the SSOT Technology Tree with bidirectional TRL 1–9 (`rd_tech_trl_assessments`),
 * CBB Shelf (`rd_plm_parts` + `rd_tech_tree_links`), and Product linkage.
 */
export async function getTechTree(
  db: Database,
  filter: { domain_code?: string; status?: string; q?: string } = {},
): Promise<TechTreeResponse & { degradedSources: string[] }> {
  const degradedSources: string[] = [];
  async function readLinkedRows(
    source: string,
    attributes: string[],
    where?: Record<string, unknown>,
  ): Promise<Record<string, any>[]> {
    try {
      const model = requireModel(db, source);
      const rows = await model.findAll({ attributes, where, order: [['id', 'ASC']], raw: true });
      return rows.map(toPlainRow);
    } catch {
      degradedSources.push(source);
      return [];
    }
  }

  const [nodeRows, platformRows] = await Promise.all([
    readPrimaryRows(db, 'rd_tech_tree_nodes'),
    readPrimaryRows(db, 'rd_tech_tree_platforms'),
  ]);
  const activeNodes = nodeRows.filter((r) => !r.archived_at);
  const activePlatforms = platformRows.filter((r) => !r.archived_at);
  const sourceCodes = [...activeNodes.map(r => r.node_code), ...activePlatforms.map(r => r.platform_code)];
  // TRL and project codes are matched case-insensitively, including legacy mixed-case values.
  const [linkRows, trlRows, prodLinkRows] = await Promise.all([
    sourceCodes.length ? readLinkedRows('rd_tech_tree_links',
      ['link_type', 'source_code', 'target_code', 'note'], { source_code: sourceCodes }) : [],
    readLinkedRows('rd_tech_trl_assessments', [
      'tech_code', 'current_trl', 'target_trl_for_npi', 'risk_flag', 'assessed_at', 'updated_at',
      'linked_project_codes_json',
    ]),
    activeNodes.length ? readLinkedRows('rd_product_project_links', ['product_id', 'project_work_item_id']) : [],
  ]);

  // Index TRL 1-9 assessments by tech_code (uppercase)
  const trlByCode = new Map<string, TechTreeTrlSummary & { linkedProjectCodes: string[] }>();
  for (const r of trlRows) {
    const techCode = toNullableString(r.tech_code);
    if (!techCode) continue;
    const currentTrl = Number(r.current_trl ?? 1);
    const targetTrl = Number(r.target_trl_for_npi ?? 6);
    trlByCode.set(techCode.toUpperCase(), {
      techCode,
      currentTrl,
      targetTrlForNpi: targetTrl,
      riskFlag: String(r.risk_flag ?? 'blocked_low_trl') as TechTreeTrlSummary['riskFlag'],
      npiBlocked: isTrlBlockedForNpi(currentTrl, targetTrl),
      assessedAt: toIso(r.assessed_at ?? r.updated_at),
      linkedProjectCodes: parseJsonArraySafe(r.linked_project_codes_json)
        .map((v) => toNullableString(v))
        .filter((v): v is string => v !== null),
    });
  }

  const findTrl = (nodeCode: string, trlTechCode: string | null) =>
    (trlTechCode ? trlByCode.get(trlTechCode.toUpperCase()) : undefined) ??
    trlByCode.get(nodeCode.toUpperCase());
  const sapCodes = new Set(linkRows.filter(l => l.link_type === 'tech_cbb')
    .map(l => toNullableString(l.target_code)).filter(code => code !== null));
  const projectCodes = new Set<string>();
  for (const node of activeNodes) {
    const trl = findTrl(String(node.node_code), toNullableString(node.trl_tech_code));
    for (const code of trl?.linkedProjectCodes ?? []) projectCodes.add(code.toUpperCase());
  }
  const productIds = new Set(prodLinkRows
    .filter(l => projectCodes.has(toNullableString(l.project_work_item_id)?.toUpperCase() ?? ''))
    .map(l => toNullableInt(l.product_id)).filter(id => id !== null));
  const [partRows, prodRows] = await Promise.all([
    sapCodes.size ? readLinkedRows('rd_plm_parts', ['sap_code', 'name', 'reuse_grade'], { sap_code: [...sapCodes] }) : [],
    productIds.size ? readLinkedRows('rd_products', ['id', 'product_code'], { id: [...productIds] }) : [],
  ]);

  // Index PLM parts by sap_code for CBB Shelf metadata enrichment
  const partBySap = new Map<string, { name: string; reuseGrade: string | null }>();
  for (const p of partRows) {
    const sap = toNullableString(p.sap_code);
    if (!sap) continue;
    partBySap.set(sap, {
      name: String(p.name ?? sap),
      reuseGrade: toNullableString(p.reuse_grade),
    });
  }

  // Map explicit project_work_item_id -> product_code via rd_product_project_links + rd_products
  const prodCodeById = new Map<number, string>();
  for (const p of prodRows) {
    const pid = toNullableInt(p.id);
    const code = toNullableString(p.product_code);
    if (pid && code) prodCodeById.set(pid, code);
  }
  const productsByProjectCode = new Map<string, Set<string>>();
  for (const pl of prodLinkRows) {
    const pid = toNullableInt(pl.product_id);
    const wid = toNullableString(pl.project_work_item_id);
    const prodCode = pid ? prodCodeById.get(pid) : undefined;
    if (!wid || !prodCode) continue;
    const key = wid.toUpperCase();
    const set = productsByProjectCode.get(key) ?? new Set<string>();
    set.add(prodCode);
    productsByProjectCode.set(key, set);
  }

  // Index typed links
  const cbbsBySource = new Map<string, TechTreeCbbLinkSummary[]>();
  const productsByTech = new Map<string, Set<string>>();
  const techsByPlatform = new Map<string, string[]>();

  for (const l of linkRows) {
    const linkType = String(l.link_type ?? '') as TechTreeLinkType;
    const src = toNullableString(l.source_code);
    const tgt = toNullableString(l.target_code);
    if (!src || !tgt) continue;
    if (linkType === 'tech_cbb') {
      const partMeta = partBySap.get(tgt);
      const list = cbbsBySource.get(src) ?? [];
      list.push({
        sapCode: tgt,
        name: partMeta?.name ?? tgt,
        reuseGrade: partMeta?.reuseGrade ?? null,
        distinctFinishedCount: null,
        note: String(l.note ?? ''),
      });
      cbbsBySource.set(src, list);
    } else if (linkType === 'tech_product') {
      const set = productsByTech.get(src) ?? new Set<string>();
      set.add(tgt);
      productsByTech.set(src, set);
    } else if (linkType === 'platform_tech') {
      const list = techsByPlatform.get(src) ?? [];
      if (!list.includes(tgt)) list.push(tgt);
      techsByPlatform.set(src, list);
    }
  }

  let source: TechTreeResponse['source'] = 'rd_ssot';
  let domains: TechTreeDomainNode[] = [];
  let platforms: TechTreePlatformNode[] = [];

  if (activeNodes.length > 0 || activePlatforms.length > 0) {
    const domainRows = activeNodes
      .filter((r) => r.node_kind === 'domain')
      .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(a.node_code).localeCompare(String(b.node_code)));
    const techRows = activeNodes
      .filter((r) => r.node_kind === 'technology')
      .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(a.node_code).localeCompare(String(b.node_code)));
    const subRows = activeNodes
      .filter((r) => r.node_kind === 'subtechnology')
      .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(a.node_code).localeCompare(String(b.node_code)));

    const nameByNodeCode = new Map<string, string>();
    for (const n of activeNodes) {
      if (n.node_code) nameByNodeCode.set(String(n.node_code), String(n.display_name ?? n.node_code));
    }

    const resolveTrlAndProducts = (nodeCode: string, trlTechCode: string | null) => {
      const trlHit = findTrl(nodeCode, trlTechCode);
      const prodSet = new Set<string>(productsByTech.get(nodeCode) ?? []);
      if (trlHit) {
        for (const projCode of trlHit.linkedProjectCodes) {
          for (const pc of productsByProjectCode.get(projCode.toUpperCase()) ?? []) {
            prodSet.add(pc);
          }
        }
      }
      const trlSummary: TechTreeTrlSummary | null = trlHit
        ? {
            techCode: trlHit.techCode,
            currentTrl: trlHit.currentTrl,
            targetTrlForNpi: trlHit.targetTrlForNpi,
            riskFlag: trlHit.riskFlag,
            npiBlocked: trlHit.npiBlocked,
            assessedAt: trlHit.assessedAt,
          }
        : null;
      return { trlSummary, linkedProductCodes: Array.from(prodSet) };
    };

    const subsByParent = new Map<string, TechTreeSubtechnologyNode[]>();
    for (const s of subRows) {
      const code = String(s.node_code);
      const parentCode = String(s.parent_code ?? '');
      const trlTechCode = toNullableString(s.trl_tech_code);
      const { trlSummary, linkedProductCodes } = resolveTrlAndProducts(code, trlTechCode);
      const list = subsByParent.get(parentCode) ?? [];
      list.push({
        id: toNullableInt(s.id),
        nodeCode: code,
        parentCode,
        domainCode: String(s.domain_code ?? ''),
        displayName: String(s.display_name ?? code),
        statuses: normalizeStatuses(s.statuses_json),
        trlTechCode: trlTechCode ?? trlSummary?.techCode ?? null,
        trlSummary,
        ownerRole: String(s.owner_role ?? '研发架构师'),
        summary: String(s.summary ?? ''),
        sortOrder: Number(s.sort_order ?? 0),
        productCount: linkedProductCodes.length,
        linkedProductCodes,
        linkedCbbs: cbbsBySource.get(code) ?? [],
        lockVersion: Number(s.lock_version ?? 1),
      });
      subsByParent.set(parentCode, list);
    }

    const techsByDomain = new Map<string, TechTreeTechnologyNode[]>();
    for (const t of techRows) {
      const code = String(t.node_code);
      const domainCode = String(t.domain_code ?? t.parent_code ?? 'TD-OTHER');
      const trlTechCode = toNullableString(t.trl_tech_code);
      const { trlSummary, linkedProductCodes } = resolveTrlAndProducts(code, trlTechCode);
      const subtechnologies = subsByParent.get(code) ?? [];
      const unionProducts = new Set<string>(linkedProductCodes);
      for (const sub of subtechnologies) {
        for (const pc of sub.linkedProductCodes) unionProducts.add(pc);
      }
      const list = techsByDomain.get(domainCode) ?? [];
      list.push({
        id: toNullableInt(t.id),
        nodeCode: code,
        parentCode: String(t.parent_code ?? domainCode),
        domainCode,
        displayName: String(t.display_name ?? code),
        statuses: normalizeStatuses(t.statuses_json),
        trlTechCode: trlTechCode ?? trlSummary?.techCode ?? null,
        trlSummary,
        ownerRole: String(t.owner_role ?? '研发架构师'),
        summary: String(t.summary ?? ''),
        sortOrder: Number(t.sort_order ?? 0),
        productCount: unionProducts.size,
        linkedProductCodes: Array.from(unionProducts),
        linkedCbbs: cbbsBySource.get(code) ?? [],
        subtechnologies,
        lockVersion: Number(t.lock_version ?? 1),
      });
      techsByDomain.set(domainCode, list);
    }

    const domainMap = new Map<string, TechTreeDomainNode>();
    for (const d of domainRows) {
      const code = String(d.node_code);
      const technologies = techsByDomain.get(code) ?? [];
      const domainProducts = new Set<string>();
      for (const tech of technologies) {
        for (const pc of tech.linkedProductCodes) domainProducts.add(pc);
      }
      domainMap.set(code, {
        id: toNullableInt(d.id),
        nodeCode: code,
        displayName: String(d.display_name ?? code),
        summary: String(d.summary ?? ''),
        sortOrder: Number(d.sort_order ?? 0),
        productCount: domainProducts.size,
        technologies,
        lockVersion: Number(d.lock_version ?? 1),
      });
    }
    // Include any technologies whose domain node was not explicitly seeded
    for (const [domCode, technologies] of techsByDomain.entries()) {
      if (!domainMap.has(domCode)) {
        const defaultDom = DEFAULT_TECH_TREE_DOMAINS.find((d) => d.code === domCode);
        const domainProducts = new Set<string>();
        for (const tech of technologies) {
          for (const pc of tech.linkedProductCodes) domainProducts.add(pc);
        }
        domainMap.set(domCode, {
          id: null,
          nodeCode: domCode,
          displayName: defaultDom?.name ?? domCode,
          summary: '',
          sortOrder: defaultDom?.sortOrder ?? 99,
          productCount: domainProducts.size,
          technologies,
          lockVersion: 1,
        });
      }
    }
    domains = Array.from(domainMap.values()).sort(
      (a, b) => a.sortOrder - b.sortOrder || a.nodeCode.localeCompare(b.nodeCode),
    );

    platforms = activePlatforms
      .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(a.platform_code).localeCompare(String(b.platform_code)))
      .map((pl) => {
        const platformCode = String(pl.platform_code);
        const technologyCodes = techsByPlatform.get(platformCode) ?? [];
        return {
          id: toNullableInt(pl.id),
          platformCode,
          displayName: String(pl.display_name ?? platformCode),
          technicalScope: String(pl.technical_scope ?? ''),
          ownerRole: String(pl.owner_role ?? '系统架构师'),
          sortOrder: Number(pl.sort_order ?? 0),
          technologyCodes,
          technologyNames: technologyCodes.map((c) => nameByNodeCode.get(c) ?? c),
          linkedCbbs: cbbsBySource.get(platformCode) ?? [],
          lockVersion: Number(pl.lock_version ?? 1),
        };
      });
  } else {
    const planningFallback = await readPlanningTechTreeAsset(db);
    if (planningFallback) {
      source = 'planning_fallback';
      domains = planningFallback.domains.map((d, dIdx) => ({
        id: null,
        nodeCode: d.id,
        displayName: d.name,
        summary: '',
        sortOrder: dIdx + 1,
        productCount: 0,
        lockVersion: 1,
        technologies: d.technologies.map((t, tIdx) => {
          const trlHit = trlByCode.get(t.id.toUpperCase());
          return {
            id: null,
            nodeCode: t.id,
            parentCode: d.id,
            domainCode: d.id,
            displayName: t.name,
            statuses: normalizeStatuses(t.statuses ?? []),
            trlTechCode: trlHit?.techCode ?? null,
            trlSummary: trlHit
              ? {
                  techCode: trlHit.techCode,
                  currentTrl: trlHit.currentTrl,
                  targetTrlForNpi: trlHit.targetTrlForNpi,
                  riskFlag: trlHit.riskFlag,
                  npiBlocked: trlHit.npiBlocked,
                  assessedAt: trlHit.assessedAt,
                }
              : null,
            ownerRole: '研发架构师',
            summary: '',
            sortOrder: tIdx + 1,
            productCount: 0,
            linkedProductCodes: [],
            linkedCbbs: [],
            lockVersion: 1,
            subtechnologies: (t.subtechnologies ?? []).map((sub, sIdx) => ({
              id: null,
              nodeCode: sub.id,
              parentCode: t.id,
              domainCode: d.id,
              displayName: sub.name,
              statuses: [],
              trlTechCode: null,
              trlSummary: null,
              ownerRole: '研发架构师',
              summary: '',
              sortOrder: sIdx + 1,
              productCount: 0,
              linkedProductCodes: [],
              linkedCbbs: [],
              lockVersion: 1,
            })),
          };
        }),
      }));
      platforms = planningFallback.platforms.map((p, idx) => ({
        id: null,
        platformCode: p.id,
        displayName: p.name,
        technicalScope: p.scope ?? '',
        ownerRole: '系统架构师',
        sortOrder: idx + 1,
        technologyCodes: [],
        technologyNames: p.technologies,
        linkedCbbs: [],
        lockVersion: 1,
      }));
    } else {
      source = 'default_empty';
      domains = DEFAULT_TECH_TREE_DOMAINS.map((d) => ({
        id: null,
        nodeCode: d.code,
        displayName: d.name,
        summary: '',
        sortOrder: d.sortOrder,
        productCount: 0,
        technologies: [],
        lockVersion: 1,
      }));
    }
  }

  // Apply optional query filters cleanly
  const domainFilter = filter.domain_code?.trim();
  const statusFilter = filter.status?.trim();
  const needle = filter.q?.trim().toLowerCase() ?? '';

  if (domainFilter || statusFilter || needle) {
    domains = domains
      .filter((d) => !domainFilter || d.nodeCode === domainFilter)
      .map((d) => ({
        ...d,
        technologies: d.technologies
          .filter((t) => {
            if (statusFilter) {
              const eff = t.statuses.length > 0 ? t.statuses : ['待评价'];
              if (!eff.includes(statusFilter)) return false;
            }
            if (!needle) return true;
            const hay = `${d.displayName} ${t.nodeCode} ${t.displayName} ${t.summary}`.toLowerCase();
            if (hay.includes(needle)) return true;
            return t.subtechnologies.some((s) =>
              `${s.nodeCode} ${s.displayName}`.toLowerCase().includes(needle),
            );
          })
          .map((t) =>
            needle && !`${d.displayName} ${t.nodeCode} ${t.displayName}`.toLowerCase().includes(needle)
              ? {
                  ...t,
                  subtechnologies: t.subtechnologies.filter((s) =>
                    `${s.nodeCode} ${s.displayName}`.toLowerCase().includes(needle),
                  ),
                }
              : t,
          ),
      }))
      .filter((d) => d.technologies.length > 0 || (!statusFilter && (!needle || d.displayName.toLowerCase().includes(needle))));
  }

  let technologyCount = 0;
  let subtechnologyCount = 0;
  let trlLinkedCount = 0;
  let cbbLinkedCount = 0;
  const linkedProductsAll = new Set<string>();

  for (const d of domains) {
    technologyCount += d.technologies.length;
    for (const t of d.technologies) {
      if (t.trlSummary) trlLinkedCount += 1;
      cbbLinkedCount += t.linkedCbbs.length;
      for (const pc of t.linkedProductCodes) linkedProductsAll.add(pc);
      subtechnologyCount += t.subtechnologies.length;
      for (const s of t.subtechnologies) {
        if (s.trlSummary) trlLinkedCount += 1;
        cbbLinkedCount += s.linkedCbbs.length;
      }
    }
  }
  for (const pl of platforms) {
    cbbLinkedCount += pl.linkedCbbs.length;
  }

  return {
    source,
    degradedSources: degradedSources.sort(),
    domains,
    platforms,
    summary: {
      domainCount: domains.length,
      technologyCount,
      subtechnologyCount,
      platformCount: platforms.length,
      trlLinkedCount,
      cbbLinkedCount,
      productLinkedCount: linkedProductsAll.size,
    },
    updatedAt: new Date().toISOString(),
  };
}

async function runTechTreeWrite<T>(
  db: Database,
  actor: ProductWorkbenchActor,
  write: (tx: unknown) => Promise<T>,
): Promise<T> {
  return runInTx(db, async (tx) => {
    const nodes = requireModel(db, 'rd_tech_tree_nodes');
    const hasNodes = async () => Boolean(await nodes.findOne({ attributes: ['id'], ...txOpts(tx) }));
    if (isPostgresDb(db) && !(await hasNodes())) {
      // Serialize first writers, then recheck after any concurrent import commits.
      // Probing the optional planning table avoids aborting a standalone RD transaction.
      const probe = await db.sequelize.query(
        `SELECT pg_advisory_xact_lock(hashtext('rd_tech_tree_nodes')),
                to_regclass('planning.plan_assets') IS NULL AS missing`,
        txOpts(tx),
      );
      if (!extractSqlRows(probe)[0]?.missing && !(await hasNodes())) {
        const baseline = await readPlanningTechTreeAsset(db, tx);
        if (baseline) await importPlanningTree(db, tx, baseline, actor, 'planning_assets');
      }
    }
    return write(tx);
  });
}

export async function upsertTechTreeNode(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
) {
  const parsed = TechTreeUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '技术树节点参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '技术树节点');

  const actorNumericId = parseNumericActorId(actor.userId);

  if (input.node_kind === 'platform') {
    const platModel = requireModel(db, 'rd_tech_tree_platforms');
    const linkModel = requireModel(db, 'rd_tech_tree_links');
    try {
      return await runTechTreeWrite(db, actor, async (tx) => {
        const existingRow = input.id
          ? await platModel.findOne({ where: { id: input.id }, ...txOpts(tx) })
          : await platModel.findOne({ where: { platform_code: input.platform_code }, ...txOpts(tx) });
        const now = new Date();
        let saved: Record<string, any>;
        if (existingRow) {
          const existing = toPlainRow(existingRow);
          const currentVer = Number(existing.lock_version ?? 1);
          if (input.expected_lock_version === undefined) {
            throw new ProductWorkbenchError(
              'EXPECTED_LOCK_VERSION_REQUIRED',
              400,
              '更新技术平台必须提供 expected_lock_version',
            );
          }
          if (currentVer !== input.expected_lock_version) {
            throw new ProductWorkbenchError('OPTIMISTIC_LOCK_CONFLICT', 409, '技术平台乐观锁冲突');
          }
          const res = await platModel.update(
            {
              display_name: input.display_name,
              technical_scope: input.technical_scope,
              owner_role: input.owner_role,
              sort_order: input.sort_order,
              source_origin: 'rd_ssot',
              archived_at: null,
              lock_version: currentVer + 1,
              updated_by_user_id: actorNumericId,
              updated_at: now,
            },
            { where: { id: existing.id, lock_version: currentVer }, ...txOpts(tx) },
          );
          assertCasUpdated(res, `技术平台 ${input.platform_code}`, currentVer);
          saved = toPlainRow(await platModel.findOne({ where: { id: existing.id }, ...txOpts(tx) }));
          await recordTechTreeAudit(db, tx, {
            entityType: 'platform',
            entityCode: input.platform_code,
            actionType: 'update',
            beforeJson: existing,
            afterJson: saved,
            actor,
          });
        } else {
          saved = toPlainRow(
            await platModel.create(
              {
                platform_code: input.platform_code,
                display_name: input.display_name,
                technical_scope: input.technical_scope,
                owner_role: input.owner_role,
                sort_order: input.sort_order,
                source_origin: 'rd_ssot',
                archived_at: null,
                lock_version: 1,
                updated_by_user_id: actorNumericId,
                created_at: now,
                updated_at: now,
              },
              txOpts(tx),
            ),
          );
          await recordTechTreeAudit(db, tx, {
            entityType: 'platform',
            entityCode: input.platform_code,
            actionType: 'create',
            beforeJson: null,
            afterJson: saved,
            actor,
          });
        }

        if (input.technology_codes !== undefined) {
          await linkModel.destroy({
            where: { link_type: 'platform_tech', source_code: input.platform_code },
            ...txOpts(tx),
          });
          for (const techCode of Array.from(new Set(input.technology_codes))) {
            await linkModel.create(
              {
                link_type: 'platform_tech',
                source_code: input.platform_code,
                target_code: techCode,
                note: '',
                created_by_user_id: actorNumericId,
                created_at: now,
              },
              txOpts(tx),
            );
          }
        }

        return {
          node_kind: 'platform' as const,
          node: {
            id: Number(saved.id),
            platformCode: String(saved.platform_code),
            displayName: String(saved.display_name),
            technicalScope: String(saved.technical_scope ?? ''),
            ownerRole: String(saved.owner_role ?? ''),
            sortOrder: Number(saved.sort_order ?? 0),
            lockVersion: Number(saved.lock_version ?? 1),
          },
        };
      });
    } catch (err) {
      if (err instanceof ProductWorkbenchError) throw err;
      if (isUniqueConstraintError(err)) {
        throw new ProductWorkbenchError('DUPLICATE_PLATFORM', 409, `技术平台编码 ${input.platform_code} 已存在`);
      }
      throw err;
    }
  }

  // domain | technology | subtechnology
  const nodeModel = requireModel(db, 'rd_tech_tree_nodes');
  try {
    return await runTechTreeWrite(db, actor, async (tx) => {
      let domainCode = input.node_kind === 'domain' ? input.node_code : input.domain_code ?? input.parent_code;
      if (input.node_kind === 'subtechnology') {
        const parent = toPlainRow(await nodeModel.findOne({
          where: { node_code: input.parent_code, node_kind: 'technology', archived_at: null },
          ...txOpts(tx),
        }));
        if (
          !parent.domain_code ||
          parent.node_code === input.node_code ||
          (input.id && Number(parent.id) === input.id) ||
          (input.domain_code && input.domain_code !== parent.domain_code)
        ) {
          throw new ProductWorkbenchError('INVALID_INPUT', 400, '子技术的 parent_code 必须是所属领域下的有效核心技术编码');
        }
        domainCode = parent.domain_code;
      }
      if (!domainCode) {
        throw new ProductWorkbenchError('INVALID_INPUT', 400, '非领域节点必须指定所属 domain_code');
      }
      const parentCode = input.node_kind === 'domain' ? null : input.parent_code ?? domainCode;
      const existingRow = input.id
        ? await nodeModel.findOne({ where: { id: input.id }, ...txOpts(tx) })
        : await nodeModel.findOne({ where: { node_code: input.node_code }, ...txOpts(tx) });
      const now = new Date();
      let saved: Record<string, any>;

      if (existingRow) {
        const existing = toPlainRow(existingRow);
        const currentVer = Number(existing.lock_version ?? 1);
        if (input.expected_lock_version === undefined) {
          throw new ProductWorkbenchError(
            'EXPECTED_LOCK_VERSION_REQUIRED',
            400,
            '更新技术树节点必须提供 expected_lock_version',
          );
        }
        if (currentVer !== input.expected_lock_version) {
          throw new ProductWorkbenchError('OPTIMISTIC_LOCK_CONFLICT', 409, `技术树节点 ${input.node_code} 乐观锁冲突`);
        }
        const res = await nodeModel.update(
          {
            node_kind: input.node_kind,
            parent_code: parentCode,
            domain_code: domainCode,
            display_name: input.display_name,
            statuses_json: input.statuses ?? normalizeStatuses(existing.statuses_json),
            trl_tech_code:
              input.trl_tech_code !== undefined
                ? toNullableString(input.trl_tech_code)
                : toNullableString(existing.trl_tech_code),
            owner_role: input.owner_role,
            summary: input.summary,
            sort_order: input.sort_order,
            source_origin: 'rd_ssot',
            archived_at: null,
            lock_version: currentVer + 1,
            updated_by_user_id: actorNumericId,
            updated_at: now,
          },
          { where: { id: existing.id, lock_version: currentVer }, ...txOpts(tx) },
        );
        assertCasUpdated(res, `技术节点 ${input.node_code}`, currentVer);
        saved = toPlainRow(await nodeModel.findOne({ where: { id: existing.id }, ...txOpts(tx) }));
        await recordTechTreeAudit(db, tx, {
          entityType: input.node_kind,
          entityCode: input.node_code,
          actionType: 'update',
          beforeJson: existing,
          afterJson: saved,
          actor,
        });
      } else {
        saved = toPlainRow(
          await nodeModel.create(
            {
              node_code: input.node_code,
              node_kind: input.node_kind,
              parent_code: parentCode,
              domain_code: domainCode,
              display_name: input.display_name,
              statuses_json: input.statuses ?? [],
              trl_tech_code: toNullableString(input.trl_tech_code),
              owner_role: input.owner_role,
              summary: input.summary,
              sort_order: input.sort_order,
              source_origin: 'rd_ssot',
              archived_at: null,
              lock_version: 1,
              updated_by_user_id: actorNumericId,
              created_at: now,
              updated_at: now,
            },
            txOpts(tx),
          ),
        );
        await recordTechTreeAudit(db, tx, {
          entityType: input.node_kind,
          entityCode: input.node_code,
          actionType: 'create',
          beforeJson: null,
          afterJson: saved,
          actor,
        });
      }

      return {
        node_kind: input.node_kind as TechTreeNodeKind,
        node: {
          id: Number(saved.id),
          nodeCode: String(saved.node_code),
          nodeKind: String(saved.node_kind) as TechTreeNodeKind,
          parentCode: toNullableString(saved.parent_code),
          domainCode: String(saved.domain_code),
          displayName: String(saved.display_name),
          statuses: normalizeStatuses(saved.statuses_json),
          trlTechCode: toNullableString(saved.trl_tech_code),
          ownerRole: String(saved.owner_role ?? ''),
          summary: String(saved.summary ?? ''),
          sortOrder: Number(saved.sort_order ?? 0),
          lockVersion: Number(saved.lock_version ?? 1),
        },
      };
    });
  } catch (err) {
    if (err instanceof ProductWorkbenchError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new ProductWorkbenchError('DUPLICATE_TECH_NODE', 409, `技术节点编码 ${input.node_code} 已存在`);
    }
    throw err;
  }
}

export async function linkTechTreeCbb(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
) {
  const parsed = TechTreeLinkCbbSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '技术树关联参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '技术树关联');

  const linkModel = requireModel(db, 'rd_tech_tree_links');
  const nodeModel = requireModel(db, 'rd_tech_tree_nodes');
  const platModel = requireModel(db, 'rd_tech_tree_platforms');
  const actorNumericId = parseNumericActorId(actor.userId);

  return runTechTreeWrite(db, actor, async (tx) => {
    // Verify source exists in tech tree nodes or platforms
    const srcNode = await nodeModel.findOne({ where: { node_code: input.source_code }, ...txOpts(tx) });
    const srcPlat = !srcNode
      ? await platModel.findOne({ where: { platform_code: input.source_code }, ...txOpts(tx) })
      : null;
    if (!srcNode && !srcPlat) {
      throw new ProductWorkbenchError(
        'TECH_NODE_NOT_FOUND',
        404,
        `未找到技术树节点或平台 ${input.source_code}`,
      );
    }

    const now = new Date();
    if (input.trl_tech_code !== undefined && srcNode) {
      const plain = toPlainRow(srcNode);
      await nodeModel.update(
        {
          trl_tech_code: toNullableString(input.trl_tech_code),
          updated_by_user_id: actorNumericId,
          updated_at: now,
        },
        { where: { id: plain.id }, ...txOpts(tx) },
      );
    }

    const existing = await linkModel.findOne({
      where: {
        link_type: input.link_type,
        source_code: input.source_code,
        target_code: input.target_code,
      },
      ...txOpts(tx),
    });

    if (input.operation === 'unlink') {
      if (existing) {
        await linkModel.destroy({
          where: {
            link_type: input.link_type,
            source_code: input.source_code,
            target_code: input.target_code,
          },
          ...txOpts(tx),
        });
        await recordTechTreeAudit(db, tx, {
          entityType: 'link',
          entityCode: `${input.link_type}:${input.source_code}->${input.target_code}`,
          actionType: 'unlink',
          beforeJson: toPlainRow(existing),
          afterJson: null,
          actor,
        });
      }
      return {
        linked: false,
        link_type: input.link_type,
        source_code: input.source_code,
        target_code: input.target_code,
      };
    }

    if (existing) {
      const plain = toPlainRow(existing);
      if (input.note && plain.note !== input.note) {
        await linkModel.update({ note: input.note }, { where: { id: plain.id }, ...txOpts(tx) });
      }
      return {
        linked: true,
        id: Number(plain.id),
        link_type: input.link_type,
        source_code: input.source_code,
        target_code: input.target_code,
        note: input.note || String(plain.note ?? ''),
        alreadyExisted: true,
      };
    }

    const created = toPlainRow(
      await linkModel.create(
        {
          link_type: input.link_type,
          source_code: input.source_code,
          target_code: input.target_code,
          note: input.note,
          created_by_user_id: actorNumericId,
          created_at: now,
        },
        txOpts(tx),
      ),
    );
    await recordTechTreeAudit(db, tx, {
      entityType: 'link',
      entityCode: `${input.link_type}:${input.source_code}->${input.target_code}`,
      actionType: 'link',
      beforeJson: null,
      afterJson: created,
      actor,
    });

    return {
      linked: true,
      id: Number(created.id),
      link_type: input.link_type,
      source_code: input.source_code,
      target_code: input.target_code,
      note: input.note,
      alreadyExisted: false,
    };
  });
}

export async function syncTechTreeFromPlanning(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
  env: Record<string, string | undefined> = process.env,
) {
  const obj = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
    ? (rawInput as Record<string, unknown>)
    : {};
  const overwriteManaged = obj.overwriteManaged === true;

  let payload: PlanningTechTreePayload | null = null;
  let importedFrom: PlanningSource = 'planning_assets';

  if (obj.payload !== undefined) {
    const checked = PlanningTechTreeImportSchema.safeParse(obj.payload);
    if (!checked.success) {
      throw new ProductWorkbenchError(
        'INVALID_INPUT',
        400,
        checked.error.issues[0]?.message ?? '导入技术树载荷校验失败',
      );
    }
    assertNoPii(checked.data, '技术树导入载荷');
    payload = checked.data;
    importedFrom = 'explicit_payload';
  } else {
    payload = await readPlanningTechTreeAsset(db);
    if (!payload) {
      payload = loadEnvSeedTechTree(env);
      importedFrom = 'seed_file';
    }
  }

  if (!payload) {
    throw new ProductWorkbenchError(
      'TECH_TREE_SOURCE_UNAVAILABLE',
      404,
      '未找到可同步的规划技术树资产（planning.plan_assets 或 RD_TECH_TREE_SEED_FILE）',
    );
  }

  return runInTx(db, (tx) => importPlanningTree(db, tx, payload, actor, importedFrom, overwriteManaged));
}

const IMPORT_BATCH_SIZE = 500;

function* importBatches<T>(items: T[]) {
  for (let offset = 0; offset < items.length; offset += IMPORT_BATCH_SIZE) {
    yield items.slice(offset, offset + IMPORT_BATCH_SIZE);
  }
}

interface PlanningNode {
  node_code: string;
  node_kind: TechTreeNodeKind;
  parent_code: string | null;
  domain_code: string;
  display_name: string;
  statuses_json: TechTreeStatus[];
  sort_order: number;
}

async function importPlanningTree(
  db: Database,
  tx: unknown,
  payload: PlanningTechTreePayload,
  actor: ProductWorkbenchActor,
  importedFrom: PlanningSource,
  overwriteManaged = false,
) {
  const nodeModel = requireModel(db, 'rd_tech_tree_nodes');
  const platModel = requireModel(db, 'rd_tech_tree_platforms');
  const linkModel = requireModel(db, 'rd_tech_tree_links');
  const actorNumericId = parseNumericActorId(actor.userId);

  const now = new Date();
  let nodesCreated = 0;
  let nodesUpdated = 0;
  let platformsCreated = 0;
  let linksCreated = 0;

  const techNameToCode = new Map<string, string | null>();

  const nodes = new Map<string, PlanningNode & { occurrences: number }>();
  function collectNode(spec: PlanningNode) {
    // The first insert sets the kind. Later occurrences update only mutable fields.
    const first = nodes.get(spec.node_code);
    nodes.set(spec.node_code, {
      ...spec,
      node_kind: first?.node_kind ?? spec.node_kind,
      occurrences: (first?.occurrences ?? 0) + 1,
    });
  }

  for (let dIdx = 0; dIdx < payload.domains.length; dIdx++) {
    const d = payload.domains[dIdx]!;
    collectNode({
      node_code: d.id,
      node_kind: 'domain',
      parent_code: null,
      domain_code: d.id,
      display_name: d.name,
      statuses_json: [],
      sort_order: dIdx + 1,
    });

    for (let tIdx = 0; tIdx < d.technologies.length; tIdx++) {
      const t = d.technologies[tIdx]!;
      techNameToCode.set(t.name, techNameToCode.has(t.name) ? null : t.id);
      techNameToCode.set(t.id, t.id);

      collectNode({
        node_code: t.id,
        node_kind: 'technology',
        parent_code: d.id,
        domain_code: d.id,
        display_name: t.name,
        statuses_json: normalizeStatuses(t.statuses ?? []),
        sort_order: tIdx + 1,
      });

      for (let sIdx = 0; sIdx < (t.subtechnologies ?? []).length; sIdx++) {
        const s = t.subtechnologies![sIdx]!;
        collectNode({
          node_code: s.id,
          node_kind: 'subtechnology',
          parent_code: t.id,
          domain_code: d.id,
          display_name: s.name,
          statuses_json: [],
          sort_order: sIdx + 1,
        });
      }
    }
  }

  const options = txOpts(tx);
  const defaults = {
    source_origin: 'planning_import',
    lock_version: 1,
    archived_at: null,
    updated_by_user_id: actorNumericId,
    created_at: now,
    updated_at: now,
  };
  for (const batch of importBatches([...nodes.values()])) {
    const rows = await nodeModel.findAll({
      attributes: ['id', 'node_code', 'source_origin', 'lock_version'],
      where: { node_code: batch.map(node => node.node_code) },
      ...options,
    });
    const existingByCode = new Map<string, ReturnType<typeof toPlainRow>>();
    for (const row of rows) {
      const node = toPlainRow(row);
      existingByCode.set(node.node_code, node);
    }

    const inserts = [];
    for (const { node_code, node_kind, occurrences, ...fields } of batch) {
      const existing = existingByCode.get(node_code);
      if (!existing) {
        inserts.push({
          ...defaults,
          node_code,
          node_kind,
          ...fields,
          trl_tech_code: null,
          owner_role: '研发架构师',
          summary: '',
          lock_version: occurrences,
        });
        nodesUpdated += occurrences - 1;
        continue;
      }
      if (existing.source_origin === 'rd_ssot' && !overwriteManaged) continue;

      // A manual edit after prefetch must never be overwritten by a stale import.
      const version = Number(existing.lock_version ?? 1);
      const result = await nodeModel.update(
        {
          ...fields,
          archived_at: null,
          lock_version: version + occurrences,
          updated_by_user_id: actorNumericId,
          updated_at: now,
        },
        { where: { id: existing.id, lock_version: version }, ...options },
      );
      assertCasUpdated(result, `技术节点 ${node_code}`, version);
      nodesUpdated += occurrences;
    }
    if (inserts.length) await nodeModel.bulkCreate(inserts, options);
    nodesCreated += inserts.length;
  }

  const platforms = new Map<string, {
    platform_code: string;
    display_name: string;
    technical_scope: string;
    sort_order: number;
  }>();
  const pendingLinks = new Map<string, Set<string>>();
  for (const [index, pl] of payload.platforms.entries()) {
    if (!platforms.has(pl.id)) {
      platforms.set(pl.id, {
        platform_code: pl.id,
        display_name: pl.name,
        technical_scope: pl.scope ?? '',
        sort_order: index + 1,
      });
    }
    const targets = pendingLinks.get(pl.id) ?? new Set<string>();
    for (const techRef of pl.technologies) {
      const code = techNameToCode.get(techRef);
      if (code) targets.add(code);
    }
    if (targets.size) pendingLinks.set(pl.id, targets);
  }

  for (const batch of importBatches([...platforms.values()])) {
    const rows = await platModel.findAll({
      attributes: ['platform_code'],
      where: { platform_code: batch.map(platform => platform.platform_code) },
      ...options,
    });
    const existing = new Set(rows.map((row: unknown) => toPlainRow(row).platform_code));
    const inserts = batch
      .filter(platform => !existing.has(platform.platform_code))
      .map(platform => ({ ...defaults, ...platform, owner_role: '系统架构师' }));
    if (inserts.length) await platModel.bulkCreate(inserts, options);
    platformsCreated += inserts.length;
  }

  for (const sources of importBatches([...pendingLinks.keys()])) {
    const links = await linkModel.findAll({
      attributes: ['source_code', 'target_code'],
      where: { link_type: 'platform_tech', source_code: sources },
      ...options,
    });
    for (const row of links) {
      const { source_code, target_code } = toPlainRow(row);
      pendingLinks.get(source_code)?.delete(target_code);
    }
    const additions = sources.flatMap(source_code =>
      [...pendingLinks.get(source_code)!].map(target_code => ({
        link_type: 'platform_tech',
        source_code,
        target_code,
        note: '',
        created_by_user_id: actorNumericId,
        created_at: now,
      })),
    );
    for (const edges of importBatches(additions)) {
      await linkModel.bulkCreate(edges, options);
      linksCreated += edges.length;
    }
  }

  await recordTechTreeAudit(db, tx, {
    entityType: 'sync',
    entityCode: importedFrom,
    actionType: 'import',
    beforeJson: null,
    afterJson: { nodesCreated, nodesUpdated, platformsCreated, linksCreated },
    actor,
  });

  return {
    importedFrom,
    nodesCreated,
    nodesUpdated,
    platformsCreated,
    linksCreated,
  };
}

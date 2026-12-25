import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import type { RdSnapshotPayload, RoadmapItem } from '../shared/types';
import { getOrgConfig } from './org-config';
import { seedPlmP2P3Collections } from './seed-p2p3';
import { seedInsightsIssues } from './insights-seed';
import { seedPmoPreReviewData } from './ipd/pmo-prereview-seed';
import { migrateReviewStages } from './ipd/review-stage-migration';

export function resolveBundledDataPath(fileName: string): string {
  const candidates = [
    path.resolve(__dirname, 'data', fileName),
    path.resolve(__dirname, '../../archive-assets/server/data', fileName),
    path.resolve(__dirname, '../data', fileName),
    path.resolve(__dirname, '../server/data', fileName),
    path.resolve(__dirname, '../../dist/server/data', fileName),
    path.resolve(__dirname, '../../data', fileName),
    path.resolve(__dirname, '../../../../data', fileName),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`SEED_DATA_FILE_NOT_FOUND: ${fileName}`);
}

export function loadBundledJson<T>(fileName: string): T {
  const fullPath = resolveBundledDataPath(fileName);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as T;
}

function safeFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function computeMissingDeliverables(ws: unknown): number {
  if (!ws || typeof ws !== 'object') return 0;
  const { req_t, req_f } = ws as { req_t?: unknown; req_f?: unknown };
  if (typeof req_t !== 'number' || !Number.isFinite(req_t)) return 0;
  if (typeof req_f !== 'number' || !Number.isFinite(req_f)) return 0;
  return Math.max(0, req_t - req_f);
}

export function buildFeishuProjectUrl(workItemId: string): string {
  return `${getOrgConfig().defaultHostUrl}/project/detail/${encodeURIComponent(workItemId)}`;
}

export interface SeedResult {
  seededPlm: boolean;
  seededRd: boolean;
  seededPlmP2P3: boolean;
  counts: {
    projects: number;
    workflowNodes: number;
    plmParts: number;
    plmCadFiles: number;
    plmBomRows: number;
    plmEcns: number;
    plmSapJobs: number;
    plmBaselines: number;
    plmPartRequests: number;
    plmEcrs: number;
    plmVaultFiles: number;
    plmReleasePackages: number;
    plmQualityIssues: number;
    plmComplianceCerts: number;
    plmRequirements: number;
    plmFileMarkups: number;
    insightsIssues: number;
    ipdTemplates?: number;
  };
}

export async function seedWorkbenchCollections(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<SeedResult> {
  const result: SeedResult = {
    seededPlm: false,
    seededRd: false,
    seededPlmP2P3: false,
    counts: {
      projects: 0,
      workflowNodes: 0,
      plmParts: 0,
      plmCadFiles: 0,
      plmBomRows: 0,
      plmEcns: 0,
      plmSapJobs: 0,
      plmBaselines: 0,
      plmPartRequests: 0,
      plmEcrs: 0,
      plmVaultFiles: 0,
      plmReleasePackages: 0,
      plmQualityIssues: 0,
      plmComplianceCerts: 0,
      plmRequirements: 0,
      plmFileMarkups: 0,
      insightsIssues: 0,
    },
  };

  // 1. PLM production data is sourced strictly from real SAP S/4HANA live sync (`data_source = 'sap_live'`).
  //    Legacy fake demo parts/BOMs/CAD files/ECNs/SAP jobs are intentionally NOT seeded.

  // 2. Idempotent RD seed: ONLY when rd_projects count === 0 (NEVER overwrite live Meegle data!)
  const projCol = db.getCollection('rd_projects');
  if (projCol) {
    const existingProjCount = await (projCol.model.unscoped?.() ?? projCol.model).count();
    if (existingProjCount === 0) {
      const rdSeed = loadBundledJson<RdSnapshotPayload>('dev-meegle-snapshot.json');
      const roadmapById = new Map<string, RoadmapItem>(
        (rdSeed.roadmap ?? []).map((rm) => [rm.id, rm]),
      );
      const parsedSyncedAt = rdSeed.fetchedAt ? new Date(rdSeed.fetchedAt) : new Date();
      const syncedAt = Number.isNaN(parsedSyncedAt.getTime()) ? new Date() : parsedSyncedAt;

      await db.sequelize.transaction(async (transaction: unknown) => {
        const txOpts = { transaction };
        const projModel = db.getCollection('rd_projects')!.model;
        const nodeModel = db.getCollection('rd_workflow_nodes')!.model;

        const projectRows: Array<Record<string, unknown>> = (rdSeed.projects ?? []).map((p) => {
          const rm = roadmapById.get(p.id) ?? null;
          const wf = rdSeed.workflows?.[p.id] ?? null;
          const missingDeliverables = computeMissingDeliverables(p.ws);
          return {
            work_item_id: p.id,
            name: p.n,
            line_name: p.ln,
            template_name: p.tpl,
            stage: p.st,
            status: p.fin === 1 ? 'done' : 'open',
            is_key_project: p.lv === '公司级',
            is_test: p.tst === 1,
            planned_release_date: p.rel ?? rm?.rel ?? null,
            pvt_date: rm?.pvt ?? null,
            overdue_days: safeFiniteNumber(p.od ?? rm?.od, 0),
            missing_deliverables_count: missingDeliverables,
            feishu_url: buildFeishuProjectUrl(p.id),
            data_source: 'seed',
            raw_json: {
              project: p,
              roadmap: rm,
              workflowMeta: wf
                ? { stages: wf.stages, hidden_dummy: wf.hidden_dummy ?? 0 }
                : null,
              snapshotToday: rdSeed.today,
            },
            synced_at: syncedAt,
          };
        });

        // Also preserve any roadmap items whose ID was not in projects list
        const seenProjIds = new Set(projectRows.map((r) => r.work_item_id));
        for (const rm of rdSeed.roadmap ?? []) {
          if (seenProjIds.has(rm.id)) continue;
          const wf = rdSeed.workflows?.[rm.id] ?? null;
          projectRows.push({
            work_item_id: rm.id,
            name: rm.n,
            line_name: rm.ln,
            template_name: '产品开发流程',
            stage: rm.st,
            status: 'open',
            is_key_project: rm.lv === '公司级',
            is_test: false,
            planned_release_date: rm.rel ?? null,
            pvt_date: rm.pvt ?? null,
            overdue_days: safeFiniteNumber(rm.od, 0),
            missing_deliverables_count: 0,
            feishu_url: buildFeishuProjectUrl(rm.id),
            data_source: 'seed',
            raw_json: {
              project: null,
              roadmap: rm,
              workflowMeta: wf
                ? { stages: wf.stages, hidden_dummy: wf.hidden_dummy ?? 0 }
                : null,
              snapshotToday: rdSeed.today,
            },
            synced_at: syncedAt,
          });
        }

        if (projectRows.length > 0) {
          await projModel.bulkCreate(projectRows, txOpts);
        }

        const nodeRows: Array<Record<string, unknown>> = [];
        for (const [projId, wf] of Object.entries(rdSeed.workflows ?? {})) {
          for (const node of wf.nodes ?? []) {
            nodeRows.push({
              project_work_item_id: projId,
              node_key: node.k,
              stage_key: node.st,
              stage_label: node.st,
              lane_key: node.bd,
              node_type: node.g === 1 ? 'gate' : 'activity',
              name: node.n,
              code: node.t || '',
              status: node.s,
              owner_role: node.rl,
              owner_name: (node.ow ?? []).join('、'),
              delay_days: safeFiniteNumber(node.dl, 0),
              progress_done: safeFiniteNumber(node.rf, 0),
              progress_total: safeFiniteNumber(node.rc, 0),
              raw_json: node,
            });
          }
        }
        if (nodeRows.length > 0) {
          await nodeModel.bulkCreate(nodeRows, txOpts);
        }

        result.seededRd = true;
        result.counts.projects = projectRows.length;
        result.counts.workflowNodes = nodeRows.length;
      });
      logger?.info?.(
        `[@soundworkbench/plugin-plm] Seeded RD collections: ${result.counts.projects} projects, ${result.counts.workflowNodes} workflow nodes.`,
      );
    }
  }

  // 3. Ensure ONLY the single clearly labeled 3D demo sample in Controlled Vault (idempotent, 23505-safe)
  await seedPlmP2P3Collections(db, result, resolveBundledDataPath, logger);

  // 4. Idempotent Insights & Remediation Center seed (ON CONFLICT DO NOTHING, never overwrites user edits!)
  const insightsSeed = await seedInsightsIssues(db, logger);
  result.counts.insightsIssues = insightsSeed.inserted;

  // Seed a neutral example workflow.
  if (db.getCollection('rd_ipd_templates')) {
    const ipdSeed = await seedPmoPreReviewData(db);
    result.counts.ipdTemplates = ipdSeed.insertedTemplates;
    if (ipdSeed.insertedTemplates > 0) {
      logger?.info?.(
        `[@soundworkbench/plugin-plm] Seeded PMO Pre-Review V2.0 templates: ${ipdSeed.insertedTemplates} inserted (${ipdSeed.stats.activeGatesCount} gates, ${ipdSeed.stats.deliverablesCount} deliverables, ${ipdSeed.stats.criteriaCount} criteria, ${ipdSeed.stats.vetoCriteriaCount} vetoes, ${ipdSeed.stats.guardrailsCount} guardrails).`,
      );
    }
  }

  // 5. Bring stored flows, archived decisions and review history to the current stage review names
  const reviews = await migrateReviewStages(db);
  if (Object.keys(reviews.updated).length > 0) {
    logger?.info?.(
      `[@soundworkbench/plugin-plm] Upgraded stage reviews: ${JSON.stringify(reviews)}`,
    );
  }

  return result;
}

import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  AI_PREREVIEW_DIMENSION_KEYS,
  AI_PREREVIEW_DIMENSION_LABELS,
  AI_PREREVIEW_READ_ROLES,
  AI_PREREVIEW_RUN_ROLES,
  type AiPrereviewBriefResponse,
  type AiPrereviewDimensionKey,
  type AiPrereviewDimensionSummary,
  type AiPrereviewHistoryResponse,
  type AiPrereviewRunInput,
  type AiPrereviewRunRecord,
  type AiPrereviewRunResponse,
  type AiPrereviewVetoItem,
} from '../../shared/ai-prereview/index';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  buildFormulaSafeBriefCsv,
  buildFormulaSafeBriefText,
  deriveRecommendedActions,
  extractTopRisks,
  generateExecutiveBrief,
} from './brief-generator';
import { LEGACY_FREETEXT_OMITTED_PLACEHOLDER } from './run-normalizer';
import { appendReviewSummarySection, sanitizeSingleTilde } from './review-finding-sync';
import { AI_PREREVIEW_RESTRICTED_REST_COLLECTION_NAMES } from './collections';
import { countTableRows, queryTableRows } from './db-query';
import {
  AiPrereviewServiceError,
  assertAiPrereviewRole,
  parseSafeBigIntId,
  resolveTrustedAiPrereviewActor,
  toPlain,
} from './errors';
import {
  CANONICAL_NINE_VETOS,
  loadProjectOptions,
  normalizeRunRecord,
  parseAndValidateRunInput,
  resolveTargetProject,
  runAiPrereviewAudit,
} from './prereview-auditor';

export { AI_PREREVIEW_RESTRICTED_REST_COLLECTION_NAMES };

export const AI_PREREVIEW_ACTION_NAMES = [
  'aiPrereviewRun',
  'aiPrereviewHistoryList',
  'aiPrereviewBriefGet',
] as const;

export type AiPrereviewActionName = (typeof AI_PREREVIEW_ACTION_NAMES)[number];
export type AiPrereviewPluginLike = { db: Database } | Database;

const IDEMPOTENCY_TTL_MS = 60_000;
const MAX_IN_FLIGHT_RUNS = 64;
const MAX_IDEMPOTENCY_ENTRIES = 256;

const DIMENSION_TABLES: Record<AiPrereviewDimensionKey, string[]> = {
  deliverables: ['rd_node_deliverables'],
  prereview_checklists: ['rd_prereview_checklists'],
  issues_defects: ['rd_ipd_issues', 'rd_plm_quality_issues'],
  changes_substitutes: ['rd_plm_ecrs', 'rd_plm_substitute_audits'],
  certs_compat: ['rd_plm_compliance_certs', 'rd_plm_hw_fw_compat'],
  workflow_nodes: ['rd_workflow_nodes'],
};

function normalizeStage(value: string) {
  const code = value.trim();
  return /^node_/i.test(code) ? code.toLowerCase() : code.toUpperCase();
}

function resolveDb(pluginOrDb: AiPrereviewPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function handleAiPrereviewError(ctx: ActionContext, error: unknown): void {
  if (error instanceof AiPrereviewServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  const message = error instanceof Error ? error.message : 'AI 预审与高管简报服务内部错误';
  sendError(ctx, 500, 'AI_PREREVIEW_INTERNAL_ERROR', message);
}

/**
 * Returns the exact persisted snapshot when present (rebuilding brief safely from snapshot);
 * for legacy rows without `snapshot_json`, NEVER fabricates passing verdicts and ALWAYS
 * sanitizes legacy `brief_markdown` through the safe output boundary.
 */
function buildBriefResponseFromRun(run: AiPrereviewRunRecord): AiPrereviewBriefResponse {
  if (run.snapshot_json && Array.isArray(run.snapshot_json.dimensions) && Array.isArray(run.snapshot_json.vetoItems)) {
    const { dimensions, vetoItems, topRisks, recommendedActions } = run.snapshot_json;
    const regenerated = generateExecutiveBrief({
      projectCode: run.project_code,
      projectName: run.snapshot_json.projectName || run.project_name || run.project_code,
      stageCode: run.stage_code,
      runMode: run.run_mode,
      overallVerdict: run.overall_verdict,
      readinessScore: run.readiness_score,
      vetoFailCount: run.veto_fail_count,
      mandatoryMissingCount: run.mandatory_missing_count,
      actorName: run.actor_name,
      createdAtIso: run.created_at,
      dimensions,
      vetoItems,
      findings: run.findings_json,
    });
    const briefMarkdown =
      run.snapshot_json.sourceKind === 'ipd_review_findings'
        ? appendReviewSummarySection(
            sanitizeSingleTilde(regenerated.briefMarkdown),
            run.snapshot_json.reviewSummaryMarkdown,
          )
        : regenerated.briefMarkdown;
    return {
      run: { ...run, brief_markdown: briefMarkdown },
      briefMarkdown,
      briefSafeText: buildFormulaSafeBriefText(briefMarkdown),
      briefCsv: regenerated.briefCsv,
      dimensions,
      vetoItems,
      topRisks,
      recommendedActions,
      snapshotStatus: 'persisted',
    };
  }

  // Legacy run without snapshot_json: strictly rebuilt from controlled fields (zero raw free-text echo)
  const safeLegacyMd = run.brief_markdown || '';
  const safeLegacyText = buildFormulaSafeBriefText(safeLegacyMd);
  const findings = Array.isArray(run.findings_json) ? run.findings_json : [];
  const dimensions: AiPrereviewDimensionSummary[] = AI_PREREVIEW_DIMENSION_KEYS.map((dimKey) => ({
    dimension: dimKey,
    label: AI_PREREVIEW_DIMENSION_LABELS[dimKey],
    sourceTables: DIMENSION_TABLES[dimKey],
    evidenceStatus: 'not_retained',
    totalChecked: 0,
    passedCount: 0,
    failedCount: findings.filter(
      (f) => f.dimension === dimKey && (f.severity === 'veto' || f.severity === 'critical'),
    ).length,
    warningCount: findings.filter((f) => f.dimension === dimKey && f.severity === 'warning').length,
    summary: LEGACY_FREETEXT_OMITTED_PLACEHOLDER,
  }));

  const vetoFindings = findings.filter((f) => f.isVeto);
  const vetoItems: AiPrereviewVetoItem[] = CANONICAL_NINE_VETOS.map((v) => {
    const hit = vetoFindings.find((f) => f.findingId.includes(v.itemKey));
    if (hit) {
      return {
        itemKey: v.itemKey,
        stage: v.stage,
        title: v.title,
        verdict: hit.status === 'fail' ? 'fail' : 'pending',
        passed: false,
        applicableToStage: true,
        sourceTable: hit.sourceTable,
        sourceId: hit.sourceId,
        sourceRecordId: hit.sourceRecordId ?? null,
        diagnosticFlag: hit.diagnosticFlag ?? null,
        evidenceSummary: hit.evidenceSummary,
        checkedByRole: hit.ownerRole ?? null,
      };
    }
    return {
      itemKey: v.itemKey,
      stage: v.stage,
      title: v.title,
      verdict: 'not_retained',
      passed: false,
      applicableToStage: false,
      sourceTable: 'rd_prereview_checklists',
      sourceId: 'NOT_RETAINED',
      sourceRecordId: null,
      diagnosticFlag: 'NOT_RETAINED',
      evidenceSummary: LEGACY_FREETEXT_OMITTED_PLACEHOLDER,
      checkedByRole: null,
    };
  });

  const topRisks = extractTopRisks(findings, 8);
  const recommendedActions = deriveRecommendedActions(run.overall_verdict, topRisks, dimensions);

  return {
    run: { ...run, brief_markdown: safeLegacyMd },
    briefMarkdown: safeLegacyMd,
    briefSafeText: safeLegacyText,
    briefCsv: buildFormulaSafeBriefCsv(dimensions, vetoItems, findings),
    dimensions,
    vetoItems,
    topRisks,
    recommendedActions,
    snapshotStatus: 'not_retained',
  };
}

/**
 * Factory for Wave 3C Lane H AI Pre-Review & One-Page Executive Brief actions.
 * Enforces DB-backed fail-closed 401/RBAC auth, canonical project validation prior to
 * single-flight coalescing, bounded caches, and pushed-down DB history queries.
 */
export function createAiPrereviewActions(
  plugin: AiPrereviewPluginLike,
): Record<AiPrereviewActionName, ResourcerActionHandler> {
  const db = resolveDb(plugin);
  const inFlightRuns = new Map<string, Promise<AiPrereviewRunResponse>>();
  const idempotencyCache = new Map<string, { expiresAt: number; payload: AiPrereviewRunResponse }>();

  function pruneReplayCache(now: number): void {
    for (const [k, entry] of idempotencyCache.entries()) {
      if (entry.expiresAt <= now) idempotencyCache.delete(k);
    }
    while (idempotencyCache.size >= MAX_IDEMPOTENCY_ENTRIES) {
      const oldestKey = idempotencyCache.keys().next().value;
      if (oldestKey === undefined) break;
      idempotencyCache.delete(oldestKey);
    }
  }

  return {
    aiPrereviewRun: async (ctx, next) => {
      try {
        const actor = await resolveTrustedAiPrereviewActor(ctx, db);
        assertAiPrereviewRole(actor, AI_PREREVIEW_RUN_ROLES, '执行实时阶段预审');

        const body = getRequestBody(ctx);
        const stage = body.stage_code ?? getQueryString(ctx, 'stage_code') ?? getQueryString(ctx, 'stageCode');
        const rawInput: AiPrereviewRunInput = {
          project_id:
            (body.project_id as number | string | undefined) ??
            getQueryString(ctx, 'project_id') ??
            getQueryString(ctx, 'projectId'),
          project_code:
            (body.project_code as string | undefined) ??
            getQueryString(ctx, 'project_code') ??
            getQueryString(ctx, 'projectCode'),
          stage_code: (typeof stage === 'string' ? normalizeStage(stage) : stage) as AiPrereviewRunInput['stage_code'],
          nodeKey: (body.nodeKey ?? getQueryString(ctx, 'nodeKey')) as AiPrereviewRunInput['nodeKey'],
          run_mode: (body.run_mode ??
            getQueryString(ctx, 'run_mode') ??
            'deterministic_audit') as AiPrereviewRunInput['run_mode'],
          idempotency_key:
            typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
              ? body.idempotency_key.trim()
              : undefined,
        };

        // 1. Validate schema & resolve unique canonical project BEFORE single-flight/cache keying
        const parsed = parseAndValidateRunInput(rawInput);
        const project = await resolveTargetProject(db, parsed.project_id, parsed.project_code);


        const now = Date.now();
        pruneReplayCache(now);

        // 2. Canonical idempotency key includes run_mode & resolved project canonicalKey
        const replayKey = parsed.idempotency_key
          ? `idem:${actor.userId}:${project.canonicalKey}:${parsed.stage_code}:${parsed.run_mode}:${parsed.idempotency_key}`
          : null;

        if (replayKey) {
          const cached = idempotencyCache.get(replayKey);
          if (cached && cached.expiresAt > now) {
            sendJson(ctx, { ...cached.payload, replayed: true }, 200);
            await next();
            return;
          }
        }

        // 3. Canonical single-flight key coalesces concurrent identical audits regardless of id/code spelling
        const flightKey = `flight:${actor.userId}:${project.canonicalKey}:${parsed.stage_code}:${parsed.run_mode}`;
        let sharedPromise = inFlightRuns.get(flightKey);
        const isLeader = !sharedPromise;
        if (!sharedPromise) {
          if (inFlightRuns.size >= MAX_IN_FLIGHT_RUNS) {
            throw new AiPrereviewServiceError(
              'TOO_MANY_CONCURRENT_RUNS',
              429,
              '当前并发预审任务数已达上限，请稍后重试',
            );
          }
          sharedPromise = runAiPrereviewAudit(db, parsed, actor, {
            preResolvedProject: project,
          });
          inFlightRuns.set(flightKey, sharedPromise);
        }

        try {
          const result = await sharedPromise;
          if (replayKey) {
            pruneReplayCache(Date.now());
            idempotencyCache.set(replayKey, {
              expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
              payload: result,
            });
          }
          sendJson(ctx, isLeader ? result : { ...result, replayed: true }, isLeader ? 201 : 200);
        } finally {
          if (isLeader) {
            inFlightRuns.delete(flightKey);
          }
        }
      } catch (err) {
        handleAiPrereviewError(ctx, err);
      }
      await next();
    },

    aiPrereviewHistoryList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedAiPrereviewActor(ctx, db);
        assertAiPrereviewRole(actor, AI_PREREVIEW_READ_ROLES, '查看阶段预审历史记录');

        const filterProjectId =
          getQueryString(ctx, 'project_id') ?? getQueryString(ctx, 'projectId');
        const filterProjectCode =
          getQueryString(ctx, 'project_code') ?? getQueryString(ctx, 'projectCode');
        const filterStage =
          getQueryString(ctx, 'stage_code') ?? getQueryString(ctx, 'stageCode');
        const filterVerdict =
          getQueryString(ctx, 'overall_verdict') ?? getQueryString(ctx, 'overallVerdict');
        const limit = Math.max(1, Math.min(100, parseOptionalInt(getQueryString(ctx, 'limit')) ?? 30));
        const offset = Math.max(0, parseOptionalInt(getQueryString(ctx, 'offset')) ?? 0);

        const where: Record<string, unknown> = {};
        if (filterProjectId) {
          const parsedPid = parseSafeBigIntId(filterProjectId);
          if (parsedPid !== null) where.project_id = parsedPid;
          else where.project_code = filterProjectId.trim();
        }
        if (filterProjectCode) where.project_code = filterProjectCode.trim();
        if (filterStage && filterStage !== 'ALL') where.stage_code = normalizeStage(filterStage);
        if (filterVerdict && filterVerdict !== 'ALL') where.overall_verdict = filterVerdict.trim();

        const [runsRes, countedTotal, projects] = await Promise.all([
          queryTableRows(db, 'rd_ai_prereview_runs', {
            where,
            order: [
              ['created_at', 'DESC'],
              ['id', 'DESC'],
            ],
            limit,
            offset,
          }),
          countTableRows(db, 'rd_ai_prereview_runs', where),
          loadProjectOptions(db, 100, filterProjectCode?.trim()),
        ]);

        const projectNameByCode = new Map(projects.map((p) => [p.project_code, p.name]));
        const normalized = runsRes.rows.map((row) => {
          const code = String(row.project_code ?? '').trim();
          return normalizeRunRecord(row, projectNameByCode.get(code));
        });

        const payload: AiPrereviewHistoryResponse = {
          rows: normalized,
          total: countedTotal ?? normalized.length,
          projects,
        };
        sendJson(ctx, payload);
      } catch (err) {
        handleAiPrereviewError(ctx, err);
      }
      await next();
    },

    aiPrereviewBriefGet: async (ctx, next) => {
      try {
        const actor = await resolveTrustedAiPrereviewActor(ctx, db);
        assertAiPrereviewRole(actor, AI_PREREVIEW_READ_ROLES, '查看一页纸高管评审简报');

        const rawRunId =
          getQueryString(ctx, 'run_id') ??
          getQueryString(ctx, 'id') ??
          (ctx.action?.params?.filterByTk !== undefined
            ? String(ctx.action.params.filterByTk)
            : undefined);
        const runId = rawRunId ? parseSafeBigIntId(rawRunId) : null;
        const projectId = getQueryString(ctx, 'project_id') ?? getQueryString(ctx, 'projectId');
        const projectCode = getQueryString(ctx, 'project_code') ?? getQueryString(ctx, 'projectCode');
        const stageCode = getQueryString(ctx, 'stage_code') ?? getQueryString(ctx, 'stageCode');

        const where: Record<string, unknown> = {};
        if (runId !== null) {
          where.id = runId;
          if (projectCode) where.project_code = projectCode.trim();
        } else if (projectId || projectCode) {
          if (projectId) {
            const parsedPid = parseSafeBigIntId(projectId);
            if (parsedPid !== null) where.project_id = parsedPid;
            else where.project_code = projectId.trim();
          }
          if (projectCode) where.project_code = projectCode.trim();
          if (stageCode) where.stage_code = normalizeStage(stageCode);
        } else {
          throw new AiPrereviewServiceError(
            'INVALID_INPUT',
            400,
            '请提供 run_id（或 project_id / project_code）以获取一页纸高管简报',
          );
        }

        const runRes = await queryTableRows(db, 'rd_ai_prereview_runs', {
          where,
          order: [['id', 'DESC']],
          limit: 1,
        });
        const targetRaw = runRes.rows[0];
        if (!targetRaw) {
          throw new AiPrereviewServiceError(
            'RUN_NOT_FOUND',
            404,
            '未找到对应的预审留痕记录与高管简报',
          );
        }

        const plain = toPlain(targetRaw);
        const hasSnapName = Boolean(
          plain.snapshot_json &&
            typeof plain.snapshot_json === 'object' &&
            (plain.snapshot_json as Record<string, unknown>).projectName,
        );
        let fallbackName: string | undefined;
        if (!hasSnapName && plain.project_code) {
          const projLookup = await queryTableRows(db, 'rd_projects', {
            where: { work_item_id: String(plain.project_code).trim() },
            attributes: ['name'],
            limit: 1,
          });
          if (projLookup.rows[0]?.name) {
            fallbackName = String(projLookup.rows[0].name);
          }
        }
        const run = normalizeRunRecord(plain, fallbackName);
        sendJson(ctx, buildBriefResponseFromRun(run));
      } catch (err) {
        handleAiPrereviewError(ctx, err);
      }
      await next();
    },
  };
}

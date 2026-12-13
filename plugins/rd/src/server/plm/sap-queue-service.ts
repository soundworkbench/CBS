import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type {
  PlmBom,
  PlmEcn,
  PlmSapSyncActionResponse,
  PlmSapSyncJob,
  PlmSapSyncQueueResponse,
  PlmSapSyncStatus,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  loadPartsBySapCodes,
  loadSeedBomsMap,
  mapEcnRow,
  mapSapJobRow,
  PlmServiceError,
  resolveBomKey,
  SapSyncRequestSchema,
  toPlain,
} from './common';
import { validateSapTargetFromLoaded } from './ecn-service';
import {
  buildSystemBoundariesFromStats,
  computePlmAggregateStats,
} from './overview-service';

// ==================== SAP Sync Queue & Dry-Run ====================

export async function getSapSyncQueue(db: Database): Promise<PlmSapSyncQueueResponse> {
  const [stats, seedBoms, jobRows] = await Promise.all([
    computePlmAggregateStats(db),
    loadSeedBomsMap(db),
    db.getCollection('rd_plm_sap_jobs')!.model.findAll({
      order: [['requested_at', 'DESC']],
      limit: 100,
    }),
  ]);
  const jobs = jobRows.map((r) => mapSapJobRow(toPlain(r)));
  const pendingCount = jobs.filter((j) => j.status === 'queued').length;
  const syncedCount = jobs.filter((j) => j.status === 'synced').length;
  return {
    jobs,
    pendingCount,
    syncedCount,
    systemBoundaries: buildSystemBoundariesFromStats(stats, seedBoms),
  };
}

export async function runSapDryRunAndQueue(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmSapSyncActionResponse> {
  const parsed = SapSyncRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_SAP_SYNC_REQUEST', 400, 'SAP 同步参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const { targetType, targetId, mode } = parsed.data;
  const nowIso = new Date(nowMs).toISOString();

  return db.sequelize.transaction(async (transaction: unknown) => {
    const txOpts = { transaction };
    const partModel = db.getCollection('rd_plm_parts')!.model;
    const ecnModel = db.getCollection('rd_plm_ecns')!.model;
    const sapModel = db.getCollection('rd_plm_sap_jobs')!.model;

    let bom: PlmBom | undefined;
    let ecn: PlmEcn | undefined;
    let sapsToLoad: string[] = [];

    if (targetType === 'bom') {
      const seedBoms = await loadSeedBomsMap(db, transaction);
      const bomKey = resolveBomKey(seedBoms, targetId);
      if (bomKey && seedBoms[bomKey]) {
        bom = seedBoms[bomKey]!;
        sapsToLoad = bom.rows.map((r) => r.sap);
      }
    } else if (targetType === 'ecn') {
      const rawEcn = await ecnModel.findOne({ where: { ecn_no: targetId }, ...txOpts });
      if (rawEcn) {
        ecn = mapEcnRow(toPlain(rawEcn));
        sapsToLoad = ecn.changes.map((c) => c.sap);
      }
    } else {
      sapsToLoad = [targetId];
    }

    const partsMap = await loadPartsBySapCodes(db, sapsToLoad, transaction);
    const { targetLabel, targetParts, checks } = validateSapTargetFromLoaded({
      targetType,
      targetId,
      partsMap,
      ecn,
      bom,
    });
    const validationPassed = checks.every((c) => c.severity !== 'error' || c.passed);

    let status: PlmSapSyncStatus;
    let message: string;
    let completedAt: Date | null = new Date(nowMs);

    if (mode === 'dry_run') {
      status = validationPassed ? 'dry_run_ok' : 'dry_run_failed';
      message = validationPassed
        ? `预检通过：${targetLabel} 满足 SAP ERP 编码、AVL 与受控规则`
        : `预检未通过：发现 ${checks.filter((c) => !c.passed).length} 项阻断规则，请修正后再抛转`;
    } else if (validationPassed) {
      status = 'queued';
      completedAt = null;
      message = '已通过全部校验规则并加入 SAP ERP 抛转队列';

      for (const part of targetParts) {
        if (part.sapSyncStatus !== '已同步') {
          await partModel.update(
            { sap_sync_status: '队列中' },
            { where: { sap_code: part.sap }, ...txOpts },
          );
        }
      }
      if (ecn && ecn.status === '待推 SAP') {
        await ecnModel.update(
          { sap_sync: '已加入 SAP 抛转队列' },
          { where: { ecn_no: ecn.id }, ...txOpts },
        );
      }
    } else {
      status = 'dry_run_failed';
      message = `拦截入队：${checks
        .filter((c) => !c.passed)
        .map((c) => c.label)
        .join(' / ')} 未通过校验`;
    }

    const jobNo = `sap_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const job: PlmSapSyncJob = {
      id: jobNo,
      targetType,
      targetId,
      targetLabel,
      mode,
      status,
      passed: validationPassed,
      checks,
      requestedBy: actor.name,
      requestedAt: nowIso,
      completedAt: completedAt ? completedAt.toISOString() : null,
      sapDocNo: null,
      message,
    };

    await sapModel.create(
      {
        job_no: job.id,
        target_type: job.targetType,
        target_id: job.targetId,
        target_label: job.targetLabel,
        mode: job.mode,
        status: job.status,
        passed: job.passed,
        checks_json: job.checks,
        requested_by: job.requestedBy,
        requested_at: new Date(nowMs),
        completed_at: completedAt,
        sap_doc_no: null,
        message: job.message,
      },
      txOpts,
    );

    return {
      ok: mode === 'dry_run' ? true : validationPassed,
      validationPassed,
      job,
    };
  });
}

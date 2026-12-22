import { evaluateReleaseBom, isReleaseReview } from '../ipd/release-bom';
import { projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import type {
  PlmSyncHealthResponse,
  PlmSyncSourceHealth,
  PlmTrReadinessCheckItem,
  PlmTrReadinessResponse,
  PlmTrReadinessStatus,
} from '../../shared/plm/index';
import { RD_WORKBENCH_COLLECTIONS } from '../collections';
import { getPlanningBundle } from '../planning-service';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import { listBomBaselines } from './baseline-service';
import { loadSeedBomsMap, mapEcnRow, toIso, toPlain } from './common';
import { computeCertExpiryState, listComplianceCerts } from './compliance-service';
import { listQualityIssues } from './quality-service';

// ==================== P3-D: TR / DCP Stage Readiness Check ====================

export async function getTrReadiness(
  db: Database,
  options: { projectId?: string; material?: string; nodeKey?: string; stage?: string } = {},
  nowMs = Date.now(),
): Promise<PlmTrReadinessResponse> {
  const projectId = (options.projectId ?? '').trim();
  // Standalone PLM queries have no review context. Both IPD views pass their selection.
  const standalone = options.nodeKey === undefined && options.stage === undefined;
  const nodeKey = options.nodeKey?.trim();
  const [bomMap, project, node] = projectId ? await Promise.all([
    loadSeedBomsMap(db),
    db.getCollection('rd_projects')?.model.findOne({
      where: { work_item_id: projectId }, attributes: ['planning_product_code'],
    }),
    nodeKey ? db.getCollection('rd_workflow_nodes')?.model.findOne({
      where: { project_work_item_id: projectId, node_key: nodeKey },
    }) : null,
  ]) : [null, null, null];
  const boms = Object.values(bomMap ?? {});
  const linkedBoms = boms.filter(b => b.feishuProjId === projectId);
  const planningCode = project ? String(toPlain(project).planning_product_code ?? '').trim() : '';
  const requested = options.material?.trim() ?? '';
  const conflictingLink = boms.some(b => b.id === requested && b.feishuProjId && b.feishuProjId !== projectId);
  const material = linkedBoms[0]?.rows[0]?.sap || (conflictingLink ? '' : requested);
  const needsMaterial = Boolean(projectId && !material);

  const [baselinesRes, ecnsRaw, cadRowsRaw, issuesRes, certsRes, headers] = await Promise.all([
    standalone ? listBomBaselines(db) : { items: [] },
    db.getCollection('rd_plm_ecns')!.model.findAll(),
    needsMaterial ? [] : db.getCollection('rd_plm_cad_files')!.model.findAll(),
    listQualityIssues(db, {}),
    needsMaterial ? { items: [] } : listComplianceCerts(db, material ? { material } : {}, nowMs),
    standalone && planningCode && !linkedBoms.length
      ? db.getCollection('rd_plm_bom_headers')?.model.findAll({
          where: { material: planningCode }, attributes: ['bom_key'],
        })
      : [],
  ]);

  // 1. Use the same project binding and MP baseline as the approval transaction.
  const review = node ? toPlain(node) : { node_key: nodeKey, code: nodeKey };
  const release = !standalone && isReleaseReview(review)
    ? await evaluateReleaseBom(db, { work_item_id: projectId, planning_product_code: planningCode })
    : null;
  const sapBomIds = new Set(headers?.map(row => String(toPlain(row).bom_key ?? '')).filter(Boolean));
  const baselines = baselinesRes.items.filter(b => {
    if (!projectId) return !material || b.material === material;
    // Product IDs and project work item IDs belong to different namespaces.
    const owners = [b.projectId, bomMap?.[b.productId]?.feishuProjId, bomMap?.[b.bomKey]?.feishuProjId].filter(Boolean);
    if (owners.length) return owners.every(owner => owner === projectId);
    return !linkedBoms.length && Boolean(planningCode) && (b.productId === planningCode || sapBomIds.has(b.productId));
  });
  const baselineCount = baselines.length;
  const bomCheck: PlmTrReadinessCheckItem | null = release ? {
    key: 'bomBaselineFrozen',
    label: release.label,
    status: release.passed ? 'pass' : 'fail',
    count: release.refIds.length,
    detail: release.detail,
    jumpTab: 'plm',
    jumpSubTab: 'bom',
  } : standalone ? {
    key: 'bomBaselineFrozen',
    label: 'EBOM 阶段基线已冻结',
    status: baselineCount > 0 ? 'pass' : 'fail',
    count: baselineCount,
    detail:
      baselineCount > 0
        ? `已冻结 ${baselineCount} 份受控基线（最新：${baselines[0]?.baselineNo} · ${baselines[0]?.stageTag}）`
        : '尚未冻结当前阶段 BOM 基线，请在「物料与 EBOM」冻结 EVT/DVT/PVT 基线',
    jumpTab: 'plm',
    jumpSubTab: 'bom',
  } : null;

  // 2. Open ECNs Cleared
  const allEcns = ecnsRaw.map((r) => mapEcnRow(toPlain(r)));
  const relevantOpenEcns = allEcns.filter((e) => {
    const isOpen = e.status === '草稿' || e.status === '评审中' || e.status === '待推 SAP';
    if (!isOpen) return false;
    if (!projectId && !material) return true;
    if (projectId && e.feishuProjId) return e.feishuProjId === projectId;
    return Boolean(material && e.changes.some(c => c.sap === material));
  });
  const ecnCheck: PlmTrReadinessCheckItem = {
    key: 'openEcnsCleared',
    label: '在途 ECN 工程变更清零',
    status: relevantOpenEcns.length === 0 ? 'pass' : 'warn',
    count: relevantOpenEcns.length,
    detail:
      relevantOpenEcns.length === 0
        ? '关联物料无未闭环 ECN 变更单'
        : `存在 ${relevantOpenEcns.length} 份在途 ECN（${relevantOpenEcns.slice(0, 2).map((e) => e.id).join('、')}）待审批或推 SAP`,
    jumpTab: 'plm',
    jumpSubTab: 'ecn',
  };

  // 3. CAD Locks Cleared
  const checkedOutCads = cadRowsRaw
    .map(row => toPlain(row))
    .filter((f) => {
      if (f.lock_state !== 'checked_out') return false;
      if (material && String(f.sap_code) !== material) return false;
      return true;
    });
  const cadCheck: PlmTrReadinessCheckItem = {
    key: 'cadLocksCleared',
    label: '受控图档检出锁清零',
    status: checkedOutCads.length === 0 ? 'pass' : 'fail',
    count: checkedOutCads.length,
    detail:
      checkedOutCads.length === 0
        ? '全部关联 CAD/ECAD 图档均已检入受控'
        : `存在 ${checkedOutCads.length} 份图档仍处于检出锁定态（${checkedOutCads.slice(0, 2).map((c) => c.file_name).join('、')}）`,
    jumpTab: 'plm',
    jumpSubTab: 'vault',
  };

  // 4. Critical Defects Cleared (S0 / S1 open)
  const relevantCriticalIssues = issuesRes.items.filter((i) => {
    if (i.status === 'closed') return false;
    if (i.severity !== 'S0致命' && i.severity !== 'S1严重') return false;
    if (!projectId && !material) return true;
    if (projectId && i.projectWorkItemId) return i.projectWorkItemId === projectId;
    return Boolean(material && i.material === material);
  });
  const defectCheck: PlmTrReadinessCheckItem = {
    key: 'criticalDefectsCleared',
    label: 'S0 / S1 严重质量缺陷清零',
    status: relevantCriticalIssues.length === 0 ? 'pass' : 'fail',
    count: relevantCriticalIssues.length,
    detail:
      relevantCriticalIssues.length === 0
        ? '无未闭环的 S0 致命 / S1 严重质量缺陷'
        : `仍有 ${relevantCriticalIssues.length} 项 S0/S1 缺陷未闭环（${relevantCriticalIssues.slice(0, 2).map((i) => i.issueNo).join('、')}）`,
    jumpTab: 'plm',
    jumpSubTab: 'quality',
  };

  // 5. Compliance Certs Valid
  const expiredCerts = certsRes.items.filter((c) => c.status === 'expired');
  const expiringCerts = certsRes.items.filter((c) => c.status === 'expiring_soon');
  const certStatus: PlmTrReadinessStatus =
    expiredCerts.length > 0 ? 'fail' : expiringCerts.length > 0 ? 'warn' : 'pass';
  const certCheck: PlmTrReadinessCheckItem = {
    key: 'complianceCertsValid',
    label: '防爆/安规合规认证有效',
    status: certStatus,
    count: expiredCerts.length + expiringCerts.length,
    detail:
      expiredCerts.length > 0
        ? `${expiredCerts.length} 份合规证书已过期（${expiredCerts.slice(0, 2).map((c) => c.certNo).join('、')}）`
        : expiringCerts.length > 0
          ? `${expiringCerts.length} 份证书将在 90 天内到期，请提前安排续证`
          : `关联 ${certsRes.items.length} 份认证证书均处于有效期内`,
    jumpTab: 'plm',
    jumpSubTab: 'quality',
  };

  const checks: PlmTrReadinessCheckItem[] = [
    ...(bomCheck ? [bomCheck] : []),
    ecnCheck,
    ...(needsMaterial ? [] : [cadCheck]),
    defectCheck,
    ...(needsMaterial ? [] : [certCheck]),
  ];
  const passedCount = checks.filter((c) => c.status === 'pass').length;
  const overallStatus: PlmTrReadinessStatus = checks.some((c) => c.status === 'fail')
    ? 'fail'
    : checks.some((c) => c.status === 'warn')
      ? 'warn'
      : 'pass';

  return {
    projectId,
    material,
    overallStatus,
    passedCount,
    totalCount: checks.length,
    asOf: new Date(nowMs).toISOString(),
    checks,
  };
}


// ==================== P2-G: Sync Freshness & Health ====================

function computeAgeMinutes(iso: string | null, nowMs: number): number | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.round((nowMs - ts) / 60000));
}

export async function getSyncHealth(
  db: Database,
  nowMs = Date.now(),
): Promise<PlmSyncHealthResponse> {
  let meegleCount = 0;
  let meegleLiveCount = 0;
  let meegleLastSyncedAt: string | null = null;

  let sapPartsCount = 0;
  let sapLivePartsCount = 0;
  let sapPartsLastSyncedAt: string | null = null;

  let sapBomHeadersCount = 0;
  let sapBomsLastSyncedAt: string | null = null;

  let vaultFilesCount = 0;
  let vaultLastUploadedAt: string | null = null;

  if (isPostgresDb(db)) {
    const scope = projectScope(db);
    const [projStat, partStat, bomStat, vaultStat] = await Promise.all([
      runPgSelect<{ total: number; live: number; last_sync: string | null }>(
        db,
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE data_source = 'live')::int AS live,
                MAX(synced_at) AS last_sync
         FROM rd_projects WHERE deleted_at IS NULL ${scope ? 'AND work_item_id = ANY($1::text[])' : ''}`,
        scope ? [[...(await scope.visible()).codes]] : [],
      ),
      runPgSelect<{ total: number; live: number; last_sync: string | null }>(
        db,
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE data_source = 'sap_live')::int AS live,
                MAX("updatedAt") FILTER (WHERE data_source = 'sap_live') AS last_sync
         FROM rd_plm_parts`,
      ),
      runPgSelect<{ total: number; last_sync: string | null }>(
        db,
        `SELECT COUNT(*)::int AS total, MAX(synced_at) AS last_sync FROM rd_plm_bom_headers`,
      ),
      runPgSelect<{ total: number; last_upload: string | null }>(
        db,
        `SELECT COUNT(*)::int AS total, MAX(uploaded_at) AS last_upload FROM rd_plm_files`,
      ),
    ]);

    meegleCount = Number(projStat[0]?.total ?? 0);
    meegleLiveCount = Number(projStat[0]?.live ?? 0);
    meegleLastSyncedAt = projStat[0]?.last_sync ? toIso(projStat[0].last_sync) : null;

    sapPartsCount = Number(partStat[0]?.total ?? 0);
    sapLivePartsCount = Number(partStat[0]?.live ?? 0);
    sapPartsLastSyncedAt = partStat[0]?.last_sync ? toIso(partStat[0].last_sync) : null;

    sapBomHeadersCount = Number(bomStat[0]?.total ?? 0);
    sapBomsLastSyncedAt = bomStat[0]?.last_sync ? toIso(bomStat[0].last_sync) : null;

    vaultFilesCount = Number(vaultStat[0]?.total ?? 0);
    vaultLastUploadedAt = vaultStat[0]?.last_upload ? toIso(vaultStat[0].last_upload) : null;
  } else {
    const [projRows, partRows, bomRows, vaultRows] = await Promise.all([
      db.getCollection('rd_projects')?.model.findAll() ?? Promise.resolve([]),
      db.getCollection('rd_plm_parts')?.model.findAll() ?? Promise.resolve([]),
      db.getCollection('rd_plm_bom_headers')?.model.findAll() ?? Promise.resolve([]),
      db.getCollection('rd_plm_files')?.model.findAll() ?? Promise.resolve([]),
    ]);

    const projs = projRows.map(toPlain);
    meegleCount = projs.length;
    meegleLiveCount = projs.filter((p) => p.data_source === 'live').length;
    const latestProjSync = projs
      .map((p) => (p.synced_at ? Date.parse(toIso(p.synced_at)) : 0))
      .reduce((m, v) => Math.max(m, v), 0);
    meegleLastSyncedAt = latestProjSync > 0 ? new Date(latestProjSync).toISOString() : null;

    const parts = partRows.map(toPlain);
    sapPartsCount = parts.length;
    const sapLiveParts = parts.filter((p) => p.data_source === 'sap_live');
    sapLivePartsCount = sapLiveParts.length;
    const latestPartSync = sapLiveParts
      .map((p) => Date.parse(toIso(p.updatedAt ?? p.updated_at)))
      .reduce((m, v) => Math.max(m, v), 0);
    sapPartsLastSyncedAt = latestPartSync > 0 ? new Date(latestPartSync).toISOString() : null;

    const headers = bomRows.map(toPlain);
    sapBomHeadersCount = headers.length;
    const latestBomSync = headers
      .map((h) => (h.synced_at ? Date.parse(toIso(h.synced_at)) : 0))
      .reduce((m, v) => Math.max(m, v), 0);
    sapBomsLastSyncedAt = latestBomSync > 0 ? new Date(latestBomSync).toISOString() : null;

    const vFiles = vaultRows.map(toPlain);
    vaultFilesCount = vFiles.length;
    const latestUpload = vFiles
      .map((f) => (f.uploaded_at ? Date.parse(toIso(f.uploaded_at)) : 0))
      .reduce((m, v) => Math.max(m, v), 0);
    vaultLastUploadedAt = latestUpload > 0 ? new Date(latestUpload).toISOString() : null;
  }

  let planningStatus: PlmSyncSourceHealth['status'] = 'seed_only';
  let planningLastAt: string | null = null;
  let planningDetail = '内置规划快照回退';
  try {
    const bundle = await getPlanningBundle({});
    planningLastAt = bundle.cachedAt ?? null;
    planningStatus =
      bundle.sourceStatus === 'live' || bundle.sourceStatus === 'cached' ? 'fresh' : 'seed_only';
    planningDetail =
      planningStatus === 'fresh'
        ? `规划中心 MCP ${bundle.sourceStatus === 'cached' ? '10m 缓存命中' : '实时直连'}`
        : '规划中心未配置 Token，使用内置快照';
  } catch {
    planningStatus = 'attention';
    planningDetail = '规划中心连接异常';
  }

  const meegleAge = computeAgeMinutes(meegleLastSyncedAt, nowMs);
  const sapPartsAge = computeAgeMinutes(sapPartsLastSyncedAt, nowMs);
  const sapBomsAge = computeAgeMinutes(sapBomsLastSyncedAt, nowMs);
  const planningAge = computeAgeMinutes(planningLastAt, nowMs);
  const vaultAge = computeAgeMinutes(vaultLastUploadedAt, nowMs);

  const sources: PlmSyncSourceHealth[] = [
    {
      key: 'meegle',
      label: '飞书项目 Meegle',
      status:
        meegleLiveCount === 0
          ? 'seed_only'
          : meegleAge !== null && meegleAge > 60
            ? 'stale'
            : 'fresh',
      recordCount: meegleCount,
      lastSyncedAt: meegleLastSyncedAt,
      ageMinutes: meegleAge,
      detail:
        meegleLiveCount > 0
          ? `${meegleLiveCount}/${meegleCount} 项目实时同步（15m 轮询）`
          : `${meegleCount} 项目（种子基线）`,
    },
    {
      key: 'sap_parts',
      label: 'SAP S/4HANA 物料主数据',
      status:
        sapLivePartsCount === 0
          ? 'seed_only'
          : sapPartsAge !== null && sapPartsAge > 240
            ? 'stale'
            : 'fresh',
      recordCount: sapPartsCount,
      lastSyncedAt: sapPartsLastSyncedAt,
      ageMinutes: sapPartsAge,
      detail:
        sapLivePartsCount > 0
          ? `${sapLivePartsCount.toLocaleString()} SAP 实时物料（总计 ${sapPartsCount.toLocaleString()}）`
          : `${sapPartsCount} 项 PLM 样机物料`,
    },
    {
      key: 'sap_boms',
      label: 'SAP S/4HANA 多级 BOM',
      status:
        sapBomHeadersCount === 0
          ? 'seed_only'
          : sapBomsAge !== null && sapBomsAge > 240
            ? 'stale'
            : 'fresh',
      recordCount: sapBomHeadersCount,
      lastSyncedAt: sapBomsLastSyncedAt,
      ageMinutes: sapBomsAge,
      detail:
        sapBomHeadersCount > 0
          ? `${sapBomHeadersCount.toLocaleString()} 套多工厂生产/工程 BOM`
          : '仅预置样机 EBOM',
    },
    {
      key: 'planning',
      label: '规划工作台 MCP',
      status: planningStatus,
      recordCount: 5,
      lastSyncedAt: planningLastAt,
      ageMinutes: planningAge,
      detail: planningDetail,
    },
    {
      key: 'vault',
      label: 'PLM 受控电子仓',
      status: vaultFilesCount > 0 ? 'fresh' : 'seed_only',
      recordCount: vaultFilesCount,
      lastSyncedAt: vaultLastUploadedAt,
      ageMinutes: vaultAge,
      detail: `${vaultFilesCount} 份受控电子图档（SHA-256 校验）`,
    },
  ];

  return {
    asOf: new Date(nowMs).toISOString(),
    collectionCount: RD_WORKBENCH_COLLECTIONS.length,
    sources,
  };
}

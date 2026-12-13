import type { Database } from '@nocobase/database';
import type {
  PlmBom,
  PlmBomOverviewResponse,
  PlmBomSummaryCard,
  PlmCadToolCoverage,
  PlmDefaultSapBom,
  PlmHubSummaryCounters,
  PlmOverviewResponse,
  PlmProductTypeFacet,
  PlmSystemBoundaryItem,
} from '../../shared/plm/index';
import { scanZeroPiiStrict } from '../pii-guard';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import { queryTopSapLiveBomHeaders } from './bom-service';
import {
  ALL_CAD_TOOLS,
  formatProductTypeFacets,
  loadAllEcns,
  loadSeedBomsMap,
  mapSapJobRow,
  PlmServiceError,
  toPlain,
} from './common';

// ==================== Real-Scale Hub Counters & Overview ====================

export interface PlmOverviewAggregateStats {
  counters: PlmHubSummaryCounters;
  syncedParts: number;
  totalCadFiles: number;
  checkedOutFiles: number;
  cadCoverage: PlmCadToolCoverage[];
}

export async function computePlmAggregateStats(db: Database): Promise<PlmOverviewAggregateStats> {
  if (isPostgresDb(db)) {
    const [
      partCounts,
      headerCount,
      bomRowCount,
      ecnCounts,
      sapJobCounts,
      cadToolCounts,
      partToolCounts,
    ] = await Promise.all([
      runPgSelect<{
        total: number;
        sap_live: number;
        released: number;
        reused: number;
        synced: number;
      }>(
        db,
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE data_source = 'sap_live')::int AS sap_live,
           COUNT(*) FILTER (WHERE lifecycle = '已发布')::int AS released,
           COUNT(*) FILTER (WHERE COALESCE(reuse_grade, '专用件') <> '专用件')::int AS reused,
           COUNT(*) FILTER (WHERE sap_sync_status = '已同步')::int AS synced
         FROM rd_plm_parts`,
      ),
      runPgSelect<{ total: number }>(db, 'SELECT COUNT(*)::int AS total FROM rd_plm_bom_headers'),
      runPgSelect<{ total: number }>(db, 'SELECT COUNT(*)::int AS total FROM rd_plm_bom_rows'),
      runPgSelect<{ open_ecns: number; awaiting_push: number }>(
        db,
        `SELECT
           COUNT(*) FILTER (WHERE status IN ('草稿', '评审中', '待推 SAP'))::int AS open_ecns,
           COUNT(*) FILTER (WHERE status = '待推 SAP')::int AS awaiting_push
         FROM rd_plm_ecns`,
      ),
      runPgSelect<{ queued_jobs: number }>(
        db,
        `SELECT COUNT(*) FILTER (WHERE status = 'queued')::int AS queued_jobs FROM rd_plm_sap_jobs`,
      ),
      runPgSelect<{ tool: string; file_count: number; checked_out: number }>(
        db,
        `SELECT
           COALESCE(tool, 'SolidWorks') AS tool,
           COUNT(*)::int AS file_count,
           COUNT(*) FILTER (WHERE lock_state = 'checked_out')::int AS checked_out
         FROM rd_plm_cad_files
         GROUP BY 1`,
      ),
      runPgSelect<{ tool: string; part_count: number }>(
        db,
        `SELECT COALESCE(tool, '采购标准件') AS tool, COUNT(*)::int AS part_count
         FROM rd_plm_parts
         GROUP BY 1`,
      ),
    ]);

    const pStat = partCounts[0] ?? { total: 0, sap_live: 0, released: 0, reused: 0, synced: 0 };
    const totalParts = Number(pStat.total ?? 0);
    const sapLiveParts = Number(pStat.sap_live ?? 0);
    const releasedParts = Number(pStat.released ?? 0);
    const reusedParts = Number(pStat.reused ?? 0);
    const syncedParts = Number(pStat.synced ?? 0);
    const totalBomHeaders = Number(headerCount[0]?.total ?? 0);
    const totalBomItems = Number(bomRowCount[0]?.total ?? 0);
    const openEcns = Number(ecnCounts[0]?.open_ecns ?? 0);
    const awaitingEcnPush = Number(ecnCounts[0]?.awaiting_push ?? 0);
    const queuedJobs = Number(sapJobCounts[0]?.queued_jobs ?? 0);
    const cbbReuseRate = totalParts > 0 ? Math.round((reusedParts / totalParts) * 100) : 0;

    const partCountByTool = new Map(partToolCounts.map((r) => [String(r.tool), Number(r.part_count ?? 0)]));
    const cadByTool = new Map(
      cadToolCounts.map((r) => [
        String(r.tool),
        { fileCount: Number(r.file_count ?? 0), checkedOutCount: Number(r.checked_out ?? 0) },
      ]),
    );

    let totalCadFiles = 0;
    let checkedOutFiles = 0;
    for (const c of cadToolCounts) {
      totalCadFiles += Number(c.file_count ?? 0);
      checkedOutFiles += Number(c.checked_out ?? 0);
    }

    const cadCoverage: PlmCadToolCoverage[] = ALL_CAD_TOOLS.map((tool) => ({
      tool,
      partCount: partCountByTool.get(tool) ?? 0,
      fileCount: cadByTool.get(tool)?.fileCount ?? 0,
      checkedOutCount: cadByTool.get(tool)?.checkedOutCount ?? 0,
    }));

    const counters: PlmHubSummaryCounters = {
      totalParts,
      sapLiveParts,
      totalBomHeaders,
      totalBomItems,
      releasedParts,
      cbbReuseRate,
      openEcns,
      pendingSapSync: queuedJobs + awaitingEcnPush,
    };

    const violations = scanZeroPiiStrict(counters);
    if (violations.length > 0) {
      throw new PlmServiceError(
        'PLM_HUB_COUNTERS_PII_VIOLATION',
        500,
        `PLM 零 PII 校验失败: ${violations[0]?.path}`,
      );
    }

    return { counters, syncedParts, totalCadFiles, checkedOutFiles, cadCoverage };
  }

  // Mock / non-PG DB path
  const [partsRaw, cadsRaw, headersCount, bomRowsCount, ecnsRaw, jobsRaw] = await Promise.all([
    db.getCollection('rd_plm_parts')!.model.findAll(),
    db.getCollection('rd_plm_cad_files')!.model.findAll(),
    db.getCollection('rd_plm_bom_headers')?.model.count() ?? Promise.resolve(0),
    db.getCollection('rd_plm_bom_rows')!.model.count(),
    db.getCollection('rd_plm_ecns')!.model.findAll(),
    db.getCollection('rd_plm_sap_jobs')!.model.findAll(),
  ]);

  const parts = partsRaw.map(toPlain);
  const cads = cadsRaw.map(toPlain);
  const ecns = ecnsRaw.map(toPlain);
  const jobs = jobsRaw.map(toPlain);

  const totalParts = parts.length;
  const sapLiveParts = parts.filter((p) => p.data_source === 'sap_live').length;
  const releasedParts = parts.filter((p) => p.lifecycle === '已发布').length;
  const reusedParts = parts.filter((p) => (p.reuse_grade || '专用件') !== '专用件').length;
  const syncedParts = parts.filter((p) => p.sap_sync_status === '已同步').length;
  const cbbReuseRate = totalParts > 0 ? Math.round((reusedParts / totalParts) * 100) : 0;
  const openEcns = ecns.filter(
    (e) => e.status === '草稿' || e.status === '评审中' || e.status === '待推 SAP',
  ).length;
  const awaitingEcnPush = ecns.filter((e) => e.status === '待推 SAP').length;
  const queuedJobs = jobs.filter((j) => j.status === 'queued').length;

  const cadCoverage: PlmCadToolCoverage[] = ALL_CAD_TOOLS.map((tool) => {
    const partCount = parts.filter((p) => p.tool === tool).length;
    const toolCads = cads.filter((c) => c.tool === tool);
    return {
      tool,
      partCount,
      fileCount: toolCads.length,
      checkedOutCount: toolCads.filter((c) => c.lock_state === 'checked_out').length,
    };
  });

  const counters: PlmHubSummaryCounters = {
    totalParts,
    sapLiveParts,
    totalBomHeaders: Number(headersCount),
    totalBomItems: Number(bomRowsCount),
    releasedParts,
    cbbReuseRate,
    openEcns,
    pendingSapSync: queuedJobs + awaitingEcnPush,
  };

  const violations = scanZeroPiiStrict(counters);
  if (violations.length > 0) {
    throw new PlmServiceError(
      'PLM_HUB_COUNTERS_PII_VIOLATION',
      500,
      `PLM 零 PII 校验失败: ${violations[0]?.path}`,
    );
  }

  return {
    counters,
    syncedParts,
    totalCadFiles: cads.length,
    checkedOutFiles: cads.filter((c) => c.lock_state === 'checked_out').length,
    cadCoverage,
  };
}

export function buildSystemBoundariesFromStats(
  stats: PlmOverviewAggregateStats,
  seedBoms: Record<string, PlmBom>,
): PlmSystemBoundaryItem[] {
  const feishuLinkedProjects = new Set(
    Object.values(seedBoms)
      .map((b) => b.feishuProjId)
      .filter(Boolean),
  ).size;
  const mesReleasedBoms =
    Object.values(seedBoms).filter(
      (b) => b.sapStatus.includes('MES') || b.rows.every((r) => r.diff === 'same'),
    ).length + stats.counters.totalBomHeaders;

  return [
    {
      key: 'feishu',
      name: '飞书项目',
      domainLabel: '项目时间',
      responsibilities: [
        'Charter、IPD 六阶段与研发任务计划',
        'DCP / TR 评审与准出交付件条件',
        '仅挂接 PLM 受控对象链接与状态，不复制 CAD/BOM',
      ],
      linkedCount: feishuLinkedProjects,
      linkedMetricLabel: `${feishuLinkedProjects} 个在研 IPD 项目已关联 EBOM`,
      syncHealth: 'healthy',
    },
    {
      key: 'plm',
      name: '研发工作台 PLM',
      domainLabel: '产品版本时间',
      isCore: true,
      responsibilities: [
        '标准件 / CBB 受控库、AVL 优选库与 Where-Used 反查',
        'SolidWorks / UG / Cadence / Altium 检入检出与受控图档',
        '多级 EBOM、红线版本 Diff 与 ECN 跨部门会签发布',
      ],
      linkedCount: stats.counters.totalParts,
      linkedMetricLabel: `${stats.counters.totalParts} 项物料 · ${stats.totalCadFiles} 份受控图档`,
      syncHealth: stats.checkedOutFiles > 0 ? 'attention' : 'healthy',
    },
    {
      key: 'sap',
      name: 'SAP S/4HANA Cloud',
      domainLabel: '经营执行时间',
      responsibilities: [
        '唯一物料编码与成本核算正本',
        '只读同步全量物料主数据与多级生产 BOM 基线',
        '采购、MRP、库存呆滞校验与抛转对账回执',
      ],
      linkedCount: stats.syncedParts,
      linkedMetricLabel: `${stats.syncedParts}/${stats.counters.totalParts} 物料已对账 · ${stats.counters.totalBomHeaders} 套 SAP BOM · ${stats.counters.pendingSapSync} 项待抛转`,
      syncHealth: stats.counters.pendingSapSync > 0 ? 'pending' : 'healthy',
    },
    {
      key: 'mes',
      name: '鼎捷 MES',
      domainLabel: '现场执行时间',
      responsibilities: [
        '按 SAP 受控生产版本执行制造工单',
        '按自然切换或批次号切换 ECN 新版物料',
        '序列号追溯、报工实绩与设计异常回流 ECN',
      ],
      linkedCount: mesReleasedBoms,
      linkedMetricLabel: `${mesReleasedBoms} 套受控生产版本已下发制造`,
      syncHealth: 'healthy',
    },
  ];
}

export async function getPlmHubSummaryCounters(db: Database): Promise<PlmHubSummaryCounters> {
  const stats = await computePlmAggregateStats(db);
  return stats.counters;
}

function summarizeBoms(
  topSapHeaders: Awaited<ReturnType<typeof queryTopSapLiveBomHeaders>>,
  seedBoms: Record<string, PlmBom>,
  ecns: Awaited<ReturnType<typeof loadAllEcns>> = [],
): Pick<PlmBomOverviewResponse, 'bomSummaries' | 'defaultSapBom'> {
  const topFirst = topSapHeaders[0];
  const defaultSapBom: PlmDefaultSapBom | null = topFirst
    ? {
        bomKey: String(topFirst.bom_key),
        material: String(topFirst.material),
        materialName: String(topFirst.material_name || topFirst.material),
        plant: String(topFirst.plant ?? ''),
        productType: topFirst.product_type ? String(topFirst.product_type) : undefined,
      }
    : null;

  let bomSummaries: PlmBomSummaryCard[];
  if (topSapHeaders.length > 0) {
    const hasFERT = topSapHeaders.some(
      (h) => String(h.product_type ?? '').trim().toUpperCase() === 'FERT',
    );
    const featuredHeaders = hasFERT
      ? topSapHeaders.filter((h) => String(h.product_type ?? '').trim().toUpperCase() === 'FERT')
      : topSapHeaders;

    bomSummaries = featuredHeaders.map((h) => {
      const material = String(h.material);
      const bomKey = String(h.bom_key);
      const plant = h.plant ? String(h.plant) : undefined;
      const openEcnCount = ecns.filter(
        (e) =>
          (e.status === '草稿' || e.status === '评审中' || e.status === '待推 SAP') &&
          e.changes.some((c) => c.sap === material),
      ).length;
      return {
        id: bomKey,
        bomKey,
        material,
        plant,
        productType: h.product_type ? String(h.product_type) : undefined,
        dataSource: 'sap_live',
        productName: String(h.material_name || material),
        baseRev: String(h.bom_no || '01'),
        draftRev: String(h.bom_version_status || 'Active'),
        feishuProjId: '',
        sapStatus: `SAP S/4HANA · 工厂 ${plant ?? '-'} · 用途 ${h.bom_usage ?? '-'}`,
        rowCount: Number(h.item_count ?? 0),
        changedCount: 0,
        openEcnCount,
      };
    });
  } else {
    bomSummaries = Object.values(seedBoms).map((bom) => {
      const bomSaps = new Set(bom.rows.map((r) => r.sap));
      const changedCount = bom.rows.filter((r) => r.diff !== 'same').length;
      const openEcnCount = ecns.filter(
        (e) =>
          (e.status === '草稿' || e.status === '评审中' || e.status === '待推 SAP') &&
          e.changes.some((c) => bomSaps.has(c.sap)),
      ).length;
      return {
        id: bom.id,
        dataSource: 'seed',
        productName: bom.productName,
        baseRev: bom.baseRev,
        draftRev: bom.draftRev,
        feishuProjId: bom.feishuProjId,
        sapStatus: bom.sapStatus,
        rowCount: bom.rows.length,
        changedCount,
        openEcnCount,
      };
    });
  }

  return { bomSummaries, defaultSapBom };
}

export async function getPlmBomOverview(db: Database): Promise<PlmBomOverviewResponse> {
  const [headers, total] = await Promise.all([
    queryTopSapLiveBomHeaders(db, 12),
    isPostgresDb(db)
      ? runPgSelect<{ total: number }>(db, `SELECT COUNT(*)::int AS total FROM rd_plm_bom_headers
          WHERE COALESCE(data_source, 'sap_live') = 'sap_live'`).then((rows) => Number(rows[0]?.total ?? 0))
      : db.getCollection('rd_plm_bom_headers')?.model.count() ?? 0,
  ]);
  const seedBoms = headers.length ? {} : await loadSeedBomsMap(db);
  return { ...summarizeBoms(headers, seedBoms), totalBomHeaders: Number(total) };
}

export async function getPlmOverview(db: Database): Promise<PlmOverviewResponse> {
  const [stats, topSapHeaders, seedBoms, ecns, recentJobRows] = await Promise.all([
    computePlmAggregateStats(db),
    queryTopSapLiveBomHeaders(db, 12),
    loadSeedBomsMap(db),
    loadAllEcns(db),
    db.getCollection('rd_plm_sap_jobs')!.model.findAll({
      order: [['requested_at', 'DESC']],
      limit: 10,
    }),
  ]);
  const { bomSummaries, defaultSapBom } = summarizeBoms(topSapHeaders, seedBoms, ecns);

  return {
    asOf: new Date().toISOString(),
    sourceStatus: 'postgres',
    counters: stats.counters,
    bomSummaries,
    boms: bomSummaries,
    defaultSapBom,
    cadCoverage: stats.cadCoverage,
    systemBoundaries: buildSystemBoundariesFromStats(stats, seedBoms),
    recentSapJobs: recentJobRows.map((r) => mapSapJobRow(toPlain(r))),
  };
}

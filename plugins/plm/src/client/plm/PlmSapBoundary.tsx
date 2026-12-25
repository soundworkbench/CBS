import React, { useLayoutEffect, useMemo, useState } from 'react';
import {
  Button,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import { TabList } from '../ui/TabList';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import type {
  PlmBomSummaryCard,
  PlmEcn,
  PlmSapSyncJob,
  PlmSapSyncMode,
  PlmSapSyncStatus,
  PlmSapSyncTargetType,
  PlmSyncHealthResponse,
  PlmSyncSourceHealth,
  PlmSystemBoundaryItem,
} from '../../shared/plm/index.js';
import { deferPanel } from '../deferPanel';

const Wave4ReadinessPanel = deferPanel(() => import('../wave4-readiness/index.js').then((m) => m.Wave4ReadinessPanel));

export type PlmSapSubTab = 'boundary' | 'readiness';

export interface PlmSapBoundaryProps {
  subTab?: PlmSapSubTab;
  onSubTabChange?: (tab: PlmSapSubTab) => void;
  bomSummaries: PlmBomSummaryCard[];
  ecns: PlmEcn[];
  jobs: PlmSapSyncJob[];
  systemBoundaries: PlmSystemBoundaryItem[];
  syncHealth?: PlmSyncHealthResponse | null;
  latestJob: PlmSapSyncJob | null;
  runningSync: boolean;
  onRunSapSync: (
    targetType: PlmSapSyncTargetType,
    targetId: string,
    mode: PlmSapSyncMode,
  ) => Promise<void>;
  onToast?: (msg: string) => void;
}

const SAP_JOB_STATUS_LABELS: Record<PlmSapSyncStatus, string> = {
  synced: '已同步 SAP',
  queued: '已入抛转队列',
  dry_run_ok: '预检通过',
  dry_run_failed: '校验未通过',
  failed: '校验未通过',
};

const getJobId = (job: PlmSapSyncJob) => job.id;

function formatAgeLabel(src: PlmSyncSourceHealth): string {
  if (src.ageMinutes === null || src.ageMinutes === undefined) {
    return src.status === 'fresh' ? '实时' : src.detail || '已就绪';
  }
  if (src.ageMinutes < 1) return '刚刚';
  if (src.ageMinutes < 60) return `${Math.round(src.ageMinutes)}m 前`;
  const hrs = Math.round(src.ageMinutes / 60);
  if (hrs < 48) return `${hrs}h 前`;
  return `${Math.round(hrs / 24)}d 前`;
}

function getFreshnessDotClass(status: PlmSyncSourceHealth['status']): string {
  if (status === 'fresh') return 'plm-health-dot plm-health-dot--fresh';
  if (status === 'stale' || status === 'seed_only') return 'plm-health-dot plm-health-dot--warn';
  return 'plm-health-dot plm-health-dot--alert';
}

function formatTimeShort(iso: string | null): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 16);
}

function renderJobStatusBadge(status: PlmSapSyncStatus) {
  if (status === 'synced') {
    return <StatusPill tone="ok">已同步 SAP</StatusPill>;
  }
  if (status === 'queued') {
    return <StatusPill tone="info">已入抛转队列</StatusPill>;
  }
  if (status === 'dry_run_ok') {
    return <StatusPill tone="ok">预检通过</StatusPill>;
  }
  return <StatusPill tone="danger">校验未通过</StatusPill>;
}

export function PlmSapBoundary({
  subTab,
  onSubTabChange,
  bomSummaries,
  ecns,
  jobs,
  systemBoundaries,
  syncHealth,
  latestJob,
  runningSync,
  onRunSapSync,
  onToast,
}: PlmSapBoundaryProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const [localSubTab, setLocalSubTab] = useState<PlmSapSubTab>('boundary');
  const sapSubTab = subTab ?? localSubTab;
  const setSapSubTab = onSubTabChange ?? setLocalSubTab;
  const targetOptions = useMemo(() => {
    const list: Array<{ value: string; type: PlmSapSyncTargetType; id: string; label: string }> = [];
    for (const b of bomSummaries) {
      const targetId = b.bomKey || b.material || b.id;
      list.push({
        value: `bom:${targetId}`,
        type: 'bom',
        id: targetId,
        label: `EBOM · ${b.productName}${b.material ? ` (${b.material})` : ` (${b.baseRev})`}`,
      });
    }
    for (const e of ecns) {
      list.push({
        value: `ecn:${e.id}`,
        type: 'ecn',
        id: e.id,
        label: `ECN · ${e.id} ${e.title}`,
      });
    }
    return list;
  }, [bomSummaries, ecns]);

  const [selectedKey, setSelectedKey] = useState<string>(() => targetOptions[0]?.value ?? '');

  const currentTarget = useMemo(() => {
    return targetOptions.find((t) => t.value === selectedKey) ?? targetOptions[0] ?? null;
  }, [targetOptions, selectedKey]);

  const activePreviewJob = latestJob ?? jobs[0] ?? null;

  const jobColumns = useMemo<readonly CollectionColumnOption<PlmSapSyncJob>[]>(
    () => [
      {
        key: 'id',
        label: '任务单号',
        primary: true,
        locked: true,
        pinned: 'left',
        width: 152,
        minWidth: 124,
        maxWidth: 200,
        filter: true,
        filterValueGetter: (job) => job.id,
        render: (job) => (
          <span className="plm-code rd-col-nowrap" data-plm-sap-job={job.id}>
            {job.id}
          </span>
        ),
      },
      {
        key: 'targetLabel',
        label: '抛转对象',
        minWidth: 220,
        filter: true,
        filterValueGetter: (job) => `${job.targetLabel} ${job.message}`,
        render: (job) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <strong>{job.targetLabel}</strong>
            <small className="plm-muted">{job.message}</small>
          </div>
        ),
      },
      {
        key: 'mode',
        label: '模式',
        width: 96,
        minWidth: 84,
        maxWidth: 128,
        filter: true,
        filterValueGetter: (job) => (job.mode === 'dry_run' ? '预检' : '正式抛转'),
        render: (job) => (
          <span className="plm-muted rd-col-nowrap">
            {job.mode === 'dry_run' ? '预检' : '正式抛转'}
          </span>
        ),
      },
      {
        key: 'checks',
        label: '合规校验项',
        minWidth: 220,
        filter: true,
        filterValueGetter: (job) =>
          job.checks.map((c) => `${c.passed ? '通过' : '未通过'}:${c.label}`).join(' '),
        render: (job) => (
          <div className="plm-checks-row">
            {job.checks.map((c) => (
              <span
                key={c.code}
                className={`plm-check-pill ${
                  c.passed
                    ? 'plm-check-pill--pass'
                    : c.severity === 'warning'
                      ? 'plm-check-pill--warn'
                      : 'plm-check-pill--fail'
                }`}
                title={c.detail}
              >
                {c.passed ? '✓' : '✕'} {c.label}
              </span>
            ))}
          </div>
        ),
      },
      {
        key: 'status',
        label: '状态',
        width: 120,
        minWidth: 100,
        maxWidth: 152,
        filter: true,
        filterValueGetter: (job) => SAP_JOB_STATUS_LABELS[job.status] ?? job.status,
        render: (job) => renderJobStatusBadge(job.status),
      },
      {
        key: 'sapDocNo',
        label: 'SAP 凭证与时间',
        width: 164,
        minWidth: 140,
        maxWidth: 220,
        filter: true,
        filterValueGetter: (job) =>
          `${job.sapDocNo ?? '待回执'} ${formatTimeShort(job.requestedAt)}`,
        render: (job) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="plm-code rd-col-nowrap">{job.sapDocNo ?? '待回执'}</span>
            <small className="plm-muted rd-col-nowrap">{formatTimeShort(job.requestedAt)}</small>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-plm-panel="sap">
      {/* Sub-tab toggle: SAP Boundary Dry-Run | Wave 4 Readiness Workbench */}
      <div className="plm-bar plm-bar--subhead" style={{ padding: '4px 0' }}>
        <div className="plm-bar-left">
          <TabList className="cs-tabs-pill" aria-label="SAP 边界子视图">
            <button
              type="button"
              role="tab"
              aria-selected={sapSubTab === 'boundary'}
              className="cs-tab-pill"
              data-plm-sap-subtab="boundary"
              data-state={sapSubTab === 'boundary' ? 'active' : 'inactive'}
              onClick={() => setSapSubTab('boundary')}
            >
              抛转预检
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sapSubTab === 'readiness'}
              className="cs-tab-pill"
              data-plm-sap-subtab="readiness"
              data-state={sapSubTab === 'readiness' ? 'active' : 'inactive'}
              onClick={() => setSapSubTab('readiness')}
            >
              写回与退场
            </button>
          </TabList>
        </div>
        <div className="plm-bar-right">
          <span className="plm-muted" style={{ fontSize: 12 }}>
            {sapSubTab === 'readiness'
              ? 'SAP 准写回本地暂存双签预演（零 SAP 实写）· 飞书退场就绪大盘 · 4 大 CAD 实机试点'
              : 'SAP S/4HANA 只读对齐、抛转预检队列与系统边界清单'}
          </span>
        </div>
      </div>

      {sapSubTab === 'readiness' ? (
        <div data-plm-wave4-readiness-mount="true">
          <Wave4ReadinessPanel onToast={onToast} />
        </div>
      ) : (
        <>
          {/* Crisp 1-Row Sync Freshness Strip */}
          <div className="plm-sync-health-strip" data-plm-sync-health="true">
            {syncHealth && syncHealth.sources.length > 0 ? (
              <>
                {syncHealth.sources.map((src) => (
                  <div className="plm-sync-health-item" key={src.key} title={src.detail}>
                    <i className={getFreshnessDotClass(src.status)} />
                    <span className="plm-sync-health-label">{src.label}</span>
                    <strong className="plm-sync-health-val">{formatAgeLabel(src)}</strong>
                    <span className="plm-muted">({src.recordCount.toLocaleString('zh-CN')})</span>
                  </div>
                ))}
                <div className="plm-sync-health-item plm-sync-health-item--end">
                  <i className="plm-health-dot plm-health-dot--fresh" />
                  <span className="plm-sync-health-label">NocoBase 原生表</span>
                  <strong className="plm-sync-health-val">{syncHealth.collectionCount || 73} 张</strong>
                </div>
              </>
            ) : (
              <>
                <div className="plm-sync-health-item">
                  <i className="plm-health-dot plm-health-dot--fresh" />
                  <span className="plm-sync-health-label">飞书项目</span>
                  <strong className="plm-sync-health-val">15m 周期</strong>
                </div>
                <div className="plm-sync-health-item">
                  <i className="plm-health-dot plm-health-dot--fresh" />
                  <span className="plm-sync-health-label">SAP S/4HANA</span>
                  <strong className="plm-sync-health-val">2h 周期</strong>
                </div>
                <div className="plm-sync-health-item">
                  <i className="plm-health-dot plm-health-dot--fresh" />
                  <span className="plm-sync-health-label">规划中心</span>
                  <strong className="plm-sync-health-val">实时</strong>
                </div>
                <div className="plm-sync-health-item plm-sync-health-item--end">
                  <i className="plm-health-dot plm-health-dot--fresh" />
                  <span className="plm-sync-health-label">NocoBase 原生表</span>
                  <strong className="plm-sync-health-val">73 张</strong>
                </div>
              </>
            )}
          </div>

          {/* Section 1: Interactive SAP ERP Dry-Run & Release Queue */}
          <section className="cs-enter min-w-0">
            <div className="plm-sap-section-head">
              <div className="plm-sap-section-title">SAP ERP 预检与抛转队列</div>
              <div className="plm-sap-controls">
                <RdSelect
                  className="cs-select"
                  id="plmSapTargetSelect"
                  aria-label="选择校验或抛转对象"
                  disabled={targetOptions.length === 0}
                  value={currentTarget?.value ?? ''}
                  onValueChange={(nextValue) => setSelectedKey(nextValue)}
                  options={
                    targetOptions.length === 0
                      ? [{ value: '', label: '暂无可校验的 SAP BOM 或 ECN' }]
                      : targetOptions.map((opt) => ({ value: opt.value, label: opt.label }))
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  id="btnPlmSapDryRun"
                  data-plm-sap-action="dry_run"
                  disabled={runningSync || !currentTarget}
                  onClick={() =>
                    currentTarget && onRunSapSync(currentTarget.type, currentTarget.id, 'dry_run')
                  }
                >
                  {runningSync ? '校验中…' : '运行预检'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  id="btnPlmSapQueue"
                  data-plm-sap-action="queue"
                  disabled={runningSync || !currentTarget}
                  onClick={() =>
                    currentTarget && onRunSapSync(currentTarget.type, currentTarget.id, 'queue')
                  }
                >
                  {runningSync ? '提交中…' : '加入抛转队列'}
                </Button>
              </div>
            </div>

            {/* Live Validation Check Strip */}
            {activePreviewJob && (
              <div className="plm-dryrun-banner" data-plm-sap-latest-job={activePreviewJob.id}>
                <div className="plm-dryrun-top">
                  <div className="plm-meta-line">
                    <span>
                      最近校验：<strong>{activePreviewJob.targetLabel}</strong>
                    </span>
                    <span>·</span>
                    <span>{activePreviewJob.message}</span>
                  </div>
                  {renderJobStatusBadge(activePreviewJob.status)}
                </div>
                <div className="plm-checks-row">
                  {activePreviewJob.checks.map((chk) => (
                    <span
                      key={chk.code}
                      className={`plm-check-pill ${
                        chk.passed
                          ? 'plm-check-pill--pass'
                          : chk.severity === 'warning'
                            ? 'plm-check-pill--warn'
                            : 'plm-check-pill--fail'
                      }`}
                      title={chk.detail}
                    >
                      {chk.passed ? '✓' : '✕'} {chk.label}：{chk.detail}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div data-plm-table="sap-queue">
              <CollectionView<PlmSapSyncJob>
                label="SAP 抛转预检队列"
                items={jobs}
                getItemId={getJobId}
                columns={jobColumns}
                searchable={false}
                tableEngine="grid"
                density="compact"
                exportable={{ fileName: 'sap-sync-queue' }}
                emptyTitle="暂无 SAP 校验或抛转记录，可在上方选择实时 SAP BOM 或 ECN 运行预检"
              />
            </div>
          </section>

          {/* Section 2: Compact 4-System Boundary Architecture Grid */}
          <section className="cs-enter min-w-0" data-plm-boundaries="true">
            <div className="plm-sap-section-head">
              <div className="plm-sap-section-title">
                四系统单一数据源边界（飞书项目 · PLM · SAP ERP · 鼎捷 MES）
              </div>
            </div>

            <div className="plm-arch-grid">
              {systemBoundaries.map((sys) => (
                <div
                  key={sys.key}
                  className={`plm-arch-col ${sys.isCore ? 'is-core' : ''}`}
                  data-plm-system={sys.key}
                >
                  <div className="plm-arch-head">
                    <strong>{sys.name}</strong>
                    <span>{sys.domainLabel}</span>
                  </div>
                  <div className="plm-arch-count">
                    <span>{sys.linkedMetricLabel}</span>
                    <strong>{sys.linkedCount}</strong>
                  </div>
                  <ul className="plm-arch-list">
                    {sys.responsibilities.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <div className="plm-cad-strip">
              <div className="plm-cad-card">
                <strong>MCAD 接入：SolidWorks & UG（NX）</strong>
                <p>
                  设计阶段轻量检出锁定，评审冻结时自动提取结构 EBOM 并派生受控 STEP 与工程图 PDF，避免原生大装配体在项目流中失控复制。
                </p>
              </div>
              <div className="plm-cad-card">
                <strong>ECAD 接入：Cadence & Altium Designer</strong>
                <p>
                  优选元器件库（AVL）直接对齐 SAP 料号，一键校验原理图 BOM、Gerber 与替代料合规性，审批通过后统一抛转 SAP。
                </p>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

import { errorText } from '../../api/feedback';
import { TabList } from '../../ui/TabList';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  approvePlmAvlQual,
  fetchPlmCerts,
  fetchPlmQualityIssues,
  fetchPlmRequirements,
  PlmApiError,
  updatePlmRequirement,
} from '../plmApi.js';
import type {
  PlmComplianceCert,
  PlmEcr,
  PlmQualityIssue,
  PlmQualitySeverity,
  PlmQualityStatus,
  PlmRequirementRecord,
  PlmRequirementRecordType,
  PlmRequirementTestResult,
} from '../../../shared/plm/index.js';
import type { PlmDrawerPayload } from '../PlmDetailContent.js';
import {
  CertDetails,
  certMatchesQuery,
  QUALITY_SUBTABS,
  TEST_RESULT_LABELS,
  type PlmQualitySubTab,
} from './qualityShared.js';
import { QualityIssuesTab } from './QualityIssuesTab.js';
import { type AvlGovernancePromptState } from './CertsAvlTab.js';
import { usePlmTabLoader } from '../usePlmTabLoader.js';
import { deferPanel } from '../../deferPanel';

const DfmeaLabPanel = deferPanel(() => import('../../dfmea-lab/index.js').then(m => m.DfmeaLabPanel));
const DocRmaPilotPanel = deferPanel(() => import('../../doc-rma-pilot/index.js').then(m => m.DocRmaPilotPanel));
const QualityBulkImportModal = deferPanel(() => import('../../wave2-ops/index.js').then(m => m.QualityBulkImportModal));
const PlmCertFormDrawer = deferPanel(() => import('./QualityFormDrawers.js').then(m => m.PlmCertFormDrawer));
const PlmQualityCreateDrawer = deferPanel(() => import('./QualityFormDrawers.js').then(m => m.PlmQualityCreateDrawer));
const PlmQualityDetailDrawer = deferPanel(() => import('./QualityFormDrawers.js').then(m => m.PlmQualityDetailDrawer));
const PlmRequirementFormDrawer = deferPanel(() => import('./QualityFormDrawers.js').then(m => m.PlmRequirementFormDrawer));
const RtmTab = deferPanel(() => import('./RtmTab.js').then(m => m.RtmTab));
const CertsAvlTab = deferPanel(() => import('./CertsAvlTab.js').then(m => m.CertsAvlTab));

type QualityDataTab = 'quality' | 'rtm' | 'certs';

function hasQualityData(tab: PlmQualitySubTab): tab is QualityDataTab {
  return tab === 'quality' || tab === 'rtm' || tab === 'certs';
}

export type { PlmQualitySubTab };

export interface PlmQualityComplianceViewProps {
  subTab: PlmQualitySubTab;
  active?: boolean;
  readOnly?: boolean;
  hideSubTabs?: boolean;
  defaultMaterial: string;
  initialRequirementNo?: string;
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  onChangeSubTab: (next: PlmQualitySubTab) => void;
  onOpenDrawer: (payload: PlmDrawerPayload | null) => void;
  onEcrCreatedFromQuality?: (ecr: PlmEcr) => void;
  onJumpToEcr?: (ecrNo: string) => void;
  onToast?: (msg: string) => void;
}

export function PlmQualityComplianceView({
  subTab,
  active = true,
  readOnly = false,
  hideSubTabs = false,
  defaultMaterial,
  initialRequirementNo,
  searchQuery,
  onSearchChange,
  onChangeSubTab,
  onOpenDrawer,
  onEcrCreatedFromQuality,
  onJumpToEcr,
  onToast,
}: PlmQualityComplianceViewProps) {
  const [issues, setIssues] = useState<PlmQualityIssue[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [criticalOpenCount, setCriticalOpenCount] = useState(0);
  const [sevFilter, setSevFilter] = useState<'ALL' | PlmQualitySeverity>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PlmQualityStatus>('ALL');

  const [rtmItems, setRtmItems] = useState<PlmRequirementRecord[]>([]);
  const [rtmStats, setRtmStats] = useState({
    passCount: 0,
    failCount: 0,
    pendingCount: 0,
    passRate: 0,
  });
  const [avlItems, setAvlItems] = useState<PlmRequirementRecord[]>([]);

  const [certs, setCerts] = useState<PlmComplianceCert[]>([]);
  const [certStatusFilter, setCertStatusFilter] = useState<
    'ALL' | 'expiring_soon' | 'expired' | 'valid'
  >('ALL');
  const [certStats, setCertStats] = useState({ expiringSoonCount: 0, expiredCount: 0 });

  const { states, load, invalidate } = usePlmTabLoader<QualityDataTab>();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [avlGovernancePrompt, setAvlGovernancePrompt] = useState<AvlGovernancePromptState | null>(
    null,
  );
  const [avlEcnNo, setAvlEcnNo] = useState('');
  const [avlOverrideReason, setAvlOverrideReason] = useState('');
  const [bulkImportOpen, setBulkImportOpen] = useState(false);

  const subPillRef = useRef<HTMLDivElement | null>(null);
  const [subThumb, setSubThumb] = useState({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const sync = () => {
      const box = subPillRef.current;
      if (!box) return;
      const active = box.querySelector<HTMLElement>('.cs-tab-pill[data-state="active"]');
      if (!active) return;
      setSubThumb({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    sync();
    const raf = requestAnimationFrame(sync);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', sync);
    };
  }, [subTab, criticalOpenCount, certStats.expiringSoonCount, certStats.expiredCount]);

  const loadTab = useCallback((tab: QualityDataTab, refresh = false) => {
    if (tab === 'quality') {
      return load(tab, fetchPlmQualityIssues, (data) => {
        setIssues(data.items ?? []);
        setOpenCount(data.openCount ?? 0);
        setCriticalOpenCount(data.criticalOpenCount ?? 0);
      }, refresh);
    }
    if (tab === 'rtm') {
      return load(tab, () => fetchPlmRequirements({ recordType: 'rtm' }), (data) => {
        setRtmItems(data.items ?? []);
        setRtmStats({
          passCount: data.passCount ?? 0,
          failCount: data.failCount ?? 0,
          pendingCount: data.pendingCount ?? 0,
          passRate: data.passRate ?? 0,
        });
      }, refresh);
    }
    return load(tab, () => Promise.all([
      fetchPlmRequirements({ recordType: 'avl_qual' }),
      fetchPlmCerts(),
    ]), ([avl, certificates]) => {
      setAvlItems(avl.items ?? []);
      setCerts(certificates.items ?? []);
      setCertStats({
        expiringSoonCount: certificates.expiringSoonCount ?? 0,
        expiredCount: certificates.expiredCount ?? 0,
      });
    }, refresh);
  }, [load]);

  useEffect(() => {
    if (active && hasQualityData(subTab)) void loadTab(subTab);
  }, [active, subTab, loadTab]);

  const status = hasQualityData(subTab) ? states[subTab] : undefined;
  const loading = active && hasQualityData(subTab) && (!status || status.status === 'loading');
  useEffect(() => {
    if (active && status?.status === 'error') onToast?.(status.message);
  }, [active, status, onToast]);

  const query = searchQuery.trim().toLowerCase();

  const filteredIssues = useMemo(
    () =>
      issues.filter((it) => {
        if (sevFilter !== 'ALL' && it.severity !== sevFilter) return false;
        if (statusFilter !== 'ALL' && it.status !== statusFilter) return false;
        if (query) {
          const hay =
            `${it.issueNo} ${it.title} ${it.material} ${it.ownerName} ${it.linkedEcrNo ?? ''}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      }),
    [issues, sevFilter, statusFilter, query],
  );

  const filteredRtm = useMemo(() => {
    if (!query) return rtmItems;
    return rtmItems.filter((r) =>
      `${r.reqNo} ${r.title} ${r.material} ${r.specTarget} ${r.designRef} ${r.testCaseRef}`
        .toLowerCase()
        .includes(query),
    );
  }, [rtmItems, query]);

  const filteredCerts = useMemo(
    () =>
      certs.filter((c) => {
        if (certStatusFilter !== 'ALL' && c.status !== certStatusFilter) return false;
        return !query || certMatchesQuery(c, query);
      }),
    [certs, certStatusFilter, query],
  );

  const filteredAvl = useMemo(() => {
    if (!query) return avlItems;
    return avlItems.filter((r) =>
      `${r.reqNo} ${r.material} ${r.title} ${r.supplierName} ${r.mpn}`
        .toLowerCase()
        .includes(query),
    );
  }, [avlItems, query]);

  const openQualityDetail = (issue: PlmQualityIssue) => {
    onOpenDrawer({
      swapKey: `plm-quality:${issue.issueNo}`,
      title: issue.issueNo,
      subtitle: issue.title,
      body: (
        <PlmQualityDetailDrawer
          issue={issue}
          onUpdated={(updated) => {
            setIssues((prev) => prev.map((x) => (x.issueNo === updated.issueNo ? updated : x)));
            void loadTab('quality', true);
          }}
          onConvertedEcr={(updated, ecr) => {
            setIssues((prev) => prev.map((x) => (x.issueNo === updated.issueNo ? updated : x)));
            onEcrCreatedFromQuality?.(ecr);
            openQualityDetail(updated);
          }}
          onJumpToEcr={(ecrNo) => {
            onOpenDrawer(null);
            onJumpToEcr?.(ecrNo);
          }}
          onToast={onToast}
        />
      ),
      footer: null,
    });
  };

  const openNewQualityDrawer = () => {
    onOpenDrawer({
      swapKey: 'plm-quality-create',
      title: '登记 DVT 质量缺陷',
      subtitle: '支持 8D 根因追踪与一键转工程变更 ECR',
      body: (
        <PlmQualityCreateDrawer
          defaultMaterial={defaultMaterial}
          onCreated={(created) => {
            setIssues((prev) => [created, ...prev]);
            void loadTab('quality', true);
            onOpenDrawer(null);
          }}
          onCancel={() => onOpenDrawer(null)}
          onToast={onToast}
        />
      ),
      footer: null,
    });
  };

  const openCertDrawer = (existing?: PlmComplianceCert | null) => {
    if (existing && (existing.sourceSystem || readOnly)) {
      onOpenDrawer({
        swapKey: `plm-report:${existing.id}`,
        title: existing.reportName || existing.certNo || existing.certType,
        subtitle: [existing.certType, existing.reportSubtype, existing.objectCategory].filter(Boolean).join(' · '),
        body: <CertDetails cert={existing} />,
        footer: null,
      });
      return;
    }
    onOpenDrawer({
      swapKey: existing ? `plm-cert:${existing.certNo}` : 'plm-cert-create',
      title: existing ? existing.certNo : '登记合规认证证书',
      subtitle: existing
        ? `${existing.certType} · ${existing.productName}`
        : 'Ex 防爆 / CE / FCC / 计量 / EMC / RoHS',
      body: (
        <PlmCertFormDrawer
          existing={existing}
          defaultMaterial={defaultMaterial}
          onSaved={(saved, isNew) => {
            setCerts((prev) =>
              isNew ? [saved, ...prev] : prev.map((c) => (c.id === saved.id ? saved : c)),
            );
            void loadTab('certs', true);
            onOpenDrawer(null);
          }}
          onCancel={() => onOpenDrawer(null)}
          onToast={onToast}
        />
      ),
      footer: null,
    });
  };

  const openReqDrawer = useCallback((
    recordType: PlmRequirementRecordType,
    existing?: PlmRequirementRecord | null,
  ) => {
    onOpenDrawer({
      swapKey: existing ? `plm-req:${existing.reqNo}` : `plm-req-create:${recordType}`,
      title: existing
        ? existing.reqNo
        : recordType === 'avl_qual'
          ? '登记二供 AVL 认证'
          : '新增需求追踪条目（RTM）',
      subtitle: existing
        ? existing.title
        : recordType === 'avl_qual'
          ? '验证通过后可一键批准入库物料 AVL'
          : '需求规格 → 设计交付 → 测试验证',
      body: (
        <PlmRequirementFormDrawer
          recordType={recordType}
          existing={existing}
          defaultMaterial={defaultMaterial}
          onSaved={() => {
            void loadTab(recordType === 'rtm' ? 'rtm' : 'certs', true);
            onOpenDrawer(null);
          }}
          onCancel={() => onOpenDrawer(null)}
          onToast={onToast}
        />
      ),
      footer: null,
    });
  }, [defaultMaterial, loadTab, onOpenDrawer, onToast]);

  const openedRequirement = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialRequirementNo) {
      openedRequirement.current = undefined;
      return;
    }
    if (!active || subTab !== 'rtm' || openedRequirement.current === initialRequirementNo) return;
    const record = rtmItems.find(({ reqNo }) => reqNo === initialRequirementNo);
    if (!record) return;
    openedRequirement.current = initialRequirementNo;
    openReqDrawer('rtm', record);
  }, [active, initialRequirementNo, subTab, rtmItems, openReqDrawer]);

  const handleQuickRtmResult = async (
    rec: PlmRequirementRecord,
    nextResult: PlmRequirementTestResult,
  ) => {
    setBusyKey(rec.reqNo);
    try {
      await updatePlmRequirement({ reqNo: rec.reqNo, testResult: nextResult });
      await loadTab('rtm', true);
      onToast?.(`${rec.reqNo} 验证状态已更新为「${TEST_RESULT_LABELS[nextResult]}」`);
    } catch (err) {
      onToast?.(errorText(err, '更新状态失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleApproveAvl = async (
    rec: PlmRequirementRecord,
    opts?: { ecnNo?: string; overrideReason?: string },
  ) => {
    setBusyKey(rec.reqNo);
    try {
      const res = await approvePlmAvlQual({
        reqNo: rec.reqNo,
        role: '备',
        ecnNo: opts?.ecnNo?.trim() || undefined,
        overrideReason: opts?.overrideReason?.trim() || undefined,
      });
      setAvlGovernancePrompt(null);
      setAvlEcnNo('');
      setAvlOverrideReason('');
      await loadTab('certs', true);
      onToast?.(`已批准 ${rec.supplierName} 入库 ${res.record.material} 的正式 AVL 列表`);
    } catch (err) {
      if (
        err instanceof PlmApiError &&
        ((err.status === 403 && err.code === 'SOD_VIOLATION') ||
          (err.status === 409 && err.code === 'LIFECYCLE_LOCKED'))
      ) {
        setAvlGovernancePrompt({
          rec,
          code: err.code as 'SOD_VIOLATION' | 'LIFECYCLE_LOCKED',
          message: err.message,
        });
      } else {
        onToast?.(errorText(err, '批准入库 AVL 失败'));
      }
    } finally {
      setBusyKey(null);
    }
  };

  const certAlertTotal = certStats.expiringSoonCount + certStats.expiredCount;

  if (!active) return null;

  return (
    <section className="cs-sheet-panel cs-enter" data-plm-panel="quality">
      {/* Sub-Pill bar (hidden when flattened into parent single-level tabs) */}
      {!hideSubTabs ? (
        <div className="plm-bar plm-bar--subhead">
          <div className="plm-bar-left">
            <TabList className="cs-tabs-pill" ref={subPillRef} data-plm-quality-subtab="true">
              {subThumb.ready && (
                <i
                  className="cs-tab-pill-thumb"
                  aria-hidden="true"
                  style={{
                    transform: `translate3d(${subThumb.left}px, 0, 0) scaleX(${subThumb.width / 100})`,
                  }}
                />
              )}
              {QUALITY_SUBTABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className="cs-tab-pill"
                  role="tab"
                  aria-selected={subTab === t.key}
                  data-plm-subtab={t.key}
                  data-state={subTab === t.key ? 'active' : 'inactive'}
                  onClick={() => onChangeSubTab(t.key)}
                >
                  {t.label}
                  {t.key === 'quality' && criticalOpenCount > 0 && (
                    <span className="plm-facet-cnt plm-facet-cnt--danger">{criticalOpenCount}</span>
                  )}
                  {t.key === 'certs' && certAlertTotal > 0 && (
                    <span className="plm-facet-cnt plm-facet-cnt--warn">{certAlertTotal}</span>
                  )}
                </button>
              ))}
            </TabList>
          </div>
          <div className="plm-bar-right" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {subTab !== 'rma_pilot' && subTab !== 'dfmea_lab' && (
              <>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary"
                  data-plm-quality-bulk-import-btn="true" disabled={readOnly}
                  onClick={() => setBulkImportOpen(true)}
                >
                  批量导入（认证 / AVL）
                </button>
                {onSearchChange && (
                  <input
                    id="plmQualitySearch"
                    type="search"
                    className="plm-inline-search"
                    placeholder="搜索缺陷单号、需求、认证或二供…"
                    aria-label="搜索质量与合规记录"
                    value={searchQuery}
                    onChange={(e) => onSearchChange(e.target.value)}
                  />
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        subTab !== 'rma_pilot' && subTab !== 'dfmea_lab' && (
          <div className="plm-bar plm-bar--subhead">
            <div className="plm-bar-left" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {onSearchChange && (
                <input
                  id="plmQualitySearch"
                  type="search"
                  className="plm-inline-search"
                  placeholder="搜索缺陷单号、需求、认证或二供…"
                  aria-label="搜索质量与合规记录"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                />
              )}
            </div>
            <div className="plm-bar-right" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="cs-btn cs-btn--secondary"
                data-plm-quality-bulk-import-btn="true" disabled={readOnly}
                onClick={() => setBulkImportOpen(true)}
              >
                批量导入（认证 / AVL）
              </button>
            </div>
          </div>
        )
      )}

      {subTab === 'quality' && (
        <QualityIssuesTab
          loading={loading}
          totalCount={issues.length}
          filteredIssues={filteredIssues}
          openCount={openCount}
          criticalOpenCount={criticalOpenCount}
          sevFilter={sevFilter}
          statusFilter={statusFilter}
          onSevFilterChange={setSevFilter}
          onStatusFilterChange={setStatusFilter}
          onOpenNewQuality={openNewQualityDrawer}
          onOpenQualityDetail={openQualityDetail}
        />
      )}

      {subTab === 'rtm' && (
        <RtmTab
          loading={loading}
          totalCount={rtmItems.length}
          filteredRtm={filteredRtm}
          rtmStats={rtmStats}
          busyKey={busyKey}
          onOpenCreateRtm={() => openReqDrawer('rtm', null)}
          onOpenEditRtm={(r) => openReqDrawer('rtm', r)}
          onQuickResultChange={(r, nextResult) => void handleQuickRtmResult(r, nextResult)}
        />
      )}

      {subTab === 'certs' && (
        <CertsAvlTab
          readOnly={readOnly}
          filteredCerts={filteredCerts}
          filteredAvl={filteredAvl}
          certStatusFilter={certStatusFilter}
          certStats={certStats}
          certAlertTotal={certAlertTotal}
          busyKey={busyKey}
          avlGovernancePrompt={avlGovernancePrompt}
          avlEcnNo={avlEcnNo}
          avlOverrideReason={avlOverrideReason}
          onCertStatusFilterChange={setCertStatusFilter}
          onOpenCertDrawer={openCertDrawer}
          onOpenAvlDrawer={(r) => openReqDrawer('avl_qual', r)}
          onAvlEcnNoChange={setAvlEcnNo}
          onAvlOverrideReasonChange={setAvlOverrideReason}
          onApproveAvl={(r, opts) => void handleApproveAvl(r, opts)}
          onCancelAvlPrompt={() => {
            setAvlGovernancePrompt(null);
            setAvlEcnNo('');
            setAvlOverrideReason('');
          }}
        />
      )}

      {subTab === 'rma_pilot' && (
        <div style={{ padding: '12px 16px 20px' }} data-plm-rma-pilot-mount="true">
          <DocRmaPilotPanel initialTab="rma_feedback" onToast={onToast} />
        </div>
      )}

      {subTab === 'dfmea_lab' && (
        <div style={{ padding: '12px 16px 20px' }} data-plm-dfmea-lab-mount="true">
          <DfmeaLabPanel defaultProductSapCode={defaultMaterial} />
        </div>
      )}

      {bulkImportOpen && <QualityBulkImportModal
        open={bulkImportOpen}
        defaultKind={subTab === 'certs' ? 'compliance_certs' : 'avl_suppliers'}
        onClose={() => setBulkImportOpen(false)}
        onImported={() => {
          if (subTab === 'certs') void loadTab('certs', true);
          else invalidate('certs');
          onToast?.('批量导入已完成');
        }}
      />}
    </section>
  );
}

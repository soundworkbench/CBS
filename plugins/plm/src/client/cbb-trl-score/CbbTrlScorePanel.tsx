import { errorText } from '../api/feedback';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BomReuseScoreResult,
  BomReuseSnapshotRecord,
  BomReuseSnapshotSaveInput,
  BomReuseSnapshotSaveResult,
  BomReuseSnapshotsListResponse,
  ProjectTrlBottleneckResult,
  TechDomain,
  TechTrlAssessmentRecord,
  TechTrlCreateInput,
  TechTrlListResponse,
  TechTrlUpdateInput,
  TrlRiskFlag,
} from '../../shared/cbb-trl-score/index';
import { BomReuseScoreView } from './BomReuseScoreView';
import {
  createTechTrlApi,
  fetchBomReuseScoreApi,
  fetchBomReuseSnapshotsApi,
  fetchProjectTrlBottleneckApi,
  fetchTechTrlListApi,
  saveBomReuseSnapshotApi,
  updateTechTrlApi,
  useCbbTrlScoreAuth,
} from './cbbTrlScoreApi';
import {
  CTS_TOKENS,
  bannerStyle,
  panelRootStyle,
  segmentBtnStyle,
  segmentedBarStyle,
} from './cbbTrlScoreStyles';
import { TechTrlModal } from './TechTrlModal';
import { TechTrlView } from './TechTrlView';

export type CbbTrlScoreSegment = 'bom-reuse' | 'tech-trl';

export interface CbbTrlScorePanelProps {
  apiClient?: APIClientLike | null;
  defaultSegment?: CbbTrlScoreSegment;
  embedded?: boolean;
  initialProductSapCode?: string;
  initialProjectCode?: string;
  onScoreBom?: (params: {
    productSapCode: string;
    projectCode?: string;
  }) => Promise<BomReuseScoreResult>;
  onFetchSnapshots?: (params?: {
    productSapCode?: string;
    projectCode?: string;
  }) => Promise<BomReuseSnapshotsListResponse>;
  onSaveSnapshot?: (
    input: BomReuseSnapshotSaveInput,
  ) => Promise<BomReuseSnapshotSaveResult>;
  onFetchTrlList?: (params?: {
    techDomain?: string;
    riskFlag?: string;
    search?: string;
  }) => Promise<TechTrlListResponse>;
  onCreateTrl?: (input: TechTrlCreateInput) => Promise<TechTrlAssessmentRecord>;
  onUpdateTrl?: (input: TechTrlUpdateInput) => Promise<TechTrlAssessmentRecord>;
  onCheckProjectBottleneck?: (projectCode: string) => Promise<ProjectTrlBottleneckResult>;
}

export const CbbTrlScorePanel: React.FC<CbbTrlScorePanelProps> = ({
  apiClient,
  defaultSegment = 'bom-reuse',
  embedded = false,
  initialProductSapCode = '',
  initialProjectCode = '',
  onScoreBom,
  onFetchSnapshots,
  onSaveSnapshot,
  onFetchTrlList,
  onCreateTrl,
  onUpdateTrl,
  onCheckProjectBottleneck,
}) => {
  useCbbTrlScoreAuth(apiClient);

  const [segment, setSegment] = useState<CbbTrlScoreSegment>(defaultSegment);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  // Segment 1: BOM CBB Reuse Score state
  const [productSapCode, setProductSapCode] = useState(initialProductSapCode);
  const [projectCode, setProjectCode] = useState(initialProjectCode);
  const [score, setScore] = useState<BomReuseScoreResult | null>(null);
  const [scoring, setScoring] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshots, setSnapshots] = useState<BomReuseSnapshotRecord[]>([]);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);

  // Segment 2: Core Tech TRL 1-9 state
  const [trlData, setTrlData] = useState<TechTrlListResponse | null>(null);
  const [trlLoading, setTrlLoading] = useState(false);
  const [domainFilter, setDomainFilter] = useState<TechDomain | ''>('');
  const [riskFilter, setRiskFilter] = useState<TrlRiskFlag | ''>('');
  const [searchText, setSearchText] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTrl, setEditingTrl] = useState<TechTrlAssessmentRecord | null>(null);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [bottleneckCode, setBottleneckCode] = useState(initialProjectCode);
  const [bottleneckLoading, setBottleneckLoading] = useState(false);
  const [bottleneckResult, setBottleneckResult] = useState<ProjectTrlBottleneckResult | null>(
    null,
  );

  const loadSnapshots = useCallback(async () => {
    setSnapshotsLoading(true);
    try {
      const fetcher = onFetchSnapshots ?? fetchBomReuseSnapshotsApi;
      const res = await fetcher({});
      setSnapshots(res.items);
    } catch (err: any) {
      setBannerError(errorText(err, '加载 BOM 复用率评审快照失败'));
    } finally {
      setSnapshotsLoading(false);
    }
  }, [onFetchSnapshots]);

  const loadTrlList = useCallback(async () => {
    setTrlLoading(true);
    setBannerError(null);
    try {
      const fetcher = onFetchTrlList ?? fetchTechTrlListApi;
      const res = await fetcher({
        techDomain: domainFilter || undefined,
        riskFlag: riskFilter || undefined,
        search: searchText.trim() || undefined,
      });
      setTrlData(res);
    } catch (err: any) {
      setBannerError(errorText(err, '加载核心技术 TRL 成熟度台账失败'));
    } finally {
      setTrlLoading(false);
    }
  }, [onFetchTrlList, domainFilter, riskFilter, searchText]);

  const handleRunScore = useCallback(async () => {
    const sap = productSapCode.trim();
    if (!sap) return;
    setScoring(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const scorer = onScoreBom ?? fetchBomReuseScoreApi;
      const result = await scorer({
        productSapCode: sap,
        projectCode: projectCode.trim() || undefined,
      });
      setScore(result);
    } catch (err: any) {
      setBannerError(errorText(err, '整机 BOM CBB 复用率打分失败'));
    } finally {
      setScoring(false);
    }
  }, [productSapCode, projectCode, onScoreBom]);

  const handleSaveSnapshot = useCallback(async () => {
    const sap = productSapCode.trim();
    if (!sap) return;
    setSavingSnapshot(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const saver = onSaveSnapshot ?? saveBomReuseSnapshotApi;
      const saved = await saver({
        productSapCode: sap,
        projectCode: projectCode.trim() || undefined,
      });
      setScore(saved.score);
      setSnapshots((prev) => [saved.snapshot, ...prev.filter((i) => i.id !== saved.snapshot.id)]);
      setBannerNotice(
        `已为整机 ${saved.snapshot.productSapCode} 保存 TR2/TR3 通用化评审快照（评级 ${saved.snapshot.reuseGrade}）`,
      );
    } catch (err: any) {
      setBannerError(errorText(err, '保存评审快照失败'));
    } finally {
      setSavingSnapshot(false);
    }
  }, [productSapCode, projectCode, onSaveSnapshot]);

  const handleCheckBottleneck = useCallback(async () => {
    const code = bottleneckCode.trim();
    if (!code) return;
    setBottleneckLoading(true);
    setBannerError(null);
    try {
      const checker = onCheckProjectBottleneck ?? fetchProjectTrlBottleneckApi;
      const res = await checker(code);
      setBottleneckResult(res);
    } catch (err: any) {
      setBannerError(errorText(err, '反查项目核心技术 TRL 短板失败'));
    } finally {
      setBottleneckLoading(false);
    }
  }, [bottleneckCode, onCheckProjectBottleneck]);

  const handleSubmitCreateTrl = useCallback(
    async (input: TechTrlCreateInput) => {
      setModalSubmitting(true);
      setModalError(null);
      try {
        const creator = onCreateTrl ?? createTechTrlApi;
        const created = await creator(input);
        setModalOpen(false);
        setBannerNotice(`已创建核心技术「${created.techCode}」TRL ${created.currentTrl} 评估`);
        await loadTrlList();
      } catch (err: any) {
        setModalError(errorText(err, '创建核心技术 TRL 评估失败'));
      } finally {
        setModalSubmitting(false);
      }
    },
    [onCreateTrl, loadTrlList],
  );

  const handleSubmitUpdateTrl = useCallback(
    async (input: TechTrlUpdateInput) => {
      setModalSubmitting(true);
      setModalError(null);
      try {
        const updater = onUpdateTrl ?? updateTechTrlApi;
        const updated = await updater(input);
        setModalOpen(false);
        setEditingTrl(null);
        setBannerNotice(`已更新核心技术「${updated.techCode}」至 TRL ${updated.currentTrl}`);
        await loadTrlList();
      } catch (err: any) {
        setModalError(errorText(err, '更新核心技术 TRL 评估失败'));
      } finally {
        setModalSubmitting(false);
      }
    },
    [onUpdateTrl, loadTrlList],
  );

  useEffect(() => {
    if (segment === 'bom-reuse') {
      void loadSnapshots();
    } else {
      void loadTrlList();
    }
  }, [segment, loadSnapshots, loadTrlList]);

  useEffect(() => {
    if (initialProductSapCode.trim()) {
      void handleRunScore();
    }
    // Run initial auto-score once when mounted with initialProductSapCode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section
      className="swb-rd-root"
      data-testid="cbb-trl-score-panel"
      style={panelRootStyle}
    >
      {/* Panel Header + 2-Segment Switcher (hidden when embedded under single-level parent tabs) */}
      {!embedded && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, letterSpacing: '-0.01em' }}>
              整机 CBB 复用率打分 &amp; 核心技术 TRL 1–9 成熟度卡点
            </h2>
            <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted, marginTop: '3px' }}>
              规划 × 研发联合评审看板 · Windchill 通用化评分 + Sopheon TRL 1–9 立项准入护栏
            </div>
          </div>

          <TabList aria-label="CBB 与 TRL 视图切换" style={segmentedBarStyle}>
            <button
              type="button"
              title="整机 CBB 复用率打分"
              role="tab"
              aria-selected={segment === 'bom-reuse'}
              data-testid="segment-bom-reuse"
              onClick={() => {
                setBannerError(null);
                setBannerNotice(null);
                setSegment('bom-reuse');
              }}
              style={segmentBtnStyle(segment === 'bom-reuse')}
            >
              复用打分
            </button>
            <button
              type="button"
              title="核心技术 TRL 1–9 卡点表"
              role="tab"
              aria-selected={segment === 'tech-trl'}
              data-testid="segment-tech-trl"
              onClick={() => {
                setBannerError(null);
                setBannerNotice(null);
                setSegment('tech-trl');
              }}
              style={segmentBtnStyle(segment === 'tech-trl')}
            >
              技术评级
            </button>
          </TabList>
        </div>
      )}

      {bannerError ? (
        <div role="alert" data-testid="cbb-trl-error-banner" style={bannerStyle('error')}>
          {bannerError}
        </div>
      ) : null}

      {bannerNotice ? (
        <div role="status" data-testid="cbb-trl-notice-banner" style={bannerStyle('success')}>
          {bannerNotice}
        </div>
      ) : null}

      {segment === 'bom-reuse' ? (
        <BomReuseScoreView
          productSapCode={productSapCode}
          projectCode={projectCode}
          onProductSapCodeChange={setProductSapCode}
          onProjectCodeChange={setProjectCode}
          onRunScore={() => void handleRunScore()}
          onSaveSnapshot={() => void handleSaveSnapshot()}
          scoring={scoring}
          savingSnapshot={savingSnapshot}
          score={score}
          snapshots={snapshots}
          snapshotsLoading={snapshotsLoading}
        />
      ) : (
        <TechTrlView
          trlData={trlData}
          loading={trlLoading}
          domainFilter={domainFilter}
          riskFilter={riskFilter}
          searchText={searchText}
          onDomainFilterChange={setDomainFilter}
          onRiskFilterChange={setRiskFilter}
          onSearchTextChange={setSearchText}
          onOpenCreate={() => {
            setEditingTrl(null);
            setModalError(null);
            setModalOpen(true);
          }}
          onOpenEdit={(rec) => {
            setEditingTrl(rec);
            setModalError(null);
            setModalOpen(true);
          }}
          bottleneckProjectCode={bottleneckCode}
          onBottleneckProjectCodeChange={setBottleneckCode}
          onCheckBottleneck={() => void handleCheckBottleneck()}
          bottleneckLoading={bottleneckLoading}
          bottleneckResult={bottleneckResult}
        />
      )}

      <TechTrlModal
        open={modalOpen}
        editing={editingTrl}
        submitting={modalSubmitting}
        error={modalError}
        onClose={() => {
          setModalOpen(false);
          setEditingTrl(null);
          setModalError(null);
        }}
        onSubmitCreate={handleSubmitCreateTrl}
        onSubmitUpdate={handleSubmitUpdateTrl}
      />
    </section>
  );
};

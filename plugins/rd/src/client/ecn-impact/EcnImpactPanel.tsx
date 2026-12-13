import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useState } from 'react';
import { Layers, PackageCheck, Repeat2 } from 'lucide-react';
import type {
  DispositionStatus,
  EcnDispositionRecord,
  EcnDispositionUpsertInput,
  MassReplaceExecuteResponse,
  MassReplaceJobRecord,
  MassReplacePreviewResponse,
  PartChangeImpactResult,
} from '../../shared/ecn-impact/index';
import {
  DispositionTableSection,
  type DispositionDraftForm,
} from './DispositionTableSection';
import { useEcnImpactApi, type EcnImpactApiClient } from './ecnImpactApi';
import { ImpactScopeSection } from './ImpactScopeSection';
import { MassReplaceSection, type MassReplaceFormState } from './MassReplaceSection';
import { CARD_STYLE, ECN_IMPACT_TOKENS, NEUTRAL_BORDER } from './styles';

export type EcnImpactTabKey = 'impact' | 'dispositions' | 'mass_replace';

export interface EcnImpactPanelProps {
  initialPartSapCode?: string;
  initialEcnNo?: string;
  initialTab?: EcnImpactTabKey;
  apiClient?: EcnImpactApiClient;
}

const DEFAULT_DISPOSITION_FORM: DispositionDraftForm = {
  ecn_no: '',
  affected_part_sap_code: '',
  affected_parent_sap_code: '',
  wip_action: 'use_as_is',
  stock_action: 'use_as_is',
  on_order_action: 'use_as_is',
  field_action: 'none',
  resulting_part_sap_code: '',
  notes: '',
};

function parseParentList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,，;；]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export const EcnImpactPanel: React.FC<EcnImpactPanelProps> = ({
  initialPartSapCode = '',
  initialEcnNo = '',
  initialTab = 'impact',
  apiClient,
}) => {
  const hookApi = useEcnImpactApi();
  const api = apiClient ?? hookApi;

  const [activeTab, setActiveTab] = useState<EcnImpactTabKey>(initialTab);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Segment 1: Impact Analysis
  const [partSapCode, setPartSapCode] = useState(initialPartSapCode);
  const [maxDepth, setMaxDepth] = useState(8);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactResult, setImpactResult] = useState<PartChangeImpactResult | null>(null);

  // Segment 2: 4-Quadrant Inventory Dispositions
  const [filterEcnNo, setFilterEcnNo] = useState(initialEcnNo);
  const [dispositions, setDispositions] = useState<EcnDispositionRecord[]>([]);
  const [dispLoading, setDispLoading] = useState(false);
  const [dispSubmitting, setDispSubmitting] = useState(false);
  const [dispForm, setDispForm] = useState<DispositionDraftForm>({
    ...DEFAULT_DISPOSITION_FORM,
    ecn_no: initialEcnNo,
    affected_part_sap_code: initialPartSapCode,
  });

  // Segment 3: Cross-Product Mass Replace
  const [massForm, setMassForm] = useState<MassReplaceFormState>({
    old_sap_code: initialPartSapCode,
    new_sap_code: '',
    ecn_no: initialEcnNo,
    target_parents_text: '',
    apply_to_draft_eboms: true,
    apply_to_local_substitutes: true,
  });
  const [massPreview, setMassPreview] = useState<MassReplacePreviewResponse | null>(null);
  const [massExec, setMassExec] = useState<MassReplaceExecuteResponse | null>(null);
  const [massJobs, setMassJobs] = useState<MassReplaceJobRecord[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [executeLoading, setExecuteLoading] = useState(false);

  const loadDispositions = useCallback(
    async (ecnOverride?: string) => {
      setDispLoading(true);
      try {
        const res = await api.listDispositions({
          ecn_no: (ecnOverride ?? filterEcnNo).trim() || undefined,
        });
        setDispositions(res.items);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : '加载四象限库存处置失败');
      } finally {
        setDispLoading(false);
      }
    },
    [api, filterEcnNo],
  );

  const loadMassJobs = useCallback(async () => {
    try {
      const res = await api.listMassReplaceJobs({ limit: 50 });
      setMassJobs(res.items);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '加载批量替料作业单失败');
    }
  }, [api]);

  const runImpactAnalyze = useCallback(
    async (overridePart?: string) => {
      const target = (overridePart ?? partSapCode).trim();
      if (!target) return;
      setImpactLoading(true);
      setErrorBanner(null);
      try {
        const res = await api.analyzeImpact({ part_sap_code: target, max_depth: maxDepth });
        setImpactResult(res);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : '改料影响范围穿透分析失败');
      } finally {
        setImpactLoading(false);
      }
    },
    [api, maxDepth, partSapCode],
  );

  useEffect(() => {
    void loadDispositions();
    void loadMassJobs();
    if (initialPartSapCode.trim()) {
      void runImpactAnalyze(initialPartSapCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmitDisposition = async (payload: EcnDispositionUpsertInput) => {
    setDispSubmitting(true);
    setErrorBanner(null);
    try {
      await api.upsertDisposition(payload);
      await loadDispositions();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '保存四象限库存处置失败');
    } finally {
      setDispSubmitting(false);
    }
  };

  const handleTransitionDisposition = async (
    record: EcnDispositionRecord,
    nextStatus: DispositionStatus,
  ) => {
    setErrorBanner(null);
    try {
      await api.upsertDisposition({
        id: record.id,
        ecn_id: record.ecn_id,
        ecn_no: record.ecn_no,
        affected_part_sap_code: record.affected_part_sap_code,
        affected_parent_sap_code: record.affected_parent_sap_code,
        wip_action: record.wip_action,
        stock_action: record.stock_action,
        on_order_action: record.on_order_action,
        field_action: record.field_action,
        resulting_part_sap_code: record.resulting_part_sap_code,
        notes: record.notes,
        status: nextStatus,
        expected_lock_version: record.lock_version,
      });
      await loadDispositions();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '更新库存处置状态失败');
    }
  };

  const handleDeleteDisposition = async (record: EcnDispositionRecord) => {
    setErrorBanner(null);
    try {
      await api.deleteDisposition({ id: record.id, expected_lock_version: record.lock_version });
      await loadDispositions();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '删除库存处置记录失败');
    }
  };

  const handlePreviewMassReplace = async () => {
    setPreviewLoading(true);
    setErrorBanner(null);
    setMassExec(null);
    try {
      const targetParents = parseParentList(massForm.target_parents_text);
      const res = await api.previewMassReplace({
        old_sap_code: massForm.old_sap_code.trim(),
        new_sap_code: massForm.new_sap_code.trim(),
        ecn_no: massForm.ecn_no.trim() || null,
        target_parents: targetParents.length > 0 ? targetParents : undefined,
        apply_to_draft_eboms: massForm.apply_to_draft_eboms,
        apply_to_local_substitutes: massForm.apply_to_local_substitutes,
      });
      setMassPreview(res);
      await loadMassJobs();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '跨整机批量替料预演失败');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleExecuteMassReplace = async () => {
    setExecuteLoading(true);
    setErrorBanner(null);
    try {
      const targetParents = parseParentList(massForm.target_parents_text);
      const res = await api.executeMassReplace({
        old_sap_code: massForm.old_sap_code.trim(),
        new_sap_code: massForm.new_sap_code.trim(),
        ecn_no: massForm.ecn_no.trim() || null,
        target_parents: targetParents.length > 0 ? targetParents : undefined,
        apply_to_draft_eboms: massForm.apply_to_draft_eboms,
        apply_to_local_substitutes: massForm.apply_to_local_substitutes,
      });
      setMassExec(res);
      await loadMassJobs();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '跨整机批量替料执行失败');
    } finally {
      setExecuteLoading(false);
    }
  };

  const tabs: Array<{ key: EcnImpactTabKey; label: string; icon: React.ReactNode }> = [
    { key: 'impact', label: '影响穿透', icon: <Layers size={14} /> },
    { key: 'dispositions', label: '库存处置', icon: <PackageCheck size={14} /> },
    { key: 'mass_replace', label: '批量替料', icon: <Repeat2 size={14} /> },
  ];

  return (
    <div
      className="cry-rd-root"
      data-testid="ecn-impact-panel"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, color: ECN_IMPACT_TOKENS.textPrimary }}
    >
      {/* Header & 3-Segment Navigation */}
      <div
        style={{
          ...CARD_STYLE,
          padding: '12px 16px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: ECN_IMPACT_TOKENS.textPrimary }}>
            工程变更影响穿透 · 四象限库存处置 · 跨整机批量替料
          </div>
          <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 2 }}>
            多级防环 Where-Used 穿透、WIP/Stock/On-Order/Field 全链路处置与防爆隔离受控 Mass Change
          </div>
        </div>

        <TabList
          aria-label="工程变更影响分析分段"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: 3,
            borderRadius: 8,
            border: NEUTRAL_BORDER,
            background: ECN_IMPACT_TOKENS.surfaceMuted,
          }}
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`ecn-impact-tab-${tab.key}`}
                onClick={() => setActiveTab(tab.key)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  height: 30,
                  padding: '0 12px',
                  borderRadius: 6,
                  border: active ? `1px solid ${ECN_IMPACT_TOKENS.brand}` : '1px solid transparent',
                  background: active ? ECN_IMPACT_TOKENS.brand : 'transparent',
                  color: active ? 'var(--cs-on-brand)' : ECN_IMPACT_TOKENS.textPrimary,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.icon}
                {tab.label}
              </button>
            );
          })}
        </TabList>
      </div>

      {errorBanner && (
        <div
          role="alert"
          data-testid="ecn-impact-error-banner"
          style={{
            ...CARD_STYLE,
            padding: '10px 14px',
            borderColor: ECN_IMPACT_TOKENS.dangerRedBorder,
            background: ECN_IMPACT_TOKENS.dangerRedBg,
            color: ECN_IMPACT_TOKENS.dangerRed,
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            style={{
              border: 'none',
              background: 'transparent',
              color: ECN_IMPACT_TOKENS.dangerRed,
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            关闭
          </button>
        </div>
      )}

      {activeTab === 'impact' && (
        <ImpactScopeSection
          partSapCode={partSapCode}
          maxDepth={maxDepth}
          loading={impactLoading}
          result={impactResult}
          onPartSapCodeChange={setPartSapCode}
          onMaxDepthChange={setMaxDepth}
          onRunAnalyze={() => void runImpactAnalyze()}
          onPrefillDisposition={(partSap, parentSap) => {
            setDispForm((prev) => ({
              ...prev,
              id: undefined,
              expected_lock_version: undefined,
              affected_part_sap_code: partSap,
              affected_parent_sap_code: parentSap,
            }));
            setActiveTab('dispositions');
          }}
          onPrefillMassReplace={(partSap, parents) => {
            setMassForm((prev) => ({
              ...prev,
              old_sap_code: partSap,
              target_parents_text: parents.join(', '),
            }));
            setActiveTab('mass_replace');
          }}
        />
      )}

      {activeTab === 'dispositions' && (
        <DispositionTableSection
          items={dispositions}
          loading={dispLoading}
          submitting={dispSubmitting}
          filterEcnNo={filterEcnNo}
          draftForm={dispForm}
          onFilterEcnNoChange={setFilterEcnNo}
          onRefresh={() => void loadDispositions()}
          onDraftFormChange={setDispForm}
          onSubmitDisposition={handleSubmitDisposition}
          onTransitionStatus={handleTransitionDisposition}
          onDeleteDisposition={handleDeleteDisposition}
        />
      )}

      {activeTab === 'mass_replace' && (
        <MassReplaceSection
          form={massForm}
          preview={massPreview}
          lastExecution={massExec}
          jobs={massJobs}
          previewLoading={previewLoading}
          executeLoading={executeLoading}
          onFormChange={setMassForm}
          onRunPreview={handlePreviewMassReplace}
          onRunExecute={handleExecuteMassReplace}
        />
      )}
    </div>
  );
};

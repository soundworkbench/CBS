import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Lock, Plus, RefreshCw } from 'lucide-react';
import type {
  BomSubstituteAddInput,
  BomSubstituteRecord,
  BomSubstitutesListResponse,
  ExGuardLockRecord,
  ExGuardLockUpsertInput,
  SubstituteAuditRecord,
} from '../../shared/bom-substitute/index';
import { BomSubstituteAddModal } from './BomSubstituteAddModal';
import { BomSubstituteBadgeStrip, ExGuardLockBadge } from './BomSubstituteBadges';
import {
  ExGuardLocksTable,
  SubstituteAuditsTable,
  SubstitutesTable,
} from './BomSubstituteTables';
import {
  useBomSubstituteApi,
  type BomSubstituteApiClient,
} from './bomSubstituteApi';
import { ExGuardLockModal } from './ExGuardLockModal';
import {
  BOM_SUB_TOKENS,
  CARD_STYLE,
  INPUT_STYLE,
  MONO_CODE_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
} from './styles';

export type BomSubstituteTabKey = 'substitutes' | 'locks' | 'audits';

export interface BomSubstitutePanelProps {
  initialParentSapCode?: string;
  initialPrimarySapCode?: string;
  initialTab?: BomSubstituteTabKey;
  apiClient?: BomSubstituteApiClient;
}

export const BomSubstitutePanel: React.FC<BomSubstitutePanelProps> = ({
  initialParentSapCode = '',
  initialPrimarySapCode = '',
  initialTab = 'substitutes',
  apiClient,
}) => {
  const hookApi = useBomSubstituteApi();
  const api = apiClient ?? hookApi;

  const [activeTab, setActiveTab] = useState<BomSubstituteTabKey>(initialTab);
  const [parentSapCode, setParentSapCode] = useState(initialParentSapCode);
  const [primarySapCode, setPrimarySapCode] = useState(initialPrimarySapCode);
  const [debouncedParent, setDebouncedParent] = useState(initialParentSapCode);
  const [debouncedPrimary, setDebouncedPrimary] = useState(initialPrimarySapCode);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const [subData, setSubData] = useState<BomSubstitutesListResponse | null>(null);
  const [locks, setLocks] = useState<ExGuardLockRecord[]>([]);
  const [audits, setAudits] = useState<SubstituteAuditRecord[]>([]);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [editingLock, setEditingLock] = useState<ExGuardLockRecord | null>(null);

  // P2-1: Debounce filter inputs by 250ms so typing a 10-char SAP code never fires 30 requests
  useEffect(() => {
    if (parentSapCode === debouncedParent && primarySapCode === debouncedPrimary) return;
    const timer = window.setTimeout(() => {
      setDebouncedParent(parentSapCode);
      setDebouncedPrimary(primarySapCode);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [parentSapCode, primarySapCode, debouncedParent, debouncedPrimary]);

  const loadAll = useCallback(
    async (override?: { parent?: string; primary?: string }) => {
      const reqId = ++requestSeqRef.current;
      setLoading(true);
      setErrorBanner(null);
      const parentQuery = (override?.parent ?? debouncedParent).trim() || undefined;
      const primaryQuery = (override?.primary ?? debouncedPrimary).trim() || undefined;
      try {
        const [subRes, lockRes, auditRes] = await Promise.all([
          api.listSubstitutes({
            parent_sap_code: parentQuery,
            primary_sap_code: primaryQuery,
          }),
          api.listExGuardLocks({
            parent_sap_code: parentQuery,
            part_sap_code: primaryQuery,
          }),
          api.listAudits({
            parent_sap_code: parentQuery,
            primary_sap_code: primaryQuery,
            limit: 100,
          }),
        ]);
        // Discard stale out-of-order responses
        if (reqId !== requestSeqRef.current) return;
        setSubData(subRes);
        setLocks(lockRes.items);
        setAudits(auditRes.items);
      } catch (err) {
        if (reqId !== requestSeqRef.current) return;
        setErrorBanner(err instanceof Error ? err.message : '加载替代料数据失败');
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [api, debouncedParent, debouncedPrimary],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleAddSubstitute = async (input: BomSubstituteAddInput) => {
    await api.addSubstitute(input);
    await loadAll();
  };

  const handleToggleStatus = async (row: BomSubstituteRecord) => {
    setErrorBanner(null);
    const nextStatus = row.status === 'active' ? 'suspended' : 'active';
    try {
      await api.updateSubstitute({
        id: row.id,
        status: nextStatus,
        expected_lock_version: row.lock_version,
      });
      await loadAll();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '更新替代料状态失败');
    }
  };

  const handleRemoveSubstitute = async (row: BomSubstituteRecord) => {
    setErrorBanner(null);
    try {
      await api.removeSubstitute({
        id: row.id,
        expected_lock_version: row.lock_version,
      });
      await loadAll();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : '移除替代料失败');
    }
  };

  const handleUpsertLock = async (input: ExGuardLockUpsertInput) => {
    await api.upsertExGuardLock(input);
    await loadAll();
  };

  const tabBtnStyle = (active: boolean): React.CSSProperties => ({
    height: 34,
    padding: '0 14px',
    border: 'none',
    borderBottom: active ? `2px solid ${BOM_SUB_TOKENS.brand}` : '2px solid transparent',
    background: 'transparent',
    color: active ? BOM_SUB_TOKENS.brand : BOM_SUB_TOKENS.textSecondary,
    fontSize: 13,
    fontWeight: active ? 600 : 500,
    cursor: 'pointer',
  });

  const activeLocksCount = locks.filter((l) => l.status === 'locked').length;
  const blockedAuditCount = audits.filter((a) => a.result === 'blocked').length;

  return (
    <div
      className="cry-rd-root"
      data-testid="bom-substitute-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        color: BOM_SUB_TOKENS.textPrimary,
      }}
    >
      {/* Header & Filter Bar */}
      <div
        style={{
          ...CARD_STYLE,
          padding: '14px 16px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>BOM 局部替代与防爆禁替隔离中心</div>
          <div style={{ fontSize: 12, color: BOM_SUB_TOKENS.textSecondary, marginTop: 2 }}>
            严格区分 BOM 行级局部替代与全库全局替代，对防爆/安规关键件实施强制禁替拦截与硬审计
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <input
            aria-label="筛选整机料号"
            value={parentSapCode}
            onChange={(e) => setParentSapCode(e.target.value)}
            placeholder="整机/父件 SAP 料号"
            style={{ ...INPUT_STYLE, width: 168 }}
          />
          <input
            aria-label="筛选主料号"
            value={primarySapCode}
            onChange={(e) => setPrimarySapCode(e.target.value)}
            placeholder="主料 SAP 料号"
            style={{ ...INPUT_STYLE, width: 152 }}
          />
          <button
            type="button"
            onClick={() => {
              setDebouncedParent(parentSapCode);
              setDebouncedPrimary(primarySapCode);
              void loadAll({ parent: parentSapCode, primary: primarySapCode });
            }}
            disabled={loading}
            style={SECONDARY_BTN_STYLE}
          >
            <RefreshCw size={13} />
            <span>{loading ? '刷新中' : '刷新'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingLock(null);
              setLockModalOpen(true);
            }}
            style={SECONDARY_BTN_STYLE}
          >
            <Lock size={13} />
            <span>配置防爆锁</span>
          </button>
          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            style={PRIMARY_BTN_STYLE}
          >
            <Plus size={14} />
            <span>新增替代料</span>
          </button>
        </div>
      </div>

      {/* Parent Ex-Protection & Row Badge Summary Strip */}
      {subData && (subData.parent_ex_protected || subData.row_summaries.length > 0) ? (
        <div
          style={{
            ...CARD_STYLE,
            padding: '12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {subData.parent_ex_protected ? (
            <div
              data-testid="parent-ex-protected-banner"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                padding: '8px 12px',
                borderRadius: 8,
                background: BOM_SUB_TOKENS.exRedBg,
                border: `1px solid ${BOM_SUB_TOKENS.exRedBorder}`,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <ExGuardLockBadge compact />
                <span style={{ fontWeight: 500, color: BOM_SUB_TOKENS.exRed }}>
                  整机 {subData.parent_sap_code} 已命中防爆合规保护（
                  {subData.parent_ex_signals.join(' / ')}）
                </span>
              </div>
              <span style={{ fontSize: 12, color: 'var(--cs-danger-fg)' }}>
                默认禁止未经已批准 ECR 的 BOM 替代操作
                {subData.isolated_global_count > 0
                  ? `（已自动隔离 ${subData.isolated_global_count} 条全局替代料）`
                  : ''}
              </span>
            </div>
          ) : null}

          {subData.row_summaries.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: BOM_SUB_TOKENS.textSecondary, fontWeight: 500 }}>
                BOM 行替代态总览：
              </span>
              {subData.row_summaries.map((summary) => (
                <div
                  key={summary.primary_sap_code}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '4px 10px',
                    borderRadius: 8,
                    border: NEUTRAL_BORDER,
                    background: BOM_SUB_TOKENS.surfaceMuted,
                  }}
                >
                  <span style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>
                    {summary.primary_sap_code}
                  </span>
                  <BomSubstituteBadgeStrip summary={summary} />
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {errorBanner ? (
        <div
          role="alert"
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            border: `1px solid ${BOM_SUB_TOKENS.exRedBorder}`,
            background: BOM_SUB_TOKENS.exRedBg,
            color: BOM_SUB_TOKENS.exRed,
            fontSize: 13,
          }}
        >
          {errorBanner}
        </div>
      ) : null}

      {/* Main Tabbed Container */}
      <div style={CARD_STYLE}>
        <TabList
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '0 14px',
            borderBottom: NEUTRAL_BORDER,
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'substitutes'}
            onClick={() => setActiveTab('substitutes')}
            style={tabBtnStyle(activeTab === 'substitutes')}
          >
            替代料清单 <span>({subData?.total ?? 0})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'locks'}
            onClick={() => setActiveTab('locks')}
            style={tabBtnStyle(activeTab === 'locks')}
          >
            防爆禁替锁 <span>({activeLocksCount})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'audits'}
            onClick={() => setActiveTab('audits')}
            style={tabBtnStyle(activeTab === 'audits')}
          >
            审计留痕 <span>({audits.length}{blockedAuditCount > 0 ? ` · 拦截 ${blockedAuditCount}` : ''})</span>
          </button>
        </TabList>

        {activeTab === 'substitutes' ? (
          <SubstitutesTable
            subData={subData}
            onToggleStatus={(row) => void handleToggleStatus(row)}
            onRemove={(row) => void handleRemoveSubstitute(row)}
          />
        ) : null}

        {activeTab === 'locks' ? (
          <ExGuardLocksTable
            locks={locks}
            onEditLock={(lock) => {
              setEditingLock(lock);
              setLockModalOpen(true);
            }}
          />
        ) : null}

        {activeTab === 'audits' ? <SubstituteAuditsTable audits={audits} /> : null}
      </div>

      {addModalOpen ? (
        <BomSubstituteAddModal
          open={addModalOpen}
          defaultParentSapCode={parentSapCode.trim()}
          defaultPrimarySapCode={primarySapCode.trim()}
          onClose={() => setAddModalOpen(false)}
          onSubmit={handleAddSubstitute}
        />
      ) : null}

      {lockModalOpen ? (
        <ExGuardLockModal
          open={lockModalOpen}
          editingLock={editingLock}
          defaultParentSapCode={parentSapCode.trim()}
          defaultPartSapCode={primarySapCode.trim()}
          onClose={() => {
            setLockModalOpen(false);
            setEditingLock(null);
          }}
          onSubmit={handleUpsertLock}
        />
      ) : null}
    </div>
  );
};

import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Laptop, ShieldCheck } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import type {
  CadPilotAgentRecord,
  CadPilotDashboardResponse,
  CadPilotRegisterInput,
  CadPilotStatus,
  CadPilotTool,
  FeishuSunsetReadinessReport,
  SapWritebackCreateInput,
  SapWritebackListResponse,
  SapWritebackOperationType,
  SapWritebackStagingRecord,
  SapWritebackStatus,
} from '../../shared/wave4-readiness/index';
import { CadPilotTab } from './CadPilotTab';
import { FeishuSunsetTab } from './FeishuSunsetTab';
import { SapWritebackTab } from './SapWritebackTab';
import {
  useWave4ReadinessApi,
  type Wave4ReadinessApiClient,
} from './wave4ReadinessApi';
import {
  BORDER_SUBTLE,
  BRAND_BLUE,
  BRAND_BLUE_BG,
  SURFACE_BASE,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './wave4ReadinessStyles';

export type Wave4ReadinessTabKey = 'sap-writeback' | 'feishu-sunset' | 'cad-pilot';

export interface Wave4ReadinessPanelProps {
  apiClient?: APIClientLike | null;
  api?: Wave4ReadinessApiClient;
  initialTab?: Wave4ReadinessTabKey;
  onToast?: (message: string) => void;
}

const TABS: Array<{
  key: Wave4ReadinessTabKey;
  label: string;
  Icon: typeof Activity;
}> = [
  { key: 'sap-writeback', label: '写回双签', Icon: ShieldCheck },
  { key: 'feishu-sunset', label: '飞书退场', Icon: Activity },
  { key: 'cad-pilot', label: '实机试点', Icon: Laptop },
];

export function Wave4ReadinessPanel({
  apiClient,
  api: explicitApi,
  initialTab = 'sap-writeback',
  onToast,
}: Wave4ReadinessPanelProps) {
  const hookApi = useWave4ReadinessApi(apiClient);
  const api = explicitApi ?? hookApi;

  const [activeTab, setActiveTab] = useState<Wave4ReadinessTabKey>(initialTab);

  // Segment 1: SAP writeback staging state
  const [sapData, setSapData] = useState<SapWritebackListResponse | null>(null);
  const [sapLoading, setSapLoading] = useState(false);
  const [sapError, setSapError] = useState<string | null>(null);
  const [sapSearchQ, setSapSearchQ] = useState('');
  const [sapStatusFilter, setSapStatusFilter] = useState<SapWritebackStatus | 'ALL'>('ALL');
  const [sapOpFilter, setSapOpFilter] = useState<SapWritebackOperationType | 'ALL'>('ALL');

  // Segment 2: Feishu sunset readiness state
  const [sunsetReport, setSunsetReport] = useState<FeishuSunsetReadinessReport | null>(null);
  const [sunsetLoading, setSunsetLoading] = useState(false);
  const [sunsetError, setSunsetError] = useState<string | null>(null);

  // Segment 3: 4-CAD pilot state
  const [cadDashboard, setCadDashboard] = useState<CadPilotDashboardResponse | null>(null);
  const [cadLoading, setCadLoading] = useState(false);
  const [cadError, setCadError] = useState<string | null>(null);
  const [cadToolFilter, setCadToolFilter] = useState<CadPilotTool | 'ALL'>('ALL');
  const [cadStatusFilter, setCadStatusFilter] = useState<CadPilotStatus | 'ALL'>('ALL');

  const loadSapStaging = useCallback(async () => {
    setSapLoading(true);
    setSapError(null);
    try {
      const res = await api.listSapWriteback({
        q: sapSearchQ.trim() || undefined,
        status: sapStatusFilter,
        operation_type: sapOpFilter,
      });
      setSapData(res);
    } catch (err) {
      setSapError(err instanceof Error ? err.message : '加载 SAP 准写回预演队列失败');
    } finally {
      setSapLoading(false);
    }
  }, [api, sapSearchQ, sapStatusFilter, sapOpFilter]);

  const loadSunsetReadiness = useCallback(async () => {
    setSunsetLoading(true);
    setSunsetError(null);
    try {
      const res = await api.getFeishuSunsetReadiness();
      setSunsetReport(res);
    } catch (err) {
      setSunsetError(err instanceof Error ? err.message : '加载飞书项目退场就绪度失败');
    } finally {
      setSunsetLoading(false);
    }
  }, [api]);

  const loadCadPilots = useCallback(async () => {
    setCadLoading(true);
    setCadError(null);
    try {
      const res = await api.listCadPilots({
        cad_tool: cadToolFilter,
        status: cadStatusFilter,
      });
      setCadDashboard(res);
    } catch (err) {
      setCadError(err instanceof Error ? err.message : '加载 4 大 CAD 实机试点台账失败');
    } finally {
      setCadLoading(false);
    }
  }, [api, cadToolFilter, cadStatusFilter]);

  useEffect(() => {
    if (activeTab === 'sap-writeback') {
      void loadSapStaging();
    }
  }, [activeTab, loadSapStaging]);

  useEffect(() => {
    if (activeTab === 'feishu-sunset') {
      void loadSunsetReadiness();
    }
  }, [activeTab, loadSunsetReadiness]);

  useEffect(() => {
    if (activeTab === 'cad-pilot') {
      void loadCadPilots();
    }
  }, [activeTab, loadCadPilots]);

  const handleCreateSap = async (input: SapWritebackCreateInput) => {
    const created = await api.createSapWriteback(input);
    onToast?.(`已创建预演单 ${created.staging_code}（状态：${created.status}）`);
    await loadSapStaging();
  };

  const handleRevalidateSap = async (rec: SapWritebackStagingRecord) => {
    try {
      const updated = await api.revalidateSapWriteback({
        id: rec.id,
        expected_lock_version: rec.lock_version,
      });
      onToast?.(`预演单 ${updated.staging_code} 重新预检完成`);
      await loadSapStaging();
    } catch (err) {
      setSapError(err instanceof Error ? err.message : '重新预检失败');
    }
  };

  const handleApproveSap = async (rec: SapWritebackStagingRecord) => {
    try {
      const updated = await api.approveSapWriteback({
        id: rec.id,
        expected_lock_version: rec.lock_version,
      });
      onToast?.(`预演单 ${updated.staging_code} 已完成双签放行`);
      await loadSapStaging();
    } catch (err) {
      setSapError(err instanceof Error ? err.message : '双签审批失败');
    }
  };

  const handleDryRunSap = async (rec: SapWritebackStagingRecord) => {
    try {
      const updated = await api.dryRunSapWriteback({
        id: rec.id,
        expected_lock_version: rec.lock_version,
      });
      onToast?.(`预演单 ${updated.staging_code} 只读预演完成（零 SAP 写请求外发）`);
      await loadSapStaging();
    } catch (err) {
      setSapError(err instanceof Error ? err.message : '执行只读预演失败');
    }
  };

  const handleRegisterCad = async (input: CadPilotRegisterInput) => {
    const created = await api.registerCadPilot(input);
    onToast?.(`已登记实机工位 ${created.agent_code}`);
    await loadCadPilots();
  };

  const handleToggleCadVerify = async (
    agent: CadPilotAgentRecord,
    patch: { db_view_verified?: boolean; checkin_smoke_passed?: boolean },
  ) => {
    try {
      const updated = await api.verifyCadPilot({
        id: agent.id,
        expected_lock_version: agent.lock_version,
        ...patch,
      });
      onToast?.(`已更新工位 ${updated.agent_code} 核验状态`);
      await loadCadPilots();
    } catch (err) {
      setCadError(err instanceof Error ? err.message : '更新实机核验状态失败');
    }
  };

  return (
    <div
      className="sw-rd-root"
      data-testid="wave4-readiness-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        color: TEXT_PRIMARY,
      }}
    >
      {/* Header & 3-Segment Navigation */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          paddingBottom: 12,
          borderBottom: `1px solid ${BORDER_SUBTLE}`,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: TEXT_PRIMARY }}>
            Wave 4 上线就绪与受控过渡工作台
          </h2>
          <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 4 }}>
            SAP 现网只读预演双签 · 飞书项目退场实时大盘 · 4 大 CAD/ECAD 实机试点注册
          </div>
        </div>

        <TabList
          aria-label="Wave 4 就绪工作台视图切换"
          style={{
            display: 'inline-flex',
            gap: 6,
            padding: 4,
            borderRadius: 8,
            border: `1px solid ${BORDER_SUBTLE}`,
            background: SURFACE_BASE,
          }}
        >
          {TABS.map(({ key, label, Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`wave4-tab-${key}`}
                onClick={() => setActiveTab(key)}
                style={{
                  height: 32,
                  padding: '0 12px',
                  borderRadius: 6,
                  border: active ? `1px solid var(--cs-border)` : '1px solid transparent',
                  background: active ? BRAND_BLUE_BG : 'transparent',
                  color: active ? BRAND_BLUE : TEXT_SECONDARY,
                  fontSize: 13,
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Icon size={14} /> {label}
              </button>
            );
          })}
        </TabList>
      </div>

      {/* Active Segment */}
      {activeTab === 'sap-writeback' && (
        <SapWritebackTab
          data={sapData}
          loading={sapLoading}
          error={sapError}
          searchQ={sapSearchQ}
          statusFilter={sapStatusFilter}
          opFilter={sapOpFilter}
          onSearchQChange={setSapSearchQ}
          onStatusFilterChange={setSapStatusFilter}
          onOpFilterChange={setSapOpFilter}
          onRefresh={() => void loadSapStaging()}
          onCreate={handleCreateSap}
          onRevalidate={handleRevalidateSap}
          onApprove={handleApproveSap}
          onDryRun={handleDryRunSap}
        />
      )}

      {activeTab === 'feishu-sunset' && (
        <FeishuSunsetTab
          report={sunsetReport}
          loading={sunsetLoading}
          error={sunsetError}
          onRefresh={() => void loadSunsetReadiness()}
        />
      )}

      {activeTab === 'cad-pilot' && (
        <CadPilotTab
          dashboard={cadDashboard}
          loading={cadLoading}
          error={cadError}
          toolFilter={cadToolFilter}
          statusFilter={cadStatusFilter}
          onToolFilterChange={setCadToolFilter}
          onStatusFilterChange={setCadStatusFilter}
          onRefresh={() => void loadCadPilots()}
          onRegister={handleRegisterCad}
          onToggleVerify={handleToggleCadVerify}
        />
      )}
    </div>
  );
}

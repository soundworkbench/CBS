import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  CheckCircle2,
  Laptop,
  Plus,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import {
  CAD_PILOT_STATUS_LABELS,
  CAD_PILOT_STATUSES,
  CAD_PILOT_TOOL_LABELS,
  CAD_PILOT_TOOLS,
  type CadPilotAgentRecord,
  type CadPilotDashboardResponse,
  type CadPilotRegisterInput,
  type CadPilotStatus,
  type CadPilotTool,
} from '../../shared/wave4-readiness/index';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CAD_STATUS_DOT_COLOR,
  CARD_STYLE,
  formatShortDateTime,
  INPUT_STYLE,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './wave4ReadinessStyles';

export interface CadPilotTabProps {
  dashboard: CadPilotDashboardResponse | null;
  loading: boolean;
  error: string | null;
  toolFilter: CadPilotTool | 'ALL';
  statusFilter: CadPilotStatus | 'ALL';
  onToolFilterChange: (v: CadPilotTool | 'ALL') => void;
  onStatusFilterChange: (v: CadPilotStatus | 'ALL') => void;
  onRefresh: () => void;
  onRegister: (input: CadPilotRegisterInput) => Promise<void>;
  onToggleVerify: (
    agent: CadPilotAgentRecord,
    patch: { db_view_verified?: boolean; checkin_smoke_passed?: boolean },
  ) => Promise<void>;
}

const WINDOWS_CHECK_CMD = `$env:SoundWorkbench_RD_API_TOKEN = "<your-token>"
.\\scripts\\cad-pilot-windows-check.ps1 \`
  -ApiBaseUrl "https://<your-rd-workbench-host>" \`
  -CadTool "orcad_cis" \`
  -AgentCode "ORCAD-LAB-01" \`
  -WorkstationAlias "EE-WS-01" \`
  -OdbcDsn "SoundWorkbench_PLM_ECAD_RO"`;

export function CadPilotTab({
  dashboard,
  loading,
  error,
  toolFilter,
  statusFilter,
  onToolFilterChange,
  onStatusFilterChange,
  onRefresh,
  onRegister,
  onToggleVerify,
}: CadPilotTabProps) {
  const [showRegForm, setShowRegForm] = useState(false);
  const [agentCode, setAgentCode] = useState('');
  const [cadTool, setCadTool] = useState<CadPilotTool>('solidworks');
  const [workstationAlias, setWorkstationAlias] = useState('');
  const [osVersion, setOsVersion] = useState('Windows 11 Pro 23H2');
  const [cadVersion, setCadVersion] = useState('');
  const [pluginVersion, setPluginVersion] = useState('1.0.0');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await onRegister({
        agent_code: agentCode.trim(),
        cad_tool: cadTool,
        workstation_alias: workstationAlias.trim(),
        os_version: osVersion.trim(),
        cad_version: cadVersion.trim(),
        plugin_version: pluginVersion.trim(),
        notes: notes.trim(),
      });
      setAgentCode('');
      setWorkstationAlias('');
      setCadVersion('');
      setNotes('');
      setShowRegForm(false);
    } catch (err) {
      setFormError(errorText(err, '登记实机工位失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (
    agent: CadPilotAgentRecord,
    patch: { db_view_verified?: boolean; checkin_smoke_passed?: boolean },
  ) => {
    setBusyId(agent.id);
    try {
      await onToggleVerify(agent, patch);
    } finally {
      setBusyId(null);
    }
  };

  const rows = dashboard?.rows ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* 4-Tool Real-Machine Coverage Board */}
      <div style={CARD_STYLE}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            marginBottom: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>
              4 大 CAD / ECAD 实机试点覆盖率看板
            </div>
            <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 2 }}>
              机械 3D（SolidWorks / UG NX）核验桌面代理检入冒烟；原理图 ECAD（OrCAD CIS / Altium DbLib）核验 `v_plm_ecad_parts` 只读 SQL 视图连通性。
            </div>
          </div>
          <div
            data-testid="cad-pilot-coverage-rate"
            style={{
              padding: '6px 12px',
              borderRadius: 8,
              border: `1px solid ${BORDER_SUBTLE}`,
              background: SURFACE_MUTED,
              fontSize: 13,
              fontWeight: 600,
              color: TEXT_PRIMARY,
            }}
          >
            实机验收覆盖：{dashboard?.coveredToolsCount ?? 0} / {dashboard?.totalToolsCount ?? 4}（
            {dashboard?.coverageRate ?? 0}%）
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          {(dashboard?.toolCoverage ?? []).map((item) => (
            <div
              key={item.cad_tool}
              data-testid={`cad-coverage-${item.cad_tool}`}
              style={{
                padding: 12,
                borderRadius: 8,
                border: `1px solid ${item.covered ? 'var(--cs-border)' : BORDER_SUBTLE}`,
                background: item.covered ? 'var(--cs-success-bg)' : SURFACE_MUTED,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY }}>{item.label}</span>
                {item.covered ? (
                  <CheckCircle2 size={15} color="var(--cs-success-fg)" />
                ) : (
                  <Laptop size={15} color="var(--cs-muted)" />
                )}
              </div>
              <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 6 }}>
                已验收实机：{item.verifiedAgents} 台 · 在线：{item.onlineAgents} 台 · 登记总数：{item.totalAgents} 台
              </div>
              <div style={{ fontSize: 11, color: TEXT_MUTED, marginTop: 4 }}>
                核验模式：{item.integrationMode === 'ecad_sql_view' ? 'v_plm_ecad_parts 只读视图' : '桌面代理检入冒烟'}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Filter & Actions Bar */}
      <div
        style={{
          ...CARD_STYLE,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
          padding: '12px 14px',
        }}
      >
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <RdSelect
            aria-label="按 CAD 工具筛选"
            value={toolFilter}
            onValueChange={(nextValue) => onToolFilterChange(nextValue as CadPilotTool | 'ALL')}
            style={INPUT_STYLE}
            options={[
              { value: 'ALL', label: '全部 CAD/ECAD 工具' },
              ...CAD_PILOT_TOOLS.map((t) => ({ value: t, label: CAD_PILOT_TOOL_LABELS[t] })),
            ]}
          />
          <RdSelect
            aria-label="按实机状态筛选"
            value={statusFilter}
            onValueChange={(nextValue) => onStatusFilterChange(nextValue as CadPilotStatus | 'ALL')}
            style={INPUT_STYLE}
            options={[
              { value: 'ALL', label: '全部状态' },
              ...CAD_PILOT_STATUSES.map((st) => ({ value: st, label: CAD_PILOT_STATUS_LABELS[st] })),
            ]}
          />
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" onClick={onRefresh} style={BTN_SECONDARY_STYLE} disabled={loading}>
            <RefreshCw size={14} /> 刷新台账
          </button>
          <button
            type="button"
            onClick={() => setShowRegForm((v) => !v)}
            style={BTN_PRIMARY_STYLE}
          >
            <Plus size={14} /> 登记试点工位
          </button>
        </div>
      </div>

      {/* Registration Form */}
      {showRegForm && (
        <form onSubmit={handleRegisterSubmit} style={{ ...CARD_STYLE, background: SURFACE_MUTED }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 10 }}>
            登记 Windows 实机试点工位（严禁填写员工邮箱、手机号或本机私密目录）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
              实机代理编码
              <input
                aria-label="实机代理编码"
                placeholder="如 SW-LAB-01"
                value={agentCode}
                onChange={(e) => setAgentCode(e.target.value)}
                required
                style={INPUT_STYLE}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
              CAD / ECAD 工具
              <RdSelect
                aria-label="登记 CAD 工具"
                value={cadTool}
                onValueChange={(nextValue) => setCadTool(nextValue as CadPilotTool)}
                style={INPUT_STYLE}
                options={CAD_PILOT_TOOLS.map((t) => ({ value: t, label: CAD_PILOT_TOOL_LABELS[t] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
              脱敏工位代号
              <input
                aria-label="脱敏工位代号"
                placeholder="如 ME-LAB-WS-01"
                value={workstationAlias}
                onChange={(e) => setWorkstationAlias(e.target.value)}
                required
                style={INPUT_STYLE}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
              操作系统版本
              <input
                aria-label="操作系统版本"
                value={osVersion}
                onChange={(e) => setOsVersion(e.target.value)}
                style={INPUT_STYLE}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
              CAD 版本
              <input
                aria-label="CAD 版本"
                placeholder="如 SolidWorks 2024 SP3"
                value={cadVersion}
                onChange={(e) => setCadVersion(e.target.value)}
                style={INPUT_STYLE}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
              桥接插件版本
              <input
                aria-label="桥接插件版本"
                value={pluginVersion}
                onChange={(e) => setPluginVersion(e.target.value)}
                style={INPUT_STYLE}
              />
            </label>
          </div>
          {formError && <div style={{ marginTop: 8, fontSize: 12, color: 'var(--cs-danger-fg)' }}>{formError}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button type="button" onClick={() => setShowRegForm(false)} style={BTN_SECONDARY_STYLE}>
              取消
            </button>
            <button type="submit" style={BTN_PRIMARY_STYLE} disabled={saving}>
              {saving ? '提交中...' : '保存试点工位'}
            </button>
          </div>
        </form>
      )}

      {error && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            border: '1px solid var(--cs-border)',
            background: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      {/* Pilot Agent Ledger Table */}
      <div style={{ ...CARD_STYLE, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: SURFACE_MUTED, borderBottom: `1px solid ${BORDER_SUBTLE}`, textAlign: 'left' }}>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>代理编码 / 工位代号</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>CAD 工具</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>环境版本</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>状态 / 最近心跳</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>实机核验打勾</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ padding: 24, textAlign: 'center', color: TEXT_MUTED }}>
                  {loading ? '正在加载实机试点台账...' : '暂无已登记的 Windows 实机试点工位。'}
                </td>
              </tr>
            ) : (
              rows.map((agent) => (
                <tr key={agent.id} style={{ borderBottom: `1px solid ${BORDER_SUBTLE}`, background: SURFACE_BASE }}>
                  <td style={{ padding: '10px 12px' }}>
                    <div style={{ fontFamily: 'monospace', fontWeight: 600, color: TEXT_PRIMARY }}>
                      {agent.agent_code}
                    </div>
                    <div style={{ fontSize: 12, color: TEXT_MUTED }}>{agent.workstation_alias}</div>
                  </td>
                  <td style={{ padding: '10px 12px', color: TEXT_PRIMARY }}>
                    {CAD_PILOT_TOOL_LABELS[agent.cad_tool] ?? agent.cad_tool}
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 12, color: TEXT_SECONDARY }}>
                    <div>OS：{agent.os_version || '—'}</div>
                    <div>软件：{agent.cad_version || '—'} · 插件：{agent.plugin_version || '—'}</div>
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 12 }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: TEXT_PRIMARY }}>
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: CAD_STATUS_DOT_COLOR[agent.status],
                        }}
                      />
                      {CAD_PILOT_STATUS_LABELS[agent.status] ?? agent.status}
                    </div>
                    <div style={{ color: TEXT_MUTED, marginTop: 2 }}>
                      心跳：{formatShortDateTime(agent.last_heartbeat_at)} · 自报视图：
                      {agent.reported_db_view_ok ? '通过' : '未报'} / 冒烟：
                      {agent.reported_checkin_smoke_ok ? '通过' : '未报'}
                    </div>
                    <div style={{ color: TEXT_MUTED, marginTop: 2 }}>
                      权威验收：{agent.verified_by_name ?? '待 rd_builder / admin 复核'}
                    </div>
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      {dashboard?.permissions?.canVerifyCadPilot ? (
                        <>
                          <button
                            type="button"
                            disabled={busyId === agent.id}
                            onClick={() =>
                              void handleToggle(agent, { db_view_verified: !agent.db_view_verified })
                            }
                            style={{
                              ...BTN_SECONDARY_STYLE,
                              borderColor: agent.db_view_verified ? 'var(--cs-border)' : BORDER_SUBTLE,
                              background: agent.db_view_verified ? 'var(--cs-success-bg)' : SURFACE_BASE,
                              color: agent.db_view_verified ? 'var(--cs-success-fg)' : TEXT_PRIMARY,
                            }}
                          >
                            {agent.db_view_verified ? '✓' : '○'} SQL 视图连通
                          </button>
                          <button
                            type="button"
                            disabled={busyId === agent.id}
                            onClick={() =>
                              void handleToggle(agent, {
                                checkin_smoke_passed: !agent.checkin_smoke_passed,
                              })
                            }
                            style={{
                              ...BTN_SECONDARY_STYLE,
                              borderColor: agent.checkin_smoke_passed ? 'var(--cs-border)' : BORDER_SUBTLE,
                              background: agent.checkin_smoke_passed ? 'var(--cs-success-bg)' : SURFACE_BASE,
                              color: agent.checkin_smoke_passed ? 'var(--cs-success-fg)' : TEXT_PRIMARY,
                            }}
                          >
                            {agent.checkin_smoke_passed ? '✓' : '○'} 检入冒烟通过
                          </button>
                        </>
                      ) : (
                        <span
                          data-testid={`cad-verify-locked-${agent.id}`}
                          style={{ fontSize: 11, color: TEXT_MUTED }}
                        >
                          权威验收仅限 rd_builder / admin
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Windows One-Click Diagnostic & Heartbeat Guide */}
      <div style={CARD_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 8 }}>
          <Terminal size={15} /> Windows 实机一键体检与心跳上报指引（零硬编码凭据）
        </div>
        <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginBottom: 8 }}>
          在研发工程师 Windows 台式机上运行仓库内只读脚本 <code>scripts/cad-pilot-windows-check.ps1</code>，通过环境变量传入令牌即可自动检测 4 大 CAD 软件与 <code>v_plm_ecad_parts</code> 只读视图并上报心跳：
        </div>
        <pre
          style={{
            margin: 0,
            padding: 12,
            borderRadius: 8,
            border: `1px solid ${BORDER_SUBTLE}`,
            background: SURFACE_MUTED,
            fontSize: 12,
            overflowX: 'auto',
            color: TEXT_PRIMARY,
          }}
        >
          {WINDOWS_CHECK_CMD}
        </pre>
      </div>
    </div>
  );
}

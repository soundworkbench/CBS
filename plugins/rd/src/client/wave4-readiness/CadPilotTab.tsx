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

function displayRoles(text: string) {
  return text.replace(/\brd_builder\b/g, '系统管理员').replace(/\badmin\b/g, '平台管理员')
    .replace(/\bplm_admin\b/g, 'PLM 管理员').replace(/\bdoc_control\b/g, '文控管理员');
}

const statusLabels = { ...CAD_PILOT_STATUS_LABELS, online: '在线' };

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
              CAD / ECAD 试点工位验收进度
            </div>
            <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 2 }}>
              机械设计软件（SolidWorks、UG NX）需验证文件能否检入，原理图设计软件（OrCAD CIS、Altium DbLib）需验证能否读取元器件库。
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
                border: `1px solid ${item.covered ? 'var(--border)' : BORDER_SUBTLE}`,
                background: item.covered ? 'var(--cs-success-bg)' : SURFACE_MUTED,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY }}>{CAD_PILOT_TOOL_LABELS[item.cad_tool] ?? '其他设计软件'}</span>
                {item.covered ? (
                  <CheckCircle2 size={15} color="var(--cs-success-fg)" />
                ) : (
                  <Laptop size={15} color="var(--muted-foreground)" />
                )}
              </div>
              <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 6 }}>
                已验收实机：{item.verifiedAgents} 台 · 在线：{item.onlineAgents} 台 · 登记总数：{item.totalAgents} 台
              </div>
              <div style={{ fontSize: 11, color: TEXT_MUTED, marginTop: 4 }}>
                验收项目：{item.integrationMode === 'ecad_sql_view' ? '只读访问元器件库' : '文件检入测试'}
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
              ...CAD_PILOT_STATUSES.map((st) => ({ value: st, label: statusLabels[st] })),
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
              工位客户端编号
              <input
                aria-label="工位客户端编号"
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
          {formError && <div style={{ marginTop: 8, fontSize: 12, color: 'var(--cs-danger-fg)' }}>{displayRoles(formError)}</div>}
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
            border: '1px solid var(--border)',
            background: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            fontSize: 13,
          }}
        >
          {displayRoles(error)}
        </div>
      )}

      {/* Pilot Agent Ledger Table */}
      <div style={{ ...CARD_STYLE, padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: SURFACE_MUTED, borderBottom: `1px solid ${BORDER_SUBTLE}`, textAlign: 'left' }}>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>客户端编号 / 工位代号</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>CAD 工具</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>环境版本</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>状态 / 最近连接</th>
              <th style={{ padding: '10px 12px', color: TEXT_SECONDARY, fontWeight: 600 }}>工位验收</th>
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
                    {CAD_PILOT_TOOL_LABELS[agent.cad_tool] ?? '其他设计软件'}
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 12, color: TEXT_SECONDARY }}>
                    <div>操作系统：{agent.os_version || '—'}</div>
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
                      {statusLabels[agent.status] ?? '状态未知'}
                    </div>
                    <div style={{ color: TEXT_MUTED, marginTop: 2 }}>
                      最近连接：{formatShortDateTime(agent.last_heartbeat_at)} · 元器件库访问：
                      {agent.reported_db_view_ok ? '通过' : '未上报'} / 文件检入：
                      {agent.reported_checkin_smoke_ok ? '通过' : '未上报'}
                    </div>
                    <div style={{ color: TEXT_MUTED, marginTop: 2 }}>
                      验收人：{agent.verified_by_name ? displayRoles(agent.verified_by_name) : '待系统管理员或平台管理员复核'}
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
                              borderColor: agent.db_view_verified ? 'var(--border)' : BORDER_SUBTLE,
                              background: agent.db_view_verified ? 'var(--cs-success-bg)' : SURFACE_BASE,
                              color: agent.db_view_verified ? 'var(--cs-success-fg)' : TEXT_PRIMARY,
                            }}
                          >
                            {agent.db_view_verified ? '✓' : '○'} 可读取元器件库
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
                              borderColor: agent.checkin_smoke_passed ? 'var(--border)' : BORDER_SUBTLE,
                              background: agent.checkin_smoke_passed ? 'var(--cs-success-bg)' : SURFACE_BASE,
                              color: agent.checkin_smoke_passed ? 'var(--cs-success-fg)' : TEXT_PRIMARY,
                            }}
                          >
                            {agent.checkin_smoke_passed ? '✓' : '○'} 文件检入测试通过
                          </button>
                        </>
                      ) : (
                        <span
                          data-testid={`cad-verify-locked-${agent.id}`}
                          style={{ fontSize: 11, color: TEXT_MUTED }}
                        >
                          仅系统管理员或平台管理员可验收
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
          <Terminal size={15} /> Windows 工位检测指南
        </div>
        <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginBottom: 8 }}>
          在试点工位运行检测脚本，可检查四款设计软件及元器件库的只读访问情况，并上报工位连接状态。请通过环境变量提供访问令牌，切勿写入脚本。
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

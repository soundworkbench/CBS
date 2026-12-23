import { Button, ConfirmDangerDialog, StatusPill, Table, WorkbenchDataCard } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, GitBranch, Plus, Trash2 } from 'lucide-react';
import {
  ROADMAP_DEPENDENCY_TYPES,
  ROADMAP_RISK_LEVELS,
  type RoadmapDelayPropagationAlert,
  type RoadmapDependencyCreateInput,
  type RoadmapDependencyRecord,
  type RoadmapDependencyType,
  type RoadmapRiskLevel,
} from '../../shared/commercial-loop/index';
import {
  CL_TOKENS,
  DEP_TYPE_LABELS,
  inputStyle,
  mutedBoxStyle,
  RISK_LABELS,
  tableStyle,
  tdStyle,
  thStyle,
} from './styles';

export type RoadmapDepSubmitResult =
  | boolean
  | void
  | { ok: boolean; saved?: boolean; refreshed?: boolean };

function isRoadmapDepSaveSucceeded(res: RoadmapDepSubmitResult): boolean {
  if (typeof res === 'boolean') return res;
  if (res && typeof res === 'object') return res.ok || Boolean(res.saved);
  return true;
}

export interface RoadmapDepsSectionProps {
  items: RoadmapDependencyRecord[];
  alerts: RoadmapDelayPropagationAlert[];
  busy: boolean;
  onCreate: (input: RoadmapDependencyCreateInput) => Promise<RoadmapDepSubmitResult>;
  onDelete: (id: number) => Promise<RoadmapDepSubmitResult>;
}

export const RoadmapDepsSection: React.FC<RoadmapDepsSectionProps> = ({
  items,
  alerts,
  busy,
  onCreate,
  onDelete,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [upstreamId, setUpstreamId] = useState(101);
  const [upstreamMs, setUpstreamMs] = useState('TR4 硬件冻结');
  const [downstreamId, setDownstreamId] = useState(202);
  const [downstreamMs, setDownstreamMs] = useState('TR3 整机方案评审');
  const [depType, setDepType] = useState<RoadmapDependencyType>('cbb_ready');
  const [lagDays, setLagDays] = useState(0);
  const [riskLevel, setRiskLevel] = useState<RoadmapRiskLevel>('high');
  const [notes, setNotes] = useState('');
  const [pendingDeleteDep, setPendingDeleteDep] = useState<RoadmapDependencyRecord | null>(null);
  const upstreamIdInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusRef = useRef<HTMLElement | null>(null);
  const deleteInFlightRef = useRef(false);

  useEffect(() => {
    if (!busy && pendingFocusRef.current) {
      const target = pendingFocusRef.current;
      pendingFocusRef.current = null;
      if (target.isConnected && !target.hasAttribute('disabled')) {
        target.focus();
      } else {
        upstreamIdInputRef.current?.focus();
      }
    }
  }, [busy]);

  const alertByDepId = useMemo(
    () => new Map(alerts.map((a) => [a.dependency_id, a])),
    [alerts],
  );

  // Build compact horizontal DAG SVG coordinates for visual redline topology
  const graphLayout = useMemo(() => {
    const projectIds = new Set<number>();
    const nameMap = new Map<number, string>();
    const delayedDownstream = new Set<number>();

    for (const a of alerts) {
      projectIds.add(a.upstream_project_id);
      projectIds.add(a.downstream_project_id);
      nameMap.set(a.upstream_project_id, a.upstream_project_name);
      nameMap.set(a.downstream_project_id, a.downstream_project_name);
      if (a.redline_alert) delayedDownstream.add(a.downstream_project_id);
    }

    const sortedIds = Array.from(projectIds).sort((a, b) => a - b);
    const colWidth = 210;
    const nodes = sortedIds.map((pid, idx) => ({
      id: pid,
      label: nameMap.get(pid) ?? `项目#${pid}`,
      x: 24 + idx * colWidth,
      y: idx % 2 === 0 ? 34 : 94,
      affected: delayedDownstream.has(pid),
    }));
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const width = Math.max(540, nodes.length * colWidth + 60);
    return { nodes, nodeMap, width };
  }, [alerts]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    const activeBefore =
      document.activeElement instanceof HTMLElement && formEl.contains(document.activeElement)
        ? document.activeElement
        : null;
    const restoreFocus = () => {
      const target =
        activeBefore && activeBefore.isConnected && formEl.contains(activeBefore)
          ? activeBefore
          : upstreamIdInputRef.current;
      if (!target) return;
      if (!target.hasAttribute('disabled')) {
        target.focus();
      } else {
        pendingFocusRef.current = target;
      }
    };
    try {
      const res = await onCreate({
        upstream_project_id: upstreamId,
        upstream_milestone: upstreamMs.trim(),
        downstream_project_id: downstreamId,
        downstream_milestone: downstreamMs.trim(),
        dependency_type: depType,
        lag_days: lagDays,
        risk_level: riskLevel,
        notes: notes.trim() || null,
      });
      if (!isRoadmapDepSaveSucceeded(res)) {
        restoreFocus();
        return;
      }
      setFormOpen(false);
      setNotes('');
    } catch {
      restoreFocus();
    }
  };

  const handleConfirmDeleteDep = async () => {
    if (!pendingDeleteDep || busy || deleteInFlightRef.current) return;
    deleteInFlightRef.current = true;
    const targetId = pendingDeleteDep.id;
    try {
      await onDelete(targetId);
    } finally {
      deleteInFlightRef.current = false;
      setPendingDeleteDep(null);
    }
  };

  const redlineAlerts = alerts.filter((a) => a.redline_alert);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <WorkbenchDataCard
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <GitBranch size={16} color={CL_TOKENS.brand} />
            <strong style={{ fontSize: 14 }}>多代路标跨项目依赖红线图</strong>
            {redlineAlerts.length > 0 ? (
              <StatusPill tone="danger">
                <AlertTriangle size={12} /> {redlineAlerts.length} 条延期传导红线告警
              </StatusPill>
            ) : (
              <StatusPill tone="ok">全部依赖按期无红线告警</StatusPill>
            )}
          </div>
        }
        actions={
          <Button
            variant="default"
            size="sm"
            disabled={busy}
            onClick={() => setFormOpen((v) => !v)}
          >
            <Plus size={14} />
            {formOpen ? '收起表单' : '新增跨项目依赖'}
          </Button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

        {formOpen && (
          <form onSubmit={handleSubmit} style={{ ...mutedBoxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                上游项目 ID
                <input ref={upstreamIdInputRef} aria-label="上游项目 ID" type="number" min={1} style={inputStyle} value={upstreamId} onChange={(e) => setUpstreamId(Number(e.target.value))} required />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                上游里程碑
                <input aria-label="上游里程碑" style={inputStyle} value={upstreamMs} onChange={(e) => setUpstreamMs(e.target.value)} required />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                下游项目 ID
                <input aria-label="下游项目 ID" type="number" min={1} style={inputStyle} value={downstreamId} onChange={(e) => setDownstreamId(Number(e.target.value))} required />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                下游里程碑
                <input aria-label="下游里程碑" style={inputStyle} value={downstreamMs} onChange={(e) => setDownstreamMs(e.target.value)} required />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                依赖类型
                <RdSelect aria-label="依赖类型" style={inputStyle} value={depType} onValueChange={(nextValue) => setDepType(nextValue as RoadmapDependencyType)}
                  options={ROADMAP_DEPENDENCY_TYPES.map((t) => ({ value: t, label: DEP_TYPE_LABELS[t] }))}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                滞后天数 (Lag)
                <input aria-label="滞后天数" type="number" style={inputStyle} value={lagDays} onChange={(e) => setLagDays(Number(e.target.value))} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                风险等级
                <RdSelect aria-label="风险等级" style={inputStyle} value={riskLevel} onValueChange={(nextValue) => setRiskLevel(nextValue as RoadmapRiskLevel)}
                  options={ROADMAP_RISK_LEVELS.map((r) => ({ value: r, label: RISK_LABELS[r].label }))}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                依赖备注
                <input aria-label="依赖备注" style={inputStyle} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="如：共用测量阵列 CBB" />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button type="submit" variant="default" size="sm" disabled={busy}>
                保存依赖红线（自动防环检测）
              </Button>
            </div>
          </form>
        )}

        {graphLayout.nodes.length > 0 && (
          <div style={{ ...mutedBoxStyle, overflowX: 'auto' }}>
            <div style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary, marginBottom: 6 }}>
              多代路标依赖拓扑（红线表示上游延期已向下游里程碑传导）
            </div>
            <svg
              role="img"
              aria-label="多代路标跨项目依赖拓扑图"
              width={graphLayout.width}
              height={165}
              style={{ display: 'block' }}
            >
              <defs>
                <marker id="cl-arrow-normal" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
                  <path d="M0,0 L8,3.5 L0,7 Z" fill={CL_TOKENS.neutral} />
                </marker>
                <marker id="cl-arrow-red" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
                  <path d="M0,0 L8,3.5 L0,7 Z" fill={CL_TOKENS.danger} />
                </marker>
              </defs>
              {alerts.map((alert) => {
                const from = graphLayout.nodeMap.get(alert.upstream_project_id);
                const to = graphLayout.nodeMap.get(alert.downstream_project_id);
                if (!from || !to) return null;
                const x1 = from.x + 150;
                const y1 = from.y + 22;
                const x2 = to.x;
                const y2 = to.y + 22;
                const isRed = alert.redline_alert;
                return (
                  <g key={alert.dependency_id}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={isRed ? CL_TOKENS.danger : CL_TOKENS.neutral}
                      strokeWidth={isRed ? 2.4 : 1.5}
                      strokeDasharray={isRed ? '5 3' : undefined}
                      markerEnd={isRed ? 'url(#cl-arrow-red)' : 'url(#cl-arrow-normal)'}
                    />
                    {isRed && (
                      <text
                        x={(x1 + x2) / 2}
                        y={(y1 + y2) / 2 - 6}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="600"
                        fill={CL_TOKENS.danger}
                      >
                        +{alert.propagated_delay_days}d 红线
                      </text>
                    )}
                  </g>
                );
              })}
              {graphLayout.nodes.map((node) => (
                <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
                  <rect
                    width={150}
                    height={44}
                    rx={8}
                    fill={node.affected ? CL_TOKENS.dangerSoft : CL_TOKENS.surface}
                    stroke={node.affected ? CL_TOKENS.danger : CL_TOKENS.border}
                    strokeWidth={node.affected ? 1.8 : 1.2}
                  />
                  <text x={10} y={19} fontSize="11.5" fontWeight="600" fill={CL_TOKENS.textPrimary}>
                    {node.label.slice(0, 14)}
                  </text>
                  <text x={10} y={35} fontSize="10.5" fill={node.affected ? CL_TOKENS.danger : CL_TOKENS.textSecondary}>
                    {node.affected ? '受上游延期传导影响' : `项目 #${node.id}`}
                  </text>
                </g>
              ))}
            </svg>
          </div>
        )}

        <Table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>上游项目 / 里程碑</th>
              <th style={thStyle}>下游项目 / 受影响里程碑</th>
              <th style={thStyle}>依赖类型</th>
              <th style={thStyle}>风险等级</th>
              <th style={thStyle}>延期传导告警</th>
              <th style={thStyle}>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', color: CL_TOKENS.textSecondary, padding: 20 }}>
                  暂无跨项目路标依赖，点击右上角「新增跨项目依赖」建立 CBB/认证/里程碑红线。
                </td>
              </tr>
            ) : (
              items.map((dep) => {
                const alert = alertByDepId.get(dep.id);
                const risk = RISK_LABELS[dep.risk_level];
                const isRed = Boolean(alert?.redline_alert);
                return (
                  <tr
                    key={dep.id}
                    style={isRed ? { background: CL_TOKENS.dangerSoft } : undefined}
                  >
                    <td style={tdStyle}>
                      <div style={{ fontWeight: 600 }}>{alert?.upstream_project_name ?? `项目#${dep.upstream_project_id}`}</div>
                      <div style={{ fontSize: 11.5, color: CL_TOKENS.textSecondary }}>{dep.upstream_milestone}</div>
                    </td>
                    <td style={tdStyle}>
                      <div style={{ fontWeight: 600, color: isRed ? CL_TOKENS.danger : CL_TOKENS.textPrimary }}>
                        {alert?.downstream_project_name ?? `项目#${dep.downstream_project_id}`}
                      </div>
                      <div style={{ fontSize: 11.5, color: isRed ? CL_TOKENS.danger : CL_TOKENS.textSecondary }}>
                        {dep.downstream_milestone}
                      </div>
                    </td>
                    <td style={tdStyle}>
                      <StatusPill tone="neutral">{DEP_TYPE_LABELS[dep.dependency_type]}</StatusPill>
                    </td>
                    <td style={tdStyle}>
                      <StatusPill tone={risk.tone}>{risk.label}</StatusPill>
                    </td>
                    <td style={tdStyle}>
                      {isRed ? (
                        <StatusPill tone="danger">
                          红线延期 +{alert?.propagated_delay_days} 天
                        </StatusPill>
                      ) : (
                        <StatusPill tone="ok">正常按期</StatusPill>
                      )}
                    </td>
                    <td style={tdStyle}>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => setPendingDeleteDep(dep)}
                        aria-label={`移除依赖 ${dep.id}`}
                      >
                        <Trash2 size={12} /> 移除
                      </Button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
        </div>
      </WorkbenchDataCard>

      <ConfirmDangerDialog
        open={Boolean(pendingDeleteDep)}
        onOpenChange={(open) => {
          if (!open && !busy) setPendingDeleteDep(null);
        }}
        loading={busy}
        title={
          pendingDeleteDep
            ? `确认移除跨项目依赖「${alertByDepId.get(pendingDeleteDep.id)?.upstream_project_name ?? `项目#${pendingDeleteDep.upstream_project_id}`} → ${alertByDepId.get(pendingDeleteDep.id)?.downstream_project_name ?? `项目#${pendingDeleteDep.downstream_project_id}`}」？`
            : '确认移除跨项目依赖？'
        }
        impactSummary={
          pendingDeleteDep
            ? `将移除 1 条跨项目路标依赖（${pendingDeleteDep.upstream_milestone} → ${pendingDeleteDep.downstream_milestone}），移除后不再追踪该依赖的延期传导红线。`
            : ''
        }
        impactCount={1}
        confirmLabel="确认移除"
        onConfirm={() => void handleConfirmDeleteDep()}
      />
    </div>
  );
};

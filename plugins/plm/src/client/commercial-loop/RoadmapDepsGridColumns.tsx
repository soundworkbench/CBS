import React, { createContext, useContext } from 'react';
import { Button, StatusPill, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import { Trash2 } from 'lucide-react';
import type {
  RoadmapDelayPropagationAlert,
  RoadmapDependencyRecord,
} from '../../shared/commercial-loop/index';
import { CL_TOKENS, DEP_TYPE_LABELS, RISK_LABELS } from './styles';

export interface RoadmapDepsGridCtx {
  alertByDepId: Map<number, RoadmapDelayPropagationAlert>;
  busy: boolean;
  onRequestDelete: (dep: RoadmapDependencyRecord) => void;
}

export const RoadmapDepsGridContext = createContext<RoadmapDepsGridCtx>({
  alertByDepId: new Map(),
  busy: false,
  onRequestDelete: () => {},
});

function UpstreamCell({ dep }: { dep: RoadmapDependencyRecord }) {
  const { alertByDepId } = useContext(RoadmapDepsGridContext);
  const alert = alertByDepId.get(dep.id);
  return (
    <div>
      <div style={{ fontWeight: 600 }}>{alert?.upstream_project_name ?? `项目#${dep.upstream_project_id}`}</div>
      <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary }}>{dep.upstream_milestone}</div>
    </div>
  );
}

function DownstreamCell({ dep }: { dep: RoadmapDependencyRecord }) {
  const { alertByDepId } = useContext(RoadmapDepsGridContext);
  const alert = alertByDepId.get(dep.id);
  const isRed = Boolean(alert?.redline_alert);
  return (
    <div>
      <div style={{ fontWeight: 600, color: isRed ? CL_TOKENS.danger : CL_TOKENS.textPrimary }}>
        {alert?.downstream_project_name ?? `项目#${dep.downstream_project_id}`}
      </div>
      <div style={{ fontSize: 12, color: isRed ? CL_TOKENS.danger : CL_TOKENS.textSecondary }}>
        {dep.downstream_milestone}
      </div>
    </div>
  );
}

function DelayAlertCell({ dep }: { dep: RoadmapDependencyRecord }) {
  const { alertByDepId } = useContext(RoadmapDepsGridContext);
  const alert = alertByDepId.get(dep.id);
  if (alert?.redline_alert) {
    return <StatusPill tone="danger">红线延期 +{alert.propagated_delay_days} 天</StatusPill>;
  }
  return <StatusPill tone="ok">正常按期</StatusPill>;
}

function DeleteDepCell({ dep }: { dep: RoadmapDependencyRecord }) {
  const { busy, onRequestDelete } = useContext(RoadmapDepsGridContext);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => onRequestDelete(dep)}
      aria-label={`移除依赖 ${dep.id}`}
    >
      <Trash2 size={12} /> 移除
    </Button>
  );
}

export function createRoadmapDepsColumns(
  getAlert: (depId: number) => RoadmapDelayPropagationAlert | undefined,
): readonly CollectionColumnOption<RoadmapDependencyRecord>[] {
  return [
    {
      key: 'upstream',
      label: '上游项目 / 里程碑',
      primary: true,
      minWidth: 200,
      filter: true,
      filterValueGetter: (dep) => {
        const alert = getAlert(dep.id);
        return `${alert?.upstream_project_name ?? `项目#${dep.upstream_project_id}`} ${dep.upstream_milestone}`;
      },
      render: (dep) => <UpstreamCell dep={dep} />,
    },
    {
      key: 'downstream',
      label: '下游项目 / 受影响里程碑',
      minWidth: 200,
      filter: true,
      filterValueGetter: (dep) => {
        const alert = getAlert(dep.id);
        return `${alert?.downstream_project_name ?? `项目#${dep.downstream_project_id}`} ${dep.downstream_milestone}`;
      },
      render: (dep) => <DownstreamCell dep={dep} />,
    },
    {
      key: 'dependency_type',
      label: '依赖类型',
      width: 148,
      minWidth: 128,
      filter: true,
      filterValueGetter: (dep) => DEP_TYPE_LABELS[dep.dependency_type],
      render: (dep) => <StatusPill tone="neutral">{DEP_TYPE_LABELS[dep.dependency_type]}</StatusPill>,
    },
    {
      key: 'risk_level',
      label: '风险等级',
      width: 112,
      minWidth: 96,
      filter: true,
      filterValueGetter: (dep) => RISK_LABELS[dep.risk_level].label,
      render: (dep) => {
        const risk = RISK_LABELS[dep.risk_level];
        return <StatusPill tone={risk.tone}>{risk.label}</StatusPill>;
      },
    },
    {
      key: 'redline_alert',
      label: '延期传导告警',
      width: 148,
      minWidth: 132,
      filter: true,
      filterValueGetter: (dep) => {
        const alert = getAlert(dep.id);
        return alert?.redline_alert ? `红线延期 +${alert.propagated_delay_days} 天` : '正常按期';
      },
      render: (dep) => <DelayAlertCell dep={dep} />,
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      width: 108,
      minWidth: 96,
      render: (dep) => <DeleteDepCell dep={dep} />,
    },
  ];
}

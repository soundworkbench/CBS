import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RelationGraph,
  type RelationGraphEdge,
  type RelationGraphNode,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  WorkbenchError,
  WorkbenchLoading,
  type StatusPillProps,
} from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, ChevronRight, GitBranch } from 'lucide-react';
import { isAuthError } from '../../api';
import {
  describeGovernanceError,
  fetchDecisionOrgchart,
  type DecisionOrgchartResponse,
} from './api';

const ROLE_TONES: Record<string, StatusPillProps['tone']> = {
  决策人: 'info',
  技术: 'neutral',
  采购: 'warn',
  财务: 'ok',
};

export interface BuiltDecisionGraph {
  nodes: RelationGraphNode[];
  edges: RelationGraphEdge[];
  rootCount: number;
  unlinkedCount: number;
}

/**
 * Projects a masked decision chain onto the read-only RelationGraph primitive.
 * Superior -> subordinate edges advance left-to-right by depth; multiple roots share
 * the first column, and unlinked contacts are isolated into their own rightmost column.
 */
export function buildDecisionGraph(chart: DecisionOrgchartResponse): BuiltDecisionGraph {
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  const known = new Set(chart.nodes.map(node => node.code));

  for (const node of chart.nodes) {
    incoming.set(node.code, []);
    outgoing.set(node.code, []);
  }

  const validEdges: RelationGraphEdge[] = [];
  for (const edge of chart.edges) {
    if (!known.has(edge.from) || !known.has(edge.to) || edge.from === edge.to) continue;
    validEdges.push({ source: edge.from, target: edge.to });
    outgoing.get(edge.from)!.push(edge.to);
    incoming.get(edge.to)!.push(edge.from);
  }

  const depth = new Map<string, number>();
  const roots: string[] = [];
  const unlinked: string[] = [];

  for (const node of chart.nodes) {
    const inCount = incoming.get(node.code)!.length;
    const outCount = outgoing.get(node.code)!.length;
    if (inCount === 0 && outCount === 0) {
      unlinked.push(node.code);
    } else if (inCount === 0) {
      roots.push(node.code);
      depth.set(node.code, 0);
    }
  }

  const queue = [...roots];
  for (let i = 0; i < queue.length; i += 1) {
    const current = queue[i];
    const nextDepth = (depth.get(current) ?? 0) + 1;
    for (const child of outgoing.get(current) ?? []) {
      const existing = depth.get(child);
      if (existing === undefined || nextDepth > existing) {
        if (nextDepth <= chart.nodes.length) {
          depth.set(child, nextDepth);
          queue.push(child);
        }
      }
    }
  }

  let maxDepth = 0;
  for (const level of depth.values()) {
    if (level > maxDepth) maxDepth = level;
  }

  const unlinkedSet = new Set(unlinked);
  const unlinkedLevel = roots.length > 0 ? maxDepth + 1 : 0;

  const nodes: RelationGraphNode[] = chart.nodes.map(node => {
    const isUnlinked = unlinkedSet.has(node.code);
    const level = isUnlinked ? unlinkedLevel : (depth.get(node.code) ?? 0);
    const group = isUnlinked
      ? '未关联汇报'
      : level === 0
        ? '顶层决策'
        : `第 ${level + 1} 层`;

    return {
      id: node.code,
      group,
      level,
      title: node.code,
      subtitle: node.role ?? '未标角色',
      status: node.role ? { label: node.role, tone: ROLE_TONES[node.role] ?? 'neutral' } : undefined,
    };
  });

  return {
    nodes,
    edges: validEdges,
    rootCount: roots.length,
    unlinkedCount: unlinked.length,
  };
}

export interface DecisionOrgchartPanelProps {
  accountId: string;
  initialExpanded?: boolean;
  onRevoked?(): void;
}

export function DecisionOrgchartPanel({
  accountId,
  initialExpanded = false,
  onRevoked,
}: DecisionOrgchartPanelProps) {
  const [expanded, setExpanded] = useState(initialExpanded);
  const [chart, setChart] = useState<DecisionOrgchartResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);

  useEffect(() => {
    setChart(null);
    setError(null);
  }, [accountId]);

  useEffect(() => {
    if (!expanded || !accountId) return;
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchDecisionOrgchart(accountId, controller.signal)
      .then(result => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setChart(result);
        setLoading(false);
      })
      .catch(err => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setChart(null);
        setError(describeGovernanceError(err, '加载决策汇报链失败'));
        setLoading(false);
        if (isAuthError(err)) onRevoked?.();
      });

    return () => controller.abort();
  }, [expanded, accountId, reloadTick, onRevoked]);

  const graph = useMemo(() => (chart ? buildDecisionGraph(chart) : null), [chart]);

  return (
    <section
      data-slot="decision-orgchart-panel"
      aria-label="决策汇报链"
      style={{
        border: '1px solid var(--sw-border, var(--border))',
        borderRadius: '8px',
        background: 'var(--sw-surface, var(--card))',
        padding: '12px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 500 }}>
          <GitBranch size={14} aria-hidden="true" />
          <span>决策汇报链</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          data-slot="decision-orgchart-toggle"
          onClick={() => setExpanded(prev => !prev)}
        >
          {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          {expanded ? '收起汇报关系' : '展开汇报关系'}
        </Button>
      </div>

      {expanded && (
        <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {loading ? (
            <WorkbenchLoading message="正在加载脱敏决策链…" />
          ) : error ? (
            <WorkbenchError
              message={error}
              retryLabel="重试"
              onRetry={() => setReloadTick(n => n + 1)}
            />
          ) : graph ? (
            <>
              {chart?.repairRequired && (
                <Alert variant="destructive" role="alert" data-slot="decision-orgchart-repair-alert">
                  检测到历史异常或断裂的汇报关系边，系统已自动隔离展示，请核对并修正相关联系人的上级归属。
                </Alert>
              )}
              <div
                style={{
                  fontSize: '13px',
                  color: 'var(--sw-muted-text, var(--muted-foreground))',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                脱敏只读视图：仅展示局部代号与决策角色，支持点击高亮上下级链路（禁止拖线）。
              </div>
              <RelationGraph
                title="客户决策汇报关系"
                nodes={graph.nodes}
                edges={graph.edges}
              />
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}

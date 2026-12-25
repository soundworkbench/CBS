import React from 'react';
import type {
  CollectionColumnOption,
  CollectionFilterDef,
  StageStep,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { ArrowUpRight } from 'lucide-react';
import { defaultHidden, headings, locked } from '../../shared/adminConfig';
import { columnWidth } from '../admin-config/runtime';
import {
  IPD_SIX_CHINESE_STAGES,
  type IpdReviewApprovalStatus,
  type IpdReviewCriteriaListResponse,
  type IpdReviewFlowRecord,
  type IpdReviewGateStatus,
  type IpdReviewVetoStatus,
  type IpdSixChineseStage,
} from '../../shared/ipd-ops/index';
import { formatProjectDisplayName } from '../ui/formatFileSize';

export const REVIEW_GATE_STATUS_LABELS: Record<IpdReviewGateStatus, string> = {
  not_started: '未开始', in_progress: '进行中', pre_review: '预审中', done: '已完成', blocked: '已阻塞',
};
export const REVIEW_GATE_STATUS_TONE: Record<IpdReviewGateStatus, 'quiet' | 'info' | 'warn' | 'ok' | 'danger'> = {
  not_started: 'quiet', in_progress: 'info', pre_review: 'warn', done: 'ok', blocked: 'danger',
};
export const REVIEW_VETO_LABELS: Record<IpdReviewVetoStatus, { label: string; tone: 'ok' | 'danger' | 'warn' }> = {
  pass: { label: '已通过', tone: 'ok' },
  veto_blocked: { label: '一票否决阻断', tone: 'danger' },
  pending: { label: '待核验', tone: 'warn' },
};
export const REVIEW_APPROVAL_LABELS: Record<IpdReviewApprovalStatus, { label: string; tone: 'quiet' | 'warn' | 'ok' | 'danger' }> = {
  none: { label: '未发起', tone: 'quiet' }, pending: { label: '审批中', tone: 'warn' },
  approved: { label: '已通过', tone: 'ok' }, rejected: { label: '已驳回', tone: 'danger' },
  expired: { label: '已过期', tone: 'warn' }, cancelled: { label: '已撤销', tone: 'quiet' },
};

const REVIEW_LOCKED_KEYS = new Set(locked.reviews);
const REVIEW_DEFAULT_HIDDEN_KEYS = new Set(defaultHidden.reviews);

export interface ReviewCriteriaRow {
  id: string;
  stage: IpdSixChineseStage;
  kind: 'criterion' | 'deliverable';
  nodeName?: string;
  title: string;
  detail: string;
  strict: boolean;
  strictLabel: string;
  mode: string;
}

export const getFlowRowId = (item: IpdReviewFlowRecord) => `${item.projectId}:${item.nodeKey}`;
export const isBlockedFlow = (item: IpdReviewFlowRecord) =>
  item.status === 'blocked' || item.prereview.vetoStatus === 'veto_blocked';

export function buildStageSteps(flows: readonly IpdReviewFlowRecord[]): StageStep[] {
  return IPD_SIX_CHINESE_STAGES.map((stage) => {
    const items = flows.filter((item) => item.stage === stage);
    const doneCount = items.filter((item) => item.status === 'done').length;
    const blockedCount = items.filter(isBlockedFlow).length;
    const activeCount = items.filter((item) => item.status === 'in_progress' || item.status === 'pre_review').length;
    const status: StageStep['status'] = items.length === 0
      ? 'upcoming'
      : blockedCount > 0 ? 'failed' : doneCount === items.length ? 'completed' : activeCount > 0 ? 'current' : 'upcoming';
    const description = items.length === 0
      ? '暂无'
      : blockedCount > 0 ? `${doneCount}/${items.length} · ${blockedCount} 阻断` : `${doneCount}/${items.length} 完成`;
    return { id: stage, label: stage, description, status };
  });
}

export function buildCriteriaRows(criteria: IpdReviewCriteriaListResponse | null): ReviewCriteriaRow[] {
  const out: ReviewCriteriaRow[] = [];
  for (const c of criteria?.criteria ?? []) {
    out.push({
      id: `c:${c.templateKey}:${c.nodeKeys?.join(',') || c.nodeKey || c.stage}:${c.itemKey}`,
      stage: c.stage,
      kind: 'criterion',
      nodeName: c.nodeName,
      title: c.title,
      detail: c.criteriaPrompt || c.autoRule || '人工评审核验',
      strict: c.isVeto,
      strictLabel: c.isVeto ? '一票否决' : '常规要素',
      mode: c.checkMode || '人工核验',
    });
  }
  for (const d of criteria?.deliverables ?? []) {
    out.push({
      id: `d:${d.templateKey}:${d.stage}:${d.key}`,
      stage: d.stage,
      kind: 'deliverable',
      title: d.name,
      detail: d.suggestedArtifactKind || d.autoRule || '标准交付文档',
      strict: d.isRequired,
      strictLabel: d.isRequired ? '必交交付物' : '可选交付物',
      mode: d.autoRule ? '自动校验' : '文档核验',
    });
  }
  return out;
}

export function buildReviewFlowFilters(
  presetFlows: readonly IpdReviewFlowRecord[],
  flowProjectOptions: Array<{ value: string; label: string; count: number }>,
): CollectionFilterDef<IpdReviewFlowRecord>[] {
  const defs: CollectionFilterDef<IpdReviewFlowRecord>[] = [
    {
      key: 'stage', label: '阶段', pinned: true,
      options: IPD_SIX_CHINESE_STAGES.map((stage) => ({
        value: stage, label: stage, count: presetFlows.filter((f) => f.stage === stage).length,
      })),
    },
    {
      key: 'status', label: '状态', pinned: true,
      options: (Object.keys(REVIEW_GATE_STATUS_LABELS) as IpdReviewGateStatus[]).map((status) => ({
        value: status, label: REVIEW_GATE_STATUS_LABELS[status], count: presetFlows.filter((f) => f.status === status).length,
      })),
    },
  ];
  if (flowProjectOptions.length > 0) {
    defs.push({ key: 'project', label: '项目', pinned: true, searchable: true, options: flowProjectOptions });
  }
  return defs;
}

export function buildReviewFlowColumns(
  ledgerColumns: ReadonlyArray<{ key: string; width: string }>,
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void,
): CollectionColumnOption<IpdReviewFlowRecord>[] {
  const renderers: Record<string, (item: IpdReviewFlowRecord) => React.ReactNode> = {
    project: (item) => {
      const display = formatProjectDisplayName(item.projectId, item.projectName);
      return (
        <span className="rd-col-nowrap" data-review-flow-row={getFlowRowId(item)} style={{ fontWeight: 500 }} title={display}>
          {display}
        </span>
      );
    },
    productLine: (item) => <span className="rd-col-nowrap">{item.projectLine || '—'}</span>,
    stage: (item) => <StatusPill tone="info">{item.stage}</StatusPill>,
    node: (item) => <span className="rd-col-nowrap">{item.nodeName}</span>,
    nodeStatus: (item) => (
      <StatusPill tone={REVIEW_GATE_STATUS_TONE[item.status]}>{REVIEW_GATE_STATUS_LABELS[item.status]}</StatusPill>
    ),
    progress: (item) => {
      const pct = item.deliverables.completenessPct;
      return (
        <div className="rd-mini-bar-wrap">
          <div className="rd-mini-bar">
            <div
              className="rd-mini-bar-fill"
              data-tone={pct >= 100 ? 'ok' : pct >= 60 ? 'warn' : 'danger'}
              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
            />
          </div>
          <span>{item.deliverables.passed}/{item.deliverables.total} ({pct}%)</span>
        </div>
      );
    },
    veto: (item) => {
      const veto = REVIEW_VETO_LABELS[item.prereview.vetoStatus];
      return <StatusPill tone={veto.tone}>{veto.label}</StatusPill>;
    },
    status: (item) => {
      const approval = REVIEW_APPROVAL_LABELS[item.approval.status];
      return <StatusPill tone={approval.tone}>{approval.label}</StatusPill>;
    },
    actions: (item) => (
      <Button
        size="sm"
        variant="ghost"
        data-open-review-detail={getFlowRowId(item)}
        onClick={(e) => { e.stopPropagation(); onOpenProjectReview?.(item.projectId, item.nodeKey); }}
      >
        直达评审
        <ArrowUpRight size={13} aria-hidden />
      </Button>
    ),
  };
  const ledgerWidthByKey = new Map(ledgerColumns.map((c) => [c.key, columnWidth(c.width)]));
  const flowFilterGetters: Record<string, { filter: 'text' | 'number'; getter: (item: IpdReviewFlowRecord) => string | number }> = {
    project: { filter: 'text', getter: (i) => formatProjectDisplayName(i.projectId, i.projectName) },
    productLine: { filter: 'text', getter: (i) => i.projectLine || '' },
    stage: { filter: 'text', getter: (i) => i.stage },
    node: { filter: 'text', getter: (i) => i.nodeName },
    nodeStatus: { filter: 'text', getter: (i) => REVIEW_GATE_STATUS_LABELS[i.status] },
    progress: { filter: 'number', getter: (i) => i.deliverables.completenessPct },
    veto: { filter: 'text', getter: (i) => REVIEW_VETO_LABELS[i.prereview.vetoStatus].label },
    status: { filter: 'text', getter: (i) => REVIEW_APPROVAL_LABELS[i.approval.status].label },
  };
  return Object.entries(headings.reviews)
    .filter(([key]) => Boolean(onOpenProjectReview) || key !== 'actions')
    .map(([key, label]) => {
      const width = ledgerWidthByKey.get(key) ?? columnWidth('standard');
      const fg = flowFilterGetters[key];
      return {
        key, label, primary: key === 'project', ...(key === 'project' ? { pinned: 'left' as const } : {}),
        locked: REVIEW_LOCKED_KEYS.has(key), defaultHidden: REVIEW_DEFAULT_HIDDEN_KEYS.has(key),
        width, minWidth: Math.min(width, 76), render: renderers[key],
        ...(fg ? { filter: fg.filter, filterValueGetter: fg.getter } : {}),
      };
    });
}

export function buildReviewCriteriaFilters(
  criteriaRows: readonly ReviewCriteriaRow[],
): CollectionFilterDef<ReviewCriteriaRow>[] {
  return [
    {
      key: 'stage', label: '阶段', pinned: true,
      options: IPD_SIX_CHINESE_STAGES.map((stage) => ({
        value: stage, label: stage, count: criteriaRows.filter((r) => r.stage === stage).length,
      })),
    },
    {
      key: 'kind', label: '类别', pinned: true,
      options: [
        { value: 'criterion', label: '评审要素', count: criteriaRows.filter((r) => r.kind === 'criterion').length },
        { value: 'deliverable', label: '标准交付物', count: criteriaRows.filter((r) => r.kind === 'deliverable').length },
      ],
    },
    {
      key: 'gate', label: '约束', pinned: true,
      options: [
        { value: 'strict', label: '一票否决 / 必交', count: criteriaRows.filter((r) => r.strict).length },
        { value: 'normal', label: '常规项', count: criteriaRows.filter((r) => !r.strict).length },
      ],
    },
  ];
}

export function buildReviewCriteriaColumns(): CollectionColumnOption<ReviewCriteriaRow>[] {
  return [
    {
      key: 'title', label: '标准名称', primary: true, locked: true, pinned: 'left', minWidth: 200,
      filter: 'text', filterValueGetter: (row) => (row.nodeName ? `${row.nodeName} ${row.title}` : row.title),
      render: (row) => (
        <span className="rd-cell-clamp-2" data-review-criterion-row={row.id} title={row.nodeName ? `${row.nodeName} · ${row.title}` : row.title}>
          {row.nodeName && <><small>{row.nodeName}</small> · </>}<span style={{ fontWeight: 500 }}>{row.title}</span>
        </span>
      ),
    },
    { key: 'stage', label: '阶段', width: 96, minWidth: 76, filter: 'text', filterValueGetter: (row) => row.stage, render: (row) => <StatusPill tone="info">{row.stage}</StatusPill> },
    { key: 'kind', label: '类别', width: 108, minWidth: 84, filter: 'text', filterValueGetter: (row) => (row.kind === 'criterion' ? '评审要素' : '标准交付物'), render: (row) => <span className="rd-col-nowrap">{row.kind === 'criterion' ? '评审要素' : '标准交付物'}</span> },
    { key: 'detail', label: '说明', minWidth: 200, filter: 'text', filterValueGetter: (row) => row.detail, render: (row) => <span className="rd-cell-clamp-2" title={row.detail}>{row.detail}</span> },
    { key: 'strict', label: '准出约束', width: 120, minWidth: 96, filter: 'text', filterValueGetter: (row) => row.strictLabel, render: (row) => <StatusPill tone={row.strict ? 'danger' : 'quiet'}>{row.strictLabel}</StatusPill> },
    { key: 'mode', label: '核验方式', width: 104, minWidth: 84, filter: 'text', filterValueGetter: (row) => row.mode, render: (row) => <span className="rd-col-nowrap">{row.mode}</span> },
  ];
}

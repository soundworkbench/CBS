import React from 'react';
import {
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { ExternalLink, FileText, ShieldAlert } from 'lucide-react';
import type {
  BomLinkedDocsEntry,
  RdDataGapRegistryItem,
} from '../../shared/product-workbench/types';
import type {
  BusinessCaseRecord,
  PostLaunchReviewRecord,
} from '../../shared/commercial-loop/types';
import type { IpdIssueRecord, IpdRequirementRecord } from '../../shared/ipd-ops/index';
import type {
  PlmBomResponse,
  PlmComplianceCert,
  PlmEcn,
  PlmEcr,
  PlmQualityIssue,
} from '../../shared/plm/index';
import { formatProjectDisplayName, isInternalSyncCode } from '../ui/formatFileSize';
import {
  DATA_GAP_STATUS_LABELS,
  formatMoneyKOrGap,
  formatPctOrGap,
  type DataSourceState,
  type LinkedProjectSummary,
} from './productHubApi';

export type StatusTone = 'ok' | 'info' | 'warn' | 'danger' | 'neutral';

export const SCENARIO_ZH: Record<string, string> = {
  base: '基准',
  bull: '乐观',
  bear: '保守',
};

export const BC_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'neutral' }> = {
  draft: { label: '草稿', tone: 'neutral' },
  under_review: { label: '评审中', tone: 'info' },
  baseline_frozen: { label: '基线冻结', tone: 'ok' },
  superseded: { label: '已替代', tone: 'warn' },
};

export const PLR_COMPLETENESS_ZH: Record<string, { label: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  verified: { label: '已核验', tone: 'ok' },
  partial: { label: '待核实', tone: 'warn' },
  unconnected: { label: '未接入', tone: 'neutral' },
};

export const PLR_WINDOW_ZH: Record<string, string> = {
  day_90: '上市 90 天',
  day_180: '上市 180 天',
  day_365: '上市 365 天',
};

export const REQ_STATUS_ZH: Record<string, { label: string; tone: StatusTone }> = {
  draft: { label: '草稿', tone: 'neutral' },
  open: { label: '待评审', tone: 'info' },
  pending: { label: '待处理', tone: 'neutral' },
  review: { label: '评审中', tone: 'info' },
  in_review: { label: '评审中', tone: 'info' },
  approved: { label: '已批准', tone: 'ok' },
  in_progress: { label: '开发中', tone: 'info' },
  doing: { label: '进行中', tone: 'info' },
  done: { label: '已完成', tone: 'ok' },
  completed: { label: '已完成', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  cancelled: { label: '已取消', tone: 'neutral' },
  archived: { label: '已归档', tone: 'neutral' },
};

export const CHANGE_STATUS_ZH: Record<string, { label: string; tone: StatusTone }> = {
  draft: { label: '草稿', tone: 'neutral' },
  submitted: { label: '已提交', tone: 'info' },
  open: { label: '待处理', tone: 'info' },
  pending: { label: '待审批', tone: 'warn' },
  under_review: { label: '评审中', tone: 'info' },
  in_review: { label: '评审中', tone: 'info' },
  reviewing: { label: '评审中', tone: 'info' },
  approved: { label: '已批准', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  implemented: { label: '已实施', tone: 'ok' },
  released: { label: '已发布', tone: 'ok' },
  effective: { label: '已生效', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  cancelled: { label: '已取消', tone: 'neutral' },
};

export const ISSUE_STATUS_ZH: Record<string, { label: string; tone: StatusTone }> = {
  open: { label: '待处理', tone: 'warn' },
  new: { label: '新建', tone: 'info' },
  pending: { label: '待处理', tone: 'warn' },
  triaged: { label: '已分诊', tone: 'info' },
  assigned: { label: '已指派', tone: 'info' },
  in_progress: { label: '处理中', tone: 'info' },
  investigating: { label: '排查中', tone: 'info' },
  fixing: { label: '修复中', tone: 'info' },
  resolved: { label: '已解决', tone: 'ok' },
  verified: { label: '已验证', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  reopened: { label: '重开', tone: 'danger' },
  rejected: { label: '已驳回', tone: 'neutral' },
  wontfix: { label: '暂不修复', tone: 'neutral' },
  deferred: { label: '延期处理', tone: 'neutral' },
};

export function resolveStatusMeta(
  map: Record<string, { label: string; tone: StatusTone }>,
  raw: string | null | undefined,
  fallbackTone: StatusTone = 'neutral',
): { label: string; tone: StatusTone } {
  const value = (raw ?? '').trim();
  if (!value) return { label: '未知', tone: 'neutral' };
  const key = value.toLowerCase();
  if (map[key]) return map[key]!;
  if (value === '已生效' || value === '已关闭' || value === '已完成' || value === '已发布') {
    return { label: value, tone: 'ok' };
  }
  if (value === '已驳回' || value === '已作废') {
    return { label: value, tone: 'danger' };
  }
  return { label: value, tone: fallbackTone };
}

export interface ProductBomGridRow {
  row: PlmBomResponse['rows'][number];
  rowKey: string;
  contentPadLeft: number;
  linkedDocsStatus: DataSourceState['status'];
  hasConfirmedDocEntry: boolean;
  docInfo: BomLinkedDocsEntry | undefined;
}

export type ProductQualityIssueRow =
  | { rowId: string; kind: 'plm'; issue: PlmQualityIssue }
  | { rowId: string; kind: 'project'; issue: IpdIssueRecord };

export const OVERVIEW_DATA_GAP_COLUMNS: readonly CollectionColumnOption<RdDataGapRegistryItem>[] = [
  {
    key: 'metric_label',
    label: '指标项',
    primary: true,
    locked: true,
    pinned: 'left',
    width: 240,
    minWidth: 160,
    filter: true,
    filterValueGetter: (gap) => gap.metric_label,
    render: (gap) => <strong>{gap.metric_label}</strong>,
  },
  {
    key: 'sourceSystem',
    label: '来源系统',
    width: 148,
    minWidth: 112,
    filter: true,
    filterValueGetter: (gap) => gap.sourceSystem || '',
    render: (gap) => gap.sourceSystem || '—',
  },
  {
    key: 'status',
    label: '接入状态',
    width: 124,
    minWidth: 100,
    filter: true,
    filterValueGetter: (gap) => DATA_GAP_STATUS_LABELS[gap.status]?.label ?? gap.status,
    render: (gap) => {
      const st = DATA_GAP_STATUS_LABELS[gap.status] ?? {
        label: gap.status,
        tone: 'neutral' as const,
      };
      return <StatusPill tone={st.tone}>{st.label}</StatusPill>;
    },
  },
  {
    key: 'gapDescription',
    label: '缺口说明',
    minWidth: 200,
    filter: true,
    filterValueGetter: (gap) => gap.gapDescription || '',
    render: (gap) => gap.gapDescription || '—',
  },
];

export const BUSINESS_CASE_COLUMNS: readonly CollectionColumnOption<BusinessCaseRecord>[] = [
  {
    key: 'title',
    label: '方案标题',
    primary: true,
    locked: true,
    pinned: 'left',
    width: 240,
    minWidth: 180,
    filter: true,
    filterValueGetter: (bc) => bc.title,
    render: (bc) => <strong>{bc.title}</strong>,
  },
  {
    key: 'project_code',
    label: '所属项目',
    width: 160,
    minWidth: 120,
    filter: true,
    filterValueGetter: (bc) => formatProjectDisplayName(bc.project_code),
    render: (bc) => <span className="rd-col-nowrap">{formatProjectDisplayName(bc.project_code)}</span>,
  },
  {
    key: 'scenario',
    label: '情景',
    width: 96,
    minWidth: 80,
    filter: true,
    filterValueGetter: (bc) => SCENARIO_ZH[bc.scenario] ?? bc.scenario,
    render: (bc) => <StatusPill tone="info">{SCENARIO_ZH[bc.scenario] ?? bc.scenario}</StatusPill>,
  },
  {
    key: 'rd_investment',
    label: '研发投入',
    width: 124,
    minWidth: 100,
    align: 'right',
    filter: 'number',
    filterValueGetter: (bc) => bc.rd_capex_k + bc.rd_opex_k,
    render: (bc) => formatMoneyKOrGap(bc.rd_capex_k + bc.rd_opex_k) ?? '未接入',
  },
  {
    key: 'npv_k',
    label: 'NPV',
    width: 120,
    minWidth: 96,
    align: 'right',
    filter: 'number',
    filterValueGetter: (bc) => bc.npv_k ?? null,
    render: (bc) => formatMoneyKOrGap(bc.npv_k) ?? '未接入',
  },
  {
    key: 'irr_pct',
    label: 'IRR',
    width: 104,
    minWidth: 88,
    align: 'right',
    filter: 'number',
    filterValueGetter: (bc) => bc.irr_pct ?? null,
    render: (bc) => formatPctOrGap(bc.irr_pct) ?? '未收回',
  },
  {
    key: 'gross_margin_pct',
    label: '毛利率',
    width: 104,
    minWidth: 88,
    align: 'right',
    filter: 'number',
    filterValueGetter: (bc) => bc.gross_margin_pct ?? null,
    render: (bc) => formatPctOrGap(bc.gross_margin_pct) ?? '未接入',
  },
  {
    key: 'status',
    label: '状态',
    width: 112,
    minWidth: 92,
    filter: true,
    filterValueGetter: (bc) => BC_STATUS_ZH[bc.status]?.label ?? bc.status,
    render: (bc) => {
      const st = BC_STATUS_ZH[bc.status] ?? {
        label: bc.status,
        tone: 'neutral' as const,
      };
      return <StatusPill tone={st.tone}>{st.label}</StatusPill>;
    },
  },
];

export const PLR_REVIEW_COLUMNS: readonly CollectionColumnOption<PostLaunchReviewRecord>[] = [
  {
    key: 'review_window',
    label: '复盘窗口',
    primary: true,
    locked: true,
    pinned: 'left',
    width: 152,
    minWidth: 120,
    filter: true,
    filterValueGetter: (plr) => PLR_WINDOW_ZH[plr.review_window] ?? plr.review_window,
    render: (plr) => PLR_WINDOW_ZH[plr.review_window] ?? plr.review_window,
  },
  {
    key: 'actual_net_revenue_k',
    label: '实际净营收',
    width: 148,
    minWidth: 112,
    filter: true,
    filterValueGetter: (plr) => formatMoneyKOrGap(plr.actual_net_revenue_k) ?? '未接入',
    render: (plr) => {
      const revText = formatMoneyKOrGap(plr.actual_net_revenue_k);
      return revText ?? <StatusPill tone="neutral">未接入</StatusPill>;
    },
  },
  {
    key: 'actual_gross_margin_pct',
    label: '实际毛利率',
    width: 136,
    minWidth: 108,
    filter: true,
    filterValueGetter: (plr) => formatPctOrGap(plr.actual_gross_margin_pct) ?? '未接入',
    render: (plr) => {
      const marginText = formatPctOrGap(plr.actual_gross_margin_pct);
      return marginText ?? <StatusPill tone="neutral">未接入</StatusPill>;
    },
  },
  {
    key: 'actual_units',
    label: '实际出货量',
    width: 136,
    minWidth: 108,
    filter: true,
    filterValueGetter: (plr) =>
      plr.actual_units !== null && plr.actual_units !== undefined
        ? `${plr.actual_units} 台`
        : '未接入',
    render: (plr) =>
      plr.actual_units !== null && plr.actual_units !== undefined ? (
        `${plr.actual_units} 台`
      ) : (
        <StatusPill tone="neutral">未接入</StatusPill>
      ),
  },
  {
    key: 'data_completeness_status',
    label: '数据完整度',
    width: 124,
    minWidth: 100,
    filter: true,
    filterValueGetter: (plr) =>
      (PLR_COMPLETENESS_ZH[plr.data_completeness_status ?? 'unconnected'] ??
        PLR_COMPLETENESS_ZH.unconnected).label,
    render: (plr) => {
      const compMeta =
        PLR_COMPLETENESS_ZH[plr.data_completeness_status ?? 'unconnected'] ??
        PLR_COMPLETENESS_ZH.unconnected;
      return <StatusPill tone={compMeta.tone}>{compMeta.label}</StatusPill>;
    },
  },
];

export function buildRequirementColumns(
  linkedProjects: readonly LinkedProjectSummary[],
  onOpenProject?: (workItemId: string) => void,
): readonly CollectionColumnOption<IpdRequirementRecord>[] {
  const resolveProjectLabel = (req: IpdRequirementRecord): string => {
    const reqProjectId = req.projectId;
    if (!reqProjectId) return '产品直接需求';
    const linkedProj = linkedProjects.find((p) => p.work_item_id === reqProjectId);
    return formatProjectDisplayName(reqProjectId, linkedProj?.name);
  };

  return [
    {
      key: 'title',
      label: '需求标题',
      primary: true,
      locked: true,
      pinned: 'left',
      width: 280,
      minWidth: 200,
      filter: true,
      filterValueGetter: (req) => [req.title, req.reqCode].filter(Boolean).join(' '),
      render: (req) => (
        <div>
          <strong>{req.title}</strong>
          {req.reqCode && !isInternalSyncCode(req.reqCode) && (
            <div className="rd-ph-code-mono">{req.reqCode}</div>
          )}
        </div>
      ),
    },
    {
      key: 'project',
      label: '来源项目',
      width: 196,
      minWidth: 140,
      filter: true,
      filterValueGetter: resolveProjectLabel,
      render: (req) => {
        const reqProjectId = req.projectId;
        const projLabel = resolveProjectLabel(req);
        return reqProjectId && onOpenProject ? (
          <button
            type="button"
            className="rd-ph-row-link"
            onClick={(ev) => {
              ev.stopPropagation();
              onOpenProject(reqProjectId);
            }}
          >
            {projLabel}
          </button>
        ) : (
          <span>{projLabel}</span>
        );
      },
    },
    {
      key: 'priority',
      label: '优先级',
      width: 96,
      minWidth: 80,
      filter: true,
      filterValueGetter: (req) => req.priority,
      render: (req) => (
        <StatusPill tone={req.priority === 'P0' ? 'danger' : 'info'}>{req.priority}</StatusPill>
      ),
    },
    {
      key: 'status',
      label: '状态',
      width: 112,
      minWidth: 92,
      filter: true,
      filterValueGetter: (req) => resolveStatusMeta(REQ_STATUS_ZH, req.status).label,
      render: (req) => {
        const reqSt = resolveStatusMeta(REQ_STATUS_ZH, req.status);
        return <StatusPill tone={reqSt.tone}>{reqSt.label}</StatusPill>;
      },
    },
    {
      key: 'ownerName',
      label: '负责人',
      width: 124,
      minWidth: 96,
      filter: true,
      filterValueGetter: (req) => req.ownerName || '待分配',
      render: (req) => req.ownerName || '待分配',
    },
  ];
}

function getBomDocsFilterText(item: ProductBomGridRow): string {
  const { linkedDocsStatus, hasConfirmedDocEntry, docInfo } = item;
  if (linkedDocsStatus === 'loading' || linkedDocsStatus === 'idle') return '核实中';
  if (linkedDocsStatus === 'forbidden') return '无权查看';
  if (linkedDocsStatus === 'error') return '未核实 加载失败';
  if (!hasConfirmedDocEntry) return '未核实';
  const filesCount = docInfo?.files.length ?? 0;
  return filesCount > 0 ? `${filesCount} 份图档` : '无图档';
}

function getBomExLockFilterText(item: ProductBomGridRow): string {
  const { linkedDocsStatus, hasConfirmedDocEntry, docInfo } = item;
  if (linkedDocsStatus === 'loading' || linkedDocsStatus === 'idle') return '核实中';
  if (linkedDocsStatus === 'forbidden') return '无权查看';
  if (linkedDocsStatus === 'error') return '未核实 加载失败';
  if (!hasConfirmedDocEntry) return '未核实';
  if (docInfo?.hasActiveExLock) {
    return ['防爆禁替锁', docInfo.exGuardLocks[0]?.certNo].filter(Boolean).join(' ');
  }
  return '无锁';
}

export const BOM_GRID_COLUMNS: readonly CollectionColumnOption<ProductBomGridRow>[] = [
  {
    key: 'sap',
    label: '物料号',
    primary: true,
    locked: true,
    pinned: 'left',
    width: 220,
    minWidth: 160,
    filter: true,
    filterValueGetter: (item) => item.row.sap,
    render: (item) => (
      <div data-bom-sap={item.row.sap}>
        <div
          className="tree-content"
          style={{ paddingLeft: `${item.contentPadLeft}px` }}
        >
          <span
            className="rd-ph-row-link rd-ph-code-mono"
            data-jump-bom-sap={item.row.sap}
          >
            <span>{item.row.sap}</span>
            <ExternalLink size={11} aria-hidden="true" />
          </span>
        </div>
      </div>
    ),
  },
  {
    key: 'name',
    label: '物料名称',
    width: 240,
    minWidth: 160,
    filter: true,
    filterValueGetter: (item) => item.row.part?.name ?? item.row.note ?? '',
    render: (item) => item.row.part?.name ?? item.row.note ?? '—',
  },
  {
    key: 'qty',
    label: '用量',
    width: 112,
    minWidth: 88,
    filter: true,
    filterValueGetter: (item) => `${item.row.qty} ${item.row.unit}`,
    render: (item) => `${item.row.qty} ${item.row.unit}`,
  },
  {
    key: 'linkedDocs',
    label: '关联受控图档',
    width: 230,
    minWidth: 160,
    filter: true,
    filterValueGetter: getBomDocsFilterText,
    render: (item) => {
      const { linkedDocsStatus, hasConfirmedDocEntry, docInfo } = item;
      const filesCount = docInfo?.files.length ?? 0;
      const releasedCount = docInfo?.signoffSummary.releasedCount ?? 0;
      const inSignoffCount = docInfo?.signoffSummary.inSignoffCount ?? 0;
      return (
        <div className="rd-ph-meta-chips">
          {linkedDocsStatus === 'loading' || linkedDocsStatus === 'idle' ? (
            <StatusPill tone="neutral">核实中…</StatusPill>
          ) : linkedDocsStatus === 'forbidden' ? (
            <StatusPill tone="warn">无权查看</StatusPill>
          ) : linkedDocsStatus === 'error' ? (
            <StatusPill tone="danger">未核实 · 加载失败</StatusPill>
          ) : !hasConfirmedDocEntry ? (
            <StatusPill tone="warn">未核实</StatusPill>
          ) : filesCount > 0 ? (
            <>
              <StatusPill tone="info">
                <FileText size={11} aria-hidden="true" /> {filesCount} 份图档
              </StatusPill>
              {releasedCount > 0 && (
                <StatusPill tone="ok">已签发 {releasedCount}</StatusPill>
              )}
              {inSignoffCount > 0 && (
                <StatusPill tone="warn">签审中 {inSignoffCount}</StatusPill>
              )}
            </>
          ) : (
            <StatusPill tone="neutral">无图档</StatusPill>
          )}
        </div>
      );
    },
  },
  {
    key: 'exLock',
    label: '防爆锁状态',
    width: 210,
    minWidth: 150,
    filter: true,
    filterValueGetter: getBomExLockFilterText,
    render: (item) => {
      const { linkedDocsStatus, hasConfirmedDocEntry, docInfo } = item;
      const hasExLock = Boolean(docInfo?.hasActiveExLock);
      const firstLock = docInfo?.exGuardLocks[0];
      if (linkedDocsStatus === 'loading' || linkedDocsStatus === 'idle') {
        return <StatusPill tone="neutral">核实中…</StatusPill>;
      }
      if (linkedDocsStatus === 'forbidden') {
        return <StatusPill tone="warn">无权查看</StatusPill>;
      }
      if (linkedDocsStatus === 'error') {
        return <StatusPill tone="danger">未核实 · 加载失败</StatusPill>;
      }
      if (!hasConfirmedDocEntry) {
        return <StatusPill tone="warn">未核实</StatusPill>;
      }
      if (hasExLock) {
        return (
          <div className="rd-ph-meta-chips">
            <StatusPill tone="danger">
              <ShieldAlert size={11} aria-hidden="true" /> 防爆禁替锁
            </StatusPill>
            {firstLock?.certNo && (
              <span className="rd-ph-code-mono">{firstLock.certNo}</span>
            )}
          </div>
        );
      }
      return <StatusPill tone="neutral">无锁</StatusPill>;
    },
  },
];

export const ECR_GRID_COLUMNS: readonly CollectionColumnOption<PlmEcr>[] = [
  {
    key: 'ecrNo',
    label: 'ECR 编号',
    primary: true,
    locked: true,
    pinned: 'left',
    width: 164,
    minWidth: 132,
    filter: true,
    filterValueGetter: (e) => e.ecrNo,
    render: (e) => (
      <span className="rd-ph-row-link rd-ph-code-mono" data-jump-ecr={e.ecrNo}>
        <span>{e.ecrNo}</span>
        <ExternalLink size={11} aria-hidden="true" />
      </span>
    ),
  },
  {
    key: 'title',
    label: '变更标题',
    width: 240,
    minWidth: 160,
    filter: true,
    filterValueGetter: (e) => e.title,
    render: (e) => <strong>{e.title}</strong>,
  },
  {
    key: 'reasonType',
    label: '原因类型',
    width: 124,
    minWidth: 96,
    filter: true,
    filterValueGetter: (e) => e.reasonType || '',
    render: (e) => e.reasonType || '—',
  },
  {
    key: 'safetyImpactFlag',
    label: '安规影响',
    width: 124,
    minWidth: 96,
    filter: true,
    filterValueGetter: (e) => (e.safetyImpactFlag ? '涉防爆/安规' : '常规'),
    render: (e) =>
      e.safetyImpactFlag ? (
        <StatusPill tone="danger">涉防爆/安规</StatusPill>
      ) : (
        <StatusPill tone="neutral">常规</StatusPill>
      ),
  },
  {
    key: 'status',
    label: '状态',
    width: 112,
    minWidth: 92,
    filter: true,
    filterValueGetter: (e) => resolveStatusMeta(CHANGE_STATUS_ZH, e.status, 'info').label,
    render: (e) => {
      const ecrSt = resolveStatusMeta(CHANGE_STATUS_ZH, e.status, 'info');
      return <StatusPill tone={ecrSt.tone}>{ecrSt.label}</StatusPill>;
    },
  },
];

export const ECN_GRID_COLUMNS: readonly CollectionColumnOption<PlmEcn>[] = [
  {
    key: 'id',
    label: 'ECN 编号',
    primary: true,
    locked: true,
    pinned: 'left',
    width: 164,
    minWidth: 132,
    filter: true,
    filterValueGetter: (e) => e.id,
    render: (e) => (
      <span className="rd-ph-row-link rd-ph-code-mono" data-jump-ecn={e.id}>
        <span>{e.id}</span>
        <ExternalLink size={11} aria-hidden="true" />
      </span>
    ),
  },
  {
    key: 'title',
    label: '变更标题',
    width: 240,
    minWidth: 160,
    filter: true,
    filterValueGetter: (e) => e.title,
    render: (e) => <strong>{e.title}</strong>,
  },
  {
    key: 'switchMode',
    label: '切换方式',
    width: 124,
    minWidth: 96,
    filter: true,
    filterValueGetter: (e) => e.switchMode || '',
    render: (e) => e.switchMode || '—',
  },
  {
    key: 'status',
    label: '状态',
    width: 112,
    minWidth: 92,
    filter: true,
    filterValueGetter: (e) => resolveStatusMeta(CHANGE_STATUS_ZH, e.status, 'warn').label,
    render: (e) => {
      const ecnSt = resolveStatusMeta(CHANGE_STATUS_ZH, e.status, 'warn');
      return <StatusPill tone={ecnSt.tone}>{ecnSt.label}</StatusPill>;
    },
  },
  {
    key: 'date',
    label: '日期',
    width: 120,
    minWidth: 100,
    filter: 'date',
    filterValueGetter: (e) => e.date || '',
    render: (e) => e.date || '—',
  },
];

export const QUALITY_ISSUE_COLUMNS: readonly CollectionColumnOption<ProductQualityIssueRow>[] = [
  {
    key: 'title',
    label: '问题标题',
    primary: true,
    locked: true,
    pinned: 'left',
    width: 260,
    minWidth: 180,
    filter: true,
    filterValueGetter: (row) =>
      row.kind === 'plm'
        ? [row.issue.title, row.issue.issueNo].filter(Boolean).join(' ')
        : [row.issue.title, row.issue.issueCode].filter(Boolean).join(' '),
    render: (row) => {
      if (row.kind === 'plm') {
        const q = row.issue;
        return (
          <div>
            <span className="rd-ph-row-link" data-jump-quality-issue={q.issueNo}>
              <span>{q.title}</span>
              <ExternalLink size={11} aria-hidden="true" />
            </span>
            {q.issueNo && !isInternalSyncCode(q.issueNo) && (
              <div className="rd-ph-code-mono">{q.issueNo}</div>
            )}
          </div>
        );
      }
      const iss = row.issue;
      return (
        <div>
          <span
            className="rd-ph-row-link"
            data-jump-project-issue={iss.issueCode || String(iss.id)}
          >
            <span>{iss.title}</span>
            <ExternalLink size={11} aria-hidden="true" />
          </span>
          {iss.issueCode && !isInternalSyncCode(iss.issueCode) && (
            <div className="rd-ph-code-mono">{iss.issueCode}</div>
          )}
        </div>
      );
    },
  },
  {
    key: 'source',
    label: '来源',
    width: 148,
    minWidth: 112,
    filter: true,
    filterValueGetter: (row) =>
      row.kind === 'plm' ? `PLM 质量 (${row.issue.stage})` : '项目缺陷/客诉',
    render: (row) =>
      row.kind === 'plm' ? `PLM 质量 (${row.issue.stage})` : '项目缺陷/客诉',
  },
  {
    key: 'severity',
    label: '严重度',
    width: 112,
    minWidth: 88,
    filter: true,
    filterValueGetter: (row) => row.issue.severity,
    render: (row) => {
      const isFatal =
        row.kind === 'plm'
          ? row.issue.severity === 'S0致命'
          : row.issue.severity === 'S0';
      return (
        <StatusPill tone={isFatal ? 'danger' : 'warn'}>{row.issue.severity}</StatusPill>
      );
    },
  },
  {
    key: 'status',
    label: '状态',
    width: 112,
    minWidth: 88,
    filter: true,
    filterValueGetter: (row) => resolveStatusMeta(ISSUE_STATUS_ZH, row.issue.status).label,
    render: (row) => {
      const st = resolveStatusMeta(ISSUE_STATUS_ZH, row.issue.status);
      return <StatusPill tone={st.tone}>{st.label}</StatusPill>;
    },
  },
];

export const COMPLIANCE_CERT_COLUMNS: readonly CollectionColumnOption<PlmComplianceCert>[] = [
  {
    key: 'certType',
    label: '证书类型',
    primary: true,
    locked: true,
    pinned: 'left',
    width: 148,
    minWidth: 112,
    filter: true,
    filterValueGetter: (c) => c.certType,
    render: (c) => (
      <span className="rd-col-nowrap">
        <strong>{c.certType}</strong>
      </span>
    ),
  },
  {
    key: 'certNo',
    label: '证书编号',
    width: 168,
    minWidth: 132,
    filter: true,
    filterValueGetter: (c) => c.certNo,
    render: (c) => (
      <span className="rd-col-nowrap">
        <span className="rd-ph-code-mono">{c.certNo}</span>
      </span>
    ),
  },
  {
    key: 'authority',
    label: '发证机构',
    width: 184,
    minWidth: 132,
    filter: true,
    filterValueGetter: (c) => c.authority || '',
    render: (c) => c.authority || '—',
  },
  {
    key: 'expiresAt',
    label: '有效期',
    width: 120,
    minWidth: 100,
    filter: 'date',
    filterValueGetter: (c) => c.expiresAt || '',
    render: (c) => c.expiresAt || '—',
  },
  {
    key: 'status',
    label: '状态',
    width: 144,
    minWidth: 108,
    filter: true,
    filterValueGetter: (c) =>
      c.status === 'expired'
        ? '已过期'
        : c.status === 'expiring_soon'
          ? `即将到期 (${c.daysRemaining}天)`
          : '有效',
    render: (c) => (
      <StatusPill
        tone={
          c.status === 'expired'
            ? 'danger'
            : c.status === 'expiring_soon'
              ? 'warn'
              : 'ok'
        }
      >
        {c.status === 'expired'
          ? '已过期'
          : c.status === 'expiring_soon'
            ? `即将到期 (${c.daysRemaining}天)`
            : '有效'}
      </StatusPill>
    ),
  },
];

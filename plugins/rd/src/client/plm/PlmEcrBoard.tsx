import { ECR_DEFAULT_NOTIFY_DEPARTMENTS } from '../../shared/plm/ecr-departments.js';
import { errorText } from '../api/feedback';
import { Checkbox, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { TabList } from '../ui/TabList';
import React, { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  fetchPlmParts,
  fetchPlmWhereUsed,
  PlmApiError,
  searchPlmEmployeeDirectory,
} from './plmApi.js';
import type {
  PlmEcr,
  PlmEcrAction,
  PlmEcrCreateInput,
  PlmEcrReasonType,
  PlmEcrReviewNode,
  PlmEcrReviewNodeInput,
  PlmEcrReviewRole,
  PlmEcrStatus,
  PlmPart,
  PlmWhereUsedResult,
} from '../../shared/plm/index.js';

export { PlmEcrNotifyPreviewDrawer } from './PlmEcrNotifyDrawer.js';

type EcrViewTab = 'apply' | 'approve' | 'notify';

const ECR_VIEW_TABS: Array<{ key: EcrViewTab; label: string }> = [
  { key: 'apply', label: '变更申请' },
  { key: 'approve', label: '变更审批' },
  { key: 'notify', label: '变更通知' },
];

const ECR_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: '全部状态' },
  { value: 'draft', label: '草稿' },
  { value: 'in_review', label: '会签评审中' },
  { value: 'approved_pending_notify', label: '通过待通告' },
  { value: 'notified_archived', label: '已通告归档' },
  { value: 'rejected', label: '不予变更' },
  { value: 'evaluating', label: '影响评估中' },
  { value: 'approved', label: '评估通过' },
  { value: 'converted', label: '已转 ECN' },
];

const CERT_FILTER_OPTIONS = [
  { value: 'ALL', label: '认证：全部' },
  { value: 'yes', label: '涉及认证变更' },
  { value: 'no', label: '不涉及认证' },
];

const NOTIFY_FILTER_OPTIONS = [
  { value: 'ALL', label: '通知：全部' },
  { value: 'unnotified', label: '待通知' },
  { value: 'notified', label: '已通知' },
];

const ECR_REASON_TYPES: PlmEcrReasonType[] = [
  '品质整改',
  '降本',
  '供应替代',
  '客户定制',
  '工艺优化',
];

const REVIEW_ROLE_OPTIONS: Array<{ value: PlmEcrReviewRole; label: string }> = [
  { value: 'dqe', label: '质量人员 (DQE)' },
  { value: 'product_manager', label: '产品经理' },
  { value: 'project_manager', label: '项目经理' },
  { value: 'rd_lead', label: '研发负责人' },
  { value: 'sqe', label: 'SQE 环保合规' },
  { value: 'mfg_eng', label: '工程/工艺' },
  { value: 'qa_test', label: '测试组' },
  { value: 'custom', label: '其他确认人' },
];

const ECR_STATUS_META: Record<PlmEcrStatus, { label: string; badgeClass: string }> = {
  draft: { label: '草稿', badgeClass: 'cs-badge' },
  in_review: { label: '会签评审中', badgeClass: 'cs-badge cs-badge--warning' },
  approved_pending_notify: { label: '评审通过待通告', badgeClass: 'cs-badge cs-badge--info' },
  notified_archived: { label: '已通告归档', badgeClass: 'cs-badge cs-badge--success' },
  evaluating: { label: '影响评估中', badgeClass: 'cs-badge cs-badge--warning' },
  approved: { label: '评估通过', badgeClass: 'cs-badge cs-badge--info' },
  converted: { label: '已转 ECN', badgeClass: 'cs-badge cs-badge--success' },
  rejected: { label: '不予变更', badgeClass: 'cs-badge cs-badge--danger' },
};

const CARD_BOX_STYLE: React.CSSProperties = {
  border: '1px solid var(--sw-border)',
  borderRadius: 10,
  background: 'var(--sw-surface)',
  padding: 16,
};

function getReviewProgress(ecr: PlmEcr): {
  approved: number;
  total: number;
  pct: number;
  pendingLabel: string;
} {
  const nodes = ecr.reviewNodes ?? [];
  if (nodes.length === 0) {
    if (ecr.status === 'notified_archived' || ecr.status === 'approved' || ecr.status === 'converted') {
      return { approved: 1, total: 1, pct: 100, pendingLabel: '已完成' };
    }
    if (ecr.status === 'rejected') {
      return { approved: 0, total: 1, pct: 0, pendingLabel: '不予变更' };
    }
    return { approved: 0, total: 1, pct: 0, pendingLabel: '待评估' };
  }
  const approved = nodes.filter((n) => n.status === 'approved').length;
  const pending = nodes.find((n) => n.status === 'pending');
  const rejected = nodes.find((n) => n.status === 'rejected');
  const pct = Math.round((approved / nodes.length) * 100);
  const pendingLabel = rejected
    ? `已驳回(${rejected.assigneeName})`
    : pending
      ? `待${pending.assigneeName}`
      : '已全签';
  return { approved, total: nodes.length, pct, pendingLabel };
}

// ==================== ECR List Board ====================

export interface PlmEcrBoardProps {
  ecrs: PlmEcr[];
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  selectedEcrNo: string | null;
  loading?: boolean;
  autoNotifyEnabled?: boolean;
  canWrite?: boolean;
  onSelectEcr: (ecr: PlmEcr) => void;
  onOpenNewEcr: () => void;
  onOpenNotifyPreview?: (ecr: PlmEcr) => void;
}

const PAGE_SIZE = 10;

export function PlmEcrBoard({
  ecrs,
  searchQuery,
  onSearchChange,
  selectedEcrNo,
  loading = false,
  autoNotifyEnabled = false,
  canWrite = true,
  onSelectEcr,
  onOpenNewEcr,
  onOpenNotifyPreview,
}: PlmEcrBoardProps) {
  const [viewTab, setViewTab] = useState<EcrViewTab>('apply');
  const [localSearch, setLocalSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [certFilter, setCertFilter] = useState<string>('ALL');
  const [notifyFilter, setNotifyFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);

  const effectiveSearch = onSearchChange ? searchQuery : localSearch;
  const setEffectiveSearch = (val: string) => {
    setPage(1);
    if (onSearchChange) onSearchChange(val);
    else setLocalSearch(val);
  };

  const query = effectiveSearch.trim().toLowerCase();

  const tabCounts = useMemo(() => {
    const approve = ecrs.filter((e) => e.status === 'in_review' || e.status === 'evaluating').length;
    const notify = ecrs.filter(
      (e) => e.status === 'approved_pending_notify' || e.status === 'notified_archived',
    ).length;
    return { apply: ecrs.length, approve, notify };
  }, [ecrs]);

  const filtered = useMemo(() => {
    return ecrs.filter((e) => {
      if (viewTab === 'approve' && e.status !== 'in_review' && e.status !== 'evaluating') {
        return false;
      }
      if (
        viewTab === 'notify' &&
        e.status !== 'approved_pending_notify' &&
        e.status !== 'notified_archived'
      ) {
        return false;
      }
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (certFilter === 'yes' && !e.involvesCertification) return false;
      if (certFilter === 'no' && e.involvesCertification) return false;
      const nStatus = e.notifyStatus ?? 'unnotified';
      if (notifyFilter !== 'ALL' && nStatus !== notifyFilter) return false;
      if (query) {
        const hay = [
          e.ecrNo, e.originalEcrNo, e.title, e.productModel, e.projectName, e.reasonType,
          e.applicant, ...e.targetMaterials, e.convertedEcnNo, e.beforeChangeDesc, e.afterChangePlan,
        ].join(' ').toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [ecrs, viewTab, statusFilter, certFilter, notifyFilter, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );

  return (
    <div data-plm-ecr-board="true" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Top 3-tab switcher (<= 5 chars each) + right governance badge & primary CTA */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <TabList className="sw-tabs" data-variant="pill" data-plm-ecr-view-tabs="true" aria-label="设计变更评审视图">
          {ECR_VIEW_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={viewTab === t.key}
              data-plm-ecr-view-tab={t.key}
              data-state={viewTab === t.key ? 'active' : 'inactive'}
              onClick={() => {
                setViewTab(t.key);
                setPage(1);
              }}
            >
              {t.label}
              {tabCounts[t.key] > 0 && <span className="plm-facet-cnt">{tabCounts[t.key]}</span>}
            </button>
          ))}
        </TabList>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span
            className={autoNotifyEnabled ? 'cs-badge cs-badge--success' : 'cs-badge cs-badge--warning'}
            data-plm-auto-notify-badge="true"
          >
            {autoNotifyEnabled ? '自动发信：已开启' : '自动发信：已关闭'}
          </span>
          {canWrite && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-plm-drawer-trigger="true"
              data-plm-new-ecr="true"
              data-plm-new-ecr-inline="true"
              onClick={onOpenNewEcr}
            >
              + 发起变更申请
            </button>
          )}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div
        className="flex flex-wrap items-center gap-2"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          padding: '10px 12px',
          border: '1px solid var(--sw-border)',
          borderRadius: 10,
          background: 'var(--sw-surface)',
        }}
        data-plm-ecr-toolbar="true"
      >
        <input
          type="search"
          className="plm-input flex-1 min-w-[220px]"
          style={{ minWidth: 220, flex: '1 1 220px' }}
          placeholder="搜索变更单号 / 标题 / 产品型号 / 料号…"
          aria-label="搜索变更申请"
          value={effectiveSearch}
          onChange={(e) => setEffectiveSearch(e.target.value)}
        />
        <RdSelect
          aria-label="筛选评审状态"
          className="cs-select"
          style={{ width: 140, flex: '0 0 auto' }}
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          options={ECR_STATUS_OPTIONS}
        />
        <RdSelect
          aria-label="筛选涉及认证"
          className="cs-select"
          style={{ width: 140, flex: '0 0 auto' }}
          value={certFilter}
          onValueChange={(v) => {
            setCertFilter(v);
            setPage(1);
          }}
          options={CERT_FILTER_OPTIONS}
        />
        <RdSelect
          aria-label="筛选通知状态"
          className="cs-select"
          style={{ width: 136, flex: '0 0 auto' }}
          value={notifyFilter}
          onValueChange={(v) => {
            setNotifyFilter(v);
            setPage(1);
          }}
          options={NOTIFY_FILTER_OPTIONS}
        />
        {(statusFilter !== 'ALL' || certFilter !== 'ALL' || notifyFilter !== 'ALL' || query) && (
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            onClick={() => {
              setStatusFilter('ALL');
              setCertFilter('ALL');
              setNotifyFilter('ALL');
              setEffectiveSearch('');
              setPage(1);
            }}
          >
            重置
          </button>
        )}
      </div>

      {loading && ecrs.length === 0 ? (
        <div className="plm-empty">正在加载设计变更评审单（JL-QA-005 V1.5）…</div>
      ) : pagedItems.length === 0 ? (
        <div className="plm-empty">
          {ecrs.length === 0
            ? '暂无设计变更申请，点击右上角「+ 发起变更申请」创建《设计变更评审单 (JL-QA-005 V1.5)》'
            : '当前筛选条件下暂无变更申请'}
        </div>
      ) : (
        <div
          role="table"
          aria-label="设计变更评审单列表"
          data-plm-ecr-list="true"
          style={{
            border: '1px solid var(--sw-border)',
            borderRadius: 10,
            background: 'var(--sw-surface)',
            overflowX: 'auto',
          }}
        >
          <div
            role="row"
            style={{
              display: 'grid',
              gridTemplateColumns: '132px minmax(220px, 1.8fr) 118px 148px 82px 86px 96px 144px',
              gap: 10,
              padding: '10px 14px',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--sw-muted-text)',
              background: 'var(--sw-muted-surface)',
              borderBottom: '1px solid var(--sw-border)',
              minWidth: 1020,
            }}
          >
            <div role="columnheader">变更单号</div>
            <div role="columnheader">变更概要与关联产品</div>
            <div role="columnheader">状态</div>
            <div role="columnheader">会签进度</div>
            <div role="columnheader">涉及认证</div>
            <div role="columnheader">通知状态</div>
            <div role="columnheader">申请日期</div>
            <div role="columnheader">操作</div>
          </div>

          <div role="rowgroup">
            {pagedItems.map((ecr, idx) => {
              const isSelected = selectedEcrNo === ecr.ecrNo;
              const st = ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft;
              const prog = getReviewProgress(ecr);
              const isNotified = (ecr.notifyStatus ?? 'unnotified') === 'notified';
              return (
                <div
                  key={ecr.ecrNo}
                  role="row"
                  data-plm-ecr-card={ecr.ecrNo}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '132px minmax(220px, 1.8fr) 118px 148px 82px 86px 96px 144px',
                    gap: 10,
                    padding: '12px 14px',
                    alignItems: 'center',
                    fontSize: 13,
                    minWidth: 1020,
                    borderBottom: idx < pagedItems.length - 1 ? '1px solid var(--sw-border)' : 'none',
                    background: isSelected ? 'var(--sw-muted-surface)' : 'transparent',
                  }}
                >
                  <div role="cell" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="plm-code" style={{ fontWeight: 600 }}>
                      {ecr.originalEcrNo ?? ecr.ecrNo}
                    </span>
                    {ecr.isHistoricalImport && (
                      <span className="cs-badge" style={{ width: 'fit-content' }}>
                        历史导入
                      </span>
                    )}
                  </div>

                  <div role="cell" style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                    <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ecr.title}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: 'var(--sw-muted-text)' }}>
                      {ecr.productModel && <span>型号 {ecr.productModel}</span>}
                      {ecr.targetMaterials.slice(0, 3).map((sap) => (
                        <span key={sap} className="cs-rel-chip plm-code">
                          {sap}
                        </span>
                      ))}
                      {ecr.targetMaterials.length > 3 && (
                        <span>+{ecr.targetMaterials.length - 3}</span>
                      )}
                      <span>申请人：{ecr.applicant || '—'}</span>
                    </div>
                  </div>

                  <div role="cell">
                    <span className={st.badgeClass}>
                      {st.label}
                    </span>
                  </div>

                  <div role="cell" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ fontSize: 12, color: 'var(--sw-text)' }}>
                      {prog.approved}/{prog.total} · {prog.pendingLabel}
                    </div>
                    <div
                      style={{
                        height: 6,
                        width: '100%',
                        borderRadius: 999,
                        background: 'var(--sw-muted-surface)',
                        border: '1px solid var(--sw-border)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${prog.pct}%`,
                          background: 'var(--sw-accent)',
                          borderRadius: 999,
                        }}
                      />
                    </div>
                  </div>

                  <div role="cell">
                    {ecr.involvesCertification ? (
                      <span className="cs-badge cs-badge--danger">涉及认证</span>
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>否</span>
                    )}
                  </div>

                  <div role="cell">
                    <span className={isNotified ? 'cs-badge cs-badge--success' : 'cs-badge cs-badge--warning'}>
                      {isNotified ? '已通知' : '待通知'}
                    </span>
                  </div>

                  <div role="cell" style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                    {ecr.applyDate || ecr.createdAt.slice(0, 10)}
                  </div>

                  <div role="cell" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="cs-btn cs-btn--secondary plm-btn-xs"
                      data-plm-drawer-trigger="true"
                      data-plm-ecr-open-detail={ecr.ecrNo}
                      onClick={() => onSelectEcr(ecr)}
                    >
                      {canWrite && ecr.status === 'draft' && !ecr.isHistoricalImport ? '编辑草稿' : '会签详情'}
                    </button>
                    {onOpenNotifyPreview && (
                      <button
                        type="button"
                        className="cs-btn cs-btn--secondary plm-btn-xs"
                        data-plm-drawer-trigger="true"
                        data-plm-ecr-open-notify={ecr.ecrNo}
                        onClick={() => onOpenNotifyPreview(ecr)}
                      >
                        通告预览
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pagination & Total Count */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 12,
          color: 'var(--sw-muted-text)',
          padding: '4px 2px',
        }}
        data-plm-ecr-pagination="true"
      >
        <span>
          共 <strong>{filtered.length}</strong> 条变更申请（总计 {ecrs.length} 条）
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-xs"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            上一页
          </button>
          <span>
            第 {safePage} / {totalPages} 页
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-xs"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== ECR Review / Signoff Detail Drawer (24px padding) ====================

export interface PlmEcrDetailProps {
  ecr: PlmEcr;
  parts?: PlmPart[];
  transitioning?: boolean;
  signingNode?: boolean;
  updating?: boolean;
  onTransition: (
    ecr: PlmEcr,
    action: PlmEcrAction,
    opts?: { evalNote?: string; switchMode?: string; overrideReason?: string },
  ) => Promise<void>;
  onSignoffNode?: (
    ecr: PlmEcr,
    nodeId: string,
    decision: 'approved' | 'rejected',
    comment?: string,
  ) => Promise<void>;
  onUpdateDraft?: (ecr: PlmEcr, input: PlmEcrCreateInput) => Promise<void>;
  onCancel?: () => void;
  onOpenNotifyPreview?: (ecr: PlmEcr) => void;
  onSelectPartSap?: (sap: string) => void;
  onJumpToEcn?: (ecnId: string) => void;
}

const ECR_SWITCH_MODES = [
  '按批次号切换（试产批次生效）',
  '自然切换（优先消耗现有库存）',
  '按工单号切换（下发 MES）',
];

export function PlmEcrDetailContent({
  ecr,
  parts = [],
  transitioning = false,
  signingNode = false,
  updating = false,
  onTransition,
  onSignoffNode,
  onUpdateDraft,
  onCancel,
  onOpenNotifyPreview,
  onSelectPartSap,
  onJumpToEcn,
}: PlmEcrDetailProps) {
  const reviewNodes = ecr.reviewNodes ?? [];
  const pendingNodes = reviewNodes.filter((n) => n.status === 'pending');

  const [selectedNodeId, setSelectedNodeId] = useState<string>(pendingNodes[0]?.nodeId ?? '');
  const [signoffComment, setSignoffComment] = useState('');
  const [signoffErr, setSignoffErr] = useState<string | null>(null);
  const [evalNote, setEvalNote] = useState(ecr.evalNote ?? '');
  const [switchMode, setSwitchMode] = useState(ECR_SWITCH_MODES[0]!);
  const [sodError, setSodError] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  useEffect(() => {
    setEvalNote(ecr.evalNote ?? '');
    setSodError(null);
    setOverrideReason('');
    setSignoffErr(null);
    setSignoffComment('');
    const firstPending = (ecr.reviewNodes ?? []).find((n) => n.status === 'pending');
    setSelectedNodeId(firstPending?.nodeId ?? '');
  }, [ecr.ecrNo, ecr.evalNote, ecr.reviewNodes]);

  const st = ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft;
  const canSignoff =
    !ecr.isHistoricalImport && ecr.status === 'in_review' && pendingNodes.length > 0 && Boolean(onSignoffNode);
  const canSubmitReview =
    !ecr.isHistoricalImport && (ecr.status === 'draft' || ecr.status === 'rejected') && reviewNodes.length > 0;
  const canLegacySubmit =
    !ecr.isHistoricalImport && (ecr.status === 'draft' || ecr.status === 'rejected') && reviewNodes.length === 0;
  const canLegacyEvaluate = !ecr.isHistoricalImport && ecr.status === 'evaluating';
  const canConvert = ecr.status === 'approved' || ecr.status === 'approved_pending_notify';

  const handleNodeSignoff = async (decision: 'approved' | 'rejected') => {
    if (!onSignoffNode || !selectedNodeId) return;
    setSignoffErr(null);
    try {
      await onSignoffNode(ecr, selectedNodeId, decision, signoffComment.trim() || undefined);
      setSignoffComment('');
    } catch (err) {
      setSignoffErr(errorText(err, '电子签批失败'));
    }
  };

  const handleAction = async (action: PlmEcrAction, override?: string) => {
    setSodError(null);
    try {
      await onTransition(ecr, action, {
        evalNote: evalNote.trim() || undefined,
        switchMode: action === 'convert_to_ecn' ? switchMode : undefined,
        overrideReason: override?.trim() || undefined,
      });
      setOverrideReason('');
    } catch (err) {
      if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
        setSodError(err.message);
      }
    }
  };

  if (ecr.status === 'draft' && !ecr.isHistoricalImport && onUpdateDraft) {
    return (
      <PlmNewEcrFormContent
        key={ecr.ecrNo}
        initialEcr={ecr}
        parts={parts}
        submitting={updating}
        onSubmit={(input) => onUpdateDraft(ecr, input)}
        onCancel={onCancel ?? (() => {})}
      />
    );
  }

  return (
    <div
      className="w-full max-w-[640px] overflow-x-hidden"
      style={{
        padding: 24,
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
      data-plm-ecr-detail={ecr.ecrNo}
    >
      {/* Header status strip */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={st.badgeClass}>
            {st.label}
          </span>
          {ecr.involvesCertification && (
            <span className="cs-badge cs-badge--danger">涉及认证变更</span>
          )}
          {ecr.isHistoricalImport && (
            <span className="cs-badge">2026 历史导入归档</span>
          )}
        </div>
        {onOpenNotifyPreview && (
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-detail-open-notify="true"
            onClick={() => onOpenNotifyPreview(ecr)}
          >
            查看部门通告预览
          </button>
        )}
      </div>

      {/* Section 1: Countersignature Progress Table */}
      <div style={CARD_BOX_STYLE} data-plm-ecr-signoff-progress="true">
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
          多角色会签复核进度（{reviewNodes.filter((n) => n.status === 'approved').length}/{reviewNodes.length}）
        </div>
        {reviewNodes.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--sw-muted-text)' }}>
            暂无多角色会签节点（传统评估模式或历史归档记录）。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {reviewNodes.map((node: PlmEcrReviewNode) => {
              const badgeCls =
                node.status === 'approved'
                  ? 'cs-badge cs-badge--success'
                  : node.status === 'rejected'
                    ? 'cs-badge cs-badge--danger'
                    : 'cs-badge cs-badge--warning';
              const statusTxt =
                node.status === 'approved'
                  ? '同意变更'
                  : node.status === 'rejected'
                    ? '不予变更'
                    : '待复核';
              return (
                <div
                  key={node.nodeId}
                  data-plm-review-node={node.nodeId}
                  style={{
                    border: '1px solid var(--sw-border)',
                    borderRadius: 8,
                    padding: '10px 12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    className="flex items-start justify-between gap-3"
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div
                      className="min-w-0 flex-1"
                      style={{
                        minWidth: 0,
                        flex: '1 1 0%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        flexWrap: 'wrap',
                      }}
                    >
                      <strong style={{ fontSize: 13 }}>{node.roleLabel}</strong>
                      <span style={{ fontSize: 13 }}>{node.assigneeName}</span>
                      {node.lockedReason && (
                        <span
                          className="cs-badge"
                          style={{
                            whiteSpace: 'normal',
                            overflowWrap: 'anywhere',
                            maxWidth: '100%',
                            flexShrink: 1,
                          }}
                        >
                          {node.lockedReason}
                        </span>
                      )}
                    </div>
                    <span
                      className={`${badgeCls} shrink-0 whitespace-nowrap`}
                      style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                    >
                      {statusTxt}
                    </span>
                  </div>
                  {(node.signedAt || node.comment) && (
                    <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <span>意见：{node.comment || '—'}</span>
                      {node.signedAt && (
                        <span>
                          电子签批：{node.signedBy || node.assigneeName} · {node.signedAt.replace('T', ' ').slice(0, 19)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: Quick Electronic Signoff Box */}
      {canSignoff && (
        <div style={CARD_BOX_STYLE} data-plm-ecr-quick-signoff="true">
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
            待签节点快捷电子签批
          </div>
          {signoffErr && <div className="cs-alert cs-alert--danger" style={{ marginBottom: 8 }}>{signoffErr}</div>}
          <div className="plm-field">
            <label htmlFor="plmEcrSignoffNode">选择待签会签节点</label>
            <RdSelect
              id="plmEcrSignoffNode"
              className="cs-select"
              style={{ width: '100%' }}
              value={selectedNodeId}
              onValueChange={setSelectedNodeId}
              options={pendingNodes.map((n) => ({
                value: n.nodeId,
                label: `${n.roleLabel} · ${n.assigneeName}`,
              }))}
            />
          </div>
          <div className="plm-field" style={{ marginTop: 8 }}>
            <label htmlFor="plmEcrSignoffComment">会签意见</label>
            <Textarea
              id="plmEcrSignoffComment"
              className="plm-textarea"
              rows={2}
              placeholder="输入质量复核、认证评估或工程确认意见…"
              value={signoffComment}
              onChange={(e) => setSignoffComment(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              disabled={signingNode || !selectedNodeId}
              data-plm-signoff-approve="true"
              onClick={() => void handleNodeSignoff('approved')}
            >
              {signingNode ? '签批中…' : '同意变更'}
            </button>
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              disabled={signingNode || !selectedNodeId}
              data-plm-signoff-reject="true"
              onClick={() => void handleNodeSignoff('rejected')}
            >
              不予变更
            </button>
          </div>
        </div>
      )}

      {/* Section 3: Electronic JL-QA-005 V1.5 Form Read-Only View */}
      <div style={CARD_BOX_STYLE} data-plm-jl-qa-005-sheet="true">
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--sw-border)' }}>
          《设计变更评审单 (JL-QA-005 V1.5)》电子表单
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, fontSize: 13 }}>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>变更编号：</span><strong className="plm-code">{ecr.originalEcrNo ?? ecr.ecrNo}</strong></div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>申请日期：</span>{ecr.applyDate || ecr.createdAt.slice(0, 10)}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>申请人：</span>{ecr.applicant || '—'}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>变更动因：</span>{ecr.reasonType}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>项目名称：</span>{ecr.projectName || '—'}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>产品型号：</span>{ecr.productModel || '—'}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>SQE RoHS 合规：</span>{ecr.rohsCompliant ? '已确认符合 RoHS' : '未确认 / 不涉及'}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>工程试跑台数：</span>{ecr.pilotRunQty != null ? `${ecr.pilotRunQty} 台` : '—'}</div>
        </div>

        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--sw-border)', display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>关联料号（{ecr.targetMaterials.length}）</div>
            <div className="cs-rel-chips">
              {ecr.targetMaterials.map((sap) => (
                <button
                  key={sap}
                  type="button"
                  className="cs-rel-chip plm-code"
                  onClick={() => onSelectPartSap?.(sap)}
                >
                  {sap}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>变更前描述</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ecr.beforeChangeDesc || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>变更后方案</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ecr.afterChangePlan || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>研发测试内容及结果</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ecr.rdTestResult || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>测试组测试内容及结果</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ecr.qaTestResult || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>库存与在途处理方案</div>
            <div>
              现有库存：{ecr.inventoryPlan?.currentStock ?? 0} · 在途 PO：{ecr.inventoryPlan?.inTransitPo ?? 0} · 供应商投产数：{ecr.inventoryPlan?.supplierWip ?? 0}
            </div>
            <div style={{ marginTop: 4 }}>处理方式：{ecr.inventoryPlan?.disposition || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>通告部门清单</div>
            <div className="cs-rel-chips">
              {(ecr.notifyDepartments ?? []).length > 0 ? (
                (ecr.notifyDepartments ?? []).map((d) => (
                  <span key={d} className="cs-rel-chip">
                    {d}
                  </span>
                ))
              ) : (
                <span style={{ color: 'var(--sw-muted-text)' }}>未指定</span>
              )}
            </div>
          </div>
        </div>

        {ecr.convertedEcnNo && (
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--sw-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>已转正式 ECN</span>
            <button
              type="button"
              className="plm-crosslink-btn plm-code"
              onClick={() => onJumpToEcn?.(ecr.convertedEcnNo!)}
            >
              {ecr.convertedEcnNo} →
            </button>
          </div>
        )}
      </div>

      {/* Section 4: Workflow Actions (Resubmit / Legacy Evaluate / Convert to ECN) */}
      {(canSubmitReview || canLegacySubmit || canLegacyEvaluate || canConvert) && (
        <div style={CARD_BOX_STYLE}>
          {canConvert && (
            <div className="plm-field" style={{ marginBottom: 8 }}>
              <label htmlFor="plmEcrSwitchMode">转 ECN 切换策略</label>
              <RdSelect
                id="plmEcrSwitchMode"
                className="cs-select"
                style={{ width: '100%' }}
                value={switchMode}
                onValueChange={setSwitchMode}
                options={ECR_SWITCH_MODES.map((m) => ({ value: m, label: m }))}
              />
            </div>
          )}

          {canLegacyEvaluate && (
            <div className="plm-field" style={{ marginBottom: 8 }}>
              <label htmlFor="plmEcrEvalNote">评估结论 / 审批说明</label>
              <Textarea
                id="plmEcrEvalNote"
                className="plm-textarea"
                rows={2}
                value={evalNote}
                onChange={(e) => setEvalNote(e.target.value)}
              />
            </div>
          )}

          {sodError && (
            <div className="cs-alert cs-alert--warning" style={{ marginBottom: 8 }}>
              <div>{sodError}</div>
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input
                  type="text"
                  className="plm-input"
                  placeholder="试点特批原因（至少 4 个字）"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                />
                <button
                  type="button"
                  className="cs-btn cs-btn--primary plm-btn-sm"
                  disabled={transitioning || overrideReason.trim().length < 4}
                  onClick={() => void handleAction('approve', overrideReason)}
                >
                  特批批准
                </button>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {canSubmitReview && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                disabled={transitioning}
                onClick={() => void handleAction('submit_review')}
              >
                {transitioning ? '提交中…' : '提交发起会签'}
              </button>
            )}
            {canLegacySubmit && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                disabled={transitioning}
                onClick={() => void handleAction('submit')}
              >
                {transitioning ? '提交中…' : '提交评估'}
              </button>
            )}
            {canLegacyEvaluate && (
              <>
                <button
                  type="button"
                  className="cs-btn cs-btn--primary"
                  disabled={transitioning}
                  onClick={() => void handleAction('approve')}
                >
                  批准 ECR
                </button>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary"
                  disabled={transitioning}
                  onClick={() => void handleAction('reject')}
                >
                  驳回
                </button>
              </>
            )}
            {canConvert && (
              <button
                type="button"
                className="cs-btn cs-btn--secondary"
                data-plm-ecr-convert="true"
                disabled={transitioning}
                onClick={() => void handleAction('convert_to_ecn')}
              >
                {transitioning ? '转换中…' : '转为正式 ECN'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== New ECR Form Drawer (JL-QA-005 V1.5, 24px padding) ====================

export interface PlmNewEcrFormProps {
  parts: PlmPart[];
  initialEcr?: PlmEcr;
  submitting?: boolean;
  onSubmit: (input: PlmEcrCreateInput) => Promise<void>;
  onCancel: () => void;
}

interface DraftReviewNode extends PlmEcrReviewNodeInput {
  localId: string;
}

interface DirectoryUserOption {
  userId: string;
  name: string;
}

const DEFAULT_NOTIFY_DEPTS = ['研发部', '质量部 (DQE/SQE)', '生产制造部'];
const DEFAULT_DISPOSITION = '现有库存自然消耗，新批次按变更后方案切换';

function buildInitialReviewNodes(ecr?: PlmEcr): DraftReviewNode[] {
  const existing = ecr?.reviewNodes ?? [];
  const mapped: DraftReviewNode[] = existing.map((n, idx) => ({
    localId: n.nodeId || `node_${n.role}_${idx + 1}`,
    nodeId: n.nodeId,
    role: n.role,
    roleLabel: n.roleLabel,
    assigneeName: n.assigneeName ?? '',
    assigneeUserId: n.assigneeUserId ?? null,
    required: n.required,
  }));
  if (!mapped.some((n) => n.role === 'dqe')) {
    mapped.unshift({
      localId: 'dqe_locked',
      role: 'dqe',
      roleLabel: '质量人员 (DQE)',
      assigneeName: '',
      assigneeUserId: null,
      required: true,
    });
  }
  return mapped;
}

function buildInitialKnownUsers(ecr?: PlmEcr): Record<string, DirectoryUserOption> {
  const map: Record<string, DirectoryUserOption> = {};
  for (const n of ecr?.reviewNodes ?? []) {
    const uid = n.assigneeUserId?.trim();
    const name = n.assigneeName?.trim();
    if (uid && name) map[uid] = { userId: uid, name };
  }
  return map;
}

export function PlmNewEcrFormContent({
  parts,
  initialEcr,
  submitting = false,
  onSubmit,
  onCancel,
}: PlmNewEcrFormProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [applyDate, setApplyDate] = useState(
    () => initialEcr?.applyDate || initialEcr?.createdAt?.slice(0, 10) || today,
  );
  const [projectName, setProjectName] = useState(() => initialEcr?.projectName ?? '');
  const [productModel, setProductModel] = useState(() => initialEcr?.productModel ?? '');
  const [title, setTitle] = useState(() => initialEcr?.title ?? '');
  const [reasonType, setReasonType] = useState<PlmEcrReasonType>(
    () => initialEcr?.reasonType ?? '品质整改',
  );
  const [beforeChangeDesc, setBeforeChangeDesc] = useState(
    () => initialEcr?.beforeChangeDesc ?? '',
  );
  const [afterChangePlan, setAfterChangePlan] = useState(() => initialEcr?.afterChangePlan ?? '');
  const [selectedMaterials, setSelectedMaterials] = useState<string[]>(() =>
    initialEcr ? [...(initialEcr.targetMaterials ?? [])] : parts[0]?.sap ? [parts[0].sap] : [],
  );
  const [sapQuery, setSapQuery] = useState('');
  const [sapSuggestions, setSapSuggestions] = useState<PlmPart[]>([]);
  const [whereUsedMap, setWhereUsedMap] = useState<Record<string, PlmWhereUsedResult>>({});
  const [rohsCompliant, setRohsCompliant] = useState(() => Boolean(initialEcr?.rohsCompliant));
  const [rdTestResult, setRdTestResult] = useState(() => initialEcr?.rdTestResult ?? '');
  const [qaTestResult, setQaTestResult] = useState(() => initialEcr?.qaTestResult ?? '');
  const [pilotRunQty, setPilotRunQty] = useState(() => String(initialEcr?.pilotRunQty ?? 0));
  const [currentStock, setCurrentStock] = useState(() =>
    String(initialEcr?.inventoryPlan?.currentStock ?? 0),
  );
  const [inTransitPo, setInTransitPo] = useState(() =>
    String(initialEcr?.inventoryPlan?.inTransitPo ?? 0),
  );
  const [supplierWip, setSupplierWip] = useState(() =>
    String(initialEcr?.inventoryPlan?.supplierWip ?? 0),
  );
  const [disposition, setDisposition] = useState(() =>
    initialEcr ? (initialEcr.inventoryPlan?.disposition ?? '') : DEFAULT_DISPOSITION,
  );
  const [involvesCertification, setInvolvesCertification] = useState(() =>
    Boolean(initialEcr?.involvesCertification),
  );

  // Countersignature nodes: DQE always locked!
  const [reviewNodes, setReviewNodes] = useState<DraftReviewNode[]>(() =>
    buildInitialReviewNodes(initialEcr),
  );
  const [empQuery, setEmpQuery] = useState('');
  const [empOptions, setEmpOptions] = useState<DirectoryUserOption[]>([]);
  const [knownUsers, setKnownUsers] = useState<Record<string, DirectoryUserOption>>(() =>
    buildInitialKnownUsers(initialEcr),
  );
  const [newNodeRole, setNewNodeRole] = useState<PlmEcrReviewRole>('rd_lead');
  const [newNodeUserId, setNewNodeUserId] = useState('');

  const [notifyDepartments, setNotifyDepartments] = useState<string[]>(() =>
    initialEcr ? [...(initialEcr.notifyDepartments ?? [])] : [...DEFAULT_NOTIFY_DEPTS],
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!initialEcr) return;
    setApplyDate(initialEcr.applyDate || initialEcr.createdAt?.slice(0, 10) || today);
    setProjectName(initialEcr.projectName ?? '');
    setProductModel(initialEcr.productModel ?? '');
    setTitle(initialEcr.title ?? '');
    setReasonType(initialEcr.reasonType ?? '品质整改');
    setBeforeChangeDesc(initialEcr.beforeChangeDesc ?? '');
    setAfterChangePlan(initialEcr.afterChangePlan ?? '');
    setSelectedMaterials([...(initialEcr.targetMaterials ?? [])]);
    setRohsCompliant(Boolean(initialEcr.rohsCompliant));
    setRdTestResult(initialEcr.rdTestResult ?? '');
    setQaTestResult(initialEcr.qaTestResult ?? '');
    setPilotRunQty(String(initialEcr.pilotRunQty ?? 0));
    setCurrentStock(String(initialEcr.inventoryPlan?.currentStock ?? 0));
    setInTransitPo(String(initialEcr.inventoryPlan?.inTransitPo ?? 0));
    setSupplierWip(String(initialEcr.inventoryPlan?.supplierWip ?? 0));
    setDisposition(initialEcr.inventoryPlan?.disposition ?? '');
    setInvolvesCertification(Boolean(initialEcr.involvesCertification));
    setReviewNodes(buildInitialReviewNodes(initialEcr));
    setNotifyDepartments([...(initialEcr.notifyDepartments ?? [])]);
    setErrorMsg(null);
    const seeded = buildInitialKnownUsers(initialEcr);
    if (Object.keys(seeded).length > 0) {
      setKnownUsers((prev) => ({ ...seeded, ...prev }));
    }
  }, [initialEcr?.ecrNo, initialEcr?.updatedAt]);

  // Auto-lock Product Manager & Project Manager when involvesCertification is toggled ON
  useEffect(() => {
    if (!involvesCertification) return;
    setReviewNodes((prev) => {
      const next = [...prev];
      if (!next.some((n) => n.role === 'product_manager')) {
        next.push({
          localId: 'pm_cert_locked',
          role: 'product_manager',
          roleLabel: '产品经理',
          assigneeName: '',
          assigneeUserId: null,
          required: true,
        });
      }
      if (!next.some((n) => n.role === 'project_manager')) {
        next.push({
          localId: 'pjm_cert_locked',
          role: 'project_manager',
          roleLabel: '项目经理',
          assigneeName: '',
          assigneeUserId: null,
          required: true,
        });
      }
      return next;
    });
  }, [involvesCertification]);

  // Sanitized Zero-PII employee directory search (must include bound userId)
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchPlmEmployeeDirectory(empQuery, 20)
        .then((res) => {
          if (cancelled) return;
          const bound: DirectoryUserOption[] = (res.items ?? [])
            .filter((x) => typeof x.userId === 'string' && x.userId.trim().length > 0 && x.name.trim().length > 0)
            .map((x) => ({ userId: String(x.userId).trim(), name: x.name.trim() }));
          setEmpOptions(bound);
          if (bound.length > 0) {
            setKnownUsers((prev) => {
              const next = { ...prev };
              for (const u of bound) next[u.userId] = u;
              return next;
            });
          }
        })
        .catch(() => {
          if (!cancelled) setEmpOptions([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [empQuery]);

  // SAP part lookup
  useEffect(() => {
    const q = sapQuery.trim();
    if (q.length < 2) {
      setSapSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetchPlmParts({ q, page: 1, pageSize: 6 })
        .then((res) => {
          if (!cancelled) setSapSuggestions(res.items ?? []);
        })
        .catch(() => {
          if (!cancelled) setSapSuggestions([]);
        });
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sapQuery]);

  // Auto Where-Used preview
  useEffect(() => {
    let cancelled = false;
    for (const sap of selectedMaterials) {
      if (whereUsedMap[sap]) continue;
      fetchPlmWhereUsed(sap, { maxDepth: 4 })
        .then((res) => {
          if (!cancelled) setWhereUsedMap((prev) => ({ ...prev, [sap]: res }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [selectedMaterials, whereUsedMap]);

  const addMaterials = (raw: string) => {
    const pieces = raw
      .split(/[,，;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    setSelectedMaterials((prev) => Array.from(new Set([...prev, ...pieces])));
    setSapQuery('');
    setSapSuggestions([]);
  };

  const isNodeLocked = (role: PlmEcrReviewRole) =>
    role === 'dqe' ||
    (involvesCertification && (role === 'product_manager' || role === 'project_manager'));

  const updateNodeAssigneeByUserId = (localId: string, userId: string) => {
    const cleanId = userId.trim();
    const user = cleanId ? knownUsers[cleanId] : undefined;
    setReviewNodes((prev) =>
      prev.map((n) =>
        n.localId === localId
          ? {
              ...n,
              assigneeUserId: user ? user.userId : null,
              assigneeName: user ? user.name : '',
            }
          : n,
      ),
    );
  };

  const removeNode = (localId: string, role: PlmEcrReviewRole) => {
    if (isNodeLocked(role)) return;
    setReviewNodes((prev) => prev.filter((n) => n.localId !== localId));
  };

  const addCustomNode = () => {
    const cleanId = newNodeUserId.trim();
    const user = cleanId ? knownUsers[cleanId] : undefined;
    if (!user) return;
    const roleLabel =
      REVIEW_ROLE_OPTIONS.find((r) => r.value === newNodeRole)?.label ?? '确认人员';
    setReviewNodes((prev) => [
      ...prev,
      {
        localId: `node_${Date.now()}_${prev.length}`,
        role: newNodeRole,
        roleLabel,
        assigneeName: user.name,
        assigneeUserId: user.userId,
        required: true,
      },
    ]);
    setNewNodeUserId('');
  };

  const formatUserLabel = (user: DirectoryUserOption, pool: DirectoryUserOption[]) => {
    const sameNameCount = pool.filter((u) => u.name === user.name).length;
    return sameNameCount > 1 ? `${user.name} (ID: ${user.userId})` : user.name;
  };

  const getUserSelectOptions = (selectedUserId: string | null | undefined, placeholder: string) => {
    const pool: DirectoryUserOption[] = [...empOptions];
    const cleanSelected = selectedUserId?.trim();
    if (cleanSelected && !pool.some((u) => u.userId === cleanSelected) && knownUsers[cleanSelected]) {
      pool.unshift(knownUsers[cleanSelected]!);
    }
    return [
      { value: '', label: pool.length > 0 ? placeholder : '暂无可选系统账号' },
      ...pool.map((u) => ({ value: u.userId, label: formatUserLabel(u, pool) })),
    ];
  };

  const toggleNotifyDept = (dept: string) => {
    setNotifyDepartments((prev) =>
      prev.includes(dept) ? prev.filter((d) => d !== dept) : [...prev, dept],
    );
  };

  const submitForm = async (submitImmediately: boolean) => {
    if (!title.trim()) {
      setErrorMsg('请填写变更概要标题');
      return;
    }
    if (selectedMaterials.length === 0) {
      setErrorMsg('请至少添加 1 个关联料号');
      return;
    }
    const dqeNode = reviewNodes.find((n) => n.role === 'dqe');
    if (submitImmediately && (!dqeNode || !dqeNode.assigneeName.trim() || !dqeNode.assigneeUserId?.trim())) {
      setErrorMsg('质量人员 (DQE) 为强制必复核节点，请从员工目录选择绑定账号后再提交发起会签');
      return;
    }
    if (submitImmediately && involvesCertification) {
      const pmNode = reviewNodes.find((n) => n.role === 'product_manager');
      const pjmNode = reviewNodes.find((n) => n.role === 'project_manager');
      if (
        !pmNode?.assigneeName.trim() ||
        !pmNode?.assigneeUserId?.trim() ||
        !pjmNode?.assigneeName.trim() ||
        !pjmNode?.assigneeUserId?.trim()
      ) {
        setErrorMsg('涉及认证变更时必须从员工目录选择产品经理与项目经理确认人后再提交发起会签');
        return;
      }
    }
    if (submitImmediately && reviewNodes.some((n) => !n.assigneeUserId?.trim())) {
      setErrorMsg('所有会签确认人必须从员工目录中选择以绑定系统账号，不支持仅手填姓名');
      return;
    }
    setErrorMsg(null);
    try {
      await onSubmit({
        formMode: 'jl_qa_005',
        title: title.trim(),
        reasonType,
        applyDate: applyDate.trim() || today,
        projectName: projectName.trim(),
        productModel: productModel.trim(),
        beforeChangeDesc: beforeChangeDesc.trim(),
        afterChangePlan: afterChangePlan.trim(),
        targetMaterials: selectedMaterials,
        rohsCompliant,
        rdTestResult: rdTestResult.trim(),
        qaTestResult: qaTestResult.trim(),
        pilotRunQty: Number(pilotRunQty) || 0,
        inventoryPlan: {
          currentStock: Number(currentStock) || 0,
          inTransitPo: Number(inTransitPo) || 0,
          supplierWip: Number(supplierWip) || 0,
          disposition: disposition.trim() || null,
        },
        involvesCertification,
        notifyDepartments,
        reviewNodes: reviewNodes.map(({ localId: _id, ...rest }) => rest),
        submitImmediately,
      });
    } catch (err) {
      setErrorMsg(errorText(err, '提交设计变更评审单失败'));
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitForm(true);
  };

  return (
    <form
      onSubmit={handleFormSubmit}
      data-plm-new-ecr-form="true"
      data-plm-ecr-draft-editor={initialEcr?.ecrNo}
      className="w-full max-w-[640px] overflow-x-hidden"
      style={{
        padding: 24,
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
    >
      {initialEcr && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="cs-badge">草稿</span>
            <strong className="plm-code" style={{ fontSize: 13 }}>
              {initialEcr.originalEcrNo ?? initialEcr.ecrNo}
            </strong>
          </div>
          <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
            可继续编辑全部字段，点击「保存草稿」更新或「提交并发起会签」进入会签流程
          </span>
        </div>
      )}
      {errorMsg && <div className="cs-alert cs-alert--danger">{errorMsg}</div>}

      {/* Segment 1: Basic Info */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>1. 基础信息</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          <div className="plm-field">
            <label htmlFor="plmEcrApplyDate">申请日期</label>
            <input
              id="plmEcrApplyDate"
              className="plm-input"
              type="date"
              value={applyDate}
              onChange={(e) => setApplyDate(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmNewEcrReason">变更动因</label>
            <RdSelect
              id="plmNewEcrReason"
              className="cs-select"
              style={{ width: '100%' }}
              value={reasonType}
              onValueChange={(v) => setReasonType(v as PlmEcrReasonType)}
              options={ECR_REASON_TYPES.map((r) => ({ value: r, label: r }))}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmEcrProjectName">项目名称</label>
            <input
              id="plmEcrProjectName"
              className="plm-input"
              type="text"
              placeholder="例如：声学成像仪新一代平台"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmEcrProductModel">产品型号</label>
            <input
              id="plmEcrProductModel"
              className="plm-input"
              type="text"
              placeholder="例如：SW-PRO-200"
              value={productModel}
              onChange={(e) => setProductModel(e.target.value)}
            />
          </div>
        </div>
        <div className="plm-field" style={{ marginTop: 10 }}>
          <label htmlFor="plmNewEcrTitle">变更概要标题</label>
          <input
            id="plmNewEcrTitle"
            className="plm-input"
            type="text"
            required
            placeholder="简述设计变更核心内容"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
      </div>

      {/* Segment 2: Change Content & Target Materials + RoHS */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>2. 变更内容与关联料号</div>
        <div className="plm-field">
          <label htmlFor="plmEcrBeforeDesc">变更前描述</label>
          <Textarea
            id="plmEcrBeforeDesc"
            className="plm-textarea"
            rows={2}
            placeholder="描述现有设计状态、问题或瓶颈"
            value={beforeChangeDesc}
            onChange={(e) => setBeforeChangeDesc(e.target.value)}
          />
        </div>
        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="plmEcrAfterPlan">变更后方案</label>
          <Textarea
            id="plmEcrAfterPlan"
            className="plm-textarea"
            rows={2}
            placeholder="描述变更后的技术方案、替代规格及图纸版本要求"
            value={afterChangePlan}
            onChange={(e) => setAfterChangePlan(e.target.value)}
          />
        </div>
        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="plmNewEcrSapSearch">关联料号（支持检索添加或逗号分隔批量输入）</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              id="plmNewEcrSapSearch"
              className="plm-input"
              style={{ minWidth: 0, flex: '1 1 0%' }}
              type="text"
              placeholder="输入 SAP 料号（可逗号分隔多个）…"
              value={sapQuery}
              onChange={(e) => setSapQuery(e.target.value)}
            />
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
              disabled={!sapQuery.trim()}
              onClick={() => addMaterials(sapQuery)}
            >
              添加
            </button>
          </div>
          {sapSuggestions.length > 0 && (
            <div className="plm-compact-list" style={{ marginTop: 4 }}>
              {sapSuggestions.map((p) => (
                <button
                  key={p.sap}
                  type="button"
                  className="plm-compact-row is-click"
                  onClick={() => addMaterials(p.sap)}
                >
                  <span className="plm-code">{p.sap}</span>
                  <span className="plm-wu-parent-name">{p.name}</span>
                </button>
              ))}
            </div>
          )}
          <div className="cs-rel-chips" style={{ marginTop: 6 }}>
            {selectedMaterials.map((sap) => (
              <button
                key={sap}
                type="button"
                className="cs-rel-chip plm-code"
                title="点击移除"
                onClick={() => setSelectedMaterials((prev) => prev.filter((x) => x !== sap))}
              >
                {sap} ×
              </button>
            ))}
          </div>
        </div>
        <label className="cs-switch-wrap" style={{ marginTop: 10 }}>
          <Checkbox
            checked={rohsCompliant}
            onCheckedChange={(next) => setRohsCompliant(next === true)}
          />
          <span>SQE RoHS 环保合规确认（已核验变更物料符合 RoHS 指令要求）</span>
        </label>
      </div>

      {/* Segment 3: Test Results & Pilot Run */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>3. 测试内容及结果</div>
        <div className="plm-field">
          <label htmlFor="plmEcrRdTest">研发测试内容及结果</label>
          <Textarea
            id="plmEcrRdTest"
            className="plm-textarea"
            rows={2}
            placeholder="填写研发样机验证项目、数据与结论"
            value={rdTestResult}
            onChange={(e) => setRdTestResult(e.target.value)}
          />
        </div>
        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="plmEcrQaTest">测试组测试内容及结果</label>
          <Textarea
            id="plmEcrQaTest"
            className="plm-textarea"
            rows={2}
            placeholder="填写可靠性、环境、声学或整机测试结论"
            value={qaTestResult}
            onChange={(e) => setQaTestResult(e.target.value)}
          />
        </div>
        <div className="plm-field" style={{ marginTop: 8, maxWidth: 220 }}>
          <label htmlFor="plmEcrPilotQty">工程试跑台数</label>
          <input
            id="plmEcrPilotQty"
            className="plm-input"
            type="number"
            min="0"
            value={pilotRunQty}
            onChange={(e) => setPilotRunQty(e.target.value)}
          />
        </div>
      </div>

      {/* Segment 4: Inventory & Certification Switch */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>4. 库存与在途处理及认证变更</div>
        <div className="plm-grid-3">
          <div className="plm-field">
            <label htmlFor="plmEcrStockCur">现有库存</label>
            <input
              id="plmEcrStockCur"
              className="plm-input"
              type="number"
              min="0"
              value={currentStock}
              onChange={(e) => setCurrentStock(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmEcrStockPo">在途 PO</label>
            <input
              id="plmEcrStockPo"
              className="plm-input"
              type="number"
              min="0"
              value={inTransitPo}
              onChange={(e) => setInTransitPo(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmEcrStockWip">供应商投产数</label>
            <input
              id="plmEcrStockWip"
              className="plm-input"
              type="number"
              min="0"
              value={supplierWip}
              onChange={(e) => setSupplierWip(e.target.value)}
            />
          </div>
        </div>
        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="plmEcrDisposition">处理方式</label>
          <input
            id="plmEcrDisposition"
            className="plm-input"
            type="text"
            value={disposition}
            onChange={(e) => setDisposition(e.target.value)}
          />
        </div>
        <label className="cs-switch-wrap" style={{ marginTop: 10 }} data-plm-cert-switch="true">
          <Checkbox
            checked={involvesCertification}
            onCheckedChange={(next) => setInvolvesCertification(next === true)}
          />
          <span>涉及认证变更（勾选后自动强制锁定加签：质量人员 DQE + 产品经理 + 项目经理）</span>
        </label>
      </div>

      {/* Segment 5: Countersignature Reviewers */}
      <div style={CARD_BOX_STYLE} data-plm-review-nodes-editor="true">
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>5. 会签确认人员</div>
        <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginBottom: 10 }}>
          质量人员 (DQE) 强制必复核且不可移除；勾选涉及认证变更时自动锁定产品经理与项目经理。
        </div>

        {/* Employee directory sanitized search helper */}
        <div className="plm-field" style={{ marginBottom: 10 }}>
          <label htmlFor="plmEmpSearch">员工目录脱敏搜索（零 PII）</label>
          <input
            id="plmEmpSearch"
            className="plm-input"
            type="text"
            placeholder="输入姓名关键词筛选员工目录…"
            value={empQuery}
            onChange={(e) => setEmpQuery(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {reviewNodes.map((node) => {
            const locked = isNodeLocked(node.role);
            return (
              <div
                key={node.localId}
                data-plm-draft-node-role={node.role}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(120px, 148px) minmax(180px, 1fr) auto',
                  gap: 10,
                  alignItems: 'center',
                  padding: '8px 10px',
                  border: '1px solid var(--sw-border)',
                  borderRadius: 8,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 500, minWidth: 0 }}>
                  {node.roleLabel}
                  {locked && (
                    <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                      {node.role === 'dqe' ? '强制必复核' : '认证强制加签'}
                    </div>
                  )}
                </div>
                <RdSelect
                  aria-label={`选择${node.roleLabel}确认人`}
                  className="cs-select"
                  style={{ minWidth: 0, width: '100%' }}
                  value={node.assigneeUserId ?? ''}
                  onValueChange={(uid) => updateNodeAssigneeByUserId(node.localId, uid)}
                  options={getUserSelectOptions(
                    node.assigneeUserId,
                    `请选择${node.roleLabel}（绑定账号）`,
                  )}
                />
                {locked ? (
                  <span className="cs-badge shrink-0 whitespace-nowrap" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                    锁定
                  </span>
                ) : (
                  <button
                    type="button"
                    className="cs-btn cs-btn--secondary plm-btn-xs"
                    style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                    onClick={() => removeNode(node.localId, node.role)}
                  >
                    移除
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <RdSelect
            aria-label="新增会签角色"
            className="cs-select"
            style={{ width: 156, flex: '0 0 auto' }}
            value={newNodeRole}
            onValueChange={(v) => setNewNodeRole(v as PlmEcrReviewRole)}
            options={REVIEW_ROLE_OPTIONS}
          />
          <RdSelect
            aria-label="选择新增确认人"
            className="cs-select"
            style={{ flex: '1 1 160px', minWidth: 160 }}
            value={newNodeUserId}
            onValueChange={setNewNodeUserId}
            options={getUserSelectOptions(newNodeUserId, '选择确认人（绑定账号）')}
          />
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
            disabled={!newNodeUserId.trim()}
            onClick={addCustomNode}
          >
            + 添加确认人
          </button>
        </div>
      </div>

      {/* Segment 6: Notify Departments Multi-select */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>6. 通告部门多选</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {ECR_DEFAULT_NOTIFY_DEPARTMENTS.map((dept) => {
            const active = notifyDepartments.includes(dept);
            return (
              <button
                key={dept}
                type="button"
                onClick={() => toggleNotifyDept(dept)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 999,
                  fontSize: 12,
                  border: active ? '1px solid var(--sw-accent)' : '1px solid var(--sw-border)',
                  background: active ? 'var(--sw-muted-surface)' : 'var(--sw-surface)',
                  color: 'var(--sw-text)',
                  cursor: 'pointer',
                }}
              >
                {active ? '✓ ' : ''}
                {dept}
              </button>
            );
          })}
        </div>
      </div>

      {/* Footer Actions */}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', paddingTop: 4 }}>
        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          disabled={submitting}
          onClick={onCancel}
        >
          取消
        </button>
        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          disabled={submitting}
          data-plm-save-ecr-draft="true"
          onClick={() => void submitForm(false)}
        >
          {submitting ? '保存中…' : '保存草稿'}
        </button>
        <button
          type="submit"
          className="cs-btn cs-btn--primary"
          disabled={submitting}
          data-plm-submit-ecr="true"
        >
          {submitting ? '提交中…' : initialEcr ? '提交并发起会签' : '提交发起会签'}
        </button>
      </div>
    </form>
  );
}

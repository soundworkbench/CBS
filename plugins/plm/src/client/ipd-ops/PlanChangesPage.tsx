import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  CollectionView,
  StatusPill,
  WorkbenchPage,
  WorkbenchPageHeader,
  type CollectionColumnOption,
  type CollectionFilterValues,
  type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import type { IpdProjectOption } from './RequirementsView';
import {
  decidePlanChange,
  fetchPlanChanges,
  formatRoleLabel,
  PLAN_CHANGE_STATUS_META,
  REVIEW_LABEL_BY_NODE,
  submitPlanChange,
  withdrawPlanChange,
  type DecidePlanChangeInput,
  type PlanChangeListResponse,
  type PlanChangeRecord,
  type TransitionPlanChangeInput,
} from './planChangeApi';
import { formatPlanChangeTime, PlanChangeDetailContent } from './PlanChangeDetailContent';

type PlanChangeViewId = 'mine' | 'all' | 'pending' | 'approved' | 'rejected' | 'draft_withdrawn';
type PendingConfirm =
  | { kind: 'approve'; item: PlanChangeRecord }
  | { kind: 'reject'; item: PlanChangeRecord }
  | { kind: 'withdraw'; item: PlanChangeRecord }
  | { kind: 'submit'; item: PlanChangeRecord };

export interface PlanChangesPageProps {
  projectOptions?: IpdProjectOption[];
  currentUserId?: string | number | null;
  readOnly?: boolean;
  initialData?: PlanChangeListResponse;
  onFetchList?: (params?: { projectId?: string }) => Promise<PlanChangeListResponse>;
  onDecide?: (input: DecidePlanChangeInput) => Promise<PlanChangeRecord>;
  onWithdraw?: (input: TransitionPlanChangeInput) => Promise<PlanChangeRecord>;
  onSubmit?: (input: TransitionPlanChangeInput) => Promise<PlanChangeRecord>;
  onOpenProject?: (projectId: string) => void;
  onToast?: (msg: string) => void;
}

const PAGE_SIZE = 20;

function activeApprovalStep(item: PlanChangeRecord) {
  if (item.status !== 'pending') return undefined;
  return item.approvalSteps.find((step) => !step.decision);
}

function isMyPendingApproval(item: PlanChangeRecord, uid: string): boolean {
  if (!uid || item.status !== 'pending' || item.applicantUserId === uid) return false;
  return activeApprovalStep(item)?.userId === uid;
}

const CONFIRM_COPY: Record<PendingConfirm['kind'], { title: string; desc: string; ok: string }> = {
  approve: { title: '确认同意该计划变更？', desc: '全部审批节点通过后将自动更新受控评审计划日期并记入折算次数。', ok: '确认同意' },
  reject: { title: '确认驳回该计划变更？', desc: '驳回后本次变更不会生效，项目原评审排期保持不变。', ok: '确认驳回' },
  withdraw: { title: '确认撤回该计划变更申请？', desc: '撤回后审批流程终止，如需延期请重新发起申请。', ok: '确认撤回' },
  submit: { title: '确认提交该计划变更审批？', desc: '提交后将按当前规则生成审批链路并通知审批人。', ok: '确认提交' },
};

export function PlanChangesPage({
  projectOptions = [],
  currentUserId,
  readOnly = false,
  initialData,
  onFetchList = fetchPlanChanges,
  onDecide = decidePlanChange,
  onWithdraw = withdrawPlanChange,
  onSubmit = submitPlanChange,
  onOpenProject,
  onToast,
}: PlanChangesPageProps) {
  const uid = currentUserId != null ? String(currentUserId).trim() : '';
  const [items, setItems] = useState<PlanChangeRecord[]>(initialData?.items ?? []);
  const [loading, setLoading] = useState(!initialData);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewId, setViewId] = useState<PlanChangeViewId>('mine');
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [gradeFilter, setGradeFilter] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);

  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [acting, setActing] = useState(false);
  const commentRef = useRef<HTMLTextAreaElement | null>(null);

  const projectNameById = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, formatProjectDisplayName(p.projectId, p.projectName)])),
    [projectOptions],
  );

  const loadList = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await onFetchList();
      setItems(res?.items ?? []);
    } catch (err) {
      setErrorMsg(errorText(err, '加载计划变更审批清单失败'));
    } finally {
      setLoading(false);
    }
  }, [onFetchList]);

  useEffect(() => {
    if (!initialData) void loadList();
  }, [initialData, loadList]);

  useEffect(() => {
    setComment('');
    setCommentError(null);
    setActionError(null);
  }, [activeId]);

  const counts = useMemo(() => ({
    mine: items.filter((item) => isMyPendingApproval(item, uid)).length,
    all: items.length,
    pending: items.filter((item) => item.status === 'pending').length,
    approved: items.filter((item) => item.status === 'approved').length,
    rejected: items.filter((item) => item.status === 'rejected').length,
    draft_withdrawn: items.filter((item) => item.status === 'draft' || item.status === 'withdrawn').length,
  }), [items, uid]);

  const views = useMemo<readonly CollectionViewPreset<PlanChangeRecord>[]>(() => [
    { id: 'mine', label: '待我审批', count: counts.mine },
    { id: 'all', label: '全部申请', count: counts.all },
    { id: 'pending', label: '审批中', count: counts.pending },
    { id: 'approved', label: '已通过', count: counts.approved },
    { id: 'rejected', label: '已驳回', count: counts.rejected },
    { id: 'draft_withdrawn', label: '草稿与已撤回', count: counts.draft_withdrawn },
  ], [counts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (viewId === 'mine' && !isMyPendingApproval(item, uid)) return false;
      if (viewId === 'pending' && item.status !== 'pending') return false;
      if (viewId === 'approved' && item.status !== 'approved') return false;
      if (viewId === 'rejected' && item.status !== 'rejected') return false;
      if (viewId === 'draft_withdrawn' && item.status !== 'draft' && item.status !== 'withdrawn') return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId)) return false;
      if (gradeFilter.length && !gradeFilter.includes(item.projectGrade)) return false;
      if (q) {
        const projLabel = projectNameById.get(item.projectId) ?? item.projectId;
        const reviews = item.versions.map((v) => REVIEW_LABEL_BY_NODE.get(v.nodeKey) ?? v.nodeKey).join(' ');
        const hay = `${item.requestNo} ${projLabel} ${item.reason} ${reviews}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, viewId, uid, projectFilter, gradeFilter, search, projectNameById]);

  const paged = useMemo(() => filtered.slice(offset, offset + PAGE_SIZE), [filtered, offset]);

  const filterSpecs = useMemo(() => {
    const projectIds = Array.from(new Set(items.map((i) => i.projectId)));
    return [
      {
        key: 'project',
        label: '所属项目',
        options: projectIds.map((pid) => ({
          value: pid,
          label: projectNameById.get(pid) ?? pid,
          count: items.filter((i) => i.projectId === pid).length,
        })),
      },
      {
        key: 'grade',
        label: '项目等级',
        options: [
          { value: 'company', label: '公司级', count: items.filter((i) => i.projectGrade === 'company').length },
          { value: 'department', label: '部门级', count: items.filter((i) => i.projectGrade === 'department').length },
        ],
      },
    ];
  }, [items, projectNameById]);

  const filterValues: CollectionFilterValues = {
    ...(projectFilter.length ? { project: projectFilter } : {}),
    ...(gradeFilter.length ? { grade: gradeFilter } : {}),
  };

  const columns = useMemo<CollectionColumnOption<PlanChangeRecord>[]>(() => [
    {
      key: 'requestNo',
      label: '申请单号',
      primary: true,
      locked: true,
      width: 200,
      render: (item) => <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>{item.requestNo}</span>,
    },
    {
      key: 'project',
      label: '所属项目',
      minWidth: 160,
      render: (item) => <span>{projectNameById.get(item.projectId) ?? item.projectId}</span>,
    },
    {
      key: 'reviews',
      label: '延期评审',
      minWidth: 160,
      render: (item) => (
        <span>{item.versions.map((v) => REVIEW_LABEL_BY_NODE.get(v.nodeKey) ?? v.nodeKey).join('、') || '—'}</span>
      ),
    },
    {
      key: 'grade',
      label: '级别与特批',
      minWidth: 130,
      render: (item) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <StatusPill tone={item.projectGrade === 'company' ? 'warn' : 'quiet'}>
            {item.projectGrade === 'company' ? '公司级' : '部门级'}
          </StatusPill>
          {item.isSpecialApproval && (
            <span data-plan-change-special="true">
              <StatusPill tone="danger">特批</StatusPill>
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      label: '状态',
      minWidth: 100,
      render: (item) => {
        const meta = PLAN_CHANGE_STATUS_META[item.status] ?? { label: item.status, tone: 'quiet' as const };
        return (
          <span data-plan-change-status={item.status}>
            <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
          </span>
        );
      },
    },
    {
      key: 'currentStep',
      label: '当前节点',
      minWidth: 130,
      render: (item) => {
        const step = activeApprovalStep(item);
        return step ? <span>{step.roleKeys.map(formatRoleLabel).join(' / ')}</span> : <span>—</span>;
      },
    },
    {
      key: 'updatedAt',
      label: '更新时间',
      align: 'right',
      minWidth: 140,
      render: (item) => (
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatPlanChangeTime(item.updatedAt ?? item.createdAt)}</span>
      ),
    },
  ], [projectNameById]);

  function requestReject(item: PlanChangeRecord) {
    setActionError(null);
    if (!comment.trim()) {
      setCommentError('请先填写驳回意见');
      commentRef.current?.focus();
      return;
    }
    setCommentError(null);
    setConfirmState({ kind: 'reject', item });
  }

  async function executeConfirm() {
    if (!confirmState) return;
    setActing(true);
    setActionError(null);
    const { kind, item } = confirmState;
    try {
      let updated: PlanChangeRecord;
      if (kind === 'approve' || kind === 'reject') {
        updated = await onDecide({
          projectId: item.projectId,
          requestNo: item.requestNo,
          expectedLockVersion: item.lockVersion,
          decision: kind,
          ...(comment.trim() ? { comment: comment.trim() } : {}),
        });
        onToast?.(kind === 'approve' ? '已同意该计划变更申请' : '已驳回该计划变更申请');
      } else if (kind === 'withdraw') {
        updated = await onWithdraw({
          projectId: item.projectId,
          requestNo: item.requestNo,
          expectedLockVersion: item.lockVersion,
        });
        onToast?.('已撤回该计划变更申请');
      } else {
        updated = await onSubmit({
          projectId: item.projectId,
          requestNo: item.requestNo,
          expectedLockVersion: item.lockVersion,
        });
        onToast?.('已提交计划变更审批');
      }
      setItems((prev) => prev.map((row) => (row.requestNo === updated.requestNo ? updated : row)));
      setComment('');
      setCommentError(null);
      setConfirmState(null);
    } catch (err) {
      setActionError(errorText(err, '执行审批操作失败'));
      setConfirmState(null);
    } finally {
      setActing(false);
    }
  }

  return (
    <WorkbenchPage className="rd-ipd-page" data-ipd-view="plan-changes" data-testid="plan-changes-page">
      <WorkbenchPageHeader title="计划变更审批" />

      <CollectionView<PlanChangeRecord>
        label="计划变更审批"
        manual
        items={paged}
        totalCount={filtered.length}
        getItemId={(item) => item.requestNo}
        views={views}
        defaultViewId={viewId}
        savedViews={[]}
        onViewChange={(view) => {
          setViewId(view.id as PlanChangeViewId);
          setOffset(0);
        }}
        searchable
        searchPlaceholder="搜索申请单号、项目名称、延期评审或原因…"
        search={search}
        onSearchChange={(next) => { setSearch(next); setOffset(0); }}
        filters={filterSpecs}
        filterValues={filterValues}
        onFilterValuesChange={(next) => {
          setProjectFilter([...(next.project ?? [])]);
          setGradeFilter([...(next.grade ?? [])]);
          setOffset(0);
        }}
        onClearAllFilters={() => {
          setSearch('');
          setProjectFilter([]);
          setGradeFilter([]);
          setOffset(0);
        }}
        columns={columns}
        pageSize={PAGE_SIZE}
        offset={offset}
        onPageChange={setOffset}
        density="compact"
        loading={loading && items.length === 0}
        loadingMessage="正在加载计划变更审批清单…"
        error={errorMsg || undefined}
        onRetry={() => void loadList()}
        emptyTitle="当前视图下暂无计划变更申请"
        activeId={activeId}
        onActiveIdChange={setActiveId}
        getDetailProps={(item) => {
          const meta = PLAN_CHANGE_STATUS_META[item.status] ?? { label: item.status, tone: 'quiet' as const };
          return {
            code: item.requestNo,
            title: `${projectNameById.get(item.projectId) ?? item.projectId} · 计划变更申请`,
            description: `${item.projectGrade === 'company' ? '公司级' : '部门级'} · 原因：${item.reason}`,
            status: (
              <span data-plan-change-drawer-status={item.status}>
                <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
              </span>
            ),
            fullDetailLabel: onOpenProject ? '打开所属项目' : undefined,
            onOpenFullDetail: onOpenProject ? () => onOpenProject(item.projectId) : undefined,
            closeLabel: '关闭抽屉',
          };
        }}
        renderDetail={(item) => {
          const isApplicant = Boolean(uid && item.applicantUserId === uid);
          return (
            <PlanChangeDetailContent
              item={item}
              projectLabel={projectNameById.get(item.projectId) ?? item.projectId}
              canDecide={isMyPendingApproval(item, uid)}
              canWithdraw={!readOnly && item.status === 'pending' && isApplicant}
              canSubmitDraft={!readOnly && item.status === 'draft' && isApplicant}
              acting={acting}
              comment={comment}
              commentError={commentError}
              actionError={actionError}
              commentRef={commentRef}
              onCommentChange={(val) => {
                setComment(val);
                if (commentError) setCommentError(null);
              }}
              onRequestReject={requestReject}
              onRequestApprove={(rec) => {
                setCommentError(null);
                setConfirmState({ kind: 'approve', item: rec });
              }}
              onRequestWithdraw={(rec) => setConfirmState({ kind: 'withdraw', item: rec })}
              onRequestSubmit={(rec) => setConfirmState({ kind: 'submit', item: rec })}
            />
          );
        }}
      />

      {confirmState && (
        <AlertDialog open onOpenChange={(next) => { if (!next && !acting) setConfirmState(null); }}>
          <AlertDialogContent data-plan-change-confirm-dialog={confirmState.kind} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <AlertDialogTitle style={{ margin: 0 }}>{CONFIRM_COPY[confirmState.kind].title}</AlertDialogTitle>
            <AlertDialogDescription style={{ margin: 0 }}>
              {CONFIRM_COPY[confirmState.kind].desc}
            </AlertDialogDescription>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <AlertDialogCancel disabled={acting}>取消</AlertDialogCancel>
              <Button
                type="button"
                variant={confirmState.kind === 'reject' ? 'destructive' : 'default'}
                disabled={acting}
                data-plan-change-confirm-ok="true"
                onClick={() => void executeConfirm()}
              >
                {acting ? '处理中…' : CONFIRM_COPY[confirmState.kind].ok}
              </Button>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </WorkbenchPage>
  );
}

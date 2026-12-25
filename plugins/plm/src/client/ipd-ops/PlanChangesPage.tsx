import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import {
  Alert,
  StatusPill,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import type { IpdProjectOption } from './RequirementsView';
import {
  listPlanChanges,
  PLAN_CHANGE_REVIEW_LABEL_BY_KEY,
  planChangeRoleLabel,
  type PlanChangeRequestRecord,
} from './planChangeApi';
import {
  activePlanChangeStep,
  isMyPendingPlanChange,
  PLAN_CHANGE_STATUS_META,
  PlanChangeDetailDrawer,
} from './PlanChangeDetailDrawer';

type ViewTab = 'mine' | 'all' | 'pending' | 'approved' | 'rejected' | 'draft_withdrawn';

const VIEW_TABS: ReadonlyArray<{ key: ViewTab; label: string }> = [
  { key: 'mine', label: '待我审批' },
  { key: 'all', label: '全部申请' },
  { key: 'pending', label: '审批中' },
  { key: 'approved', label: '已通过' },
  { key: 'rejected', label: '已驳回' },
  { key: 'draft_withdrawn', label: '草稿与已撤回' },
];

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface PlanChangesPageProps {
  projectId?: string;
  initialRequestNo?: string;
  projectOptions?: IpdProjectOption[];
  currentUserId?: string;
  canWrite?: boolean;
  onOpenProject?: (projectId: string) => void;
  onToast?: (msg: string) => void;
}

export function PlanChangesPage({
  projectId,
  initialRequestNo,
  projectOptions = [],
  currentUserId,
  canWrite = true,
  onOpenProject,
  onToast,
}: PlanChangesPageProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projectId ?? 'ALL');
  const [viewTab, setViewTab] = useState<ViewTab>('mine');
  const [records, setRecords] = useState<PlanChangeRequestRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selected, setSelected] = useState<PlanChangeRequestRecord | null>(null);

  useEffect(() => {
    if (projectId) setSelectedProjectId(projectId);
  }, [projectId]);

  const projectNameMap = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, p.projectName])),
    [projectOptions],
  );

  const loadRecords = useCallback(
    async (signal?: AbortSignal) => {
      const targetIds =
        selectedProjectId && selectedProjectId !== 'ALL'
          ? [selectedProjectId]
          : projectOptions.slice(0, 20).map((p) => p.projectId);
      if (targetIds.length === 0) {
        setRecords([]);
        return;
      }
      setLoading(true);
      setErrorMsg(null);
      try {
        const results = await Promise.allSettled(
          targetIds.map((pid) => listPlanChanges({ projectId: pid }, signal)),
        );
        if (signal?.aborted) return;
        const merged: PlanChangeRequestRecord[] = [];
        let firstErr: unknown = null;
        for (const res of results) {
          if (res.status === 'fulfilled') merged.push(...(res.value.items ?? []));
          else if (!firstErr) firstErr = res.reason;
        }
        merged.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
        if (merged.length === 0 && firstErr) {
          setErrorMsg(errorText(firstErr, '加载计划变更列表失败'));
        }
        setRecords(merged);
        setSelected((prev) => {
          if (prev) {
            return merged.find((item) => item.requestNo === prev.requestNo && item.projectId === prev.projectId) ?? prev;
          }
          if (initialRequestNo) {
            return merged.find((item) => item.requestNo === initialRequestNo) ?? null;
          }
          return null;
        });
      } catch (err) {
        if (!signal?.aborted) setErrorMsg(errorText(err, '加载计划变更列表失败'));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [selectedProjectId, projectOptions, initialRequestNo],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadRecords(ctrl.signal);
    return () => ctrl.abort();
  }, [loadRecords]);

  const counts = useMemo(() => {
    const mine = records.filter((r) => isMyPendingPlanChange(r, currentUserId)).length;
    const pending = records.filter((r) => r.status === 'pending').length;
    const approved = records.filter((r) => r.status === 'approved').length;
    const rejected = records.filter((r) => r.status === 'rejected').length;
    const draftWithdrawn = records.filter((r) => r.status === 'draft' || r.status === 'withdrawn').length;
    return { mine, all: records.length, pending, approved, rejected, draft_withdrawn: draftWithdrawn };
  }, [records, currentUserId]);

  const filteredRecords = useMemo(() => {
    if (viewTab === 'mine') return records.filter((r) => isMyPendingPlanChange(r, currentUserId));
    if (viewTab === 'pending') return records.filter((r) => r.status === 'pending');
    if (viewTab === 'approved') return records.filter((r) => r.status === 'approved');
    if (viewTab === 'rejected') return records.filter((r) => r.status === 'rejected');
    if (viewTab === 'draft_withdrawn') return records.filter((r) => r.status === 'draft' || r.status === 'withdrawn');
    return records;
  }, [records, viewTab, currentUserId]);

  const columns = useMemo<CollectionColumnOption<PlanChangeRequestRecord>[]>(
    () => [
      {
        key: 'requestNo',
        label: '申请单号',
        primary: true,
        render: (row) => (
          <span data-plan-change-open={row.requestNo}>
            {row.requestNo}
          </span>
        ),
      },
      {
        key: 'project',
        label: '所属项目',
        render: (row) => projectNameMap.get(row.projectId) ?? row.projectId,
      },
      {
        key: 'reviews',
        label: '延期评审',
        render: (row) =>
          (row.versions ?? [])
            .map((v) => PLAN_CHANGE_REVIEW_LABEL_BY_KEY[v.nodeKey] ?? v.nodeKey)
            .join('、') || '—',
      },
      {
        key: 'grade',
        label: '项目级别',
        render: (row) => (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <StatusPill tone={row.projectGrade === 'company' ? 'warn' : 'quiet'}>
              {row.projectGrade === 'company' ? '公司级' : '部门级'}
            </StatusPill>
            {row.isSpecialApproval && <StatusPill tone="danger">特批</StatusPill>}
          </div>
        ),
      },
      {
        key: 'status',
        label: '状态',
        render: (row) => {
          const meta = PLAN_CHANGE_STATUS_META[row.status];
          return (
            <span data-plan-change-status={row.status}>
              <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
            </span>
          );
        },
      },
      {
        key: 'step',
        label: '当前审批节点',
        render: (row) => {
          const step = activePlanChangeStep(row);
          if (!step) return row.status === 'approved' ? '已核准' : '—';
          return step.roleKeys.map(planChangeRoleLabel).join('、');
        },
      },
      {
        key: 'submittedAt',
        label: '更新时间',
        align: 'right',
        render: (row) => (
          <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            {formatDateTime(row.submittedAt ?? row.updatedAt)}
          </span>
        ),
      },
    ],
    [projectNameMap],
  );

  const projectSelectOptions = useMemo(
    () => [
      { value: 'ALL', label: '全部可见项目' },
      ...projectOptions.map((p) => ({ value: p.projectId, label: p.projectName })),
    ],
    [projectOptions],
  );

  return (
    <section className="sw-page rd-ipd-page" data-testid="plan-changes-page">
      <WorkbenchPageHeader
        title="计划变更审批"
        actions={
          projectOptions.length > 0 ? (
            <RdSelect
              aria-label="按项目筛选计划变更"
              value={selectedProjectId}
              options={projectSelectOptions}
              onValueChange={setSelectedProjectId}
            />
          ) : null
        }
      />

      <div
        role="tablist"
        aria-label="计划变更视图筛选"
        data-plan-changes-tabs="true"
        style={{ display: 'flex', alignItems: 'center', gap: 18, borderBottom: '1px solid var(--border)', overflowX: 'auto' }}
      >
        {VIEW_TABS.map((tab) => {
          const active = viewTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              data-plan-changes-tab={tab.key}
              onClick={() => setViewTab(tab.key)}
              style={{
                border: 0,
                borderBottom: active ? '2px solid var(--primary)' : '2px solid transparent',
                background: 'transparent',
                padding: '8px 2px',
                fontSize: 13.5,
                fontWeight: active ? 600 : 500,
                color: active ? 'var(--foreground)' : 'var(--muted-foreground)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                whiteSpace: 'nowrap',
              }}
            >
              <span>{tab.label}</span>
              <span style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums', opacity: 0.75 }}>{counts[tab.key]}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <Alert variant="destructive" onRetry={() => void loadRecords()}>
          {errorMsg}
        </Alert>
      )}

      <CollectionView<PlanChangeRequestRecord>
        label="计划变更审批"
        items={filteredRecords}
        columns={columns}
        getItemId={(row) => `${row.projectId}:${row.requestNo}`}
        loading={loading}
        emptyTitle="当前视图暂无计划变更申请"
        activeId={selected ? `${selected.projectId}:${selected.requestNo}` : null}
        onActiveIdChange={(id) => {
          if (!id) { setSelected(null); return; }
          const found = filteredRecords.find((r) => `${r.projectId}:${r.requestNo}` === id) ?? null;
          setSelected(found);
        }}
      />

      <PlanChangeDetailDrawer
        record={selected}
        projectName={selected ? projectNameMap.get(selected.projectId) : undefined}
        currentUserId={currentUserId}
        canWrite={canWrite}
        onClose={() => setSelected(null)}
        onOpenProject={onOpenProject}
        onUpdated={async (updated) => {
          setSelected(updated);
          await loadRecords();
        }}
        onToast={onToast}
      />
    </section>
  );
}

import { MonthlyCard } from './MonthlyCard';
import type { APIClientLike } from '@nocobase/client';
import { deferPanel } from '../deferPanel';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { errorText } from '../api/feedback';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogTitle, AlertDialogDescription } from '@soundworkbench/workbench-kit';
import { Alert } from '@soundworkbench/workbench-kit/patterns';
import { canceled } from '../api/feedback';
import { useDraft } from '../hooks/useDraft';
import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  IPD_TIMESHEET_CATEGORIES,
  IPD_TIMESHEET_CATEGORY_LABELS,
  IPD_TIMESHEET_ONSITE_LABELS,
  IPD_TIMESHEET_ONSITE_TYPES,
  IPD_TIMESHEET_WORK_TYPES,
  IPD_TIMESHEET_WORK_TYPE_LABELS,
  type IpdTimesheetCategory,
  type IpdTimesheetCreateInput,
  type IpdTimesheetListFilter,
  type IpdTimesheetListResponse,
  type IpdTimesheetOnsiteType,
  type IpdTimesheetRecord,
  type IpdTimesheetSummaryFilter,
  type IpdTimesheetSummaryResponse,
  type IpdTimesheetWorkType,
} from '../../shared/ipd-ops/index';
import {
  createIpdTimesheetApi,
  deleteIpdTimesheetApi,
  fetchIpdTimesheets,
  fetchIpdTimesheetSummary,
} from './ipdOpsApi';
import {
  Button, Card, CardBody, Checkbox, DataTable, Input, Select, TableCellText,
  Tabs, TabsContent, TabsList, TabsTrigger, type DataColumn,
} from '../ui/timesheetControls';
import { TimesheetHeading } from '../components/WorkbenchPage';
import { TimesheetSummaryStrip } from './TimesheetSummaryStrip';

export interface ProjectOption {
  projectId: string;
  projectName: string;
}

const CapacityBaselinePanel = deferPanel(() => import('../capacity-baseline/index').then(m => m.CapacityBaselinePanel));

export interface TimesheetViewProps {
  fixedProjectId?: string;
  readOnly?: boolean;
  apiClient?: APIClientLike | null;
  currentUserId?: string;
  isAdmin?: boolean;
  defaultDepartment?: string;
  projectOptions?: ProjectOption[];
  initialList?: IpdTimesheetListResponse;
  initialSummary?: IpdTimesheetSummaryResponse;
  onFetchTimesheets?: (filter: IpdTimesheetListFilter) => Promise<IpdTimesheetListResponse>;
  onFetchSummary?: (filter: IpdTimesheetSummaryFilter) => Promise<IpdTimesheetSummaryResponse>;
  onCreateTimesheet?: (input: IpdTimesheetCreateInput) => Promise<IpdTimesheetRecord>;
  onDeleteTimesheet?: (id: number) => Promise<{ deletedId: number }>;
}

/**
 * P2-8: Format today's date in user's local timezone (avoids UTC yesterday bug before 08:00 UTC+8).
 */
export function localTodayIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function TimesheetView(props: TimesheetViewProps) {
  return <UserTimesheet key={props.currentUserId ?? ''} {...props} />;
}

function UserTimesheet({
  fixedProjectId,
  readOnly = false,
  apiClient,
  currentUserId,
  isAdmin = false,
  defaultDepartment = '',
  projectOptions,
  initialList,
  initialSummary,
  onFetchTimesheets = fetchIpdTimesheets,
  onFetchSummary = fetchIpdTimesheetSummary,
  onCreateTimesheet = createIpdTimesheetApi,
  onDeleteTimesheet = deleteIpdTimesheetApi,
}: TimesheetViewProps) {
  const session = useViewer();
  const viewer = !fixedProjectId && session?.viewerKey === currentUserId ? session : undefined;
  const [listData, setListData] = useState<IpdTimesheetListResponse | null>(() => initialList ?? pages.timesheet.get(viewer) ?? null);
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const [summary, setSummary] = useState<IpdTimesheetSummaryResponse | 'loading' | 'error'>(
    initialSummary?.period === 'week' ? initialSummary : 'loading',
  );
  const [summaryRevision, setSummaryRevision] = useState(0);
  const [listRevision, setListRevision] = useState(0);
  const [listFailed, setListFailed] = useState(false);
  const [loading, setLoading] = useState(!initialList);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const derivedProjects = useMemo<ProjectOption[]>(() => {
    const map = new Map<string, ProjectOption>();
    for (const opt of projectOptions ?? []) {
      if (opt.projectId.trim()) map.set(opt.projectId.trim(), opt);
    }
    for (const item of listData?.items ?? []) {
      if (item.projectId && !map.has(item.projectId)) {
        map.set(item.projectId, {
          projectId: item.projectId,
          projectName: item.projectName || item.projectId,
        });
      }
    }
    return Array.from(map.values());
  }, [listData, projectOptions]);

  const draft = useDraft(`timesheet:${currentUserId ?? ''}${fixedProjectId ? ':' + fixedProjectId : ''}`, {
    entryDate: localTodayIsoDate(),
    projectId: fixedProjectId ?? '',
    customProjectName: '',
    department: defaultDepartment,
    workType: 'design' as IpdTimesheetWorkType,
    category: 'normal' as IpdTimesheetCategory,
    hours: '8',
    onsiteType: 'none' as IpdTimesheetOnsiteType,
    transitHours: '0',
    onsiteAllowanceEligible: false,
    summaryText: '',
  });
  const { entryDate, projectId: draftProjectId, customProjectName, department, workType, category, hours, onsiteType, transitHours, onsiteAllowanceEligible, summaryText } = draft.value;

  const projectId = fixedProjectId || draftProjectId;

  useEffect(() => {
    if (!projectId && derivedProjects.length > 0 && (!loading || listData)) {
      const recent = listData?.items.find(item => item.submittedByUserId === currentUserId && item.projectId);
      draft.update({ projectId: recent?.projectId ?? derivedProjects[0]!.projectId });
    }
  }, [derivedProjects, projectId, listData, loading, currentUserId]);

  useEffect(() => {
    if (!department && listData?.items[0]?.department) {
      draft.update({ department: listData.items[0].department });
    }
  }, [department, listData]);

  const selectedProjectName = useMemo(() => {
    const match = derivedProjects.find((p) => p.projectId === projectId);
    if (match) return match.projectName;
    return customProjectName.trim() || projectId.trim();
  }, [customProjectName, derivedProjects, projectId]);

  const computedTotalHours = useMemo(() => {
    const h = Number.parseFloat(hours);
    const t = Number.parseFloat(transitHours);
    return round2((Number.isFinite(h) ? h : 0) + (Number.isFinite(t) ? t : 0));
  }, [hours, transitHours]);

  useEffect(() => {
    if (initialList) return;
    let active = true;
    setLoading(true);
    setListFailed(false);
    async function loadList() {
      try {
        const list = await pages.timesheet.refresh(viewer, () => onFetchTimesheets({ submittedByUserId: currentUserId, ...(fixedProjectId && { projectId: fixedProjectId }) }));
        if (active) setListData(list);
      } catch (err) {
        if (active && !canceled(err)) setListFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadList();
    return () => { active = false; };
  }, [currentUserId, fixedProjectId, initialList, listRevision, onFetchTimesheets, viewer]);

  useEffect(() => {
    if (summaryRevision === 0 && initialSummary?.period === period) return;
    let active = true;
    setSummary('loading');
    async function loadSummary() {
      try {
        const result = await onFetchSummary({
          period, anchorDate: localTodayIsoDate(), submittedByUserId: currentUserId,
          ...(fixedProjectId && { projectId: fixedProjectId }),
        });
        if (!active) return;
        const valid = result?.period === period && Array.isArray(result.byProject)
          && [result.totalHours, result.workHours, result.transitHours, result.onsiteEligibleDays].every(Number.isFinite);
        setSummary(valid ? result : 'error');
      } catch (err) {
        if (active && !canceled(err)) setSummary('error');
      }
    }
    void loadSummary();
    return () => { active = false; };
  }, [currentUserId, fixedProjectId, initialSummary, onFetchSummary, period, summaryRevision]);

  function refreshSummary() {
    setSummary('loading');
    setSummaryRevision((revision) => revision + 1);
  }

  const handlePeriodChange = (nextPeriod: string) => {
    if ((nextPeriod !== 'week' && nextPeriod !== 'month') || nextPeriod === period) return;
    setPeriod(nextPeriod);
    refreshSummary();
  };

  const handleOnsiteChange = (next: IpdTimesheetOnsiteType) => {
    draft.update({ onsiteType: next });
    if (next === 'none') {
      draft.update({ onsiteAllowanceEligible: false });
      draft.update({ transitHours: '0' });
    } else {
      draft.update({ onsiteAllowanceEligible: true });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || submitting) return;
    if (!summaryText.trim()) {
      setErrorMsg('请填写工作内容摘要');
      return;
    }
    if (!projectId.trim()) {
      setErrorMsg('请选择或填写关联研发项目');
      return;
    }
    if (!department.trim()) {
      setErrorMsg('请填写所属部门');
      return;
    }
    const numericHours = Number.parseFloat(hours);
    const numericTransit = Number.parseFloat(transitHours || '0');
    if (!Number.isFinite(numericHours) || numericHours < 0.5) {
      setErrorMsg('实际工时不能小于 0.5 小时');
      return;
    }
    if (!Number.isFinite(numericTransit) || numericTransit < 0) {
      setErrorMsg('在途时长不能为负数');
      return;
    }

    if (computedTotalHours > 24) {
      setErrorMsg('实际工时与在途时长合计不能超过 24 小时');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await onCreateTimesheet({
        entryDate,
        projectId: projectId.trim(),
        projectName: selectedProjectName,
        department: department.trim(),
        workType,
        category,
        hours: numericHours,
        onsiteType,
        transitHours: numericTransit,
        onsiteAllowanceEligible: onsiteType === 'none' ? false : onsiteAllowanceEligible,
        summary: summaryText.trim(),
      });
      draft.clear({ ...draft.value, summaryText: '' });
      if (initialList) {
        setListData((prev) => {
          const items = [created, ...(prev?.items ?? [])];
          const workHours = round2(items.reduce((s, x) => s + x.hours, 0));
          const transit = round2(items.reduce((s, x) => s + x.transitHours, 0));
          return {
            total: items.length,
            workHours,
            transitHours: transit,
            totalHours: round2(workHours + transit),
            onsiteEligibleCount: items.filter((x) => x.onsiteAllowanceEligible).length,
            items,
          };
        });
      } else {
        setListRevision((revision) => revision + 1);
      }
      refreshSummary();
    } catch (err: any) {
      setErrorMsg(errorText(err, '提交工时记录失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async (entry: IpdTimesheetRecord) => {
    if (readOnly || deleting) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await onDeleteTimesheet(entry.id);
      setConfirmDeleteId(null);
      if (initialList) {
        setListData((prev) => {
          if (!prev) return prev;
          const items = prev.items.filter((i) => i.id !== entry.id);
          const workHours = round2(items.reduce((s, x) => s + x.hours, 0));
          const transit = round2(items.reduce((s, x) => s + x.transitHours, 0));
          return {
            total: items.length,
            workHours,
            transitHours: transit,
            totalHours: round2(workHours + transit),
            onsiteEligibleCount: items.filter((x) => x.onsiteAllowanceEligible).length,
            items,
          };
        });
      } else {
        setListRevision((revision) => revision + 1);
      }
      refreshSummary();
    } catch (err: any) {
      setErrorMsg(errorText(err, '删除工时记录失败'));
    } finally {
      setDeleting(false);
    }
  };

  const columns: DataColumn<IpdTimesheetRecord>[] = [
    {
      id: 'date', header: '日期', sortable: true, accessor: (row) => row.entryDate,
      cell: (row) => <span data-timesheet-row={row.id}>{row.entryDate}</span>,
    },
    {
      id: 'project', header: '关联项目 / 部门',
      accessor: (row) => [row.projectName, row.projectId, row.department].join(' '),
      cell: (row) => <TableCellText description={row.department}>{row.projectName}</TableCellText>,
    },
    {
      id: 'type', header: '工作类型 / 类别', filterable: true,
      accessor: (row) => IPD_TIMESHEET_WORK_TYPE_LABELS[row.workType],
      cell: (row) => (
        <TableCellText description={IPD_TIMESHEET_CATEGORY_LABELS[row.category]}>
          {IPD_TIMESHEET_WORK_TYPE_LABELS[row.workType]}
        </TableCellText>
      ),
    },
    {
      id: 'hours', header: '合计工时', align: 'right', sortable: true, accessor: (row) => row.totalHours,
      cell: (row) => (
        <TableCellText description={`实际 ${row.hours} h · 在途 ${row.transitHours} h`}>
          {row.totalHours} h
        </TableCellText>
      ),
    },
    {
      id: 'onsite', header: '驻场补贴',
      accessor: (row) => IPD_TIMESHEET_ONSITE_LABELS[row.onsiteType] + (row.onsiteAllowanceEligible ? ' · 补贴' : ''),
    },
    {
      id: 'summary', header: '工作摘要', accessor: (row) => row.summary,
      cell: (row) => <TableCellText>{row.summary}</TableCellText>,
    },
    {
      id: 'actions', header: '操作', align: 'right', accessor: () => null,
      cell: (row) => {
        const canDelete = isAdmin || (Boolean(currentUserId) && row.submittedByUserId === currentUserId);
        if (!canDelete) return <span className="cs-muted">只读</span>;
        if (confirmDeleteId === row.id) {
          return (
            <AlertDialog open onOpenChange={open => { if (!open && !deleting) setConfirmDeleteId(null); }}>
              <AlertDialogContent>
                <AlertDialogTitle>确认删除这条工时记录？</AlertDialogTitle>
                <AlertDialogDescription>{row.entryDate} · {row.projectName} · {row.totalHours} h</AlertDialogDescription>
                <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
                <Button variant="danger" size="sm" data-confirm-delete-timesheet={row.id}
                loading={deleting} onClick={() => void handleConfirmDelete(row)}>确认删除</Button>
              </AlertDialogContent>
            </AlertDialog>
          );
        }
        return (
          <Button size="sm" variant="ghost" aria-label={`删除工时记录 ${row.id}`}
            data-delete-timesheet={row.id} disabled={deleting} onClick={() => setConfirmDeleteId(row.id)}>
            <Trash2 size={16} aria-hidden="true" />
          </Button>
        );
      },
    },
  ];

  return (
    <section className="rd-timesheet p-6 space-y-6" data-ipd-ops-view="timesheet">
      <Tabs defaultValue="daily">
        <TabsList aria-label="工时与产能" data-variant="pill">
          <TabsTrigger value="daily">每日工时</TabsTrigger>
          {!fixedProjectId && <TabsTrigger value="capacity" disabled={submitting || deleting}>产能与基线</TabsTrigger>}
        </TabsList>
        {!fixedProjectId && <TabsContent value="capacity"><CapacityBaselinePanel apiClient={apiClient} /></TabsContent>}
        <TabsContent value="daily" className="space-y-6">
      <Tabs value={period} onValueChange={handlePeriodChange}>
        <TimesheetHeading title="每日工时" description="按项目记录研发工时和在途时长，申报驻场补贴。">
          <TabsList aria-label="工时周期" data-variant="pill">
            <TabsTrigger value="week" data-period-tab="week" disabled={submitting || deleting}>本周</TabsTrigger>
            <TabsTrigger value="month" data-period-tab="month" disabled={submitting || deleting}>本月</TabsTrigger>
          </TabsList>
        </TimesheetHeading>
        {(['week', 'month'] as const).map((value) => (
          <TabsContent className="cs-tabs-content" key={value} value={value} aria-busy={summary === 'loading'}>
            {value === period && (
              <TimesheetSummaryStrip period={value} summary={summary} onRetry={refreshSummary} />
            )}
          </TabsContent>
        ))}
      </Tabs>

      {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

      {!readOnly && <Card title="每日工时快捷打卡" actions={
        <span className="tabular-nums cs-muted" data-computed-total-hours="true" aria-live="polite"
          data-over-limit={computedTotalHours > 24}>
          本次合计 <strong>{computedTotalHours} h</strong> · 每日上限 24 h
        </span>
      }>
        <CardBody>
          <form onSubmit={handleSubmit} data-ipd-ops-form="timesheet-logger" className="grid gap-4">
            <div className="rd-timesheet-grid">
              <Input label="发生日期" aria-label="工时发生日期" type="date" required
                value={entryDate} onChange={(e) => draft.update({ entryDate: e.target.value })} />
              {derivedProjects.length > 0 ? (
                <Select label="关联研发项目" aria-label="关联研发项目" required disabled={!!fixedProjectId}
                  value={projectId} onValueChange={(nextValue) => draft.update({ projectId: nextValue })}
                  options={[
                    { value: '', label: '请选择项目' },
                    ...derivedProjects.map((project) => ({ value: project.projectId, label: project.projectName })),
                  ]}
                />
              ) : (
                <Input label="关联研发项目" aria-label="关联研发项目" placeholder="输入项目 ID" required
                  value={projectId} maxLength={120} onChange={(e) => {
                    draft.update({ projectId: e.target.value });
                    draft.update({ customProjectName: e.target.value });
                  }} />
              )}
              <Input label="所属部门" aria-label="所属部门" required value={department} maxLength={100}
                placeholder="输入部门名称" onChange={(e) => draft.update({ department: e.target.value })} />
              <Select label="工作类型" aria-label="工作类型" value={workType}
                onValueChange={(nextValue) => draft.update({ workType: nextValue as IpdTimesheetWorkType })}
                options={IPD_TIMESHEET_WORK_TYPES.map((type) => ({ value: type, label: IPD_TIMESHEET_WORK_TYPE_LABELS[type] }))}
              />
              <Select label="工时类别" aria-label="工时类别" value={category}
                onValueChange={(nextValue) => draft.update({ category: nextValue as IpdTimesheetCategory })}
                options={IPD_TIMESHEET_CATEGORIES.map((type) => ({ value: type, label: IPD_TIMESHEET_CATEGORY_LABELS[type] }))}
              />
              <Input label="实际工时 (h)" aria-label="实际工时" className="tabular-nums" required
                type="number" min={0.5} max={24} step={0.5} value={hours} onChange={(e) => draft.update({ hours: e.target.value })} />
              <Select label="驻场出差类型" aria-label="驻场出差类型" value={onsiteType}
                onValueChange={(nextValue) => handleOnsiteChange(nextValue as IpdTimesheetOnsiteType)}
                options={IPD_TIMESHEET_ONSITE_TYPES.map((type) => ({ value: type, label: IPD_TIMESHEET_ONSITE_LABELS[type] }))}
              />
              <Input label="在途时长 (h)" aria-label="在途时长" className="tabular-nums"
                type="number" min={0} max={24} step={0.5} value={transitHours} onChange={(e) => draft.update({ transitHours: e.target.value })} />
            </div>
            <Input label="工作内容摘要" aria-label="工作内容摘要" placeholder="简述当日研发产出"
              required maxLength={600} value={summaryText} onChange={(e) => draft.update({ summaryText: e.target.value })} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Checkbox label="申报驻场补贴（待复核）" aria-label="驻场补贴资格"
                checked={onsiteType !== 'none' && onsiteAllowanceEligible} disabled={onsiteType === 'none'}
                onCheckedChange={(checked) => draft.update({ onsiteAllowanceEligible: checked === true })} />
              <Button type="submit" loading={submitting} iconStart={<Plus size={16} />}>
                {submitting ? '提交中…' : '提交工时'}
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>}

      {!fixedProjectId && apiClient && currentUserId && <MonthlyCard client={apiClient} revision={listRevision} />}

      <div className="tabular-nums" data-ipd-ops-table="timesheets">
        {listFailed && (
          <div role="alert" className="flex items-center gap-3">
            工时明细加载失败
            <Button variant="secondary" size="sm" onClick={() => setListRevision((revision) => revision + 1)}>重试明细</Button>
          </div>
        )}
        <DataTable caption="近期工时填报明细" columns={readOnly ? columns.filter(c => c.id !== 'actions') : columns} data={listData?.items ?? []}
          getRowId={(row) => String(row.id)} loading={loading && !listData} pageSize={10}
          searchMode="always" filterMode="always" searchPlaceholder="搜索项目、部门、日期或摘要"
          emptyTitle={listData?.items.length ? '没有匹配的工时记录' : '暂无工时填报记录'} />
      </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}

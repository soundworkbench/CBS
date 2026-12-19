import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FilePlus2,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DetailDrawer,
  Input,
  Label,
  Select,
  StatusPill,
  Switch,
  Textarea,
  WorkbenchDataTable,
  WorkbenchDataTableToolbar,
  WorkbenchError,
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchPageHeader,
  WorkbenchPagination,
  WorkbenchTabs,
  type ChoiceOption,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import {
  DEFAULT_QMS_ROLE_LABEL,
  EMPTY_QMS_CAPABILITIES,
} from '../../shared/roles';
import {
  QMS_TRAINING_DOC_SOURCE_LABELS,
  QMS_TRAINING_DOC_SOURCES,
  QMS_TRAINING_TASK_STATUS_LABELS,
  QMS_TRAINING_TASK_STATUSES,
  type QmsPaginatedResult,
  type QmsTrainingDocRecord,
  type QmsTrainingDocSource,
  type QmsTrainingEvidenceExport,
  type QmsTrainingMatrixRow,
  type QmsTrainingSubscriptionRecord,
  type QmsTrainingTaskRecord,
  type QmsTrainingTaskStatus,
} from '../../shared/types';
import {
  exportQmsTrainingEvidence,
  fetchQmsTrainingMatrix,
  fetchQmsTrainingSubscriptions,
  fetchQmsTrainingTasks,
  publishQmsTrainingDoc,
  syncPlmDocReleases,
  signQmsTrainingTask,
  upsertQmsTrainingSubscription,
  type PublishTrainingDocPayload,
  type QmsTrainingMatrixParams,
  type QmsTrainingTaskListParams,
  type SignTrainingTaskPayload,
  type UpsertTrainingSubscriptionPayload,
} from '../api';
import type { QmsPageProps } from './DashboardPage';

export interface TrainingPageApi {
  readonly syncPlmDocReleases: typeof syncPlmDocReleases;
  readonly listTasks: (
    params?: QmsTrainingTaskListParams,
    signal?: AbortSignal,
  ) => Promise<QmsPaginatedResult<QmsTrainingTaskRecord>>;
  readonly signTask: (
    payload: SignTrainingTaskPayload,
  ) => Promise<{ item: QmsTrainingTaskRecord; alreadySigned: boolean }>;
  readonly getMatrix: (
    params?: QmsTrainingMatrixParams,
    signal?: AbortSignal,
  ) => Promise<QmsPaginatedResult<QmsTrainingMatrixRow>>;
  readonly publishDoc: (
    payload: PublishTrainingDocPayload,
  ) => Promise<{ doc: QmsTrainingDocRecord; tasks: QmsTrainingTaskRecord[]; dispatchedCount: number }>;
  readonly listSubscriptions: (
    signal?: AbortSignal,
  ) => Promise<{ items: QmsTrainingSubscriptionRecord[] }>;
  readonly upsertSubscription: (
    payload: UpsertTrainingSubscriptionPayload,
  ) => Promise<{ item: QmsTrainingSubscriptionRecord }>;
  readonly exportEvidence: (
    params?: { docId?: number; status?: string },
    signal?: AbortSignal,
  ) => Promise<QmsTrainingEvidenceExport>;
}

const DEFAULT_TRAINING_API: TrainingPageApi = {
  syncPlmDocReleases,
  listTasks: fetchQmsTrainingTasks,
  signTask: signQmsTrainingTask,
  getMatrix: fetchQmsTrainingMatrix,
  publishDoc: publishQmsTrainingDoc,
  listSubscriptions: fetchQmsTrainingSubscriptions,
  upsertSubscription: upsertQmsTrainingSubscription,
  exportEvidence: exportQmsTrainingEvidence,
};

export interface TrainingPageProps extends QmsPageProps {
  readonly api?: Partial<TrainingPageApi>;
}

type TrainingTabKey = 'mine' | 'matrix';

const TASK_STATUS_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部状态' },
  ...QMS_TRAINING_TASK_STATUSES.map((s) => ({
    value: s,
    label: QMS_TRAINING_TASK_STATUS_LABELS[s],
  })),
];

const DOC_SOURCE_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部来源' },
  ...QMS_TRAINING_DOC_SOURCES.map((s) => ({
    value: s,
    label: QMS_TRAINING_DOC_SOURCE_LABELS[s],
  })),
];

const DOC_SOURCE_CREATE_OPTIONS: readonly ChoiceOption<QmsTrainingDocSource>[] =
  QMS_TRAINING_DOC_SOURCES.map((s) => ({
    value: s,
    label: QMS_TRAINING_DOC_SOURCE_LABELS[s],
  }));

function taskStatusTone(status: QmsTrainingTaskStatus): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'signed') return 'ok';
  if (status === 'overdue') return 'danger';
  return 'warn';
}

function formatDateText(iso: string | null): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toISOString().slice(0, 10);
}

function parseUserIdInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,，;；]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

interface PublishFormState {
  docCode: string;
  docName: string;
  docVersion: string;
  source: QmsTrainingDocSource;
  changeSummary: string;
  dueInDays: string;
  assigneeUserIdsText: string;
}

const EMPTY_PUBLISH_FORM: PublishFormState = {
  docCode: '',
  docName: '',
  docVersion: 'V1.0',
  source: 'qms_sop',
  changeSummary: '',
  dueInDays: '7',
  assigneeUserIdsText: '',
};

interface SubscriptionFormState {
  docPattern: string;
  targetGroup: string;
  assigneeUserIdsText: string;
  isActive: boolean;
}

const EMPTY_SUBSCRIPTION_FORM: SubscriptionFormState = {
  docPattern: '',
  targetGroup: '',
  assigneeUserIdsText: '',
  isActive: true,
};

export function TrainingPage({
  roleLabel = DEFAULT_QMS_ROLE_LABEL,
  capabilities = EMPTY_QMS_CAPABILITIES,
  api: apiOverride,
}: TrainingPageProps) {
  const api = useMemo<TrainingPageApi>(
    () => ({ ...DEFAULT_TRAINING_API, ...apiOverride }),
    [apiOverride],
  );
  const canManage = Boolean(capabilities.canManageTraining);

  const [activeTab, setActiveTab] = useState<TrainingTabKey>('mine');
  const effectiveTab: TrainingTabKey = canManage ? activeTab : 'mine';

  const [syncing, setSyncing] = useState(false);
  const initialSearch = useMemo(() => typeof window === 'undefined'
    ? '' : new URLSearchParams(window.location.search).get('search')?.trim() ?? '', []);

  // "My Tasks" state
  const [tasks, setTasks] = useState<QmsTrainingTaskRecord[]>([]);
  const [taskTotal, setTaskTotal] = useState(0);
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageSize] = useState(20);
  const [taskSearch, setTaskSearch] = useState(initialSearch);
  const [taskStatusFilter, setTaskStatusFilter] = useState('');
  const [tasksLoading, setTasksLoading] = useState(true);
  const [tasksError, setTasksError] = useState<string | null>(null);

  // "Matrix" state (managers only)
  const [matrixRows, setMatrixRows] = useState<QmsTrainingMatrixRow[]>([]);
  const [matrixTotal, setMatrixTotal] = useState(0);
  const [matrixPage, setMatrixPage] = useState(1);
  const [matrixPageSize] = useState(20);
  const [matrixSearch, setMatrixSearch] = useState(initialSearch);
  const [matrixSourceFilter, setMatrixSourceFilter] = useState('');
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [matrixError, setMatrixError] = useState<string | null>(null);

  // Feedback banner
  const [feedback, setFeedback] = useState<{
    variant: 'default' | 'destructive';
    text: string;
  } | null>(null);

  // Sign-off drawer (Scheme B)
  const [activeTask, setActiveTask] = useState<QmsTrainingTaskRecord | null>(null);
  const [ackNote, setAckNote] = useState('');
  const [signDirty, setSignDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    | { type: 'close' }
    | { type: 'switch'; task: QmsTrainingTaskRecord }
    | null
  >(null);
  const [signing, setSigning] = useState(false);

  // Publish drawer (managers only)
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishForm, setPublishForm] = useState<PublishFormState>(EMPTY_PUBLISH_FORM);
  const [publishing, setPublishing] = useState(false);

  // Subscription drawer (managers only)
  const [subDrawerOpen, setSubDrawerOpen] = useState(false);
  const [subscriptions, setSubscriptions] = useState<QmsTrainingSubscriptionRecord[]>([]);
  const [subLoading, setSubLoading] = useState(false);
  const [subForm, setSubForm] = useState<SubscriptionFormState>(EMPTY_SUBSCRIPTION_FORM);
  const [subSaving, setSubSaving] = useState(false);

  // Exported evidence preview (managers only)
  const [exportedEvidence, setExportedEvidence] = useState<QmsTrainingEvidenceExport | null>(null);
  const [exporting, setExporting] = useState(false);

  const loadTasksReqRef = useRef(0);
  const loadMatrixReqRef = useRef(0);

  const loadTasks = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++loadTasksReqRef.current;
      setTasksLoading(true);
      setTasksError(null);
      try {
        const res = await api.listTasks(
          {
            scope: 'mine',
            search: taskSearch.trim() || undefined,
            status: taskStatusFilter || undefined,
            page: taskPage,
            pageSize: taskPageSize,
          },
          signal,
        );
        if (!signal?.aborted && seq === loadTasksReqRef.current) {
          setTasks(res.items ?? []);
          setTaskTotal(Number(res.total ?? 0));
        }
      } catch (err) {
        if (!signal?.aborted && seq === loadTasksReqRef.current) {
          setTasksError(err instanceof Error ? err.message : '培训签收任务加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted && seq === loadTasksReqRef.current) {
          setTasksLoading(false);
        }
      }
    },
    [api, taskPage, taskPageSize, taskSearch, taskStatusFilter],
  );

  const loadMatrix = useCallback(
    async (signal?: AbortSignal) => {
      if (!canManage) return;
      const seq = ++loadMatrixReqRef.current;
      setMatrixLoading(true);
      setMatrixError(null);
      try {
        const res = await api.getMatrix(
          {
            search: matrixSearch.trim() || undefined,
            source: matrixSourceFilter || undefined,
            page: matrixPage,
            pageSize: matrixPageSize,
          },
          signal,
        );
        if (!signal?.aborted && seq === loadMatrixReqRef.current) {
          setMatrixRows(res.items ?? []);
          setMatrixTotal(Number(res.total ?? 0));
        }
      } catch (err) {
        if (!signal?.aborted && seq === loadMatrixReqRef.current) {
          setMatrixError(err instanceof Error ? err.message : '培训签收矩阵加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted && seq === loadMatrixReqRef.current) {
          setMatrixLoading(false);
        }
      }
    },
    [api, canManage, matrixPage, matrixPageSize, matrixSearch, matrixSourceFilter],
  );

  useEffect(() => {
    if (effectiveTab !== 'mine') return;
    const controller = new AbortController();
    void loadTasks(controller.signal);
    return () => controller.abort();
  }, [effectiveTab, loadTasks]);

  useEffect(() => {
    if (effectiveTab !== 'matrix' || !canManage) return;
    const controller = new AbortController();
    void loadMatrix(controller.signal);
    return () => controller.abort();
  }, [effectiveTab, canManage, loadMatrix]);

  const openTaskDrawer = useCallback(
    (task: QmsTrainingTaskRecord) => {
      if (activeTask && activeTask.id !== task.id && signDirty) {
        setPendingAction({ type: 'switch', task });
        return;
      }
      setActiveTask(task);
      setAckNote(task.ackNote || '');
      setSignDirty(false);
      setPendingAction(null);
    },
    [activeTask, signDirty],
  );

  const requestCloseTaskDrawer = useCallback(() => {
    if (signDirty) {
      setPendingAction({ type: 'close' });
      return;
    }
    setActiveTask(null);
    setAckNote('');
    setSignDirty(false);
    setPendingAction(null);
  }, [signDirty]);

  const confirmDiscardAndProceed = useCallback(() => {
    const next = pendingAction;
    setPendingAction(null);
    setSignDirty(false);
    if (!next || next.type === 'close') {
      setActiveTask(null);
      setAckNote('');
      return;
    }
    setActiveTask(next.task);
    setAckNote(next.task.ackNote || '');
  }, [pendingAction]);

  const handleSignTask = async () => {
    if (!activeTask) return;
    setSigning(true);
    setFeedback(null);
    try {
      const res = await api.signTask({
        taskId: activeTask.id,
        expectedVersion: activeTask.rowVersion,
        ackNote: ackNote.trim(),
      });
      setActiveTask(res.item);
      setAckNote(res.item.ackNote || '');
      setSignDirty(false);
      setPendingAction(null);
      setFeedback({
        variant: 'default',
        text: res.alreadySigned
          ? `文档 ${res.item.docCode} (${res.item.docVersion}) 已完成签收`
          : `已完成文档 ${res.item.docCode} (${res.item.docVersion}) 电子签收`,
      });
      await loadTasks();
      if (canManage && effectiveTab === 'matrix') {
        await loadMatrix();
      }
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '签收提交失败，请稍后重试',
      });
    } finally {
      setSigning(false);
    }
  };

  const handlePublishDoc = async (event: React.FormEvent) => {
    event.preventDefault();
    setPublishing(true);
    setFeedback(null);
    try {
      const dueDaysNum = Number(publishForm.dueInDays);
      const assigneeUserIds = parseUserIdInput(publishForm.assigneeUserIdsText);
      const res = await api.publishDoc({
        docCode: publishForm.docCode.trim(),
        docName: publishForm.docName.trim(),
        docVersion: publishForm.docVersion.trim(),
        source: publishForm.source,
        changeSummary: publishForm.changeSummary.trim(),
        dueInDays: Number.isFinite(dueDaysNum) && dueDaysNum >= 1 ? Math.trunc(dueDaysNum) : 7,
        ...(assigneeUserIds.length ? { assigneeUserIds } : {}),
      });
      setPublishOpen(false);
      setPublishForm(EMPTY_PUBLISH_FORM);
      setFeedback({
        variant: 'default',
        text: `已发布 ${res.doc.docCode} (${res.doc.docVersion})，自动派发 ${res.dispatchedCount} 条签收任务`,
      });
      await loadTasks();
      await loadMatrix();
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '发布受控文档失败，请检查输入',
      });
    } finally {
      setPublishing(false);
    }
  };

  const openSubscriptionsDrawer = async () => {
    setSubDrawerOpen(true);
    setSubLoading(true);
    try {
      const res = await api.listSubscriptions();
      setSubscriptions(res.items ?? []);
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '加载订阅规则失败',
      });
    } finally {
      setSubLoading(false);
    }
  };

  const handleSaveSubscription = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubSaving(true);
    setFeedback(null);
    try {
      const assigneeUserIds = parseUserIdInput(subForm.assigneeUserIdsText);
      const res = await api.upsertSubscription({
        docPattern: subForm.docPattern.trim(),
        targetGroup: subForm.targetGroup.trim(),
        assigneeUserIds,
        isActive: subForm.isActive,
      });
      setSubForm(EMPTY_SUBSCRIPTION_FORM);
      setFeedback({
        variant: 'default',
        text: `已保存订阅规则 ${res.item.docPattern} (${res.item.targetGroup})`,
      });
      const refreshed = await api.listSubscriptions();
      setSubscriptions(refreshed.items ?? []);
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '保存订阅规则失败',
      });
    } finally {
      setSubSaving(false);
    }
  };

  const handleExportEvidence = useCallback(async (docId?: number) => {
    setExporting(true);
    setFeedback(null);
    try {
      const payload = await api.exportEvidence(docId ? { docId } : undefined);
      setExportedEvidence(payload);
      setFeedback({
        variant: 'default',
        text: `已导出 ${payload.totalRecords} 条电子签收举证记录（零 PII 脱敏格式）`,
      });
      if (typeof window !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = docId
          ? `qms-training-evidence-doc-${docId}.json`
          : 'qms-training-evidence-all.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '导出举证失败，请稍后重试',
      });
    } finally {
      setExporting(false);
    }
  }, [api]);

  const taskColumns: readonly WorkbenchColumn<QmsTrainingTaskRecord>[] = useMemo(
    () => [
      {
        key: 'docCode',
        header: '文档编码',
        cell: (row) => (
          <span className="qms-code-cell whitespace-nowrap" data-training-task-id={row.id}>
            <span className="qms-code-mono whitespace-nowrap qms-nowrap">{row.docCode}</span>
            <StatusPill tone="neutral">{row.docVersion}</StatusPill>
          </span>
        ),
      },
      {
        key: 'docName',
        header: '受控文档名称',
        cell: (row) => row.docName,
      },
      {
        key: 'source',
        header: '来源',
        cell: (row) => QMS_TRAINING_DOC_SOURCE_LABELS[row.source] ?? row.source,
      },
      {
        key: 'dueAt',
        header: '签收截止',
        cell: (row) => <span className="qms-nowrap">{formatDateText(row.dueAt)}</span>,
      },
      {
        key: 'status',
        header: '签收状态',
        cell: (row) => (
          <StatusPill tone={taskStatusTone(row.status)}>
            {QMS_TRAINING_TASK_STATUS_LABELS[row.status]}
          </StatusPill>
        ),
      },
      {
        key: 'signedAt',
        header: '签收时间 / 签收人',
        cell: (row) =>
          row.status === 'signed'
            ? `${formatDateText(row.signedAt)} · ${row.signedByName || '本人'}`
            : '待本人确认',
      },
      {
        key: 'action',
        header: '操作',
        cell: (row) => (
          <Button
            variant={row.status === 'signed' ? 'outline' : 'default'}
            size="sm"
            onClick={(event) => {
              event.stopPropagation();
              openTaskDrawer(row);
            }}
          >
            {row.status === 'signed' ? '查看凭证' : '阅读签收'}
          </Button>
        ),
      },
    ],
    [openTaskDrawer],
  );

  const matrixColumns: readonly WorkbenchColumn<QmsTrainingMatrixRow>[] = useMemo(
    () => [
      {
        key: 'docCode',
        header: '文档编码',
        cell: (row) => (
          <span className="qms-code-cell">
            <span className="qms-code-mono qms-nowrap">{row.docCode}</span>
            <StatusPill tone="neutral">{row.docVersion}</StatusPill>
          </span>
        ),
      },
      {
        key: 'docName',
        header: '受控文档名称',
        cell: (row) => row.docName,
      },
      {
        key: 'source',
        header: '来源',
        cell: (row) => QMS_TRAINING_DOC_SOURCE_LABELS[row.source] ?? row.source,
      },
      {
        key: 'totalAssignees',
        header: '应签人数',
        cell: (row) => <span className="qms-col-numeric">{row.totalAssignees}</span>,
      },
      {
        key: 'signedCount',
        header: '已签人数',
        cell: (row) => <span className="qms-col-numeric">{row.signedCount}</span>,
      },
      {
        key: 'overdueCount',
        header: '逾期人数',
        cell: (row) => (
          <span className="qms-col-numeric">
            {row.overdueCount > 0 ? (
              <StatusPill tone="danger">{row.overdueCount}</StatusPill>
            ) : (
              row.overdueCount
            )}
          </span>
        ),
      },
      {
        key: 'completionRate',
        header: '完成率',
        cell: (row) => <span className="qms-col-numeric">{row.completionRate}%</span>,
      },
      {
        key: 'export',
        header: '举证导出',
        cell: (row) => (
          <Button
            variant="outline"
            size="sm"
            disabled={exporting}
            onClick={(event) => {
              event.stopPropagation();
              void handleExportEvidence(row.docId);
            }}
          >
            <Download size={14} aria-hidden />
            导出举证
          </Button>
        ),
      },
    ],
    [exporting, handleExportEvidence],
  );

  const handleSync = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const { createdCount, dispatchedCount } = await api.syncPlmDocReleases();
      setFeedback({ variant: 'default', text: `新增 ${createdCount} 份图档，派发 ${dispatchedCount} 条签收任务` });
      if (effectiveTab === 'matrix') await loadMatrix();
      else await loadTasks();
    } catch (err) {
      setFeedback({ variant: 'destructive', text: err instanceof Error ? err.message : '补拉 PLM 图档失败' });
    } finally {
      setSyncing(false);
    }
  };

  const tabItems = useMemo(
    () =>
      canManage
        ? ([
            { key: 'mine', label: '我的待签' },
            { key: 'matrix', label: '签收矩阵' },
          ] as const)
        : ([{ key: 'mine', label: '我的待签' }] as const),
    [canManage],
  );

  const handleTaskTableClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('thead, a, button, input')) return;
    const tr = target.closest('tbody tr');
    if (!tr) return;
    const marker = tr.querySelector<HTMLElement>('[data-training-task-id]');
    if (!marker) return;
    const id = Number(marker.getAttribute('data-training-task-id'));
    const found = tasks.find((t) => t.id === id);
    if (found) openTaskDrawer(found);
  };

  const taskTotalPages = Math.max(1, Math.ceil(taskTotal / taskPageSize));
  const matrixTotalPages = Math.max(1, Math.ceil(matrixTotal / matrixPageSize));

  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="培训签收"
        description="受控图档与质量体系 SOP 发布宣贯、变更摘要阅读确认与合规电子签收留痕"
        badge={<StatusPill tone="info">{roleLabel}</StatusPill>}
        primaryAction={
          <div className="qms-inline-row">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (effectiveTab === 'matrix') void loadMatrix();
                else void loadTasks();
              }}
              disabled={effectiveTab === 'matrix' ? matrixLoading : tasksLoading}
            >
              <RefreshCw size={14} aria-hidden />
              刷新
            </Button>
            {canManage && capabilities.canSyncPlmDocs && (
              <Button variant="outline" size="sm" disabled={syncing} onClick={() => void handleSync()}>
                {syncing ? '正在补拉…' : '补拉 PLM 图档发布'}
              </Button>
            )}
            {canManage ? (
              <Button size="sm" onClick={() => setPublishOpen(true)}>
                <FilePlus2 size={14} aria-hidden />
                发布新版
              </Button>
            ) : null}
          </div>
        }
      />

      {feedback ? (
        <Alert variant={feedback.variant} role="status">
          <AlertTitle>{feedback.variant === 'destructive' ? '操作提示' : '执行完成'}</AlertTitle>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      ) : null}

      <WorkbenchTabs
        label="培训签收视图切换"
        items={tabItems}
        value={effectiveTab}
        onChange={(nextKey) => {
          setFeedback(null);
          setActiveTab(nextKey);
        }}
      />

      {effectiveTab === 'mine' ? (
        tasksLoading && tasks.length === 0 ? (
          <WorkbenchLoading message="正在加载我的培训签收任务…" />
        ) : tasksError && tasks.length === 0 ? (
          <WorkbenchError
            message={tasksError}
            retryLabel="重新加载"
            onRetry={() => void loadTasks()}
          />
        ) : (
          <div
            className="qms-table-shell"
            data-testid="qms-training-tasks-table"
            onClick={handleTaskTableClick}
          >
            <WorkbenchDataTable
              label="我的培训签收任务"
              columns={taskColumns}
              rows={tasks}
              rowKey={(row) => row.id}
              loading={tasksLoading}
              error={tasksError}
              onRetry={() => void loadTasks()}
              empty="当前暂无分配给您的培训签收任务"
              toolbar={
                <WorkbenchDataTableToolbar
                  search={{
                    'aria-label': '按文档编码、名称或版本搜索培训任务',
                    value: taskSearch,
                    onChange: (event) => {
                      setTaskSearch(event.target.value);
                      setTaskPage(1);
                    },
                    placeholder: '按文档编码、名称或版本搜索…',
                  }}
                  filters={
                    <Select
                      label="签收状态筛选"
                      value={taskStatusFilter}
                      options={TASK_STATUS_FILTER_OPTIONS}
                      onValueChange={(val) => {
                        setTaskStatusFilter(val);
                        setTaskPage(1);
                      }}
                    />
                  }
                  summary={`共 ${taskTotal} 条培训签收任务`}
                />
              }
              pagination={
                <WorkbenchPagination
                  label="培训签收任务分页"
                  previous="上一页"
                  next="下一页"
                  offset={(taskPage - 1) * taskPageSize}
                  nextOffset={taskPage * taskPageSize < taskTotal ? taskPage * taskPageSize : null}
                  pageSize={taskPageSize}
                  total={taskTotal}
                  totalPages={taskTotalPages}
                  onChange={(nextOffset) => setTaskPage(Math.floor(nextOffset / taskPageSize) + 1)}
                />
              }
            />
          </div>
        )
      ) : (
        <>
          {matrixLoading && matrixRows.length === 0 ? (
            <WorkbenchLoading message="正在聚合受控文档签收矩阵…" />
          ) : matrixError && matrixRows.length === 0 ? (
            <WorkbenchError
              message={matrixError}
              retryLabel="重新加载"
              onRetry={() => void loadMatrix()}
            />
          ) : (
            <div className="qms-table-shell" data-testid="qms-training-matrix-table">
              <WorkbenchDataTable
                label="受控文档培训签收矩阵"
                columns={matrixColumns}
                rows={matrixRows}
                rowKey={(row) => row.docId}
                loading={matrixLoading}
                error={matrixError}
                onRetry={() => void loadMatrix()}
                empty="当前尚未发布受控培训文档，请点击右上角「发布新版」"
                toolbar={
                  <WorkbenchDataTableToolbar
                    search={{
                      'aria-label': '按受控文档编码、名称或版本搜索签收矩阵',
                      value: matrixSearch,
                      onChange: (event) => {
                        setMatrixSearch(event.target.value);
                        setMatrixPage(1);
                      },
                      placeholder: '按受控文档编码、名称或版本搜索…',
                    }}
                    filters={
                      <div className="qms-inline-row">
                        <Select
                          label="文档来源筛选"
                          value={matrixSourceFilter}
                          options={DOC_SOURCE_FILTER_OPTIONS}
                          onValueChange={(val) => {
                            setMatrixSourceFilter(val);
                            setMatrixPage(1);
                          }}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void openSubscriptionsDrawer()}
                        >
                          <Settings2 size={14} aria-hidden />
                          订阅矩阵配置
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={exporting}
                          onClick={() => void handleExportEvidence()}
                        >
                          <Download size={14} aria-hidden />
                          导出全量举证
                        </Button>
                      </div>
                    }
                    summary={`共 ${matrixTotal} 份受控文档`}
                  />
                }
                pagination={
                  <WorkbenchPagination
                    label="培训签收矩阵分页"
                    previous="上一页"
                    next="下一页"
                    offset={(matrixPage - 1) * matrixPageSize}
                    nextOffset={
                      matrixPage * matrixPageSize < matrixTotal ? matrixPage * matrixPageSize : null
                    }
                    pageSize={matrixPageSize}
                    total={matrixTotal}
                    totalPages={matrixTotalPages}
                    onChange={(nextOffset) =>
                      setMatrixPage(Math.floor(nextOffset / matrixPageSize) + 1)
                    }
                  />
                }
              />
            </div>
          )}

          {exportedEvidence ? (
            <div className="qms-section-box" data-testid="qms-training-evidence-preview">
              <div className="qms-inline-row">
                <h3 className="qms-section-title">最近一次举证导出摘要</h3>
                <span className="qms-muted-text">
                  导出时间：{formatDateText(exportedEvidence.exportedAt)} · 共{' '}
                  {exportedEvidence.totalRecords} 条记录
                </span>
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* Scheme B Sign-off DetailDrawer */}
      <DetailDrawer
        open={activeTask !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) requestCloseTaskDrawer();
        }}
        title={activeTask ? `${activeTask.docName}` : '培训签收详情'}
        code={activeTask ? `${activeTask.docCode} · ${activeTask.docVersion}` : undefined}
        status={
          activeTask ? (
            <StatusPill tone={taskStatusTone(activeTask.status)}>
              {QMS_TRAINING_TASK_STATUS_LABELS[activeTask.status]}
            </StatusPill>
          ) : undefined
        }
        footer={
          <div className="qms-inline-row">
            <Button variant="outline" onClick={requestCloseTaskDrawer}>
              完成返回
            </Button>
            {activeTask && activeTask.status !== 'signed' ? (
              <Button onClick={() => void handleSignTask()} disabled={signing}>
                <CheckCircle2 size={14} aria-hidden />
                {signing ? '正在签收…' : '确认已读并签收'}
              </Button>
            ) : null}
          </div>
        }
      >
        {activeTask ? (
          <div className="qms-form-stack" data-testid="qms-training-sign-drawer">
            {pendingAction ? (
              <Alert variant="destructive" role="alert">
                <AlertTitle>存在未提交的确认备注</AlertTitle>
                <AlertDescription>
                  <div className="qms-form-stack">
                    <span>您已填写确认备注但尚未签收，是否放弃未保存内容？</span>
                    <div className="qms-inline-row">
                      <Button variant="outline" size="sm" onClick={() => setPendingAction(null)}>
                        继续编辑
                      </Button>
                      <Button variant="destructive" size="sm" onClick={confirmDiscardAndProceed}>
                        放弃并继续
                      </Button>
                    </div>
                  </div>
                </AlertDescription>
              </Alert>
            ) : null}

            <div className="qms-detail-kv">
              <div className="qms-kv-item">
                <span className="qms-kv-label">文档编码</span>
                <span className="qms-kv-value qms-code-mono">{activeTask.docCode}</span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">受控版本</span>
                <span className="qms-kv-value">{activeTask.docVersion}</span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">生效日期</span>
                <span className="qms-kv-value">{formatDateText(activeTask.effectiveAt)}</span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">签收截止</span>
                <span className="qms-kv-value">{formatDateText(activeTask.dueAt)}</span>
              </div>
            </div>

            <div className="qms-section-box" data-testid="qms-training-change-summary">
              <h3 className="qms-section-title">版本变更摘要（请先仔细阅读）</h3>
              <div>
                {activeTask.changeSummary || '本版本为首次受控发布，请按标准作业要求执行。'}
              </div>
            </div>

            {activeTask.status === 'signed' ? (
              <div className="qms-section-box" data-testid="qms-training-signed-receipt">
                <h3 className="qms-section-title">电子签收不可变凭证</h3>
                <div className="qms-detail-kv">
                  <div className="qms-kv-item">
                    <span className="qms-kv-label">签收人（服务端可信身份）</span>
                    <span className="qms-kv-value">{activeTask.signedByName || '本人'}</span>
                  </div>
                  <div className="qms-kv-item">
                    <span className="qms-kv-label">签收时间</span>
                    <span className="qms-kv-value">{formatDateText(activeTask.signedAt)}</span>
                  </div>
                </div>
                {activeTask.ackNote ? (
                  <div className="qms-muted-text">确认备注：{activeTask.ackNote}</div>
                ) : null}
              </div>
            ) : (
              <div className="qms-field">
                <Label htmlFor="qms-training-ack-note">阅读确认备注（可选）</Label>
                <Textarea
                  id="qms-training-ack-note"
                  rows={3}
                  placeholder="例如：已阅读变更要点，将在本班次按新版参数执行"
                  value={ackNote}
                  onChange={(event) => {
                    setAckNote(event.target.value);
                    setSignDirty(true);
                  }}
                />
              </div>
            )}
          </div>
        ) : null}
      </DetailDrawer>

      {/* Publish New Version Drawer (managers only) */}
      {canManage ? (
        <DetailDrawer
          open={publishOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setPublishOpen(false);
          }}
          title="发布受控文档新版"
          footer={
            <div className="qms-inline-row">
              <Button variant="outline" onClick={() => setPublishOpen(false)}>
                取消返回
              </Button>
              <Button type="submit" form="qms-publish-doc-form" disabled={publishing}>
                {publishing ? '正在发布…' : '发布并派发签收'}
              </Button>
            </div>
          }
        >
          <form
            id="qms-publish-doc-form"
            className="qms-form-stack"
            onSubmit={(event) => void handlePublishDoc(event)}
          >
            <div className="qms-form-row-2">
              <div className="qms-field">
                <Label htmlFor="qms-pub-doc-code">文档编码</Label>
                <Input
                  id="qms-pub-doc-code"
                  required
                  placeholder="例如：SOP-IQC-001"
                  value={publishForm.docCode}
                  onChange={(event) =>
                    setPublishForm((prev) => ({ ...prev, docCode: event.target.value }))
                  }
                />
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-pub-doc-version">文档版本</Label>
                <Input
                  id="qms-pub-doc-version"
                  required
                  placeholder="例如：V2.0"
                  value={publishForm.docVersion}
                  onChange={(event) =>
                    setPublishForm((prev) => ({ ...prev, docVersion: event.target.value }))
                  }
                />
              </div>
            </div>

            <div className="qms-field">
              <Label htmlFor="qms-pub-doc-name">文档名称</Label>
              <Input
                id="qms-pub-doc-name"
                required
                placeholder="例如：来料密封圈硬度检验作业指导书"
                value={publishForm.docName}
                onChange={(event) =>
                  setPublishForm((prev) => ({ ...prev, docName: event.target.value }))
                }
              />
            </div>

            <div className="qms-form-row-2">
              <div className="qms-field">
                <Label>文档来源</Label>
                <Select
                  label="文档来源"
                  value={publishForm.source}
                  options={DOC_SOURCE_CREATE_OPTIONS}
                  onValueChange={(val) =>
                    setPublishForm((prev) => ({ ...prev, source: val as QmsTrainingDocSource }))
                  }
                />
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-pub-due-days">签收期限（天）</Label>
                <Input
                  id="qms-pub-due-days"
                  type="number"
                  min={1}
                  max={365}
                  value={publishForm.dueInDays}
                  onChange={(event) =>
                    setPublishForm((prev) => ({ ...prev, dueInDays: event.target.value }))
                  }
                />
              </div>
            </div>

            <div className="qms-field">
              <Label htmlFor="qms-pub-summary">变更摘要</Label>
              <Textarea
                id="qms-pub-summary"
                rows={4}
                placeholder="说明本次升版的核心工艺/检验变更点，签收人需先阅读再确认"
                value={publishForm.changeSummary}
                onChange={(event) =>
                  setPublishForm((prev) => ({ ...prev, changeSummary: event.target.value }))
                }
              />
            </div>

            <div className="qms-field">
              <Label htmlFor="qms-pub-assignees">额外指定应签人 ID（可选，逗号分隔）</Label>
              <Input
                id="qms-pub-assignees"
                placeholder="例如：101, 102（留空则仅按订阅矩阵派发）"
                value={publishForm.assigneeUserIdsText}
                onChange={(event) =>
                  setPublishForm((prev) => ({ ...prev, assigneeUserIdsText: event.target.value }))
                }
              />
            </div>
          </form>
        </DetailDrawer>
      ) : null}

      {/* Subscription Matrix Drawer (managers only) */}
      {canManage ? (
        <DetailDrawer
          open={subDrawerOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setSubDrawerOpen(false);
          }}
          title="培训订阅矩阵配置"
          footer={
            <div className="qms-inline-row">
              <Button variant="outline" onClick={() => setSubDrawerOpen(false)}>
                完成返回
              </Button>
              <Button type="submit" form="qms-sub-form" disabled={subSaving}>
                {subSaving ? '正在保存…' : '保存订阅规则'}
              </Button>
            </div>
          }
        >
          <div className="qms-form-stack">
            <form
              id="qms-sub-form"
              className="qms-section-box"
              onSubmit={(event) => void handleSaveSubscription(event)}
            >
              <h3 className="qms-section-title">新增或更新订阅规则</h3>
              <div className="qms-form-row-2">
                <div className="qms-field">
                  <Label htmlFor="qms-sub-pattern">文档编码前缀</Label>
                  <Input
                    id="qms-sub-pattern"
                    required
                    placeholder="例如：SOP-IQC-"
                    value={subForm.docPattern}
                    onChange={(event) =>
                      setSubForm((prev) => ({ ...prev, docPattern: event.target.value }))
                    }
                  />
                </div>
                <div className="qms-field">
                  <Label htmlFor="qms-sub-group">目标岗位 / 角色组</Label>
                  <Input
                    id="qms-sub-group"
                    required
                    placeholder="例如：来料检验组"
                    value={subForm.targetGroup}
                    onChange={(event) =>
                      setSubForm((prev) => ({ ...prev, targetGroup: event.target.value }))
                    }
                  />
                </div>
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-sub-assignees">默认应签人 ID（逗号分隔）</Label>
                <Input
                  id="qms-sub-assignees"
                  placeholder="例如：3, 4, 5"
                  value={subForm.assigneeUserIdsText}
                  onChange={(event) =>
                    setSubForm((prev) => ({ ...prev, assigneeUserIdsText: event.target.value }))
                  }
                />
              </div>
              <div className="qms-inline-row">
                <Switch
                  id="qms-sub-active"
                  checked={subForm.isActive}
                  onCheckedChange={(checked) =>
                    setSubForm((prev) => ({ ...prev, isActive: Boolean(checked) }))
                  }
                />
                <Label htmlFor="qms-sub-active">启用该订阅规则</Label>
              </div>
            </form>

            <div className="qms-section-box">
              <h3 className="qms-section-title">已配置订阅规则</h3>
              {subLoading ? (
                <WorkbenchLoading message="正在加载订阅规则…" />
              ) : subscriptions.length === 0 ? (
                <div className="qms-muted-text">暂无订阅规则</div>
              ) : (
                <div className="qms-review-list">
                  {subscriptions.map((sub) => (
                    <div key={sub.id} className="qms-review-item">
                      <div className="qms-alert-main">
                        <div className="qms-inline-row">
                          <span className="qms-code-mono">{sub.docPattern}</span>
                          <span>{sub.targetGroup}</span>
                          <StatusPill tone={sub.isActive ? 'ok' : 'neutral'}>
                            {sub.isActive ? '启用' : '停用'}
                          </StatusPill>
                        </div>
                        <div className="qms-muted-text">
                          应签人 ID：{sub.assigneeUserIds.join(', ') || '未配置'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </DetailDrawer>
      ) : null}
    </WorkbenchPage>
  );
}

export default TrainingPage;

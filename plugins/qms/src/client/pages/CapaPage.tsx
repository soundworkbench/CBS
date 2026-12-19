import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  GitBranch,
  Plus,
  RefreshCw,
  Save,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DetailDrawer,
  EntityLink,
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
  type ChoiceOption,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import {
  DEFAULT_QMS_ROLE_LABEL,
  EMPTY_QMS_CAPABILITIES,
} from '../../shared/roles';
import { QMS_ROUTES } from '../../shared/shell-domain';
import {
  QMS_8D_STAGES,
  QMS_CAPA_MODE_LABELS,
  QMS_CAPA_MODES,
  QMS_CAPA_STATUS_LABELS,
  QMS_CAPA_STATUSES,
  QMS_ECN_STATUS_LABELS,
  QMS_ECN_STATUSES,
  type QmsCapaMode,
  type QmsCapaRecord,
  type QmsCapaStatus,
  type QmsEcnStatus,
  type QmsNcrRecord,
} from '../../shared/types';
import {
  launchCapaEcr,
  closeQmsCapa,
  createQmsCapa,
  fetchQmsCapaDetail,
  fetchQmsCapaList,
  updateQmsCapa,
  type CreateCapaPayload,
  type QmsCapaListParams,
  type UpdateCapaPayload,
} from '../api';
import type { QmsPageProps } from './DashboardPage';

export interface CapaPageApi {
  readonly launchCapaEcr: typeof launchCapaEcr;
  readonly listCapa: (params?: QmsCapaListParams, signal?: AbortSignal) => Promise<{ items: QmsCapaRecord[]; total: number; page?: number; pageSize?: number }>;
  readonly getCapa: (id: number, signal?: AbortSignal) => Promise<{ item: QmsCapaRecord; sourceNcr: QmsNcrRecord | null }>;
  readonly createCapa: (payload: CreateCapaPayload) => Promise<{ item: QmsCapaRecord }>;
  readonly updateCapa: (payload: UpdateCapaPayload) => Promise<{ item: QmsCapaRecord }>;
  readonly closeCapa: (payload: { capaId: number; expectedVersion?: number }) => Promise<{ item: QmsCapaRecord }>;
}

const DEFAULT_CAPA_API: CapaPageApi = {
  launchCapaEcr,
  listCapa: fetchQmsCapaList,
  getCapa: fetchQmsCapaDetail,
  createCapa: createQmsCapa,
  updateCapa: updateQmsCapa,
  closeCapa: closeQmsCapa,
};

export interface CapaPageProps extends QmsPageProps {
  readonly api?: Partial<CapaPageApi>;
  readonly onNavigate?: (path: string) => void;
}

function capaStatusTone(status: QmsCapaStatus): 'ok' | 'warn' | 'info' | 'neutral' {
  if (status === 'closed') return 'ok';
  if (status === 'verifying') return 'warn';
  if (status === 'in_progress') return 'info';
  return 'neutral';
}

function ecnStatusTone(status: QmsEcnStatus): 'ok' | 'warn' | 'info' | 'neutral' {
  if (status === 'released') return 'ok';
  if (status === 'reviewing') return 'warn';
  if (status === 'draft') return 'info';
  return 'neutral';
}

const STATUS_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部状态' },
  ...QMS_CAPA_STATUSES.map((s) => ({ value: s, label: QMS_CAPA_STATUS_LABELS[s] })),
];

const MODE_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部分级模式' },
  ...QMS_CAPA_MODES.map((m) => ({ value: m, label: QMS_CAPA_MODE_LABELS[m] })),
];

const MODE_FORM_OPTIONS: readonly ChoiceOption<QmsCapaMode>[] = QMS_CAPA_MODES.map((m) => ({
  value: m,
  label: QMS_CAPA_MODE_LABELS[m],
}));

const ECN_STATUS_OPTIONS: readonly ChoiceOption<QmsEcnStatus>[] = QMS_ECN_STATUSES.map((s) => ({
  value: s,
  label: QMS_ECN_STATUS_LABELS[s],
}));

const STAGE_OPTIONS: readonly ChoiceOption<string>[] = QMS_8D_STAGES.map((s) => ({
  value: String(s.stage),
  label: `${s.code} · ${s.label}`,
}));

interface CapaEditState {
  title: string;
  mode: QmsCapaMode;
  currentStage: number;
  partCode: string;
  lotNo: string;
  occurrenceCause: string;
  escapeCause: string;
  permanentActions: string;
  effectivenessNote: string;
  requiresEcn: boolean;
  linkedEcnCode: string;
  linkedEcnStatus: QmsEcnStatus;
}

const EMPTY_CAPA_FORM: CapaEditState = {
  title: '',
  mode: 'standard_8d',
  currentStage: 1,
  partCode: '',
  lotNo: '',
  occurrenceCause: '',
  escapeCause: '',
  permanentActions: '',
  effectivenessNote: '',
  requiresEcn: false,
  linkedEcnCode: '',
  linkedEcnStatus: 'none',
};

function toCapaEditState(row: QmsCapaRecord): CapaEditState {
  return {
    title: row.title,
    mode: row.mode,
    currentStage: row.currentStage,
    partCode: row.partCode,
    lotNo: row.lotNo,
    occurrenceCause: row.occurrenceCause,
    escapeCause: row.escapeCause,
    permanentActions: row.permanentActions,
    effectivenessNote: row.effectivenessNote,
    requiresEcn: row.requiresEcn,
    linkedEcnCode: row.linkedEcnCode,
    linkedEcnStatus: row.linkedEcnStatus,
  };
}

function StageProgressBar({ currentStage, status }: { currentStage: number; status: QmsCapaStatus }) {
  return (
    <div className="qms-stage-bar" role="list" aria-label="8D 阶段进度" data-testid="qms-8d-progress">
      {QMS_8D_STAGES.map((step) => {
        const state =
          status === 'closed' || step.stage < currentStage
            ? 'done'
            : step.stage === currentStage
              ? 'active'
              : 'pending';
        return (
          <div key={step.code} role="listitem" className="qms-stage-step" data-state={state}>
            <span className="qms-stage-code">{step.code}</span>
            <span>{step.label}</span>
          </div>
        );
      })}
    </div>
  );
}

function CapaFullDetailView({
  record,
  roleLabel,
  feedback,
  onBack,
  children,
}: {
  record: QmsCapaRecord;
  roleLabel: string;
  feedback: { variant: 'default' | 'destructive'; text: string } | null;
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <WorkbenchPage as="main" data-testid="qms-capa-full-detail">
      <WorkbenchPageHeader
        title={`${record.capaCode} · ${record.title}`}
        description={`纠正预防（8D/CAPA）全屏详情 · 当前身份：${roleLabel}`}
        badge={
          <StatusPill tone={capaStatusTone(record.status)}>
            {QMS_CAPA_STATUS_LABELS[record.status]}
          </StatusPill>
        }
        primaryAction={
          <Button variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden />
            返回纠正预防台账
          </Button>
        }
      />
      {feedback && (
        <Alert variant={feedback.variant}>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      )}
      {children}
    </WorkbenchPage>
  );
}

function isVersionConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: number; code?: string };
  return candidate.status === 409 && candidate.code === 'VERSION_CONFLICT';
}

function parseCapaInitialUrlParams(): {
  search: string;
  status: string;
  mode: string;
  pendingEcn: boolean;
  page: number;
  pageSize: number;
  detailId: number | null;
  detailCode: string | null;
} {
  if (typeof window === 'undefined') {
    return {
      search: '',
      status: '',
      mode: '',
      pendingEcn: false,
      page: 1,
      pageSize: 50,
      detailId: null,
      detailCode: null,
    };
  }
  const sp = new URLSearchParams(window.location.search);
  const search = (sp.get('search') ?? '').trim();
  const rawStatus = (sp.get('status') ?? '').trim();
  const status = (QMS_CAPA_STATUSES as readonly string[]).includes(rawStatus) ? rawStatus : '';
  const rawMode = (sp.get('mode') ?? '').trim();
  const mode = (QMS_CAPA_MODES as readonly string[]).includes(rawMode) ? rawMode : '';
  const pendingRaw = sp.get('pendingEcn');
  const pendingEcn = pendingRaw === 'true' || pendingRaw === '1';
  const rawPage = Number(sp.get('page') ?? 1);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1;
  const rawPageSize = Number(sp.get('pageSize') ?? 50);
  const pageSize = Number.isFinite(rawPageSize) && rawPageSize >= 1 ? Math.min(100, Math.trunc(rawPageSize)) : 50;
  const detailRaw = (sp.get('detail') ?? '').trim();
  if (!detailRaw) {
    return { search, status, mode, pendingEcn, page, pageSize, detailId: null, detailCode: null };
  }
  if (/^\d+$/.test(detailRaw)) {
    const num = Number(detailRaw);
    if (Number.isSafeInteger(num) && num > 0) {
      return { search, status, mode, pendingEcn, page, pageSize, detailId: num, detailCode: null };
    }
  }
  return { search, status, mode, pendingEcn, page, pageSize, detailId: null, detailCode: detailRaw };
}

export function CapaPage({
  roleLabel = DEFAULT_QMS_ROLE_LABEL,
  capabilities = EMPTY_QMS_CAPABILITIES,
  api: apiOverride,
  onNavigate,
}: CapaPageProps) {
  const api = useMemo<CapaPageApi>(() => ({ ...DEFAULT_CAPA_API, ...apiOverride }), [apiOverride]);
  const initialUrlParams = useMemo(() => parseCapaInitialUrlParams(), []);

  const [rows, setRows] = useState<QmsCapaRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ variant: 'default' | 'destructive'; text: string } | null>(null);
  const [versionConflict, setVersionConflict] = useState<{ message: string; targetId: number } | null>(null);

  const [search, setSearch] = useState(initialUrlParams.search);
  const [statusFilter, setStatusFilter] = useState(initialUrlParams.status);
  const [modeFilter, setModeFilter] = useState(initialUrlParams.mode);
  const [pendingEcnOnly, setPendingEcnOnly] = useState(initialUrlParams.pendingEcn);
  const [page, setPage] = useState(initialUrlParams.page);
  const [pageSize] = useState(initialUrlParams.pageSize);
  const isFirstUrlSyncRef = useRef(true);

  const [drawerMode, setDrawerMode] = useState<'closed' | 'view' | 'create'>(
    initialUrlParams.detailId !== null ? 'view' : 'closed',
  );
  const [activeId, setActiveId] = useState<number | null>(initialUrlParams.detailId);
  const [fullDetailId, setFullDetailId] = useState<number | null>(null);
  const pendingDetailCodeRef = useRef<string | null>(initialUrlParams.detailCode);
  const [detailData, setDetailData] = useState<{
    item: QmsCapaRecord;
    sourceNcr: QmsNcrRecord | null;
  } | null>(null);

  const [form, setForm] = useState<CapaEditState>(EMPTY_CAPA_FORM);
  const [formOwnerId, setFormOwnerId] = useState<number | null>(null);
  const [formVersion, setFormVersion] = useState<number | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const inspectedId = fullDetailId ?? (drawerMode === 'view' ? activeId : null);
  const inspectedIdRef = useRef<number | null>(inspectedId);
  inspectedIdRef.current = inspectedId;
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailRequestSeqRef = useRef(0);

  const cancelInFlightDetail = useCallback(() => {
    detailRequestSeqRef.current += 1;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isFirstUrlSyncRef.current) {
      isFirstUrlSyncRef.current = false;
      return;
    }
    const sp = new URLSearchParams(window.location.search);
    if (search.trim()) sp.set('search', search.trim());
    else sp.delete('search');
    if (statusFilter) sp.set('status', statusFilter);
    else sp.delete('status');
    if (modeFilter) sp.set('mode', modeFilter);
    else sp.delete('mode');
    if (pendingEcnOnly) sp.set('pendingEcn', '1');
    else sp.delete('pendingEcn');
    if (page > 1) sp.set('page', String(page));
    else sp.delete('page');
    if (pageSize !== 50) sp.set('pageSize', String(pageSize));
    else sp.delete('pageSize');
    const qs = sp.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    try {
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore history API errors in restricted environments.
    }
  }, [search, statusFilter, modeFilter, pendingEcnOnly, page, pageSize]);

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.listCapa(
          {
            search: search.trim() || undefined,
            status: statusFilter || undefined,
            mode: modeFilter || undefined,
            pendingEcnOnly: pendingEcnOnly || undefined,
            page,
            pageSize,
          },
          signal,
        );
        if (!signal?.aborted) {
          setRows(res.items);
          setTotal(res.total);
        }
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : '纠正预防台账加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [api, search, statusFilter, modeFilter, pendingEcnOnly, page, pageSize],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadList(controller.signal);
    return () => controller.abort();
  }, [loadList]);

  const loadDetail = useCallback(
    async (id: number, externalSignal?: AbortSignal) => {
      cancelInFlightDetail();
      const requestSeq = detailRequestSeqRef.current;
      const controller = new AbortController();
      detailAbortRef.current = controller;

      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort();
        } else {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }

      try {
        const detail = await api.getCapa(id, controller.signal);
        if (
          controller.signal.aborted ||
          externalSignal?.aborted ||
          detailRequestSeqRef.current !== requestSeq ||
          inspectedIdRef.current !== id
        ) {
          return;
        }
        setDetailData(detail);
        setForm(toCapaEditState(detail.item));
        setFormOwnerId(detail.item.id);
        setFormVersion(detail.item.rowVersion);
        setFormDirty(false);
        setVersionConflict(null);
      } catch (err) {
        if (
          !controller.signal.aborted &&
          !externalSignal?.aborted &&
          detailRequestSeqRef.current === requestSeq &&
          inspectedIdRef.current === id
        ) {
          setFeedback({
            variant: 'destructive',
            text: err instanceof Error ? err.message : '加载 8D/CAPA 详情失败',
          });
        }
      } finally {
        if (externalSignal) {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
        if (detailAbortRef.current === controller) {
          detailAbortRef.current = null;
        }
      }
    },
    [api, cancelInFlightDetail],
  );

  useEffect(() => {
    if (!inspectedId) {
      cancelInFlightDetail();
      return;
    }
    const controller = new AbortController();
    void loadDetail(inspectedId, controller.signal);
    return () => {
      controller.abort();
      cancelInFlightDetail();
    };
  }, [inspectedId, loadDetail, cancelInFlightDetail]);

  const activeIndex = useMemo(
    () => (activeId !== null ? rows.findIndex((r) => r.id === activeId) : -1),
    [rows, activeId],
  );

  const openDrawerForRow = useCallback(
    (row: QmsCapaRecord) => {
      cancelInFlightDetail();
      inspectedIdRef.current = row.id;
      setActiveId(row.id);
      setForm(toCapaEditState(row));
      setFormOwnerId(row.id);
      setFormVersion(row.rowVersion);
      setFormDirty(false);
      setVersionConflict(null);
      setDrawerMode('view');
    },
    [cancelInFlightDetail],
  );

  useEffect(() => {
    const code = pendingDetailCodeRef.current;
    if (!code || loading) return;
    const normalized = code.toLowerCase();
    const matchedInRows = rows.find((r) => r.capaCode.toLowerCase() === normalized);
    if (matchedInRows) {
      pendingDetailCodeRef.current = null;
      openDrawerForRow(matchedInRows);
      return;
    }
    pendingDetailCodeRef.current = null;
    const controller = new AbortController();
    void api
      .listCapa({ search: code, limit: 10 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const found = res.items.find((r) => r.capaCode.toLowerCase() === normalized);
        if (found) {
          openDrawerForRow(found);
        }
      })
      .catch(() => {
        // Ignore fallback lookup errors when deep-link code is not found.
      });
    return () => controller.abort();
  }, [api, loading, rows, openDrawerForRow]);

  const openFullDetail = useCallback(
    (row: QmsCapaRecord) => {
      cancelInFlightDetail();
      inspectedIdRef.current = row.id;
      setDrawerMode('closed');
      setActiveId(row.id);
      setFullDetailId(row.id);
      setForm(toCapaEditState(row));
      setFormOwnerId(row.id);
      setFormVersion(row.rowVersion);
      setFormDirty(false);
      setVersionConflict(null);
    },
    [cancelInFlightDetail],
  );

  const updateField = <K extends keyof CapaEditState>(key: K, value: CapaEditState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFormDirty(true);
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.createCapa({
        title: form.title.trim(),
        mode: form.mode,
        currentStage: form.currentStage,
        partCode: form.partCode.trim(),
        lotNo: form.lotNo.trim(),
        occurrenceCause: form.occurrenceCause.trim(),
        escapeCause: form.escapeCause.trim(),
        permanentActions: form.permanentActions.trim(),
        effectivenessNote: form.effectivenessNote.trim(),
        requiresEcn: form.requiresEcn,
        linkedEcnCode: form.linkedEcnCode.trim(),
        linkedEcnStatus: form.requiresEcn ? form.linkedEcnStatus : 'none',
      });
      cancelInFlightDetail();
      inspectedIdRef.current = res.item.id;
      setFeedback({ variant: 'default', text: `已新建 ${res.item.capaCode}` });
      setForm(toCapaEditState(res.item));
      setFormOwnerId(res.item.id);
      setFormVersion(res.item.rowVersion);
      setFormDirty(false);
      setVersionConflict(null);
      setActiveId(res.item.id);
      setDrawerMode('view');
      await loadList();
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '新建 8D/CAPA 失败',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshAfterConflict = async (targetId: number) => {
    setVersionConflict(null);
    setFeedback(null);
    await Promise.all([loadList(), loadDetail(targetId)]);
  };

  const handleSaveEdit = async (target: QmsCapaRecord) => {
    if (formOwnerId !== target.id || inspectedIdRef.current !== target.id) {
      setFeedback({
        variant: 'destructive',
        text: '当前表单所属单据已切换，请重新核对当前 8D/CAPA 后再保存。',
      });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const res = await api.updateCapa({
        id: target.id,
        expectedVersion: formVersion ?? target.rowVersion,
        title: form.title.trim(),
        mode: form.mode,
        currentStage: form.currentStage,
        partCode: form.partCode.trim(),
        lotNo: form.lotNo.trim(),
        occurrenceCause: form.occurrenceCause.trim(),
        escapeCause: form.escapeCause.trim(),
        permanentActions: form.permanentActions.trim(),
        effectivenessNote: form.effectivenessNote.trim(),
        requiresEcn: form.requiresEcn,
        linkedEcnCode: form.linkedEcnCode.trim(),
        linkedEcnStatus: form.requiresEcn ? form.linkedEcnStatus : 'none',
      });
      setFeedback({ variant: 'default', text: `已保存 ${res.item.capaCode} 的整改与根因分析` });
      if (inspectedIdRef.current === target.id) {
        setForm(toCapaEditState(res.item));
        setFormVersion(res.item.rowVersion);
        setFormDirty(false);
        void loadDetail(target.id);
      }
      await loadList();
    } catch (err) {
      if (isVersionConflictError(err)) {
        setVersionConflict({
          message: err instanceof Error ? err.message : '该单据已被其他窗口或同事更新，请刷新后再提交',
          targetId: target.id,
        });
      } else {
        setFeedback({
          variant: 'destructive',
          text: err instanceof Error ? err.message : '保存 8D/CAPA 失败',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleLaunchEcr = async (target: QmsCapaRecord) => {
    if (formDirty || formOwnerId !== target.id || inspectedIdRef.current !== target.id) return;
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const { item } = await api.launchCapaEcr({ capaId: target.id, expectedVersion: formVersion ?? target.rowVersion });
      if (inspectedIdRef.current === target.id) {
        setDetailData(prev => prev?.item.id === target.id ? { ...prev, item } : prev);
        setFormVersion(item.rowVersion);
      }
      await loadList();
    } catch (err) {
      if (inspectedIdRef.current !== target.id) return;
      const message = err instanceof Error ? err.message : '发起 PLM ECR 失败';
      if (isVersionConflictError(err)) setVersionConflict({ message, targetId: target.id });
      else setFeedback({ variant: 'destructive', text: message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseCapa = async (target: QmsCapaRecord) => {
    if (formOwnerId !== target.id || inspectedIdRef.current !== target.id) {
      setFeedback({
        variant: 'destructive',
        text: '当前表单所属单据已切换，请重新核对当前 8D/CAPA 后再执行结案。',
      });
      return;
    }
    if (formDirty) {
      setFeedback({
        variant: 'destructive',
        text: '当前表单存在未保存的编辑内容，请先点击「保存进度」保存修改后，再执行结案校验。',
      });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const res = await api.closeCapa({
        capaId: target.id,
        expectedVersion: formVersion ?? target.rowVersion,
      });
      setFeedback({ variant: 'default', text: `8D/CAPA ${res.item.capaCode} 校验通过并已结案` });
      if (inspectedIdRef.current === target.id) {
        setForm(toCapaEditState(res.item));
        setFormVersion(res.item.rowVersion);
        setFormDirty(false);
        void loadDetail(target.id);
      }
      await loadList();
    } catch (err) {
      if (isVersionConflictError(err)) {
        setVersionConflict({
          message: err instanceof Error ? err.message : '该单据已被其他窗口或同事更新，请刷新后再提交',
          targetId: target.id,
        });
      } else {
        setFeedback({
          variant: 'destructive',
          text: err instanceof Error ? err.message : 'CAPA 结案校验未通过',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTableClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('thead, a, button, input, [data-slot="entity-link"]')) return;
    const tr = target.closest('tbody tr');
    if (!tr) return;
    const marker = tr.querySelector<HTMLElement>('[data-capa-row-id]');
    if (!marker) return;
    const id = Number(marker.getAttribute('data-capa-row-id'));
    const found = rows.find((r) => r.id === id);
    if (found) openDrawerForRow(found);
  };

  const columns = useMemo<WorkbenchColumn<QmsCapaRecord>[]>(
    () => [
      {
        key: 'capaCode',
        header: 'CAPA 单号',
        sortable: true,
        cell: (row) => (
          <div className="qms-code-cell whitespace-nowrap" data-capa-row-id={row.id}>
            <EntityLink
              href={`${QMS_ROUTES.capa}?full=${row.id}`}
              onClick={(event) => {
                event.preventDefault();
                openFullDetail(row);
              }}
            >
              <span className="qms-code-mono whitespace-nowrap qms-nowrap">{row.capaCode}</span>
            </EntityLink>
            <StatusPill tone="info">{QMS_CAPA_MODE_LABELS[row.mode]}</StatusPill>
          </div>
        ),
      },
      {
        key: 'title',
        header: '整改主题',
        cell: (row) => (
          <div>
            <div>{row.title}</div>
            {row.sourceNcrCode && (
              <div className="qms-muted-text whitespace-nowrap qms-nowrap">来源 NCR：{row.sourceNcrCode}</div>
            )}
          </div>
        ),
      },
      {
        key: 'currentStage',
        header: '当前阶段',
        sortable: true,
        cell: (row) => (
          <span className="qms-code-mono whitespace-nowrap qms-nowrap">
            D{row.currentStage} / D8
          </span>
        ),
      },
      {
        key: 'linkedEcnStatus',
        header: 'PLM ECN 门控',
        cell: (row) =>
          row.requiresEcn ? (
            <div className="qms-code-cell whitespace-nowrap">
              <StatusPill tone={ecnStatusTone(row.linkedEcnStatus)}>
                {QMS_ECN_STATUS_LABELS[row.linkedEcnStatus]}
              </StatusPill>
              {row.linkedEcnCode && (
                <span className="qms-code-mono whitespace-nowrap qms-nowrap">{row.linkedEcnCode}</span>
              )}
            </div>
          ) : (
            <span className="qms-muted-text whitespace-nowrap qms-nowrap">无需 ECN</span>
          ),
      },
      {
        key: 'status',
        header: '状态',
        cell: (row) => (
          <StatusPill tone={capaStatusTone(row.status)}>
            {QMS_CAPA_STATUS_LABELS[row.status]}
          </StatusPill>
        ),
      },
    ],
    [openFullDetail],
  );

  const inspectedRecord =
    detailData && detailData.item.id === inspectedId
      ? detailData.item
      : rows.find((r) => r.id === inspectedId) ?? null;

  const renderCapaWorkspace = (record: QmsCapaRecord) => {
    const isClosed = record.status === 'closed';
    const isEcnBlocking =
      form.requiresEcn && (!form.linkedEcnCode.trim() || form.linkedEcnStatus !== 'released') && !isClosed;

    return (
      <div key={record.id} className="qms-full-detail-grid">
        {versionConflict && versionConflict.targetId === record.id && (
          <Alert variant="destructive" data-testid="qms-version-conflict-alert">
            <AlertTitle>单据版本冲突</AlertTitle>
            <AlertDescription className="qms-inline-row">
              <span>{versionConflict.message}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleRefreshAfterConflict(versionConflict.targetId)}
              >
                <RefreshCw size={14} aria-hidden />
                刷新最新数据
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <StageProgressBar currentStage={form.currentStage} status={record.status} />

        {record.linkedEcrNo ? (
          <div>已关联 PLM ECR：<span className="qms-code-mono">{record.linkedEcrNo}</span></div>
        ) : capabilities.canLaunchCapaEcr && !isClosed && (
          <div className="qms-inline-row">
            <Button size="sm" variant="outline" disabled={submitting || formDirty || formOwnerId !== record.id}
              onClick={() => void handleLaunchEcr(record)}>
              一键发起 PLM ECR
            </Button>
            {formDirty && <span>请先保存进度再发起变更</span>}
          </div>
        )}

        {isEcnBlocking && (
          <Alert variant="destructive" data-testid="qms-ecn-gate-banner">
            <AlertTitle className="qms-inline-row">
              <GitBranch size={16} aria-hidden />
              PLM 工程变更（ECN）未发布拦截
            </AlertTitle>
            <AlertDescription>
              该 CAPA 需要工程变更（{form.linkedEcnCode || '未填 ECN 编号'}，当前状态：
              {QMS_ECN_STATUS_LABELS[form.linkedEcnStatus]}）。结案时将实时核验关联 ECN 是否已生效。
            </AlertDescription>
          </Alert>
        )}

        {record.sourceNcrCode && (
          <div className="qms-detail-kv">
            <div className="qms-kv-item">
              <span className="qms-kv-label">来源不合格品</span>
              <span className="qms-kv-value">
                <EntityLink
                  href={`${QMS_ROUTES.ncr}?detail=${record.sourceNcrId}`}
                  onClick={(event) => {
                    if (onNavigate && record.sourceNcrId) {
                      event.preventDefault();
                      onNavigate(`${QMS_ROUTES.ncr}?detail=${record.sourceNcrId}`);
                    }
                  }}
                >
                  <span className="qms-code-mono">{record.sourceNcrCode}</span>
                </EntityLink>
              </span>
            </div>
            <div className="qms-kv-item">
              <span className="qms-kv-label">物料 / 批次</span>
              <span className="qms-kv-value">
                {record.partCode || '未填写'} {record.lotNo ? `· ${record.lotNo}` : ''}
              </span>
            </div>
          </div>
        )}

        <div className="qms-section-box">
          <h3 className="qms-section-title">8D 阶段与双根因分析（5-Why）</h3>
          <div className="qms-form-stack">
            <div className="qms-form-row-2">
              <div className="qms-field">
                <Label htmlFor="qms-capa-stage">当前阶段</Label>
                <Select
                  id="qms-capa-stage"
                  label="当前阶段"
                  disabled={!capabilities.canManageCapa || isClosed}
                  value={String(form.currentStage)}
                  options={STAGE_OPTIONS}
                  onValueChange={(val) => updateField('currentStage', Number(val))}
                />
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-capa-mode">分级模式</Label>
                <Select
                  id="qms-capa-mode"
                  label="分级模式"
                  disabled={!capabilities.canManageCapa || isClosed}
                  value={form.mode}
                  options={MODE_FORM_OPTIONS}
                  onValueChange={(val) => updateField('mode', val as QmsCapaMode)}
                />
              </div>
            </div>

            <div className="qms-field">
              <Label htmlFor="qms-capa-occ">发生原因（5-Why）</Label>
              <Textarea
                id="qms-capa-occ"
                rows={3}
                disabled={!capabilities.canManageCapa || isClosed}
                value={form.occurrenceCause}
                onChange={(e) => updateField('occurrenceCause', e.target.value)}
                placeholder="分析问题为什么会在制造/来料环节发生（5-Why 根因）"
              />
            </div>

            <div className="qms-field">
              <Label htmlFor="qms-capa-esc">流出原因（5-Why）</Label>
              <Textarea
                id="qms-capa-esc"
                rows={3}
                disabled={!capabilities.canManageCapa || isClosed}
                value={form.escapeCause}
                onChange={(e) => updateField('escapeCause', e.target.value)}
                placeholder="分析问题为什么未能被检验/防错机制拦截"
              />
            </div>

            <div className="qms-field">
              <Label htmlFor="qms-capa-actions">永久纠正预防措施摘要</Label>
              <Textarea
                id="qms-capa-actions"
                rows={3}
                disabled={!capabilities.canManageCapa || isClosed}
                value={form.permanentActions}
                onChange={(e) => updateField('permanentActions', e.target.value)}
                placeholder="说明工艺固化、防错改造、作业指导书或检验标准修订"
              />
            </div>

            <div className="qms-field">
              <Label htmlFor="qms-capa-eff">有效性验证结论（D8）</Label>
              <Textarea
                id="qms-capa-eff"
                rows={2}
                disabled={!capabilities.canManageCapa || isClosed}
                value={form.effectivenessNote}
                onChange={(e) => updateField('effectivenessNote', e.target.value)}
                placeholder="记录连续批次跟踪结果与验证签核结论"
              />
            </div>
          </div>
        </div>

        <div className="qms-section-box">
          <h3 className="qms-section-title">PLM 工程变更（ECN）关联门控</h3>
          <div className="qms-form-stack">
            <Label className="qms-inline-row">
              <Switch
                aria-label="是否需要工程变更"
                disabled={!capabilities.canManageCapa || isClosed}
                checked={form.requiresEcn}
                onCheckedChange={(checked) => {
                  setForm((prev) => ({
                    ...prev,
                    requiresEcn: checked,
                    linkedEcnCode: checked ? prev.linkedEcnCode : '',
                    linkedEcnStatus: checked
                      ? (prev.linkedEcnStatus === 'none' ? 'draft' : prev.linkedEcnStatus)
                      : 'none',
                  }));
                  setFormDirty(true);
                }}
              />
              <span>涉及图纸 / BOM / 工艺更改，需关联 PLM ECN 变更发布后方可结案</span>
            </Label>

            {form.requiresEcn && (
              <div className="qms-form-row-2">
                <div className="qms-field">
                  <Label htmlFor="qms-capa-ecn-code">关联 PLM ECN 编号</Label>
                  <Input
                    id="qms-capa-ecn-code"
                    disabled={!capabilities.canManageCapa || isClosed}
                    value={form.linkedEcnCode}
                    onChange={(e) => {
                      const nextCode = e.target.value;
                      setForm((prev) => {
                        const codeChanged = nextCode.trim() !== prev.linkedEcnCode.trim();
                        return {
                          ...prev,
                          linkedEcnCode: nextCode,
                          linkedEcnStatus:
                            codeChanged && prev.linkedEcnStatus !== 'draft'
                              ? 'draft'
                              : prev.linkedEcnStatus,
                        };
                      });
                      setFormDirty(true);
                    }}
                    placeholder="例如 ECN-2026-0042"
                  />
                </div>
                <div className="qms-field">
                  <Label htmlFor="qms-capa-ecn-status">PLM ECN 当前状态</Label>
                  <Select
                    id="qms-capa-ecn-status"
                    label="ECN 状态"
                    disabled={!capabilities.canManageCapa || isClosed}
                    value={form.linkedEcnStatus}
                    options={ECN_STATUS_OPTIONS}
                    onValueChange={(val) => updateField('linkedEcnStatus', val as QmsEcnStatus)}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {capabilities.canManageCapa && !isClosed && (
          <div className="qms-inline-row">
            <Button
              size="sm"
              variant="outline"
              disabled={submitting}
              onClick={() => void handleSaveEdit(record)}
            >
              <Save size={14} aria-hidden />
              保存进度
            </Button>
            <Button
              size="sm"
              disabled={submitting}
              onClick={() => void handleCloseCapa(record)}
            >
              <CheckCircle2 size={14} aria-hidden />
              校验并结案
            </Button>
            {formDirty && (
              <span className="qms-muted-text" data-testid="qms-capa-dirty-hint">
                存在未保存修改，请先保存进度后再结案
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  if (fullDetailId !== null && inspectedRecord) {
    return (
      <CapaFullDetailView
        record={inspectedRecord}
        roleLabel={roleLabel}
        feedback={feedback}
        onBack={() => {
          cancelInFlightDetail();
          inspectedIdRef.current = null;
          setFullDetailId(null);
          setFormOwnerId(null);
          setFormVersion(null);
          setVersionConflict(null);
          setFormDirty(false);
        }}
      >
        {renderCapaWorkspace(inspectedRecord)}
      </CapaFullDetailView>
    );
  }

  const hasActiveFilters = Boolean(search.trim() || statusFilter || modeFilter || pendingEcnOnly);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="纠正预防"
        description={`8D/CAPA 根因剖析、永久措施、有效性验证与 PLM ECN 强闭环门控 · 当前身份：${roleLabel}`}
        primaryAction={
          capabilities.canManageCapa ? (
            <Button
              size="sm"
              onClick={() => {
                cancelInFlightDetail();
                inspectedIdRef.current = null;
                setForm(EMPTY_CAPA_FORM);
                setFormOwnerId(null);
                setFormVersion(null);
                setVersionConflict(null);
                setFormDirty(false);
                setActiveId(null);
                setDrawerMode('create');
              }}
            >
              <Plus size={14} aria-hidden />
              新建 8D/CAPA
            </Button>
          ) : undefined
        }
      />

      {feedback && (
        <Alert variant={feedback.variant}>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      )}

      {error && !rows.length ? (
        <WorkbenchError message={error} retryLabel="重新加载" onRetry={() => void loadList()} />
      ) : (
        <div className="qms-table-shell" onClick={handleTableClick}>
          <WorkbenchDataTable
            label="纠正预防闭环台账"
            rows={rows}
            columns={columns}
            rowKey={(row) => row.id}
            selected={(row) => drawerMode === 'view' && activeId === row.id}
            loading={loading}
            error={error}
            onRetry={() => void loadList()}
            empty="当前筛选条件下暂无 8D/CAPA 记录"
            pagination={
              <WorkbenchPagination
                label="纠正预防台账分页"
                previous="上一页"
                next="下一页"
                offset={(page - 1) * pageSize}
                nextOffset={page * pageSize < total ? page * pageSize : null}
                pageSize={pageSize}
                total={total}
                totalPages={totalPages}
                onChange={(nextOffset) => setPage(Math.floor(nextOffset / pageSize) + 1)}
              />
            }
            toolbar={
              <WorkbenchDataTableToolbar
                search={{
                  'aria-label': '搜索 CAPA 单号、物料编码、ECN 编号或标题',
                  placeholder: '搜索单号、物料编码、ECN 编号或标题…',
                  value: search,
                  onChange: (e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  },
                }}
                filters={
                  <>
                    <Select
                      label="状态筛选"
                      value={statusFilter}
                      options={STATUS_FILTER_OPTIONS}
                      onValueChange={(val) => {
                        setStatusFilter(val);
                        setPage(1);
                      }}
                    />
                    <Select
                      label="分级模式"
                      value={modeFilter}
                      options={MODE_FILTER_OPTIONS}
                      onValueChange={(val) => {
                        setModeFilter(val);
                        setPage(1);
                      }}
                    />
                    <Label className="qms-inline-row">
                      <Switch
                        aria-label="仅看待 ECN 解锁"
                        checked={pendingEcnOnly}
                        onCheckedChange={(checked) => {
                          setPendingEcnOnly(checked);
                          setPage(1);
                        }}
                      />
                      <span>仅看待 ECN 解锁</span>
                    </Label>
                  </>
                }
                hasActiveFilters={hasActiveFilters}
                onReset={() => {
                  setSearch('');
                  setStatusFilter('');
                  setModeFilter('');
                  setPendingEcnOnly(false);
                  setPage(1);
                }}
                summary={`共 ${total} 条纠正预防记录`}
              />
            }
          />
        </div>
      )}

      <DetailDrawer
        open={drawerMode !== 'closed'}
        onOpenChange={(open) => {
          if (!open) {
            cancelInFlightDetail();
            inspectedIdRef.current = null;
            setDrawerMode('closed');
            setFormOwnerId(null);
            setFormVersion(null);
            setVersionConflict(null);
            setFormDirty(false);
          }
        }}
        title={
          drawerMode === 'create'
            ? '新建纠正预防 (8D/CAPA)'
            : inspectedRecord?.title ?? '8D/CAPA 详情'
        }
        code={drawerMode === 'view' ? inspectedRecord?.capaCode : undefined}
        status={
          drawerMode === 'view' && inspectedRecord ? (
            <StatusPill tone={capaStatusTone(inspectedRecord.status)}>
              {QMS_CAPA_STATUS_LABELS[inspectedRecord.status]}
            </StatusPill>
          ) : undefined
        }
        fullDetailLabel="完整详情"
        onOpenFullDetail={
          drawerMode === 'view' && inspectedRecord
            ? () => openFullDetail(inspectedRecord)
            : undefined
        }
        onPrev={
          drawerMode === 'view' && activeIndex > 0
            ? () => openDrawerForRow(rows[activeIndex - 1]!)
            : undefined
        }
        onNext={
          drawerMode === 'view' && activeIndex >= 0 && activeIndex < rows.length - 1
            ? () => openDrawerForRow(rows[activeIndex + 1]!)
            : undefined
        }
        dirty={formDirty}
        size="lg"
      >
        {drawerMode === 'create' ? (
          <form className="qms-form-stack" onSubmit={(e) => void handleCreate(e)}>
            <div className="qms-field">
              <Label htmlFor="qms-new-capa-title">整改主题</Label>
              <Input
                id="qms-new-capa-title"
                required
                value={form.title}
                onChange={(e) => updateField('title', e.target.value)}
                placeholder="填写 8D / CAPA 整改主题"
              />
            </div>

            <div className="qms-form-row-2">
              <div className="qms-field">
                <Label htmlFor="qms-new-capa-mode">分级模式</Label>
                <Select
                  id="qms-new-capa-mode"
                  label="分级模式"
                  value={form.mode}
                  options={MODE_FORM_OPTIONS}
                  onValueChange={(val) => updateField('mode', val as QmsCapaMode)}
                />
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-new-capa-part">物料编码</Label>
                <Input
                  id="qms-new-capa-part"
                  value={form.partCode}
                  onChange={(e) => updateField('partCode', e.target.value)}
                  placeholder="例如 MAT-EX-001"
                />
              </div>
            </div>

            <Label className="qms-inline-row">
              <Switch
                aria-label="需要关联 PLM ECN"
                checked={form.requiresEcn}
                onCheckedChange={(checked) => {
                  updateField('requiresEcn', checked);
                  updateField('linkedEcnStatus', checked ? 'draft' : 'none');
                }}
              />
              <span>需要关联 PLM 工程变更（ECN 发布前禁止结案）</span>
            </Label>

            {form.requiresEcn && (
              <div className="qms-field">
                <Label htmlFor="qms-new-capa-ecn">关联 ECN 编号</Label>
                <Input
                  id="qms-new-capa-ecn"
                  value={form.linkedEcnCode}
                  onChange={(e) => updateField('linkedEcnCode', e.target.value)}
                  placeholder="例如 ECN-2026-0042"
                />
              </div>
            )}

            <div className="qms-inline-row">
              <Button type="submit" disabled={submitting}>
                提交创建
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  cancelInFlightDetail();
                  inspectedIdRef.current = null;
                  setDrawerMode('closed');
                  setFormOwnerId(null);
                  setFormVersion(null);
                  setVersionConflict(null);
                  setFormDirty(false);
                }}
              >
                取消
              </Button>
            </div>
          </form>
        ) : inspectedRecord ? (
          renderCapaWorkspace(inspectedRecord)
        ) : (
          <WorkbenchLoading message="正在加载 8D/CAPA 详情…" />
        )}
      </DetailDrawer>
    </WorkbenchPage>
  );
}

export default CapaPage;

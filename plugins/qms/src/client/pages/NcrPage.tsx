import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Edit3,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  BatchActionBar,
  Button,
  Checkbox,
  ConfirmDangerDialog,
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
  WorkbenchEmpty,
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
  QMS_MRB_DECISION_LABELS,
  QMS_MRB_DECISIONS,
  QMS_NCR_SOURCE_LABELS,
  QMS_NCR_SOURCE_STAGES,
  QMS_NCR_STATUS_LABELS,
  QMS_NCR_STATUSES,
  type QmsPartPlmContext,
  type QmsCapaRecord,
  type QmsMrbDecision,
  type QmsMrbReviewRecord,
  type QmsNcrRecord,
  type QmsNcrSourceStage,
  type QmsNcrStatus,
} from '../../shared/types';
import {
  lookupPartPlmContext,
  createQmsNcr,
  escalateQmsNcrToCapa,
  fetchQmsNcrDetail,
  fetchQmsNcrList,
  submitQmsMrbReview,
  updateQmsNcr,
  voidQmsNcr,
  type CreateNcrPayload,
  type QmsNcrListParams,
  type SubmitMrbReviewPayload,
  type UpdateNcrPayload,
} from '../api';
import type { QmsPageProps } from './DashboardPage';

export interface NcrPageApi {
  readonly lookupPartPlmContext: typeof lookupPartPlmContext;
  readonly listNcr: (params?: QmsNcrListParams, signal?: AbortSignal) => Promise<{ items: QmsNcrRecord[]; total: number; page?: number; pageSize?: number }>;
  readonly getNcr: (id: number, signal?: AbortSignal) => Promise<{ item: QmsNcrRecord; reviews: QmsMrbReviewRecord[]; linkedCapa: QmsCapaRecord | null }>;
  readonly createNcr: (payload: CreateNcrPayload) => Promise<{ item: QmsNcrRecord }>;
  readonly updateNcr: (payload: UpdateNcrPayload) => Promise<{ item: QmsNcrRecord }>;
  readonly submitMrbReview: (payload: SubmitMrbReviewPayload) => Promise<{ review: QmsMrbReviewRecord; ncr: QmsNcrRecord }>;
  readonly voidNcr: (payload: { ncrId: number; reason: string; expectedVersion?: number }) => Promise<{ item: QmsNcrRecord }>;
  readonly escalateNcrToCapa: (payload: { ncrId: number; requiresEcn?: boolean }) => Promise<{ ncr: QmsNcrRecord; capa: QmsCapaRecord }>;
}

const DEFAULT_NCR_API: NcrPageApi = {
  lookupPartPlmContext,
  listNcr: fetchQmsNcrList,
  getNcr: fetchQmsNcrDetail,
  createNcr: createQmsNcr,
  updateNcr: updateQmsNcr,
  submitMrbReview: submitQmsMrbReview,
  voidNcr: voidQmsNcr,
  escalateNcrToCapa: escalateQmsNcrToCapa,
};

export interface NcrPageProps extends QmsPageProps {
  readonly api?: Partial<NcrPageApi>;
  readonly onNavigate?: (path: string) => void;
}

function ncrStatusTone(status: QmsNcrStatus): 'ok' | 'warn' | 'danger' | 'info' | 'neutral' | 'quiet' {
  switch (status) {
    case 'closed':
      return 'ok';
    case 'voided':
      return 'quiet';
    case 'mrb_review':
      return 'warn';
    case 'rework_verify':
      return 'info';
    case 'containment':
      return 'danger';
    default:
      return 'neutral';
  }
}

function PartPlmLookup({ partCode, lookup, onSync }: {
  partCode: string;
  lookup: typeof lookupPartPlmContext;
  onSync?: (result: QmsPartPlmContext) => void;
}) {
  const [result, setResult] = useState<QmsPartPlmContext>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController>();
  useEffect(() => () => pending.current?.abort(), []);

  const sync = async () => {
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    setResult(undefined);
    try {
      const data = await lookup(partCode.trim(), controller.signal);
      if (!controller.signal.aborted) {
        setResult(data);
        onSync?.(data);
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '查询 PLM 失败');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };
  return (
    <div className="qms-field">
      <Button type="button" size="sm" variant="outline" onClick={() => void sync()} disabled={loading || !partCode.trim()}>
        {loading ? '正在同步…' : '同步 PLM 防爆画像与 BOM 反查'}
      </Button>
      {error && <span role="alert">{error}</span>}
      {result && (
        <div role="status">
          <StatusPill tone={result.exProof ? 'danger' : 'neutral'}>
            {result.exProof ? '命中防爆锁' : '未命中防爆锁'}
          </StatusPill>
          <div>判定依据：{result.evidence.join('、') || '暂无'}</div>
          <div>受影响整机：{result.bomUnavailable ? 'BOM 反查暂不可用' : result.affectedProducts.join('、') || '暂无'}</div>
        </div>
      )}
    </div>
  );
}

interface NcrFormState {
  syncedExPart?: string;
  title: string;
  sourceStage: QmsNcrSourceStage;
  partCode: string;
  partName: string;
  whereUsedSummary: string;
  lotNo: string;
  defectQty: string;
  isExplosionProof: boolean;
  quarantineLocation: string;
  description: string;
}

const EMPTY_NCR_FORM: NcrFormState = {
  title: '',
  sourceStage: 'iqc',
  partCode: '',
  partName: '',
  whereUsedSummary: '',
  lotNo: '',
  defectQty: '1',
  isExplosionProof: false,
  quarantineLocation: '',
  description: '',
};

function toFormState(row: QmsNcrRecord): NcrFormState {
  return {
    title: row.title,
    sourceStage: row.sourceStage,
    partCode: row.partCode,
    partName: row.partName,
    whereUsedSummary: row.whereUsedSummary,
    lotNo: row.lotNo,
    defectQty: String(row.defectQty),
    isExplosionProof: row.isExplosionProof,
    quarantineLocation: row.quarantineLocation,
    description: row.description,
  };
}

const STATUS_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部状态' },
  ...QMS_NCR_STATUSES.map((s) => ({ value: s, label: QMS_NCR_STATUS_LABELS[s] })),
];

const STAGE_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部来源环节' },
  ...QMS_NCR_SOURCE_STAGES.map((s) => ({ value: s, label: QMS_NCR_SOURCE_LABELS[s] })),
];

const STAGE_FORM_OPTIONS: readonly ChoiceOption<QmsNcrSourceStage>[] = QMS_NCR_SOURCE_STAGES.map((s) => ({
  value: s,
  label: QMS_NCR_SOURCE_LABELS[s],
}));

interface MrbFormState {
  ncrId: number | null;
  decision: QmsMrbDecision;
  summary: string;
  exDualSigned: boolean;
  dualSignReason: string;
  dirty: boolean;
}

function createEmptyMrbForm(ncrId: number | null): MrbFormState {
  return {
    ncrId,
    decision: 'rework',
    summary: '',
    exDualSigned: false,
    dualSignReason: '',
    dirty: false,
  };
}

const MRB_DECISION_OPTIONS: readonly ChoiceOption<QmsMrbDecision>[] = QMS_MRB_DECISIONS.map((d) => ({
  value: d,
  label: QMS_MRB_DECISION_LABELS[d],
}));

function NcrFullDetailView({
  record,
  roleLabel,
  feedback,
  onBack,
  voidTarget,
  voidReason,
  voidReasonError,
  submitting,
  onVoidDialogOpenChange,
  onChangeVoidReason,
  onConfirmVoid,
  editDrawer,
  children,
}: {
  record: QmsNcrRecord;
  roleLabel: string;
  feedback: { variant: 'default' | 'destructive'; text: string } | null;
  onBack: () => void;
  voidTarget: QmsNcrRecord | null;
  voidReason: string;
  voidReasonError: string | null;
  submitting: boolean;
  onVoidDialogOpenChange: (open: boolean) => void;
  onChangeVoidReason: (value: string) => void;
  onConfirmVoid: () => Promise<void>;
  editDrawer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <WorkbenchPage as="main" data-testid="qms-ncr-full-detail">
      <WorkbenchPageHeader
        title={`${record.ncrCode} · ${record.title}`}
        description={`不合格品全屏详情 · 当前身份：${roleLabel}`}
        badge={
          <StatusPill tone={ncrStatusTone(record.status)}>
            {QMS_NCR_STATUS_LABELS[record.status]}
          </StatusPill>
        }
        primaryAction={
          <Button variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden />
            返回不合格品台账
          </Button>
        }
      />
      {feedback && (
        <Alert variant={feedback.variant}>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      )}
      {children}
      {editDrawer}
      <ConfirmDangerDialog
        open={Boolean(voidTarget)}
        onOpenChange={onVoidDialogOpenChange}
        title="确认作废不合格品单"
        description={
          <div className="qms-void-reason-box">
            <span>作废后该单据不可恢复，所有变更将写入不可变审计日志。</span>
            <Label htmlFor="qms-void-reason-full">作废原因（必填，至少 2 个字）</Label>
            <Textarea
              id="qms-void-reason-full"
              rows={2}
              value={voidReason}
              onChange={(e) => onChangeVoidReason(e.target.value)}
              placeholder="请明确说明作废依据（不少于 2 个字）"
            />
            {voidReasonError && (
              <span role="alert" className="qms-void-reason-error" data-testid="qms-void-reason-error">
                {voidReasonError}
              </span>
            )}
          </div>
        }
        impactSummary={
          voidTarget
            ? `作废 ${voidTarget.ncrCode} 将释放 ${voidTarget.defectQty} 件受控不良品记录，并写入不可变审计日志。`
            : ''
        }
        confirmLabel="确认作废"
        loading={submitting}
        onConfirm={onConfirmVoid}
      />
    </WorkbenchPage>
  );
}

function isVersionConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: number; code?: string };
  return candidate.status === 409 && candidate.code === 'VERSION_CONFLICT';
}

function parseNcrInitialUrlParams(): {
  search: string;
  status: string;
  sourceStage: string;
  explosionProof: boolean;
  page: number;
  pageSize: number;
  detailId: number | null;
  detailCode: string | null;
} {
  if (typeof window === 'undefined') {
    return {
      search: '',
      status: '',
      sourceStage: '',
      explosionProof: false,
      page: 1,
      pageSize: 50,
      detailId: null,
      detailCode: null,
    };
  }
  const sp = new URLSearchParams(window.location.search);
  const search = (sp.get('search') ?? '').trim();
  const rawStatus = (sp.get('status') ?? '').trim();
  const status = (QMS_NCR_STATUSES as readonly string[]).includes(rawStatus) ? rawStatus : '';
  const rawStage = (sp.get('sourceStage') ?? '').trim();
  const sourceStage = (QMS_NCR_SOURCE_STAGES as readonly string[]).includes(rawStage) ? rawStage : '';
  const exRaw = sp.get('explosionProof');
  const explosionProof = exRaw === 'true' || exRaw === '1';
  const rawPage = Number(sp.get('page') ?? 1);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1;
  const rawPageSize = Number(sp.get('pageSize') ?? 50);
  const pageSize = Number.isFinite(rawPageSize) && rawPageSize >= 1 ? Math.min(100, Math.trunc(rawPageSize)) : 50;
  const detailRaw = (sp.get('detail') ?? '').trim();
  if (!detailRaw) {
    return { search, status, sourceStage, explosionProof, page, pageSize, detailId: null, detailCode: null };
  }
  if (/^\d+$/.test(detailRaw)) {
    const num = Number(detailRaw);
    if (Number.isSafeInteger(num) && num > 0) {
      return { search, status, sourceStage, explosionProof, page, pageSize, detailId: num, detailCode: null };
    }
  }
  return { search, status, sourceStage, explosionProof, page, pageSize, detailId: null, detailCode: detailRaw };
}

export function NcrPage({
  roleLabel = DEFAULT_QMS_ROLE_LABEL,
  capabilities = EMPTY_QMS_CAPABILITIES,
  api: apiOverride,
  onNavigate,
}: NcrPageProps) {
  const api = useMemo<NcrPageApi>(() => ({ ...DEFAULT_NCR_API, ...apiOverride }), [apiOverride]);
  const initialUrlParams = useMemo(() => parseNcrInitialUrlParams(), []);

  const [rows, setRows] = useState<QmsNcrRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ variant: 'default' | 'destructive'; text: string } | null>(null);
  const [versionConflict, setVersionConflict] = useState<{ message: string; targetId: number } | null>(null);

  const [search, setSearch] = useState(initialUrlParams.search);
  const [statusFilter, setStatusFilter] = useState(initialUrlParams.status);
  const [stageFilter, setStageFilter] = useState(initialUrlParams.sourceStage);
  const [explosionOnly, setExplosionOnly] = useState(initialUrlParams.explosionProof);
  const [page, setPage] = useState(initialUrlParams.page);
  const [pageSize] = useState(initialUrlParams.pageSize);
  const isFirstUrlSyncRef = useRef(true);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  // Right-side DetailDrawer (view | create | edit) vs full-screen detail view
  const [drawerMode, setDrawerMode] = useState<'closed' | 'view' | 'create' | 'edit'>(
    initialUrlParams.detailId !== null ? 'view' : 'closed',
  );
  const [activeId, setActiveId] = useState<number | null>(initialUrlParams.detailId);
  const [editingNcrId, setEditingNcrId] = useState<number | null>(null);
  const [editingExpectedVersion, setEditingExpectedVersion] = useState<number | null>(null);
  const [fullDetailId, setFullDetailId] = useState<number | null>(null);
  const pendingDetailCodeRef = useRef<string | null>(initialUrlParams.detailCode);

  const [detailData, setDetailData] = useState<{
    item: QmsNcrRecord;
    reviews: QmsMrbReviewRecord[];
    linkedCapa: QmsCapaRecord | null;
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailRequestSeqRef = useRef(0);
  const inspectedIdRef = useRef<number | null>(null);
  const drawerModeRef = useRef(drawerMode);
  drawerModeRef.current = drawerMode;
  const editingNcrIdRef = useRef<number | null>(editingNcrId);
  editingNcrIdRef.current = editingNcrId;
  const editRefreshSeqRef = useRef(0);
  const editRefreshAbortRef = useRef<AbortController | null>(null);

  const cancelInFlightEditRefresh = useCallback(() => {
    editRefreshSeqRef.current += 1;
    editRefreshAbortRef.current?.abort();
    editRefreshAbortRef.current = null;
  }, []);

  useEffect(() => () => cancelInFlightEditRefresh(), [cancelInFlightEditRefresh]);

  const [form, setForm] = useState<NcrFormState>(EMPTY_NCR_FORM);
  const [formDirty, setFormDirty] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // MRB review form state (strictly bound to active NCR id)
  const [mrbForm, setMrbForm] = useState<MrbFormState>(() => createEmptyMrbForm(null));

  // Quantified void confirm dialog
  const [voidTarget, setVoidTarget] = useState<QmsNcrRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidReasonError, setVoidReasonError] = useState<string | null>(null);
  const keepVoidDialogOpenRef = useRef(false);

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
    if (stageFilter) sp.set('sourceStage', stageFilter);
    else sp.delete('sourceStage');
    if (explosionOnly) sp.set('explosionProof', '1');
    else sp.delete('explosionProof');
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
  }, [search, statusFilter, stageFilter, explosionOnly, page, pageSize]);

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.listNcr(
          {
            search: search.trim() || undefined,
            status: statusFilter || undefined,
            sourceStage: stageFilter || undefined,
            explosionProofOnly: explosionOnly || undefined,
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
          setError(err instanceof Error ? err.message : '不合格品台账加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [api, search, statusFilter, stageFilter, explosionOnly, page, pageSize],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadList(controller.signal);
    return () => controller.abort();
  }, [loadList]);

  const loadDetail = useCallback(
    async (id: number, signal?: AbortSignal) => {
      const reqSeq = ++detailRequestSeqRef.current;
      setDetailLoading(true);
      setDetailError(null);
      setDetailData((prev) => (prev && prev.item.id === id ? prev : null));
      try {
        const detail = await api.getNcr(id, signal);
        if (!signal?.aborted && reqSeq === detailRequestSeqRef.current && inspectedIdRef.current === id) {
          setDetailData(detail.item.id === id ? detail : null);
          setDetailError(null);
        }
      } catch (err) {
        if (!signal?.aborted && reqSeq === detailRequestSeqRef.current && inspectedIdRef.current === id) {
          const message = err instanceof Error ? err.message : '加载不合格品详情失败';
          setDetailData(null);
          setDetailError(message);
          setFeedback({
            variant: 'destructive',
            text: message,
          });
        }
      } finally {
        if (!signal?.aborted && reqSeq === detailRequestSeqRef.current) {
          setDetailLoading(false);
        }
      }
    },
    [api],
  );

  const inspectedId = fullDetailId ?? (drawerMode === 'view' ? activeId : null);
  inspectedIdRef.current = inspectedId;

  const resetMrbForm = useCallback((ncrId: number | null) => {
    setMrbForm(createEmptyMrbForm(ncrId));
  }, []);

  useEffect(() => {
    setMrbForm((prev) => (prev.ncrId === inspectedId ? prev : createEmptyMrbForm(inspectedId)));
  }, [inspectedId]);

  useEffect(() => {
    detailRequestSeqRef.current += 1;
    setDetailData(null);
    setDetailError(null);
    if (!inspectedId) {
      setDetailLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadDetail(inspectedId, controller.signal);
    return () => {
      detailRequestSeqRef.current += 1;
      controller.abort();
    };
  }, [inspectedId, loadDetail]);

  const activeIndex = useMemo(
    () => (activeId !== null ? rows.findIndex((r) => r.id === activeId) : -1),
    [rows, activeId],
  );

  const openDrawerForRow = useCallback((row: QmsNcrRecord) => {
    cancelInFlightEditRefresh();
    drawerModeRef.current = 'view';
    editingNcrIdRef.current = null;
    if (row.id !== activeId || drawerMode !== 'view') {
      setDetailData(null);
      setDetailError(null);
    }
    setActiveId(row.id);
    setEditingNcrId(null);
    setEditingExpectedVersion(null);
    setVersionConflict(null);
    setDrawerMode('view');
    setFormDirty(false);
    resetMrbForm(row.id);
  }, [activeId, cancelInFlightEditRefresh, drawerMode, resetMrbForm]);

  useEffect(() => {
    const code = pendingDetailCodeRef.current;
    if (!code || loading) return;
    const normalized = code.toLowerCase();
    const matchedInRows = rows.find((r) => r.ncrCode.toLowerCase() === normalized);
    if (matchedInRows) {
      pendingDetailCodeRef.current = null;
      openDrawerForRow(matchedInRows);
      return;
    }
    pendingDetailCodeRef.current = null;
    const controller = new AbortController();
    void api
      .listNcr({ search: code, limit: 10 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const found = res.items.find((r) => r.ncrCode.toLowerCase() === normalized);
        if (found) {
          openDrawerForRow(found);
        }
      })
      .catch(() => {
        // Ignore fallback lookup errors when deep-link code is not found.
      });
    return () => controller.abort();
  }, [api, loading, rows, openDrawerForRow]);

  const openFullDetail = useCallback((id: number) => {
    cancelInFlightEditRefresh();
    drawerModeRef.current = 'closed';
    editingNcrIdRef.current = null;
    if (id !== inspectedId) {
      setDetailData(null);
      setDetailError(null);
    }
    setDrawerMode('closed');
    setEditingNcrId(null);
    setEditingExpectedVersion(null);
    setVersionConflict(null);
    setFullDetailId(id);
    setActiveId(id);
    resetMrbForm(id);
  }, [cancelInFlightEditRefresh, inspectedId, resetMrbForm]);

  const openCreateDrawer = () => {
    cancelInFlightEditRefresh();
    drawerModeRef.current = 'create';
    editingNcrIdRef.current = null;
    setForm(EMPTY_NCR_FORM);
    setFormDirty(false);
    setActiveId(null);
    setEditingNcrId(null);
    setEditingExpectedVersion(null);
    setVersionConflict(null);
    setDetailData(null);
    setDetailError(null);
    setDrawerMode('create');
    resetMrbForm(null);
  };

  const openEditDrawer = (row: QmsNcrRecord) => {
    cancelInFlightEditRefresh();
    drawerModeRef.current = 'edit';
    editingNcrIdRef.current = row.id;
    setForm(toFormState(row));
    setFormDirty(false);
    setActiveId(row.id);
    setEditingNcrId(row.id);
    setEditingExpectedVersion(row.rowVersion);
    setVersionConflict(null);
    setDrawerMode('edit');
    resetMrbForm(null);
  };

  const updateMrbField = <K extends keyof Omit<MrbFormState, 'ncrId' | 'dirty'>>(
    ncrId: number,
    key: K,
    value: MrbFormState[K],
  ) => {
    setMrbForm((prev) => {
      const base = prev.ncrId === ncrId ? prev : createEmptyMrbForm(ncrId);
      if (key === 'decision' && value !== 'concession') {
        return {
          ...base,
          ncrId,
          decision: value as QmsMrbDecision,
          exDualSigned: false,
          dualSignReason: '',
          dirty: true,
        };
      }
      return { ...base, ncrId, [key]: value, dirty: true };
    });
  };

  const editingRecord = useMemo(
    () =>
      editingNcrId !== null
        ? rows.find((r) => r.id === editingNcrId) ??
          (detailData?.item.id === editingNcrId ? detailData.item : null)
        : null,
    [rows, editingNcrId, detailData],
  );
  const plmLocked = Boolean(form.syncedExPart && form.syncedExPart === form.partCode.trim()) ||
    (drawerMode === 'edit' && Boolean(editingRecord?.plmExLocked));
  const isExFlagLocked = plmLocked ||
    drawerMode === 'edit' && Boolean(editingRecord?.isExplosionProof) && !capabilities.canApproveExConcession;

  const updateFormField = <K extends keyof NcrFormState>(key: K, value: NcrFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFormDirty(true);
  };

  const handleRefreshAfterConflict = async (targetId: number) => {
    setVersionConflict(null);
    setFeedback(null);
    if (drawerModeRef.current === 'edit' && editingNcrIdRef.current === targetId) {
      cancelInFlightEditRefresh();
      const reqSeq = editRefreshSeqRef.current;
      const controller = new AbortController();
      editRefreshAbortRef.current = controller;
      try {
        const [latest] = await Promise.all([api.getNcr(targetId, controller.signal), loadList()]);
        if (
          controller.signal.aborted ||
          editRefreshSeqRef.current !== reqSeq ||
          drawerModeRef.current !== 'edit' ||
          editingNcrIdRef.current !== targetId ||
          latest.item.id !== targetId
        ) {
          return;
        }
        setDetailData(latest);
        setForm(toFormState(latest.item));
        setEditingExpectedVersion(latest.item.rowVersion);
        setFormDirty(false);
      } catch (err) {
        if (
          controller.signal.aborted ||
          editRefreshSeqRef.current !== reqSeq ||
          drawerModeRef.current !== 'edit' ||
          editingNcrIdRef.current !== targetId
        ) {
          return;
        }
        setFeedback({
          variant: 'destructive',
          text: err instanceof Error ? err.message : '刷新最新数据失败，请稍后重试',
        });
      } finally {
        if (editRefreshAbortRef.current === controller) {
          editRefreshAbortRef.current = null;
        }
      }
      return;
    }
    try {
      await Promise.all([loadList(), loadDetail(targetId)]);
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '刷新最新数据失败，请稍后重试',
      });
    }
  };

  const handleSaveForm = async (event: React.FormEvent) => {
    event.preventDefault();
    cancelInFlightEditRefresh();
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const payload: CreateNcrPayload = {
        title: form.title.trim(),
        sourceStage: form.sourceStage,
        partCode: form.partCode.trim(),
        partName: form.partName.trim(),
        whereUsedSummary: form.whereUsedSummary.trim(),
        lotNo: form.lotNo.trim(),
        defectQty: Math.max(1, Number(form.defectQty) || 1),
        isExplosionProof: isExFlagLocked ? true : form.isExplosionProof,
        quarantineLocation: form.quarantineLocation.trim(),
        description: form.description.trim(),
      };
      if (drawerMode === 'edit' || editingNcrId !== null) {
        if (editingNcrId === null) {
          setFeedback({
            variant: 'destructive',
            text: '未绑定待编辑的不合格品单，已阻止误建新单，请重新选择单据后编辑。',
          });
          return;
        }
        const targetId = editingNcrId;
        const expectedVersion = editingExpectedVersion ?? editingRecord?.rowVersion;
        const res = await api.updateNcr({ id: targetId, expectedVersion, ...payload });
        setFeedback({ variant: 'default', text: `已更新不合格品单 ${res.item.ncrCode}` });
        setFormDirty(false);
        setEditingNcrId(null);
        setEditingExpectedVersion(null);
        setActiveId(targetId);
        if (fullDetailId !== null) {
          drawerModeRef.current = 'closed';
          setDrawerMode('closed');
          await Promise.all([loadList(), loadDetail(targetId)]);
        } else {
          drawerModeRef.current = 'view';
          setDrawerMode('view');
          await loadList();
        }
      } else {
        const res = await api.createNcr(payload);
        setFeedback({ variant: 'default', text: `已登记不合格品单 ${res.item.ncrCode}` });
        setFormDirty(false);
        setEditingNcrId(null);
        setEditingExpectedVersion(null);
        setActiveId(res.item.id);
        setDrawerMode('view');
        await loadList();
      }
    } catch (err) {
      if (isVersionConflictError(err) && editingNcrId !== null) {
        setVersionConflict({
          message: err instanceof Error ? err.message : '该单据已被其他窗口或同事更新，请刷新后再提交',
          targetId: editingNcrId,
        });
      } else {
        setFeedback({
          variant: 'destructive',
          text: err instanceof Error ? err.message : '保存不合格品单失败',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitMrb = async (target: QmsNcrRecord) => {
    if (inspectedId !== target.id || mrbForm.ncrId !== target.id) {
      resetMrbForm(inspectedId);
      setFeedback({
        variant: 'destructive',
        text: '当前选中的不合格品单已切换，MRB 评审表单已重置，请核对单号后重新填写提交。',
      });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    const isExConcession = target.isExplosionProof && mrbForm.decision === 'concession';
    try {
      const res = await api.submitMrbReview({
        ncrId: target.id,
        expectedVersion: target.rowVersion,
        decision: mrbForm.decision,
        exDualSigned: isExConcession ? mrbForm.exDualSigned : false,
        dualSignReason: isExConcession ? mrbForm.dualSignReason.trim() : '',
        summary: mrbForm.summary.trim(),
      });
      setFeedback({
        variant: 'default',
        text: `已提交 ${res.ncr.ncrCode} 的 MRB 评审结论（${QMS_MRB_DECISION_LABELS[res.review.decision]}）`,
      });
      resetMrbForm(target.id);
      await Promise.all([loadList(), loadDetail(target.id)]);
    } catch (err) {
      if (isVersionConflictError(err)) {
        setVersionConflict({
          message: err instanceof Error ? err.message : '该单据已被其他窗口或同事更新，请刷新后再提交',
          targetId: target.id,
        });
      } else {
        setFeedback({
          variant: 'destructive',
          text: err instanceof Error ? err.message : '提交 MRB 评审失败',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEscalate = async (target: QmsNcrRecord) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.escalateNcrToCapa({ ncrId: target.id });
      setFeedback({
        variant: 'default',
        text: `已由 ${res.ncr.ncrCode} 一键升级创建 ${res.capa.capaCode}`,
      });
      await Promise.all([loadList(), loadDetail(target.id)]);
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '升级 8D/CAPA 失败',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoidReasonChange = useCallback((value: string) => {
    setVoidReason(value);
    if (value.trim().length >= 2) {
      setVoidReasonError(null);
    }
  }, []);

  const handleVoidDialogOpenChange = useCallback((open: boolean) => {
    if (!open) {
      if (keepVoidDialogOpenRef.current) {
        keepVoidDialogOpenRef.current = false;
        return;
      }
      setVoidTarget(null);
      setVoidReason('');
      setVoidReasonError(null);
    }
  }, []);

  const handleConfirmVoid = async () => {
    if (!voidTarget) return;
    const trimmedReason = voidReason.trim();
    if (trimmedReason.length < 2) {
      keepVoidDialogOpenRef.current = true;
      setVoidReasonError('请填写不少于 2 个字的作废原因');
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    setVoidReasonError(null);
    try {
      const res = await api.voidNcr({
        ncrId: voidTarget.id,
        reason: trimmedReason,
        expectedVersion: voidTarget.rowVersion,
      });
      setFeedback({ variant: 'default', text: `已作废不合格品单 ${res.item.ncrCode} 并留痕审计` });
      const targetId = voidTarget.id;
      setVoidTarget(null);
      setVoidReason('');
      setVoidReasonError(null);
      await Promise.all([loadList(), loadDetail(targetId)]);
    } catch (err) {
      if (isVersionConflictError(err)) {
        const targetId = voidTarget.id;
        setVoidTarget(null);
        setVersionConflict({
          message: err instanceof Error ? err.message : '该单据已被其他窗口或同事更新，请刷新后再提交',
          targetId,
        });
      } else {
        setFeedback({
          variant: 'destructive',
          text: err instanceof Error ? err.message : '作废操作失败',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const toggleSelectRow = (id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleTableClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        'thead, a, button, input, [role="checkbox"], [data-slot="checkbox-trigger"], [data-slot="entity-link"]',
      )
    ) {
      return;
    }
    const tr = target.closest('tbody tr');
    if (!tr) return;
    const marker = tr.querySelector<HTMLElement>('[data-ncr-row-id]');
    if (!marker) return;
    const id = Number(marker.getAttribute('data-ncr-row-id'));
    const found = rows.find((r) => r.id === id);
    if (found) openDrawerForRow(found);
  };

  const columns = useMemo<WorkbenchColumn<QmsNcrRecord>[]>(
    () => [
      {
        key: 'select',
        header: '选择',
        sortable: false,
        cell: (row) => (
          <Checkbox
            aria-label={`选择 ${row.ncrCode}`}
            checked={selectedIds.has(row.id)}
            onCheckedChange={(checked) => toggleSelectRow(row.id, checked === true)}
          />
        ),
      },
      {
        key: 'ncrCode',
        header: '不合格品单号',
        sortable: true,
        cell: (row) => (
          <div className="qms-code-cell whitespace-nowrap" data-ncr-row-id={row.id}>
            <EntityLink
              href={`${QMS_ROUTES.ncr}?full=${row.id}`}
              onClick={(event) => {
                event.preventDefault();
                openFullDetail(row.id);
              }}
            >
              <span className="qms-code-mono whitespace-nowrap qms-nowrap">{row.ncrCode}</span>
            </EntityLink>
            {row.isExplosionProof && <StatusPill tone="danger">防爆件</StatusPill>}
          </div>
        ),
      },
      {
        key: 'title',
        header: '异常标题',
        cell: (row) => <span>{row.title}</span>,
      },
      {
        key: 'partCode',
        header: '物料编码 / 批次',
        cell: (row) => (
          <div>
            <div className="qms-code-mono whitespace-nowrap qms-nowrap">{row.partCode}</div>
            <div className="qms-muted-text">
              {row.partName || '未填名称'}
              {row.lotNo ? ` · 批次 ${row.lotNo}` : ''}
            </div>
          </div>
        ),
      },
      {
        key: 'sourceStage',
        header: '来源环节',
        cell: (row) => QMS_NCR_SOURCE_LABELS[row.sourceStage],
      },
      {
        key: 'defectQty',
        header: <span className="qms-col-numeric text-right tabular-nums">不良数</span>,
        sortable: true,
        cell: (row) => (
          <span className="qms-col-numeric qms-code-mono text-right tabular-nums">{row.defectQty}</span>
        ),
      },
      {
        key: 'status',
        header: '状态',
        cell: (row) => (
          <StatusPill tone={ncrStatusTone(row.status)}>
            {QMS_NCR_STATUS_LABELS[row.status]}
          </StatusPill>
        ),
      },
      {
        key: 'linkedCapaCode',
        header: '关联 CAPA',
        cell: (row) =>
          row.linkedCapaCode ? (
            <EntityLink
              href={`${QMS_ROUTES.capa}?detail=${row.linkedCapaId}`}
              onClick={(event) => {
                if (onNavigate) {
                  event.preventDefault();
                  onNavigate(`${QMS_ROUTES.capa}?detail=${row.linkedCapaId}`);
                }
              }}
            >
              <span className="qms-code-mono whitespace-nowrap qms-nowrap">{row.linkedCapaCode}</span>
            </EntityLink>
          ) : (
            <span className="qms-muted-text whitespace-nowrap qms-nowrap">未升级</span>
          ),
      },
    ],
    [selectedIds, openFullDetail, onNavigate],
  );

  const matchedDetail =
    detailData && inspectedId !== null && detailData.item.id === inspectedId ? detailData : null;
  const inspectedRecord =
    matchedDetail?.item ?? rows.find((r) => r.id === inspectedId) ?? null;

  const renderDetailSections = (record: QmsNcrRecord) => {
    if (detailError) {
      return (
        <WorkbenchError
          message={detailError}
          retryLabel="重试加载详情"
          onRetry={() => {
            if (inspectedId !== null) {
              void loadDetail(inspectedId);
            }
          }}
        />
      );
    }
    const isLocked = record.status === 'closed' || record.status === 'voided';
    const activeMrb = mrbForm.ncrId === record.id ? mrbForm : createEmptyMrbForm(record.id);
    const isExConcessionSelected = record.isExplosionProof && activeMrb.decision === 'concession';
    const exConcessionBlocked = isExConcessionSelected && !capabilities.canApproveExConcession;
    const matchedReviews =
      matchedDetail && matchedDetail.item.id === record.id ? matchedDetail.reviews : null;

    return (
      <div className="qms-full-detail-grid">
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

        {record.isExplosionProof && (
          <Alert variant="destructive" data-testid="qms-ex-warning">
            <AlertTitle className="qms-inline-row">
              <ShieldAlert size={16} aria-hidden />
              防爆安全件硬锁受控
            </AlertTitle>
            <AlertDescription>
              该物料为防爆安全关键件。MRB 评审禁止普通角色特采让步，仅允许质量管理员提供明确双签理由并写入不可变审计日志后放行。
            </AlertDescription>
          </Alert>
        )}

        <div className="qms-detail-kv">
          <div className="qms-kv-item">
            <span className="qms-kv-label">物料编码 / 名称</span>
            <span className="qms-kv-value">
              {record.partCode} {record.partName ? `· ${record.partName}` : ''}
            </span>
          </div>
          <div className="qms-kv-item">
            <span className="qms-kv-label">来源环节 / 批次</span>
            <span className="qms-kv-value">
              {QMS_NCR_SOURCE_LABELS[record.sourceStage]} · {record.lotNo || '未填批次'}
            </span>
          </div>
          <div className="qms-kv-item">
            <span className="qms-kv-label">不良数量</span>
            <span className="qms-kv-value qms-code-mono">{record.defectQty} 件</span>
          </div>
          <div className="qms-kv-item">
            <span className="qms-kv-label">隔离区位 / 责任人</span>
            <span className="qms-kv-value">
              {record.quarantineLocation || '待指定隔离区'} · {record.ownerName || roleLabel}
            </span>
          </div>
        </div>

        <div className="qms-section-box">
          <h3 className="qms-section-title">受影响整机 / BOM 反查摘要与现象描述</h3>
          {capabilities.canLookupPlm && (
            <PartPlmLookup key={record.id} partCode={record.partCode} lookup={api.lookupPartPlmContext} />
          )}
          <div>{record.whereUsedSummary || '暂无受影响整机反查摘要'}</div>
          <div className="qms-muted-text">{record.description || '暂无补充现象描述'}</div>
        </div>

        <div className="qms-inline-row">
          {capabilities.canManageNcr && !isLocked && (
            <Button variant="outline" size="sm" onClick={() => openEditDrawer(record)}>
              <Edit3 size={14} aria-hidden />
              编辑单据
            </Button>
          )}
          {capabilities.canManageCapa && !record.linkedCapaId && record.status !== 'voided' && (
            <Button
              variant="secondary"
              size="sm"
              disabled={submitting}
              onClick={() => void handleEscalate(record)}
            >
              <ArrowUpRight size={14} aria-hidden />
              一键升级 8D/CAPA
            </Button>
          )}
          {capabilities.canVoidNcr && record.status !== 'voided' && (
            <Button
              variant="destructive"
              size="sm"
              disabled={submitting}
              onClick={() => {
                setVoidTarget(record);
                setVoidReason('');
                setVoidReasonError(null);
              }}
            >
              <Ban size={14} aria-hidden />
              作废单据
            </Button>
          )}
        </div>

        {capabilities.canSubmitMrb && !isLocked && (
          <div key={record.id} className="qms-section-box" data-testid="qms-mrb-panel">
            <h3 className="qms-section-title">MRB 评审处置</h3>
            <div className="qms-form-stack">
              <div className="qms-field">
                <Label htmlFor="qms-mrb-decision">评审结论</Label>
                <Select
                  id="qms-mrb-decision"
                  label="评审结论"
                  value={activeMrb.decision}
                  options={MRB_DECISION_OPTIONS}
                  onValueChange={(val) => updateMrbField(record.id, 'decision', val as QmsMrbDecision)}
                />
              </div>

              {isExConcessionSelected && (
                exConcessionBlocked ? (
                  <Alert variant="destructive">
                    <AlertTitle>禁止普通角色特采防爆安全件</AlertTitle>
                    <AlertDescription>
                      当前账号身份（{roleLabel}）无权审批防爆安全件特采让步，请联系质量管理员执行双签评审。
                    </AlertDescription>
                  </Alert>
                ) : (
                  <div className="qms-form-stack">
                    <Label className="qms-inline-row">
                      <Checkbox
                        aria-label="确认防爆安全件双签放行"
                        checked={activeMrb.exDualSigned}
                        onCheckedChange={(checked) => updateMrbField(record.id, 'exDualSigned', checked === true)}
                      />
                      <span>我已核对防爆安全评估报告，确认执行质量管理员防爆双签放行</span>
                    </Label>
                    <div className="qms-field">
                      <Label htmlFor="qms-dual-sign-reason">防爆双签理由（必填，将写入不可变审计日志）</Label>
                      <Textarea
                        id="qms-dual-sign-reason"
                        rows={2}
                        value={activeMrb.dualSignReason}
                        onChange={(e) => updateMrbField(record.id, 'dualSignReason', e.target.value)}
                        placeholder="请说明防爆安全复验依据与双签核准意见"
                      />
                    </div>
                  </div>
                )
              )}

              <div className="qms-field">
                <Label htmlFor="qms-mrb-summary">MRB 评审意见摘要</Label>
                <Textarea
                  id="qms-mrb-summary"
                  rows={2}
                  value={activeMrb.summary}
                  onChange={(e) => updateMrbField(record.id, 'summary', e.target.value)}
                  placeholder="填写评审依据、围堵范围及后续验证要求"
                />
              </div>

              {!exConcessionBlocked && (
                <div>
                  <Button
                    size="sm"
                    disabled={submitting || !activeMrb.summary.trim()}
                    onClick={() => void handleSubmitMrb(record)}
                  >
                    提交 MRB 评审结论
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="qms-section-box">
          <h3 className="qms-section-title">MRB 评审留痕记录</h3>
          {detailLoading ? (
            <WorkbenchLoading message="正在加载评审记录…" />
          ) : matchedReviews && matchedReviews.length > 0 ? (
            <div className="qms-review-list">
              {matchedReviews.map((rev) => (
                <div key={rev.id} className="qms-review-item">
                  <div className="qms-alert-main">
                    <div className="qms-inline-row">
                      <StatusPill tone={rev.decision === 'concession' ? 'warn' : 'info'}>
                        {QMS_MRB_DECISION_LABELS[rev.decision]}
                      </StatusPill>
                      {rev.decision === 'concession' && rev.exDualSigned && (
                        <StatusPill tone="danger">防爆双签</StatusPill>
                      )}
                      <span className="qms-muted-text">
                        {rev.reviewerName || rev.reviewerRoleLabel} · {rev.reviewedAt.slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                    <div>{rev.summary}</div>
                    {rev.decision === 'concession' && rev.exDualSigned && rev.dualSignReason && (
                      <div className="qms-muted-text">双签理由：{rev.dualSignReason}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <WorkbenchEmpty message="暂无 MRB 评审留痕记录" />
          )}
        </div>
      </div>
    );
  };

  const renderNcrForm = () => (
    <form className="qms-form-stack" onSubmit={(e) => void handleSaveForm(e)}>
      {drawerMode === 'edit' && versionConflict && versionConflict.targetId === editingNcrId && (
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
      <div className="qms-field">
        <Label htmlFor="qms-ncr-title">异常标题</Label>
        <Input
          id="qms-ncr-title"
          required
          value={form.title}
          onChange={(e) => updateFormField('title', e.target.value)}
          placeholder="简要描述不合格现象"
        />
      </div>

      <div className="qms-form-row-2">
        <div className="qms-field">
          <Label htmlFor="qms-ncr-stage">来源环节</Label>
          <Select
            id="qms-ncr-stage"
            label="来源环节"
            value={form.sourceStage}
            options={STAGE_FORM_OPTIONS}
            onValueChange={(val) => updateFormField('sourceStage', val as QmsNcrSourceStage)}
          />
        </div>
        <div className="qms-field">
          <Label htmlFor="qms-ncr-qty">不良数量</Label>
          <Input
            id="qms-ncr-qty"
            type="number"
            min={1}
            required
            value={form.defectQty}
            onChange={(e) => updateFormField('defectQty', e.target.value)}
          />
        </div>
      </div>

      <div className="qms-form-row-2">
        <div className="qms-field">
          <Label htmlFor="qms-ncr-part-code">物料编码</Label>
          <Input
            id="qms-ncr-part-code"
            required
            value={form.partCode}
            onChange={(e) => updateFormField('partCode', e.target.value)}
            placeholder="例如 MAT-EX-001"
          />
        </div>
        <div className="qms-field">
          <Label htmlFor="qms-ncr-part-name">物料名称</Label>
          <Input
            id="qms-ncr-part-name"
            value={form.partName}
            onChange={(e) => updateFormField('partName', e.target.value)}
            placeholder="物料通用名称"
          />
        </div>
      </div>

      <div className="qms-form-row-2">
        <div className="qms-field">
          <Label htmlFor="qms-ncr-lot">批次号</Label>
          <Input
            id="qms-ncr-lot"
            value={form.lotNo}
            onChange={(e) => updateFormField('lotNo', e.target.value)}
            placeholder="例如 LOT-2026-01"
          />
        </div>
        <div className="qms-field">
          <Label htmlFor="qms-ncr-quarantine">隔离区位</Label>
          <Input
            id="qms-ncr-quarantine"
            value={form.quarantineLocation}
            onChange={(e) => updateFormField('quarantineLocation', e.target.value)}
            placeholder="例如 不合格品隔离区 A-02"
          />
        </div>
      </div>

      {capabilities.canLookupPlm && (
        <PartPlmLookup
          key={`${drawerMode}-${editingNcrId}-${form.partCode}`}
          partCode={form.partCode}
          lookup={api.lookupPartPlmContext}
          onSync={(data) => {
            setForm(prev => ({
              ...prev,
              syncedExPart: data.exProof ? prev.partCode.trim() : prev.syncedExPart,
              isExplosionProof: data.exProof || prev.isExplosionProof,
              whereUsedSummary: data.affectedProducts.join('、').slice(0, 1000) || prev.whereUsedSummary,
            }));
            setFormDirty(true);
          }}
        />
      )}
      <Label className="qms-inline-row">
        <Switch
          aria-label="防爆安全关键件"
          checked={isExFlagLocked || form.isExplosionProof}
          disabled={isExFlagLocked}
          onCheckedChange={(checked) => {
            if (isExFlagLocked && !checked) return;
            updateFormField('isExplosionProof', checked);
          }}
        />
        <span>
          {plmLocked ? 'PLM 已锁定防爆安全关键件' : isExFlagLocked
            ? '防爆安全关键件标识已锁定（仅质量管理员可解除）'
            : '标记为防爆安全关键件（开启特采红线硬锁）'}
        </span>
      </Label>

      <div className="qms-field">
        <Label htmlFor="qms-ncr-where-used">受影响整机 / BOM 反查摘要</Label>
        <Textarea
          id="qms-ncr-where-used"
          rows={2}
          value={form.whereUsedSummary}
          onChange={(e) => updateFormField('whereUsedSummary', e.target.value)}
          placeholder="填写受影响装配件或整机范围"
        />
      </div>

      <div className="qms-field">
        <Label htmlFor="qms-ncr-desc">异常现象与围堵说明</Label>
        <Textarea
          id="qms-ncr-desc"
          rows={3}
          value={form.description}
          onChange={(e) => updateFormField('description', e.target.value)}
          placeholder="描述检测实测值、规格偏差及已采取的隔离围堵措施"
        />
      </div>

      <div className="qms-inline-row">
        <Button type="submit" disabled={submitting}>
          {drawerMode === 'edit' ? '保存修改' : '提交登记'}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            cancelInFlightEditRefresh();
            drawerModeRef.current = 'closed';
            editingNcrIdRef.current = null;
            setDrawerMode('closed');
            setEditingNcrId(null);
            setEditingExpectedVersion(null);
            setVersionConflict(null);
            setFormDirty(false);
          }}
        >
          取消
        </Button>
      </div>
    </form>
  );

  if (fullDetailId !== null && inspectedRecord) {
    return (
      <NcrFullDetailView
        record={inspectedRecord}
        roleLabel={roleLabel}
        feedback={feedback}
        onBack={() => {
          setFullDetailId(null);
          setActiveId(null);
          setDetailData(null);
          setDetailError(null);
          resetMrbForm(null);
        }}
        voidTarget={voidTarget}
        voidReason={voidReason}
        voidReasonError={voidReasonError}
        submitting={submitting}
        onVoidDialogOpenChange={handleVoidDialogOpenChange}
        onChangeVoidReason={handleVoidReasonChange}
        onConfirmVoid={handleConfirmVoid}
        editDrawer={
          <DetailDrawer
            open={drawerMode === 'edit'}
            onOpenChange={(open) => {
              if (!open) {
                cancelInFlightEditRefresh();
                drawerModeRef.current = 'closed';
                editingNcrIdRef.current = null;
                setDrawerMode('closed');
                setEditingNcrId(null);
                setEditingExpectedVersion(null);
                setVersionConflict(null);
                setFormDirty(false);
              }
            }}
            title={`编辑不合格品 · ${editingRecord?.ncrCode ?? inspectedRecord.ncrCode}`}
            dirty={drawerMode === 'edit' && formDirty}
            size="lg"
          >
            {renderNcrForm()}
          </DetailDrawer>
        }
      >
        {renderDetailSections(inspectedRecord)}
      </NcrFullDetailView>
    );
  }

  const hasActiveFilters = Boolean(search.trim() || statusFilter || stageFilter || explosionOnly);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="不合格品"
        description={`不合格品异常登记、隔离围堵、MRB 评审与一键升级 8D/CAPA · 当前身份：${roleLabel}`}
        primaryAction={
          capabilities.canManageNcr ? (
            <Button size="sm" onClick={openCreateDrawer}>
              <Plus size={14} aria-hidden />
              登记不合格品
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
            label="不合格品处置台账"
            rows={rows}
            columns={columns}
            rowKey={(row) => row.id}
            selected={(row) => selectedIds.has(row.id) || (drawerMode === 'view' && activeId === row.id)}
            loading={loading}
            error={error}
            onRetry={() => void loadList()}
            empty="当前筛选条件下暂无不合格品记录"
            pagination={
              <WorkbenchPagination
                label="不合格品台账分页"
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
                  'aria-label': '搜索单号、物料编码或标题',
                  placeholder: '搜索单号、物料编码、批次或标题…',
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
                      label="来源环节"
                      value={stageFilter}
                      options={STAGE_FILTER_OPTIONS}
                      onValueChange={(val) => {
                        setStageFilter(val);
                        setPage(1);
                      }}
                    />
                    <Label className="qms-inline-row">
                      <Switch
                        aria-label="仅看防爆安全件"
                        checked={explosionOnly}
                        onCheckedChange={(checked) => {
                          setExplosionOnly(checked);
                          setPage(1);
                        }}
                      />
                      <span>仅看防爆件</span>
                    </Label>
                  </>
                }
                hasActiveFilters={hasActiveFilters}
                onReset={() => {
                  setSearch('');
                  setStatusFilter('');
                  setStageFilter('');
                  setExplosionOnly(false);
                  setPage(1);
                }}
                summary={`共 ${total} 条不合格品记录`}
              />
            }
          />
        </div>
      )}

      <BatchActionBar
        selectedCount={selectedIds.size}
        onClear={() => setSelectedIds(new Set())}
        drawerOpen={drawerMode !== 'closed'}
        actions={
          <span className="qms-muted-text">
            已勾选 {selectedIds.size} 条不合格品记录
          </span>
        }
      />

      <DetailDrawer
        open={drawerMode !== 'closed'}
        onOpenChange={(open) => {
          if (!open) {
            cancelInFlightEditRefresh();
            drawerModeRef.current = 'closed';
            editingNcrIdRef.current = null;
            setDrawerMode('closed');
            setEditingNcrId(null);
            setEditingExpectedVersion(null);
            setVersionConflict(null);
            setDetailData(null);
            setDetailError(null);
            setFormDirty(false);
            resetMrbForm(null);
          }
        }}
        title={
          drawerMode === 'create'
            ? '登记不合格品 (NCR)'
            : drawerMode === 'edit'
              ? `编辑不合格品 · ${editingRecord?.ncrCode ?? ''}`
              : inspectedRecord?.title ?? '不合格品详情'
        }
        code={drawerMode === 'view' ? inspectedRecord?.ncrCode : undefined}
        status={
          drawerMode === 'view' && inspectedRecord ? (
            <StatusPill tone={ncrStatusTone(inspectedRecord.status)}>
              {QMS_NCR_STATUS_LABELS[inspectedRecord.status]}
            </StatusPill>
          ) : undefined
        }
        fullDetailLabel="完整详情"
        onOpenFullDetail={
          drawerMode === 'view' && inspectedRecord
            ? () => openFullDetail(inspectedRecord.id)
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
        dirty={(drawerMode === 'create' || drawerMode === 'edit') && formDirty}
        size="lg"
      >
        {drawerMode === 'create' || drawerMode === 'edit' ? (
          renderNcrForm()
        ) : detailError ? (
          <WorkbenchError
            message={detailError}
            retryLabel="重试加载详情"
            onRetry={() => {
              if (inspectedId !== null) {
                void loadDetail(inspectedId);
              }
            }}
          />
        ) : inspectedRecord ? (
          renderDetailSections(inspectedRecord)
        ) : (
          <WorkbenchLoading message="正在加载不合格品详情…" />
        )}
      </DetailDrawer>

      <ConfirmDangerDialog
        open={Boolean(voidTarget)}
        onOpenChange={handleVoidDialogOpenChange}
        title="确认作废不合格品单"
        description={
          <div className="qms-void-reason-box">
            <span>作废后该单据不可恢复，所有变更将写入不可变审计日志。</span>
            <Label htmlFor="qms-void-reason">作废原因（必填，至少 2 个字）</Label>
            <Textarea
              id="qms-void-reason"
              rows={2}
              value={voidReason}
              onChange={(e) => handleVoidReasonChange(e.target.value)}
              placeholder="请明确说明作废依据（不少于 2 个字）"
            />
            {voidReasonError && (
              <span role="alert" className="qms-void-reason-error" data-testid="qms-void-reason-error">
                {voidReasonError}
              </span>
            )}
          </div>
        }
        impactSummary={
          voidTarget
            ? `作废 ${voidTarget.ncrCode} 将释放 ${voidTarget.defectQty} 件受控不良品记录，并写入不可变审计日志。`
            : ''
        }
        confirmLabel="确认作废"
        loading={submitting}
        onConfirm={handleConfirmVoid}
      />
    </WorkbenchPage>
  );
}

export default NcrPage;

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  RefreshCw,
  Send,
  XCircle,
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
  QMS_SCAR_STATUS_LABELS,
  QMS_SCAR_STATUSES,
  QMS_SCAR_TARGET_PASS_LOTS,
  type QmsNcrRecord,
  type QmsScarRecord,
  type QmsScarStatus,
} from '../../shared/types';
import {
  cancelQmsScar,
  closeQmsScar,
  createQmsScar,
  fetchQmsScarDetail,
  fetchQmsScarList,
  issueQmsScar,
  recordQmsScarLotResult,
  recordQmsSupplierReply,
  reviewQmsScar,
  type CreateScarPayload,
  type QmsScarListParams,
  type RecordScarLotResultPayload,
  type RecordSupplierReplyPayload,
  type ReviewScarPayload,
} from '../api';
import type { QmsPageProps } from './DashboardPage';

export interface ScarPageApi {
  readonly listScar: (
    params?: QmsScarListParams,
    signal?: AbortSignal,
  ) => Promise<{ items: QmsScarRecord[]; total: number; page?: number; pageSize?: number }>;
  readonly getScar: (
    id: number,
    signal?: AbortSignal,
  ) => Promise<{ item: QmsScarRecord; sourceNcr: QmsNcrRecord | null }>;
  readonly createScar: (payload: CreateScarPayload) => Promise<{ item: QmsScarRecord }>;
  readonly issueScar: (payload: {
    scarId: number;
    expectedVersion?: number;
    expiresInHours?: number;
  }) => Promise<{ item: QmsScarRecord; replyToken: string; tokenExpiresAt: string }>;
  readonly recordSupplierReply: (
    payload: RecordSupplierReplyPayload,
  ) => Promise<{ item: QmsScarRecord }>;
  readonly reviewScar: (payload: ReviewScarPayload) => Promise<{ item: QmsScarRecord }>;
  readonly recordLotResult: (
    payload: RecordScarLotResultPayload,
  ) => Promise<{ item: QmsScarRecord }>;
  readonly closeScar: (payload: {
    scarId: number;
    expectedVersion?: number;
  }) => Promise<{ item: QmsScarRecord }>;
  readonly cancelScar: (payload: {
    scarId: number;
    reason: string;
    expectedVersion?: number;
  }) => Promise<{ item: QmsScarRecord }>;
}

const DEFAULT_SCAR_API: ScarPageApi = {
  listScar: fetchQmsScarList,
  getScar: fetchQmsScarDetail,
  createScar: createQmsScar,
  issueScar: issueQmsScar,
  recordSupplierReply: recordQmsSupplierReply,
  reviewScar: reviewQmsScar,
  recordLotResult: recordQmsScarLotResult,
  closeScar: closeQmsScar,
  cancelScar: cancelQmsScar,
};

export interface ScarPageProps extends QmsPageProps {
  readonly api?: Partial<ScarPageApi>;
  readonly onNavigate?: (path: string) => void;
}

function scarStatusTone(status: QmsScarStatus): 'ok' | 'warn' | 'danger' | 'info' | 'neutral' | 'quiet' {
  switch (status) {
    case 'closed':
      return 'ok';
    case 'cancelled':
      return 'quiet';
    case 'sqe_rejected':
      return 'danger';
    case 'supplier_replied':
      return 'warn';
    case 'verifying':
    case 'issued':
      return 'info';
    default:
      return 'neutral';
  }
}

function isScarOverdue(record: QmsScarRecord): boolean {
  if (!record.dueAt || record.status === 'closed' || record.status === 'cancelled') return false;
  const ms = Date.parse(record.dueAt);
  return Number.isFinite(ms) && ms < Date.now();
}

function isVersionConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: number; code?: string };
  return candidate.status === 409 && candidate.code === 'VERSION_CONFLICT';
}

const STATUS_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部状态' },
  ...QMS_SCAR_STATUSES.map((s) => ({ value: s, label: QMS_SCAR_STATUS_LABELS[s] })),
];

interface CreateScarFormState {
  title: string;
  supplierName: string;
  supplierCode: string;
  sourceNcrId: string;
  partCode: string;
  problemDescription: string;
  dueDate: string;
}

const EMPTY_CREATE_FORM: CreateScarFormState = {
  title: '',
  supplierName: '',
  supplierCode: '',
  sourceNcrId: '',
  partCode: '',
  problemDescription: '',
  dueDate: '',
};

interface ReplyFormState {
  scarId: number | null;
  replyToken: string;
  containmentAction: string;
  rootCause: string;
  correctiveAction: string;
  preventiveAction: string;
  dirty: boolean;
}

function createEmptyReplyForm(scarId: number | null): ReplyFormState {
  return {
    scarId,
    replyToken: '',
    containmentAction: '',
    rootCause: '',
    correctiveAction: '',
    preventiveAction: '',
    dirty: false,
  };
}

interface ReviewFormState {
  scarId: number | null;
  reviewNote: string;
  dirty: boolean;
}

function createEmptyReviewForm(scarId: number | null): ReviewFormState {
  return { scarId, reviewNote: '', dirty: false };
}

interface LotFormState {
  scarId: number | null;
  lotNo: string;
  note: string;
  dirty: boolean;
}

function createEmptyLotForm(scarId: number | null): LotFormState {
  return { scarId, lotNo: '', note: '', dirty: false };
}

function parseScarInitialUrlParams(): {
  search: string;
  status: string;
  overdue: boolean;
  page: number;
  pageSize: number;
  detailId: number | null;
  detailCode: string | null;
} {
  if (typeof window === 'undefined') {
    return {
      search: '',
      status: '',
      overdue: false,
      page: 1,
      pageSize: 50,
      detailId: null,
      detailCode: null,
    };
  }
  const sp = new URLSearchParams(window.location.search);
  const search = (sp.get('search') ?? '').trim();
  const rawStatus = (sp.get('status') ?? '').trim();
  const status = (QMS_SCAR_STATUSES as readonly string[]).includes(rawStatus) ? rawStatus : '';
  const overdueRaw = sp.get('overdue');
  const overdue = overdueRaw === 'true' || overdueRaw === '1';
  const rawPage = Number(sp.get('page') ?? 1);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1;
  const rawPageSize = Number(sp.get('pageSize') ?? 50);
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1 ? Math.min(100, Math.trunc(rawPageSize)) : 50;
  const detailRaw = (sp.get('detail') ?? '').trim();
  if (!detailRaw) {
    return { search, status, overdue, page, pageSize, detailId: null, detailCode: null };
  }
  if (/^\d+$/.test(detailRaw)) {
    const num = Number(detailRaw);
    if (Number.isSafeInteger(num) && num > 0) {
      return { search, status, overdue, page, pageSize, detailId: num, detailCode: null };
    }
  }
  return { search, status, overdue, page, pageSize, detailId: null, detailCode: detailRaw };
}

export function ScarPage({
  roleLabel = DEFAULT_QMS_ROLE_LABEL,
  capabilities = EMPTY_QMS_CAPABILITIES,
  api: apiOverride,
  onNavigate,
}: ScarPageProps) {
  const api = useMemo<ScarPageApi>(() => ({ ...DEFAULT_SCAR_API, ...apiOverride }), [apiOverride]);
  const initialUrlParams = useMemo(() => parseScarInitialUrlParams(), []);

  const [rows, setRows] = useState<QmsScarRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ variant: 'default' | 'destructive'; text: string } | null>(null);
  const [versionConflict, setVersionConflict] = useState<{ message: string; targetId: number } | null>(null);

  const [search, setSearch] = useState(initialUrlParams.search);
  const [statusFilter, setStatusFilter] = useState(initialUrlParams.status);
  const [overdueOnly, setOverdueOnly] = useState(initialUrlParams.overdue);
  const [page, setPage] = useState(initialUrlParams.page);
  const [pageSize] = useState(initialUrlParams.pageSize);
  const isFirstUrlSyncRef = useRef(true);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const [drawerMode, setDrawerMode] = useState<'closed' | 'view' | 'create'>(
    initialUrlParams.detailId !== null ? 'view' : 'closed',
  );
  const [activeId, setActiveId] = useState<number | null>(initialUrlParams.detailId);
  const [fullDetailId, setFullDetailId] = useState<number | null>(null);
  const pendingDetailCodeRef = useRef<string | null>(initialUrlParams.detailCode);

  const [detailData, setDetailData] = useState<{
    item: QmsScarRecord;
    sourceNcr: QmsNcrRecord | null;
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailRequestSeqRef = useRef(0);

  const [createForm, setCreateForm] = useState<CreateScarFormState>(EMPTY_CREATE_FORM);
  const [createDirty, setCreateDirty] = useState(false);

  const [replyForm, setReplyForm] = useState<ReplyFormState>(() => createEmptyReplyForm(null));
  const [reviewForm, setReviewForm] = useState<ReviewFormState>(() => createEmptyReviewForm(null));
  const [lotForm, setLotForm] = useState<LotFormState>(() => createEmptyLotForm(null));
  const [issuedTokenInfo, setIssuedTokenInfo] = useState<{
    scarId: number;
    replyToken: string;
    tokenExpiresAt: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<QmsScarRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelReasonError, setCancelReasonError] = useState<string | null>(null);
  const keepCancelDialogOpenRef = useRef(false);

  const inspectedId = fullDetailId ?? (drawerMode === 'view' ? activeId : null);
  const inspectedIdRef = useRef<number | null>(inspectedId);
  inspectedIdRef.current = inspectedId;

  const resetRowForms = useCallback((scarId: number | null) => {
    setReplyForm(createEmptyReplyForm(scarId));
    setReviewForm(createEmptyReviewForm(scarId));
    setLotForm(createEmptyLotForm(scarId));
    setIssuedTokenInfo((prev) => (prev && prev.scarId === scarId ? prev : null));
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
    if (overdueOnly) sp.set('overdue', '1');
    else sp.delete('overdue');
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
  }, [search, statusFilter, overdueOnly, page, pageSize]);

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.listScar(
          {
            search: search.trim() || undefined,
            status: statusFilter || undefined,
            overdueOnly: overdueOnly || undefined,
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
          setError(err instanceof Error ? err.message : '供应改善台账加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [api, search, statusFilter, overdueOnly, page, pageSize],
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
        const detail = await api.getScar(id, signal);
        if (!signal?.aborted && reqSeq === detailRequestSeqRef.current && inspectedIdRef.current === id) {
          setDetailData(detail.item.id === id ? detail : null);
          setDetailError(null);
        }
      } catch (err) {
        if (!signal?.aborted && reqSeq === detailRequestSeqRef.current && inspectedIdRef.current === id) {
          const message = err instanceof Error ? err.message : '加载供应改善详情失败';
          setDetailData(null);
          setDetailError(message);
          setFeedback({ variant: 'destructive', text: message });
        }
      } finally {
        if (!signal?.aborted && reqSeq === detailRequestSeqRef.current) {
          setDetailLoading(false);
        }
      }
    },
    [api],
  );

  useEffect(() => {
    resetRowForms(inspectedId);
  }, [inspectedId, resetRowForms]);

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

  const openDrawerForRow = useCallback(
    (row: QmsScarRecord) => {
      if (row.id !== activeId || drawerMode !== 'view') {
        setDetailData(null);
        setDetailError(null);
      }
      setActiveId(row.id);
      setVersionConflict(null);
      setDrawerMode('view');
      setCreateDirty(false);
      resetRowForms(row.id);
    },
    [activeId, drawerMode, resetRowForms],
  );

  useEffect(() => {
    const code = pendingDetailCodeRef.current;
    if (!code || loading) return;
    const normalized = code.toLowerCase();
    const matched = rows.find((r) => r.scarCode.toLowerCase() === normalized);
    if (matched) {
      pendingDetailCodeRef.current = null;
      openDrawerForRow(matched);
      return;
    }
    pendingDetailCodeRef.current = null;
    const controller = new AbortController();
    void api
      .listScar({ search: code, page: 1, pageSize: 10 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const found = res.items.find((r) => r.scarCode.toLowerCase() === normalized);
        if (found) openDrawerForRow(found);
      })
      .catch(() => {
        // Ignore fallback lookup errors when deep-link code is not found.
      });
    return () => controller.abort();
  }, [api, loading, rows, openDrawerForRow]);

  const openFullDetail = useCallback(
    (id: number) => {
      if (id !== inspectedId) {
        setDetailData(null);
        setDetailError(null);
      }
      setDrawerMode('closed');
      setVersionConflict(null);
      setFullDetailId(id);
      setActiveId(id);
      resetRowForms(id);
    },
    [inspectedId, resetRowForms],
  );

  const openCreateDrawer = () => {
    setCreateForm(EMPTY_CREATE_FORM);
    setCreateDirty(false);
    setActiveId(null);
    setVersionConflict(null);
    setDetailData(null);
    setDetailError(null);
    setDrawerMode('create');
    resetRowForms(null);
  };

  const handleRefreshAfterConflict = async (targetId: number) => {
    setVersionConflict(null);
    setFeedback(null);
    await Promise.all([loadList(), loadDetail(targetId)]);
  };

  const handleCreateScar = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const sourceNcrNum = createForm.sourceNcrId.trim() ? Number(createForm.sourceNcrId.trim()) : undefined;
      const payload: CreateScarPayload = {
        supplierName: createForm.supplierName.trim(),
        supplierCode: createForm.supplierCode.trim(),
        ...(createForm.title.trim() ? { title: createForm.title.trim() } : {}),
        ...(sourceNcrNum && Number.isSafeInteger(sourceNcrNum) && sourceNcrNum > 0
          ? { sourceNcrId: sourceNcrNum }
          : {}),
        ...(createForm.partCode.trim() ? { partCode: createForm.partCode.trim() } : {}),
        ...(createForm.problemDescription.trim()
          ? { problemDescription: createForm.problemDescription.trim() }
          : {}),
        ...(createForm.dueDate.trim() ? { dueAt: new Date(createForm.dueDate.trim()).toISOString() } : {}),
      };
      const res = await api.createScar(payload);
      setFeedback({ variant: 'default', text: `已新建供应改善单 ${res.item.scarCode}` });
      setCreateDirty(false);
      setActiveId(res.item.id);
      setDrawerMode('view');
      await loadList();
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '新建供应改善单失败',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleIssueScar = async (target: QmsScarRecord) => {
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const res = await api.issueScar({
        scarId: target.id,
        expectedVersion: target.rowVersion,
      });
      setIssuedTokenInfo({
        scarId: target.id,
        replyToken: res.replyToken,
        tokenExpiresAt: res.tokenExpiresAt,
      });
      setFeedback({
        variant: 'default',
        text: `已下发供应改善单 ${res.item.scarCode}，一次性回复令牌仅展示一次，请妥善转交供应商`,
      });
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
          text: err instanceof Error ? err.message : '下发供应改善单失败',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitReply = async (target: QmsScarRecord) => {
    if (inspectedId !== target.id || replyForm.scarId !== target.id) {
      resetRowForms(inspectedId);
      setFeedback({
        variant: 'destructive',
        text: '当前选中的供应改善单已切换，8D 回复表单已重置，请核对单号后重新提交。',
      });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const res = await api.recordSupplierReply({
        scarId: target.id,
        expectedVersion: target.rowVersion,
        ...(replyForm.replyToken.trim() ? { replyToken: replyForm.replyToken.trim() } : {}),
        containmentAction: replyForm.containmentAction.trim(),
        rootCause: replyForm.rootCause.trim(),
        correctiveAction: replyForm.correctiveAction.trim(),
        preventiveAction: replyForm.preventiveAction.trim(),
      });
      setFeedback({ variant: 'default', text: `已录入 ${res.item.scarCode} 的供应商 8D 整改回复` });
      setIssuedTokenInfo(null);
      setReplyForm(createEmptyReplyForm(target.id));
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
          text: err instanceof Error ? err.message : '提交供应商 8D 回复失败',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewScar = async (target: QmsScarRecord, decision: 'approve' | 'reject') => {
    if (inspectedId !== target.id || reviewForm.scarId !== target.id) {
      resetRowForms(inspectedId);
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const res = await api.reviewScar({
        scarId: target.id,
        expectedVersion: target.rowVersion,
        decision,
        reviewNote: reviewForm.reviewNote.trim(),
      });
      setFeedback({
        variant: 'default',
        text:
          decision === 'approve'
            ? `已审核通过 ${res.item.scarCode}，进入连续 3 批来料效果验证`
            : `已退回 ${res.item.scarCode} 要求供应商重改（累计退回 ${res.item.rejectCount} 次）`,
      });
      setReviewForm(createEmptyReviewForm(target.id));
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
          text: err instanceof Error ? err.message : 'SQE 审核操作失败',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordLot = async (target: QmsScarRecord, passed: boolean) => {
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const res = await api.recordLotResult({
        scarId: target.id,
        expectedVersion: target.rowVersion,
        passed,
        lotNo: lotForm.scarId === target.id ? lotForm.lotNo.trim() : '',
        note: lotForm.scarId === target.id ? lotForm.note.trim() : '',
      });
      setFeedback({
        variant: 'default',
        text: passed
          ? `已登记 ${res.item.scarCode} 来料批次合格（当前连续合格 ${res.item.consecutivePassLots}/${QMS_SCAR_TARGET_PASS_LOTS} 批）`
          : `已登记 ${res.item.scarCode} 来料批次不合格，连续合格批次数已清零`,
      });
      setLotForm(createEmptyLotForm(target.id));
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
          text: err instanceof Error ? err.message : '登记来料批次结果失败',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseScar = async (target: QmsScarRecord) => {
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    try {
      const res = await api.closeScar({
        scarId: target.id,
        expectedVersion: target.rowVersion,
      });
      setFeedback({
        variant: 'default',
        text: `供应改善单 ${res.item.scarCode} 连续 ${res.item.consecutivePassLots} 批验证合格并已结案`,
      });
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
          text: err instanceof Error ? err.message : '供应改善单结案校验未通过',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelReasonChange = useCallback((value: string) => {
    setCancelReason(value);
    if (value.trim().length >= 2) {
      setCancelReasonError(null);
    }
  }, []);

  const handleCancelDialogOpenChange = useCallback((open: boolean) => {
    if (!open) {
      if (keepCancelDialogOpenRef.current) {
        keepCancelDialogOpenRef.current = false;
        return;
      }
      setCancelTarget(null);
      setCancelReason('');
      setCancelReasonError(null);
    }
  }, []);

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    const trimmed = cancelReason.trim();
    if (trimmed.length < 2) {
      keepCancelDialogOpenRef.current = true;
      setCancelReasonError('请填写不少于 2 个字的作废原因');
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    setVersionConflict(null);
    setCancelReasonError(null);
    try {
      const res = await api.cancelScar({
        scarId: cancelTarget.id,
        reason: trimmed,
        expectedVersion: cancelTarget.rowVersion,
      });
      setFeedback({ variant: 'default', text: `已作废供应改善单 ${res.item.scarCode} 并留痕审计` });
      const targetId = cancelTarget.id;
      setCancelTarget(null);
      setCancelReason('');
      setCancelReasonError(null);
      setIssuedTokenInfo(null);
      await Promise.all([loadList(), loadDetail(targetId)]);
    } catch (err) {
      if (isVersionConflictError(err)) {
        const targetId = cancelTarget.id;
        setCancelTarget(null);
        setVersionConflict({
          message: err instanceof Error ? err.message : '该单据已被其他窗口或同事更新，请刷新后再提交',
          targetId,
        });
      } else {
        setFeedback({
          variant: 'destructive',
          text: err instanceof Error ? err.message : '作废供应改善单失败',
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
    const marker = tr.querySelector<HTMLElement>('[data-scar-row-id]');
    if (!marker) return;
    const id = Number(marker.getAttribute('data-scar-row-id'));
    const found = rows.find((r) => r.id === id);
    if (found) openDrawerForRow(found);
  };

  const columns = useMemo<WorkbenchColumn<QmsScarRecord>[]>(
    () => [
      {
        key: 'select',
        header: '选择',
        sortable: false,
        cell: (row) => (
          <Checkbox
            aria-label={`选择 ${row.scarCode}`}
            checked={selectedIds.has(row.id)}
            onCheckedChange={(checked) => toggleSelectRow(row.id, checked === true)}
          />
        ),
      },
      {
        key: 'scarCode',
        header: 'SCAR 单号',
        sortable: true,
        cell: (row) => (
          <div className="qms-code-cell whitespace-nowrap" data-scar-row-id={row.id}>
            <EntityLink
              href={`${QMS_ROUTES.scar}?full=${row.id}`}
              onClick={(event) => {
                event.preventDefault();
                openFullDetail(row.id);
              }}
            >
              <span className="qms-code-mono whitespace-nowrap qms-nowrap">{row.scarCode}</span>
            </EntityLink>
            {isScarOverdue(row) && <StatusPill tone="danger">超期</StatusPill>}
          </div>
        ),
      },
      {
        key: 'supplierName',
        header: '供应商 / 物料编码',
        cell: (row) => (
          <div>
            <div>
              {row.supplierName}
              {row.supplierCode ? (
                <span className="qms-muted-text whitespace-nowrap qms-nowrap"> · {row.supplierCode}</span>
              ) : null}
            </div>
            <div className="qms-code-mono qms-muted-text whitespace-nowrap qms-nowrap">
              {row.partCode || '未填料号'}
            </div>
          </div>
        ),
      },
      {
        key: 'sourceNcrCode',
        header: '关联 NCR',
        cell: (row) =>
          row.sourceNcrCode && row.sourceNcrId ? (
            <EntityLink
              href={`${QMS_ROUTES.ncr}?detail=${row.sourceNcrId}`}
              onClick={(event) => {
                if (onNavigate) {
                  event.preventDefault();
                  onNavigate(`${QMS_ROUTES.ncr}?detail=${row.sourceNcrId}`);
                }
              }}
            >
              <span className="qms-code-mono whitespace-nowrap qms-nowrap">{row.sourceNcrCode}</span>
            </EntityLink>
          ) : (
            <span className="qms-muted-text whitespace-nowrap qms-nowrap">独立发起</span>
          ),
      },
      {
        key: 'consecutivePassLots',
        header: <span className="qms-col-numeric text-right tabular-nums">连续合格批次</span>,
        sortable: true,
        cell: (row) => (
          <span className="qms-col-numeric qms-code-mono text-right tabular-nums">
            {row.consecutivePassLots} / {QMS_SCAR_TARGET_PASS_LOTS}
          </span>
        ),
      },
      {
        key: 'dueAt',
        header: '截止时间',
        cell: (row) => (
          <span className="qms-code-mono whitespace-nowrap qms-nowrap">
            {row.dueAt ? row.dueAt.slice(0, 10) : '未设定'}
          </span>
        ),
      },
      {
        key: 'status',
        header: '状态',
        cell: (row) => (
          <StatusPill tone={scarStatusTone(row.status)}>
            {QMS_SCAR_STATUS_LABELS[row.status]}
          </StatusPill>
        ),
      },
    ],
    [selectedIds, openFullDetail, onNavigate],
  );

  const matchedDetail =
    detailData && inspectedId !== null && detailData.item.id === inspectedId ? detailData : null;
  const inspectedRecord =
    matchedDetail?.item ?? rows.find((r) => r.id === inspectedId) ?? null;

  const isDrawerDirty =
    (drawerMode === 'create' && createDirty) ||
    (drawerMode === 'view' &&
      ((replyForm.scarId === inspectedId && replyForm.dirty) ||
        (reviewForm.scarId === inspectedId && reviewForm.dirty) ||
        (lotForm.scarId === inspectedId && lotForm.dirty)));

  const renderDetailSections = (record: QmsScarRecord) => {
    if (detailError) {
      return (
        <WorkbenchError
          message={detailError}
          retryLabel="重试加载详情"
          onRetry={() => {
            if (inspectedId !== null) void loadDetail(inspectedId);
          }}
        />
      );
    }

    const activeReply = replyForm.scarId === record.id ? replyForm : createEmptyReplyForm(record.id);
    const activeReview = reviewForm.scarId === record.id ? reviewForm : createEmptyReviewForm(record.id);
    const activeLot = lotForm.scarId === record.id ? lotForm : createEmptyLotForm(record.id);
    const tokenBanner = issuedTokenInfo && issuedTokenInfo.scarId === record.id ? issuedTokenInfo : null;
    const isTerminal = record.status === 'closed' || record.status === 'cancelled';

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

        {tokenBanner && (
          <div className="qms-token-box" data-testid="qms-scar-issued-token">
            <div className="qms-inline-row">
              <strong>一次性供应商回复令牌（仅展示一次，提交后立即失效）</strong>
              <StatusPill tone="warn">有效期至 {tokenBanner.tokenExpiresAt.slice(0, 16).replace('T', ' ')}</StatusPill>
            </div>
            <div className="qms-token-value">{tokenBanner.replyToken}</div>
          </div>
        )}

        <div className="qms-detail-kv">
          <div className="qms-kv-item">
            <span className="qms-kv-label">供应商</span>
            <span className="qms-kv-value">
              {record.supplierName}
              {record.supplierCode ? ` (${record.supplierCode})` : ''}
            </span>
          </div>
          <div className="qms-kv-item">
            <span className="qms-kv-label">物料编码</span>
            <span className="qms-kv-value qms-code-mono">{record.partCode || '未填写'}</span>
          </div>
          <div className="qms-kv-item">
            <span className="qms-kv-label">关联来源 NCR</span>
            <span className="qms-kv-value">
              {record.sourceNcrCode && record.sourceNcrId ? (
                <EntityLink
                  href={`${QMS_ROUTES.ncr}?detail=${record.sourceNcrId}`}
                  onClick={(event) => {
                    if (onNavigate) {
                      event.preventDefault();
                      onNavigate(`${QMS_ROUTES.ncr}?detail=${record.sourceNcrId}`);
                    }
                  }}
                >
                  <span className="qms-code-mono">{record.sourceNcrCode}</span>
                </EntityLink>
              ) : (
                '独立发起'
              )}
            </span>
          </div>
          <div className="qms-kv-item">
            <span className="qms-kv-label">连续合格批次 / 退回次数</span>
            <span className="qms-kv-value qms-code-mono">
              {record.consecutivePassLots} / {QMS_SCAR_TARGET_PASS_LOTS} 批 · 退回 {record.rejectCount} 次
            </span>
          </div>
          <div className="qms-kv-item">
            <span className="qms-kv-label">整改截止时间</span>
            <span className="qms-kv-value qms-code-mono">
              {record.dueAt ? record.dueAt.slice(0, 10) : '未设定'}
              {isScarOverdue(record) ? '（已超期）' : ''}
            </span>
          </div>
          <div className="qms-kv-item">
            <span className="qms-kv-label">创建人 / 回复令牌</span>
            <span className="qms-kv-value">
              {record.createdByName || record.ownerName || roleLabel} ·{' '}
              {record.hasActiveReplyToken ? '有效令牌待使用' : '无有效令牌'}
            </span>
          </div>
        </div>

        <div className="qms-section-box">
          <h3 className="qms-section-title">供应异常问题描述</h3>
          <div>{record.problemDescription || '暂无问题描述'}</div>
          {record.sqeReviewNote && (
            <div className="qms-muted-text">最新 SQE 审核意见：{record.sqeReviewNote}</div>
          )}
          {record.status === 'cancelled' && record.cancelReason && (
            <div className="qms-muted-text">作废原因：{record.cancelReason}</div>
          )}
        </div>

        {(record.containmentAction || record.rootCause || record.correctiveAction || record.preventiveAction) && (
          <div className="qms-section-box">
            <h3 className="qms-section-title">供应商 8D 整改回复摘要</h3>
            <div className="qms-detail-kv">
              <div className="qms-kv-item">
                <span className="qms-kv-label">围堵措施 (D3)</span>
                <span className="qms-kv-value">{record.containmentAction || '—'}</span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">根因分析 (D4)</span>
                <span className="qms-kv-value">{record.rootCause || '—'}</span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">纠正措施 (D5/D6)</span>
                <span className="qms-kv-value">{record.correctiveAction || '—'}</span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">预防措施 (D7)</span>
                <span className="qms-kv-value">{record.preventiveAction || '—'}</span>
              </div>
            </div>
          </div>
        )}

        {capabilities.canManageScar && !isTerminal && (
          <div className="qms-inline-row">
            {(record.status === 'draft' || record.status === 'issued' || record.status === 'sqe_rejected') && (
              <Button size="sm" disabled={submitting} onClick={() => void handleIssueScar(record)}>
                <Send size={14} aria-hidden />
                {record.status === 'draft' ? '下发供应改善' : '重新签发外部令牌'}
              </Button>
            )}
            {record.status === 'verifying' && (
              <Button size="sm" disabled={submitting} onClick={() => void handleCloseScar(record)}>
                <CheckCircle2 size={14} aria-hidden />
                验证通过并结案
              </Button>
            )}
            <Button
              variant="destructive"
              size="sm"
              disabled={submitting}
              onClick={() => {
                setCancelTarget(record);
                setCancelReason('');
                setCancelReasonError(null);
              }}
            >
              <Ban size={14} aria-hidden />
              作废单据
            </Button>
          </div>
        )}

        {(record.status === 'issued' || record.status === 'sqe_rejected') && capabilities.canManageScar && (
          <div key={`reply-${record.id}`} className="qms-section-box" data-testid="qms-scar-reply-panel">
            <h3 className="qms-section-title">供应商 8D 整改回复录入（代录 / 持令牌提交）</h3>
            <div className="qms-form-stack">
              <div className="qms-field">
                <Label htmlFor="qms-scar-reply-token">一次性回复令牌（可选，内部代录可留空）</Label>
                <Input
                  id="qms-scar-reply-token"
                  value={activeReply.replyToken}
                  onChange={(e) =>
                    setReplyForm({ ...activeReply, scarId: record.id, replyToken: e.target.value, dirty: true })
                  }
                  placeholder="输入单据级一次性令牌或留空由 SQE 代录"
                />
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-scar-containment">围堵措施 (D3)</Label>
                <Textarea
                  id="qms-scar-containment"
                  rows={2}
                  value={activeReply.containmentAction}
                  onChange={(e) =>
                    setReplyForm({
                      ...activeReply,
                      scarId: record.id,
                      containmentAction: e.target.value,
                      dirty: true,
                    })
                  }
                  placeholder="说明在途品、库存品及客户端隔离挑选方案"
                />
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-scar-root-cause">根因分析 (D4)</Label>
                <Textarea
                  id="qms-scar-root-cause"
                  rows={2}
                  value={activeReply.rootCause}
                  onChange={(e) =>
                    setReplyForm({ ...activeReply, scarId: record.id, rootCause: e.target.value, dirty: true })
                  }
                  placeholder="说明发生原因与流出原因"
                />
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-scar-corrective">纠正措施 (D5/D6)</Label>
                <Textarea
                  id="qms-scar-corrective"
                  rows={2}
                  value={activeReply.correctiveAction}
                  onChange={(e) =>
                    setReplyForm({
                      ...activeReply,
                      scarId: record.id,
                      correctiveAction: e.target.value,
                      dirty: true,
                    })
                  }
                  placeholder="说明永久纠正措施与导入批次"
                />
              </div>
              <div className="qms-field">
                <Label htmlFor="qms-scar-preventive">预防措施 (D7)</Label>
                <Textarea
                  id="qms-scar-preventive"
                  rows={2}
                  value={activeReply.preventiveAction}
                  onChange={(e) =>
                    setReplyForm({
                      ...activeReply,
                      scarId: record.id,
                      preventiveAction: e.target.value,
                      dirty: true,
                    })
                  }
                  placeholder="说明控制计划、PFMEA 与防错固化方案"
                />
              </div>
              <div>
                <Button
                  size="sm"
                  disabled={
                    submitting ||
                    !activeReply.containmentAction.trim() ||
                    !activeReply.rootCause.trim() ||
                    !activeReply.correctiveAction.trim() ||
                    !activeReply.preventiveAction.trim()
                  }
                  onClick={() => void handleSubmitReply(record)}
                >
                  提交供应商 8D 回复
                </Button>
              </div>
            </div>
          </div>
        )}

        {record.status === 'supplier_replied' && capabilities.canManageScar && (
          <div key={`review-${record.id}`} className="qms-section-box" data-testid="qms-scar-review-panel">
            <h3 className="qms-section-title">SQE 整改审核</h3>
            <div className="qms-form-stack">
              <div className="qms-field">
                <Label htmlFor="qms-scar-review-note">SQE 审核意见（退回时必填不少于 2 个字）</Label>
                <Textarea
                  id="qms-scar-review-note"
                  rows={2}
                  value={activeReview.reviewNote}
                  onChange={(e) =>
                    setReviewForm({ scarId: record.id, reviewNote: e.target.value, dirty: true })
                  }
                  placeholder="填写对供应商 8D 措施的审核结论或退回整改要求"
                />
              </div>
              <div className="qms-inline-row">
                <Button
                  size="sm"
                  disabled={submitting}
                  onClick={() => void handleReviewScar(record, 'approve')}
                >
                  <ClipboardCheck size={14} aria-hidden />
                  审核通过（进入效果验证）
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={submitting || activeReview.reviewNote.trim().length < 2}
                  onClick={() => void handleReviewScar(record, 'reject')}
                >
                  <XCircle size={14} aria-hidden />
                  退回供应商重改
                </Button>
              </div>
            </div>
          </div>
        )}

        {record.status === 'verifying' && capabilities.canManageScar && (
          <div key={`lot-${record.id}`} className="qms-section-box" data-testid="qms-scar-lot-panel">
            <h3 className="qms-section-title">
              来料连续批次效果验证（当前 {record.consecutivePassLots} / {QMS_SCAR_TARGET_PASS_LOTS} 批）
            </h3>
            <div className="qms-form-stack">
              <div className="qms-form-row-2">
                <div className="qms-field">
                  <Label htmlFor="qms-scar-lot-no">来料批次号</Label>
                  <Input
                    id="qms-scar-lot-no"
                    value={activeLot.lotNo}
                    onChange={(e) =>
                      setLotForm({ ...activeLot, scarId: record.id, lotNo: e.target.value, dirty: true })
                    }
                    placeholder="例如 LOT-2026-V01"
                  />
                </div>
                <div className="qms-field">
                  <Label htmlFor="qms-scar-lot-note">检验备注</Label>
                  <Input
                    id="qms-scar-lot-note"
                    value={activeLot.note}
                    onChange={(e) =>
                      setLotForm({ ...activeLot, scarId: record.id, note: e.target.value, dirty: true })
                    }
                    placeholder="填写 IQC 抽检结果说明"
                  />
                </div>
              </div>
              <div className="qms-inline-row">
                <Button
                  size="sm"
                  disabled={submitting || !activeLot.lotNo.trim()}
                  onClick={() => void handleRecordLot(record, true)}
                >
                  <CheckCircle2 size={14} aria-hidden />
                  登记批次合格 (+1)
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={submitting || !activeLot.lotNo.trim()}
                  onClick={() => void handleRecordLot(record, false)}
                >
                  <XCircle size={14} aria-hidden />
                  登记批次不合格 (清零)
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const isFullDetail = fullDetailId !== null && inspectedRecord !== null;
  const hasActiveFilters = Boolean(search.trim() || statusFilter || overdueOnly);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <WorkbenchPage as="main" data-testid={isFullDetail ? 'qms-scar-full-detail' : 'qms-scar-page'}>
      <WorkbenchPageHeader
        title={isFullDetail ? `${inspectedRecord.scarCode} · ${inspectedRecord.title}` : '供应改善'}
        description={
          isFullDetail
            ? `供应改善（SCAR）全屏详情 · 当前身份：${roleLabel}`
            : `供应商异常下发、一次性令牌 8D 回复、SQE 审核与连续 3 批来料验证闭环 · 当前身份：${roleLabel}`
        }
        badge={
          isFullDetail ? (
            <StatusPill tone={scarStatusTone(inspectedRecord.status)}>
              {QMS_SCAR_STATUS_LABELS[inspectedRecord.status]}
            </StatusPill>
          ) : undefined
        }
        primaryAction={
          isFullDetail ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFullDetailId(null);
                setActiveId(null);
                setDetailData(null);
                setDetailError(null);
                resetRowForms(null);
              }}
            >
              <ArrowLeft size={14} aria-hidden />
              返回供应改善台账
            </Button>
          ) : capabilities.canManageScar ? (
            <Button size="sm" onClick={openCreateDrawer}>
              <Plus size={14} aria-hidden />
              新建供应改善
            </Button>
          ) : undefined
        }
      />

      {feedback && (
        <Alert variant={feedback.variant}>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      )}

      {isFullDetail ? (
        detailLoading && !matchedDetail ? (
          <WorkbenchLoading message="正在加载供应改善详情…" />
        ) : (
          renderDetailSections(inspectedRecord)
        )
      ) : error && !rows.length ? (
        <WorkbenchError message={error} retryLabel="重新加载" onRetry={() => void loadList()} />
      ) : (
        <div className="qms-table-shell" onClick={handleTableClick}>
          <WorkbenchDataTable
            label="供应商改善台账"
            rows={rows}
            columns={columns}
            rowKey={(row) => row.id}
            selected={(row) => selectedIds.has(row.id) || (drawerMode === 'view' && activeId === row.id)}
            loading={loading}
            error={error}
            onRetry={() => void loadList()}
            empty="当前筛选条件下暂无供应改善（SCAR）记录"
            pagination={
              <WorkbenchPagination
                label="供应改善台账分页"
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
                  'aria-label': '搜索 SCAR 单号、供应商、物料编码或关联 NCR',
                  placeholder: '搜索单号、供应商、物料编码或关联 NCR…',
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
                    <Label className="qms-inline-row">
                      <Switch
                        aria-label="仅看超期"
                        checked={overdueOnly}
                        onCheckedChange={(checked) => {
                          setOverdueOnly(checked);
                          setPage(1);
                        }}
                      />
                      <span>仅看超期</span>
                    </Label>
                  </>
                }
                hasActiveFilters={hasActiveFilters}
                onReset={() => {
                  setSearch('');
                  setStatusFilter('');
                  setOverdueOnly(false);
                  setPage(1);
                }}
                summary={`共 ${total} 条供应改善记录`}
              />
            }
          />
        </div>
      )}

      {!isFullDetail && (
        <>
          <BatchActionBar
            selectedCount={selectedIds.size}
            onClear={() => setSelectedIds(new Set())}
            drawerOpen={drawerMode !== 'closed'}
            actions={
              <span className="qms-muted-text">
                已勾选 {selectedIds.size} 条供应改善记录
              </span>
            }
          />

          <DetailDrawer
            open={drawerMode !== 'closed'}
            onOpenChange={(open) => {
              if (!open) {
                setDrawerMode('closed');
                setVersionConflict(null);
                setDetailData(null);
                setDetailError(null);
                setCreateDirty(false);
                resetRowForms(null);
              }
            }}
            title={
              drawerMode === 'create'
                ? '新建供应改善 (SCAR)'
                : inspectedRecord?.title ?? '供应改善详情'
            }
            code={drawerMode === 'view' ? inspectedRecord?.scarCode : undefined}
            status={
              drawerMode === 'view' && inspectedRecord ? (
                <StatusPill tone={scarStatusTone(inspectedRecord.status)}>
                  {QMS_SCAR_STATUS_LABELS[inspectedRecord.status]}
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
            dirty={isDrawerDirty}
            size="lg"
          >
            {drawerMode === 'create' ? (
              <form className="qms-form-stack" onSubmit={(e) => void handleCreateScar(e)}>
                <div className="qms-form-row-2">
                  <div className="qms-field">
                    <Label htmlFor="qms-scar-supplier-name">供应商名称</Label>
                    <Input
                      id="qms-scar-supplier-name"
                      required
                      value={createForm.supplierName}
                      onChange={(e) => {
                        setCreateForm((prev) => ({ ...prev, supplierName: e.target.value }));
                        setCreateDirty(true);
                      }}
                      placeholder="例如 华东精密结构件厂"
                    />
                  </div>
                  <div className="qms-field">
                    <Label htmlFor="qms-scar-supplier-code">供应商代码</Label>
                    <Input
                      id="qms-scar-supplier-code"
                      value={createForm.supplierCode}
                      onChange={(e) => {
                        setCreateForm((prev) => ({ ...prev, supplierCode: e.target.value }));
                        setCreateDirty(true);
                      }}
                      placeholder="例如 SUP-DEMO-01"
                    />
                  </div>
                </div>

                <div className="qms-form-row-2">
                  <div className="qms-field">
                    <Label htmlFor="qms-scar-part-code">物料编码（原样保存）</Label>
                    <Input
                      id="qms-scar-part-code"
                      value={createForm.partCode}
                      onChange={(e) => {
                        setCreateForm((prev) => ({ ...prev, partCode: e.target.value }));
                        setCreateDirty(true);
                      }}
                      placeholder="例如 MAT-SUP-001 或 18 位料号"
                    />
                  </div>
                  <div className="qms-field">
                    <Label htmlFor="qms-scar-source-ncr">关联来源 NCR ID（可选，自动继承料号与现象）</Label>
                    <Input
                      id="qms-scar-source-ncr"
                      type="number"
                      min={1}
                      value={createForm.sourceNcrId}
                      onChange={(e) => {
                        setCreateForm((prev) => ({ ...prev, sourceNcrId: e.target.value }));
                        setCreateDirty(true);
                      }}
                      placeholder="留空则独立发起"
                    />
                  </div>
                </div>

                <div className="qms-form-row-2">
                  <div className="qms-field">
                    <Label htmlFor="qms-scar-title">异常标题（可选）</Label>
                    <Input
                      id="qms-scar-title"
                      value={createForm.title}
                      onChange={(e) => {
                        setCreateForm((prev) => ({ ...prev, title: e.target.value }));
                        setCreateDirty(true);
                      }}
                      placeholder="简要概括来料异常主题"
                    />
                  </div>
                  <div className="qms-field">
                    <Label htmlFor="qms-scar-due">整改截止日期</Label>
                    <Input
                      id="qms-scar-due"
                      type="date"
                      value={createForm.dueDate}
                      onChange={(e) => {
                        setCreateForm((prev) => ({ ...prev, dueDate: e.target.value }));
                        setCreateDirty(true);
                      }}
                    />
                  </div>
                </div>

                <div className="qms-field">
                  <Label htmlFor="qms-scar-problem">供应异常问题描述</Label>
                  <Textarea
                    id="qms-scar-problem"
                    rows={3}
                    value={createForm.problemDescription}
                    onChange={(e) => {
                      setCreateForm((prev) => ({ ...prev, problemDescription: e.target.value }));
                      setCreateDirty(true);
                    }}
                    placeholder="描述来料不良现象、实测偏差与影响批次"
                  />
                </div>

                <div className="qms-inline-row">
                  <Button type="submit" disabled={submitting}>
                    创建供应改善单
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setDrawerMode('closed');
                      setCreateDirty(false);
                    }}
                  >
                    取消
                  </Button>
                </div>
              </form>
            ) : detailError ? (
              <WorkbenchError
                message={detailError}
                retryLabel="重试加载详情"
                onRetry={() => {
                  if (inspectedId !== null) void loadDetail(inspectedId);
                }}
              />
            ) : inspectedRecord ? (
              renderDetailSections(inspectedRecord)
            ) : (
              <WorkbenchLoading message="正在加载供应改善详情…" />
            )}
          </DetailDrawer>
        </>
      )}

      <ConfirmDangerDialog
        open={Boolean(cancelTarget)}
        onOpenChange={handleCancelDialogOpenChange}
        title="确认作废供应改善单"
        description={
          <div className="qms-void-reason-box">
            <span>作废后该供应改善单不可恢复，一次性令牌将立即失效并写入不可变审计日志。</span>
            <Label htmlFor="qms-scar-cancel-reason">作废原因（必填，至少 2 个字）</Label>
            <Textarea
              id="qms-scar-cancel-reason"
              rows={2}
              value={cancelReason}
              onChange={(e) => handleCancelReasonChange(e.target.value)}
              placeholder="请明确说明作废依据（不少于 2 个字）"
            />
            {cancelReasonError && (
              <span role="alert" className="qms-void-reason-error" data-testid="qms-scar-cancel-error">
                {cancelReasonError}
              </span>
            )}
          </div>
        }
        impactSummary={
          cancelTarget
            ? `作废 ${cancelTarget.scarCode}（供应商：${cancelTarget.supplierName}）将终止当前整改闭环并写入不可变审计日志。`
            : ''
        }
        confirmLabel="确认作废"
        loading={submitting}
        onConfirm={handleConfirmCancel}
      />
    </WorkbenchPage>
  );
}

export default ScarPage;

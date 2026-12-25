import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  CategoryTreeSidebar as ProductCategoryTree,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldDiffList,
  InlineEditableTable,
  type CategoryTreeNode,
  type FieldDiffEntry,
  type InlineEditableColumn,
  type InlineEditableRow,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Input,
  Label,
  Select,
  StatusPill,
  Switch,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
  toast,
} from '@soundworkbench/workbench-kit/patterns';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  GitBranch,
  Maximize2,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { DealRecord } from '../../api';
import {
  CURRENCY_OPTIONS,
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_TONES,
  defaultExpiryDate,
  exportQuote,
  fetchQuoteDetail,
  fetchQuoteProducts,
  formatMoney,
  formatSafeError,
  isAbortError,
  isQuotesConflict,
  isQuotesForbidden,
  isQuotesValidation,
  previewQuote,
  reviseQuote,
  saveQuote,
  sendQuote,
  submitQuote,
  toDateInputValue,
  voidQuote,
  type QuoteDetail,
  type QuoteDraftInput,
  type QuoteExportDocument,
  type QuotePreview,
  type QuoteProduct,
  type QuoteSummary,
} from './api';

export type QuoteDetailLoadState = 'idle' | 'loading' | 'ready' | 'error' | 'forbidden';
export type QuotePreviewState = 'idle' | 'pending' | 'ready' | 'error';

export interface QuoteEditorSession {
  mode: 'new' | 'existing';
  activeId: string | null;
  detailState: QuoteDetailLoadState;
  detailError: string | null;
  detailRecord: QuoteDetail | null;
  isMasked: boolean;
  draft: QuoteDraftInput;
  dirty: boolean;
  preview: QuotePreview | null;
  previewState: QuotePreviewState;
  previewError: string | null;
  saving: boolean;
  submitting: boolean;
  actionBusy: boolean;
  fieldError: string | null;
  staleConflict: boolean;
  latestForDiff: QuoteDetail | null;
  loadingLatest: boolean;
  blockedMessage: string | null;
  exportedDoc: QuoteExportDocument | null;
  sentDone: boolean;
  canEdit: boolean;
  canSubmit: boolean;
  canSave: boolean;
  openNew(dealId?: string): void;
  openExisting(summary: QuoteSummary): void;
  retryLoad(): void;
  reset(): void;
  updateDraft(updater: (prev: QuoteDraftInput) => QuoteDraftInput): void;
  addProductItem(product: QuoteProduct): void;
  addCustomSpecItem(): void;
  removeItem(itemId: string): void;
  commitLineCell(rowId: string, colKey: string, nextValue: string | number): void | Promise<void | boolean>;
  handleSave(): Promise<QuoteSummary | null>;
  handleSubmit(): Promise<void>;
  handleRevise(): Promise<void>;
  handleVoid(reason: string): Promise<boolean>;
  handleExport(): Promise<void>;
  handleSend(): Promise<void>;
  handleFetchLatestForDiff(): Promise<void>;
  adoptLatestVersion(): void;
}

let lineCounter = 0;
function nextLineId(): string {
  lineCounter += 1;
  return `line-${lineCounter}`;
}

function emptyDraft(dealId = ''): QuoteDraftInput {
  return {
    dealId,
    currency: 'CNY',
    taxIncluded: false,
    expiresAt: defaultExpiryDate(),
    items: [],
  };
}

function detailToDraft(detail: QuoteDetail): QuoteDraftInput {
  return {
    id: detail.id,
    lockVersion: detail.lockVersion,
    dealId: detail.dealId ?? '',
    currency: detail.currency || 'CNY',
    taxIncluded: Boolean(detail.taxIncluded),
    expiresAt: toDateInputValue(detail.expiresAt) || defaultExpiryDate(),
    items: (detail.items ?? []).map(item => ({
      id: nextLineId(),
      productCode: item.productCode ?? undefined,
      productLabel: item.product?.name ?? item.product?.model ?? item.productCode ?? undefined,
      spec: item.spec ?? undefined,
      qty: String(item.qty ?? 1),
      unitPrice: String(item.unitPrice ?? '0'),
      discount: String(item.discount ?? '1'),
      taxRate: String(item.taxRate ?? '0.13'),
      subtotal: item.subtotal,
    })),
  };
}

function isMaskedDetail(detail: QuoteDetail): boolean {
  return detail.dealId === undefined && detail.lockVersion === undefined && detail.items === undefined;
}

export function useQuoteEditorSession(options: {
  onMutated: () => void;
  onApproved: (dealId: string) => void;
}): QuoteEditorSession {
  const { onMutated, onApproved } = options;
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<QuoteDetailLoadState>('idle');
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRecord, setDetailRecord] = useState<QuoteDetail | null>(null);
  const [draft, setDraft] = useState<QuoteDraftInput>(() => emptyDraft());
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<QuotePreview | null>(null);
  const [previewState, setPreviewState] = useState<QuotePreviewState>('idle');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [staleConflict, setStaleConflict] = useState(false);
  const [latestForDiff, setLatestForDiff] = useState<QuoteDetail | null>(null);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
  const [exportedDoc, setExportedDoc] = useState<QuoteExportDocument | null>(null);
  const [sentDone, setSentDone] = useState(false);

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const draftRevisionRef = useRef(0);
  const mutatingRef = useRef(false);

  const clearPreviewState = useCallback(() => {
    previewSeqRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreview(null);
    setPreviewState('idle');
    setPreviewError(null);
  }, []);

  const clearRestricted = useCallback(() => {
    setDetailRecord(null);
    setDraft(emptyDraft());
    setDirty(false);
    draftRevisionRef.current += 1;
    setStaleConflict(false);
    setLatestForDiff(null);
    setBlockedMessage(null);
    setExportedDoc(null);
    setSentDone(false);
    clearPreviewState();
  }, [clearPreviewState]);

  const loadExistingById = useCallback((id: string) => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;

    clearPreviewState();
    setMode('existing');
    setActiveId(id);
    setDetailState('loading');
    setDetailError(null);
    setFieldError(null);
    setStaleConflict(false);
    setLatestForDiff(null);
    setBlockedMessage(null);
    setExportedDoc(null);
    setSentDone(false);
    setDirty(false);
    draftRevisionRef.current += 1;
    // Keep draft empty until full detail (with items) arrives from server.
    setDraft(emptyDraft());
    setDetailRecord(null);

    void fetchQuoteDetail(id, controller.signal).then(
      detail => {
        if (seq !== loadSeqRef.current) return;
        setDetailRecord(detail);
        if (isMaskedDetail(detail)) {
          setDraft(emptyDraft());
        } else {
          setDraft(detailToDraft(detail));
        }
        setDirty(false);
        draftRevisionRef.current += 1;
        setDetailState('ready');
      },
      error => {
        if (seq !== loadSeqRef.current || isAbortError(error)) return;
        if (isQuotesForbidden(error)) {
          clearRestricted();
          setDetailState('forbidden');
          setDetailError(formatSafeError(error));
          return;
        }
        setDetailRecord(null);
        setDraft(emptyDraft());
        setDirty(false);
        setDetailState('error');
        setDetailError(formatSafeError(error));
      },
    );
  }, [clearPreviewState, clearRestricted]);

  const openNew = useCallback((dealId = '') => {
    loadAbortRef.current?.abort();
    loadSeqRef.current += 1;
    clearRestricted();
    setMode('new');
    setActiveId(null);
    setDetailState('ready');
    setDetailError(null);
    setFieldError(null);
    draftRevisionRef.current += 1;
    setDraft(emptyDraft(dealId));
  }, [clearRestricted]);

  const openExisting = useCallback((summary: QuoteSummary) => {
    loadExistingById(summary.id);
  }, [loadExistingById]);

  const retryLoad = useCallback(() => {
    if (activeId) loadExistingById(activeId);
  }, [activeId, loadExistingById]);

  const reset = useCallback(() => {
    loadAbortRef.current?.abort();
    loadSeqRef.current += 1;
    clearRestricted();
    setActiveId(null);
    setDetailState('idle');
    setDetailError(null);
    setFieldError(null);
    draftRevisionRef.current += 1;
  }, [clearRestricted]);

  const isMasked = detailRecord !== null && isMaskedDetail(detailRecord);
  const canEdit = useMemo(() => {
    if (detailState !== 'ready' || isMasked) return false;
    if (mode === 'new') return true;
    return detailRecord?.status === 'draft' && Boolean(detailRecord.allowedActions?.includes('save'));
  }, [detailRecord, detailState, isMasked, mode]);

  const runPreview = useCallback((nextDraft: QuoteDraftInput) => {
    previewAbortRef.current?.abort();
    if (!nextDraft.dealId || !nextDraft.expiresAt || nextDraft.items.length === 0) {
      previewSeqRef.current += 1;
      setPreview(null);
      setPreviewState('idle');
      setPreviewError(null);
      return;
    }
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const seq = ++previewSeqRef.current;
    setPreviewState('pending');
    setPreviewError(null);

    void previewQuote(nextDraft, controller.signal).then(
      result => {
        if (seq !== previewSeqRef.current) return;
        setPreview(result);
        setPreviewState('ready');
        setPreviewError(null);
        setDraft(prev => ({
          ...prev,
          items: prev.items.map((item, idx) => ({
            ...item,
            subtotal: result.items[idx]?.subtotal ?? item.subtotal,
          })),
        }));
      },
      error => {
        if (seq !== previewSeqRef.current || isAbortError(error)) return;
        if (isQuotesForbidden(error)) {
          clearRestricted();
          setDetailState('forbidden');
          setDetailError(formatSafeError(error));
          return;
        }
        setPreviewState('error');
        setPreviewError(formatSafeError(error));
      },
    );
  }, [clearRestricted]);

  // Run initial server preview once an editable existing draft finishes loading with items.
  useEffect(() => {
    if (detailState === 'ready' && canEdit && mode === 'existing' && draft.items.length > 0 && previewState === 'idle') {
      runPreview(draft);
    }
  }, [canEdit, detailState, draft, mode, previewState, runPreview]);

  useEffect(() => {
    return () => {
      loadAbortRef.current?.abort();
      previewAbortRef.current?.abort();
    };
  }, []);

  const updateDraft = useCallback((updater: (prev: QuoteDraftInput) => QuoteDraftInput) => {
    if (!canEdit || saving || submitting || actionBusy || mutatingRef.current) return;
    setFieldError(null);
    setBlockedMessage(null);
    draftRevisionRef.current += 1;
    setDraft(prev => {
      const next = updater(prev);
      setDirty(true);
      runPreview(next);
      return next;
    });
  }, [actionBusy, canEdit, runPreview, saving, submitting]);

  const addProductItem = useCallback((product: QuoteProduct) => {
    updateDraft(prev => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: nextLineId(),
          productCode: product.productCode,
          productLabel: `${product.name}${product.model ? ` (${product.model})` : ''}`,
          qty: '1',
          unitPrice: '100',
          discount: '1',
          taxRate: '0.13',
        },
      ],
    }));
  }, [updateDraft]);

  const addCustomSpecItem = useCallback(() => {
    updateDraft(prev => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: nextLineId(),
          spec: '定制规格',
          qty: '1',
          unitPrice: '100',
          discount: '1',
          taxRate: '0.13',
        },
      ],
    }));
  }, [updateDraft]);

  const removeItem = useCallback((itemId: string) => {
    updateDraft(prev => ({
      ...prev,
      items: prev.items.filter(item => item.id !== itemId),
    }));
  }, [updateDraft]);

  const commitLineCell = useCallback((rowId: string, colKey: string, nextValue: string | number): void | Promise<void | boolean> => {
    if (!canEdit || saving || submitting || actionBusy || mutatingRef.current) return Promise.resolve(false);
    const raw = String(nextValue).trim();
    if (colKey === 'spec') {
      if (!raw) return Promise.resolve(false);
      updateDraft(prev => ({
        ...prev,
        items: prev.items.map(item => (item.id === rowId ? { ...item, productCode: undefined, productLabel: undefined, spec: raw } : item)),
      }));
      return;
    }
    const num = Number(raw);
    if (!Number.isFinite(num)) return Promise.resolve(false);
    if (colKey === 'qty' && num <= 0) return Promise.resolve(false);
    if (colKey === 'unitPrice' && num <= 0) return Promise.resolve(false);
    if (colKey === 'discount' && (num <= 0 || num > 1)) return Promise.resolve(false);
    if (colKey === 'taxRate' && (num < 0 || num >= 1)) return Promise.resolve(false);
    updateDraft(prev => ({
      ...prev,
      items: prev.items.map(item => (item.id === rowId ? { ...item, [colKey]: raw } : item)),
    }));
  }, [actionBusy, canEdit, saving, submitting, updateDraft]);

  const handleSave = useCallback(async (): Promise<QuoteSummary | null> => {
    if (!canEdit || detailState !== 'ready' || saving || submitting || actionBusy || mutatingRef.current) return null;
    if (!draft.dealId) {
      setFieldError('请先选择关联商机');
      return null;
    }
    if (!draft.expiresAt) {
      setFieldError('请填写报价有效期');
      return null;
    }
    if (draft.items.length === 0) {
      setFieldError('请至少添加一条报价行项目');
      return null;
    }
    const saveRevision = draftRevisionRef.current;
    mutatingRef.current = true;
    setSaving(true);
    setFieldError(null);
    setBlockedMessage(null);
    try {
      const saved = await saveQuote(draft);
      setMode('existing');
      setActiveId(saved.id);
      setDetailRecord(prev => ({ ...(prev ?? {}), ...saved, items: prev?.items }));
      setDraft(prev => ({ ...prev, id: saved.id, lockVersion: saved.lockVersion }));
      if (draftRevisionRef.current === saveRevision) {
        setDirty(false);
      }
      setStaleConflict(false);
      setLatestForDiff(null);
      toast.success('报价草稿已保存');
      onMutated();
      return saved;
    } catch (error) {
      if (isQuotesForbidden(error)) {
        clearRestricted();
        setDetailState('forbidden');
        setDetailError(formatSafeError(error));
        return null;
      }
      if (isQuotesConflict(error, 'STALE')) {
        setStaleConflict(true);
        return null;
      }
      if (isQuotesConflict(error, 'BLOCKED')) {
        setBlockedMessage(formatSafeError(error));
        if (draft.id) loadExistingById(draft.id);
        return null;
      }
      if (isQuotesValidation(error)) {
        setFieldError(formatSafeError(error));
        return null;
      }
      toast.error(formatSafeError(error));
      return null;
    } finally {
      mutatingRef.current = false;
      setSaving(false);
    }
  }, [actionBusy, canEdit, clearRestricted, detailState, draft, loadExistingById, onMutated, saving, submitting]);

  const canSave = detailState === 'ready' && canEdit && !saving && !submitting && !actionBusy;
  const canSubmit = useMemo(() => {
    if (detailState !== 'ready' || !canEdit || saving || submitting || actionBusy) return false;
    if (mode === 'existing' && !detailRecord?.allowedActions?.includes('submit')) return false;
    if (draft.items.length === 0 || !draft.dealId || !draft.expiresAt) return false;
    return previewState === 'ready';
  }, [actionBusy, canEdit, detailRecord, detailState, draft.dealId, draft.expiresAt, draft.items.length, mode, previewState, saving, submitting]);

  const handleSubmit = useCallback(async () => {
    if (!canSubmit || mutatingRef.current) return;
    mutatingRef.current = true;
    setSubmitting(true);
    setFieldError(null);
    setBlockedMessage(null);
    try {
      let targetId = draft.id;
      let targetLock = draft.lockVersion;
      if (!targetId || targetLock === undefined || dirty) {
        const saveRevision = draftRevisionRef.current;
        const saved = await saveQuote(draft);
        targetId = saved.id;
        targetLock = saved.lockVersion;
        setMode('existing');
        setActiveId(saved.id);
        setDetailRecord(prev => ({ ...(prev ?? {}), ...saved, items: prev?.items }));
        setDraft(prev => ({ ...prev, id: saved.id, lockVersion: saved.lockVersion }));
        if (draftRevisionRef.current !== saveRevision) {
          return;
        }
        setDirty(false);
      }
      if (!targetId || targetLock === undefined) return;
      const submitted = await submitQuote(targetId, targetLock);
      setDetailRecord(prev => ({ ...(prev ?? {}), ...submitted, items: prev?.items }));
      setDraft(prev => ({ ...prev, id: submitted.id, lockVersion: submitted.lockVersion }));
      setStaleConflict(false);
      setLatestForDiff(null);
      if (submitted.status === 'approved') {
        toast.success('报价单已确认生效');
        onApproved(submitted.dealId ?? draft.dealId);
      } else {
        toast.success('已提交底价特批，当前报价已冻结');
      }
      onMutated();
    } catch (error) {
      if (isQuotesForbidden(error)) {
        clearRestricted();
        setDetailState('forbidden');
        setDetailError(formatSafeError(error));
        return;
      }
      if (isQuotesConflict(error, 'STALE')) {
        setStaleConflict(true);
        return;
      }
      if (isQuotesConflict(error, 'BLOCKED')) {
        setBlockedMessage(formatSafeError(error));
        if (draft.id) loadExistingById(draft.id);
        return;
      }
      if (isQuotesValidation(error)) {
        setFieldError(formatSafeError(error));
        return;
      }
      toast.error(formatSafeError(error));
    } finally {
      mutatingRef.current = false;
      setSubmitting(false);
    }
  }, [canSubmit, clearRestricted, dirty, draft, loadExistingById, onApproved, onMutated]);

  const handleRevise = useCallback(async () => {
    if (detailState !== 'ready' || !detailRecord || detailRecord.lockVersion === undefined || actionBusy) return;
    setActionBusy(true);
    setBlockedMessage(null);
    try {
      const revised = await reviseQuote(detailRecord.id, detailRecord.lockVersion);
      toast.success(`已创建修订草稿 v${revised.versionNo}`);
      onMutated();
      loadExistingById(revised.id);
    } catch (error) {
      if (isQuotesForbidden(error)) {
        clearRestricted();
        setDetailState('forbidden');
        setDetailError(formatSafeError(error));
      } else if (isQuotesConflict(error, 'STALE')) {
        setStaleConflict(true);
      } else if (isQuotesConflict(error, 'BLOCKED')) {
        setBlockedMessage(formatSafeError(error));
        loadExistingById(detailRecord.id);
      } else {
        toast.error(formatSafeError(error));
      }
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, clearRestricted, detailRecord, detailState, loadExistingById, onMutated]);

  const handleVoid = useCallback(async (reason: string): Promise<boolean> => {
    if (detailState !== 'ready' || !detailRecord || detailRecord.lockVersion === undefined || actionBusy) return false;
    if (!reason.trim()) return false;
    setActionBusy(true);
    setBlockedMessage(null);
    try {
      const updated = await voidQuote(detailRecord.id, detailRecord.lockVersion, reason);
      setDetailRecord(prev => ({ ...(prev ?? {}), ...updated, items: prev?.items }));
      setDirty(false);
      toast.success('报价单已作废');
      onMutated();
      return true;
    } catch (error) {
      if (isQuotesForbidden(error)) {
        clearRestricted();
        setDetailState('forbidden');
        setDetailError(formatSafeError(error));
      } else if (isQuotesConflict(error, 'STALE')) {
        setStaleConflict(true);
      } else if (isQuotesConflict(error, 'BLOCKED')) {
        setBlockedMessage(formatSafeError(error));
        loadExistingById(detailRecord.id);
      } else {
        toast.error(formatSafeError(error));
      }
      return false;
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, clearRestricted, detailRecord, detailState, loadExistingById, onMutated]);

  const handleExport = useCallback(async () => {
    if (detailState !== 'ready' || !detailRecord || detailRecord.lockVersion === undefined || actionBusy) return;
    setActionBusy(true);
    setBlockedMessage(null);
    try {
      const doc = await exportQuote(detailRecord.id, detailRecord.lockVersion);
      setExportedDoc(doc);
      toast.success('已生成服务端正式报价文档');
    } catch (error) {
      if (isQuotesForbidden(error)) {
        clearRestricted();
        setDetailState('forbidden');
        setDetailError(formatSafeError(error));
      } else if (isQuotesConflict(error, 'BLOCKED')) {
        setBlockedMessage(formatSafeError(error));
        loadExistingById(detailRecord.id);
      } else if (isQuotesConflict(error, 'STALE')) {
        setStaleConflict(true);
      } else {
        toast.error(formatSafeError(error));
      }
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, clearRestricted, detailRecord, detailState, loadExistingById]);

  const handleSend = useCallback(async () => {
    if (detailState !== 'ready' || !detailRecord || detailRecord.lockVersion === undefined || actionBusy) return;
    setActionBusy(true);
    setBlockedMessage(null);
    try {
      await sendQuote(detailRecord.id, detailRecord.lockVersion);
      setSentDone(true);
      toast.success('报价单已通过服务端正式发出');
      onMutated();
    } catch (error) {
      if (isQuotesForbidden(error)) {
        clearRestricted();
        setDetailState('forbidden');
        setDetailError(formatSafeError(error));
      } else if (isQuotesConflict(error, 'BLOCKED')) {
        setBlockedMessage(formatSafeError(error));
        loadExistingById(detailRecord.id);
      } else if (isQuotesConflict(error, 'STALE')) {
        setStaleConflict(true);
      } else {
        toast.error(formatSafeError(error));
      }
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, clearRestricted, detailRecord, detailState, loadExistingById, onMutated]);

  const handleFetchLatestForDiff = useCallback(async () => {
    const id = draft.id ?? activeId;
    if (!id || loadingLatest) return;
    setLoadingLatest(true);
    try {
      const latest = await fetchQuoteDetail(id);
      setLatestForDiff(latest);
    } catch (error) {
      toast.error(formatSafeError(error));
    } finally {
      setLoadingLatest(false);
    }
  }, [activeId, draft.id, loadingLatest]);

  const adoptLatestVersion = useCallback(() => {
    if (!latestForDiff) return;
    setDetailRecord(latestForDiff);
    if (!isMaskedDetail(latestForDiff)) {
      const next = detailToDraft(latestForDiff);
      setDraft(next);
      runPreview(next);
    }
    setDirty(false);
    draftRevisionRef.current += 1;
    setStaleConflict(false);
    setLatestForDiff(null);
  }, [latestForDiff, runPreview]);

  return {
    mode,
    activeId,
    detailState,
    detailError,
    detailRecord,
    isMasked,
    draft,
    dirty,
    preview,
    previewState,
    previewError,
    saving,
    submitting,
    actionBusy,
    fieldError,
    staleConflict,
    latestForDiff,
    loadingLatest,
    blockedMessage,
    exportedDoc,
    sentDone,
    canEdit,
    canSubmit,
    canSave,
    openNew,
    openExisting,
    retryLoad,
    reset,
    updateDraft,
    addProductItem,
    addCustomSpecItem,
    removeItem,
    commitLineCell,
    handleSave,
    handleSubmit,
    handleRevise,
    handleVoid,
    handleExport,
    handleSend,
    handleFetchLatestForDiff,
    adoptLatestVersion,
  };
}

export interface QuoteEditorProps {
  session: QuoteEditorSession;
  deals: readonly DealRecord[];
  versions?: readonly QuoteSummary[];
  fullPage?: boolean;
  onExpandFullPage?: () => void;
  onExitFullPage?: () => void;
  onSelectVersion?: (summary: QuoteSummary) => void;
}

export function QuoteEditor({
  session,
  deals,
  versions = [],
  fullPage = false,
  onExpandFullPage,
  onExitFullPage,
  onSelectVersion,
}: QuoteEditorProps) {
  const [products, setProducts] = useState<QuoteProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [selectedLine, setSelectedLine] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  const {
    mode,
    detailState,
    detailError,
    detailRecord,
    isMasked,
    draft,
    preview,
    previewState,
    previewError,
    saving,
    submitting,
    actionBusy,
    fieldError,
    staleConflict,
    latestForDiff,
    loadingLatest,
    blockedMessage,
    exportedDoc,
    sentDone,
    canEdit,
    canSave,
    canSubmit,
  } = session;

  const loadProducts = useCallback(() => {
    setProductsLoading(true);
    setProductsError(null);
    void fetchQuoteProducts({
      line: selectedLine === 'all' ? undefined : selectedLine,
      category: selectedCategory === 'all' ? undefined : selectedCategory,
    }).then(
      res => {
        setProducts(res.rows ?? []);
        setProductsLoading(false);
      },
      err => {
        setProductsError(formatSafeError(err));
        setProductsLoading(false);
      },
    );
  }, [selectedCategory, selectedLine]);

  useEffect(() => {
    if (detailState === 'ready' && canEdit) {
      loadProducts();
    }
  }, [canEdit, detailState, loadProducts]);

  const productLines = useMemo(() => {
    const set = new Set(products.map(p => p.line).filter(Boolean));
    return [{ value: 'all', label: '全部产品线' }, ...[...set].sort().map(v => ({ value: v, label: v }))];
  }, [products]);

  const productCategories = useMemo(() => {
    const set = new Set(products.map(p => p.category).filter(Boolean));
    return [{ value: 'all', label: '全部分类' }, ...[...set].sort().map(v => ({ value: v, label: v }))];
  }, [products]);

  const treeNodes = useMemo<CategoryTreeNode[]>(() => {
    const byLine = new Map<string, Map<string, QuoteProduct[]>>();
    for (const product of products) {
      const catMap = byLine.get(product.line) ?? new Map<string, QuoteProduct[]>();
      const list = catMap.get(product.category) ?? [];
      list.push(product);
      catMap.set(product.category, list);
      byLine.set(product.line, catMap);
    }
    return [...byLine.entries()].map(([line, catMap]) => ({
      id: `line:${line}`,
      label: line,
      selectable: false,
      children: [...catMap.entries()].map(([category, items]) => ({
        id: `cat:${line}:${category}`,
        label: category,
        count: items.length,
        selectable: false,
        children: items.map(item => ({
          id: `prod:${item.productCode}`,
          label: item.model ? `${item.name} · ${item.model}` : item.name,
          badge: item.productCode,
          keywords: [item.productCode, item.model ?? '', item.name],
        })),
      })),
    }));
  }, [products]);

  const productByCode = useMemo(
    () => new Map(products.map(product => [product.productCode, product])),
    [products],
  );

  const selectedDeal = useMemo(
    () => deals.find(deal => deal.id === draft.dealId),
    [deals, draft.dealId],
  );

  const dealOptions = useMemo(() => {
    const list = deals.map(deal => ({
      value: deal.id,
      label: `${deal.name}${deal.account?.name ? ` · ${deal.account.name}` : ''}`,
    }));
    if (draft.dealId && !list.some(item => item.value === draft.dealId)) {
      list.unshift({ value: draft.dealId, label: `商机 #${draft.dealId}` });
    }
    return list;
  }, [deals, draft.dealId]);

  const isMutating = saving || submitting || actionBusy;
  const editableNow = canEdit && !isMutating;

  const lineColumns = useMemo<InlineEditableColumn[]>(() => [
    {
      key: 'spec',
      label: '产品 / 规格',
      editable: editableNow,
      inputType: 'text',
      validate: value => (value.trim() ? null : '规格不能为空'),
    },
    {
      key: 'qty',
      label: '数量',
      align: 'right',
      editable: editableNow,
      inputType: 'number',
      validate: value => (Number(value) > 0 ? null : '数量需大于 0'),
    },
    {
      key: 'unitPrice',
      label: '单价',
      align: 'right',
      editable: editableNow,
      inputType: 'number',
      validate: value => (Number(value) > 0 ? null : '单价需大于 0'),
    },
    {
      key: 'discount',
      label: '折扣系数',
      align: 'right',
      editable: editableNow,
      inputType: 'number',
      validate: value => {
        const n = Number(value);
        return n > 0 && n <= 1 ? null : '折扣系数须在 (0, 1] 区间';
      },
    },
    {
      key: 'taxRate',
      label: '税率',
      align: 'right',
      editable: editableNow,
      inputType: 'number',
      validate: value => {
        const n = Number(value);
        return n >= 0 && n < 1 ? null : '税率须在 [0, 1) 区间';
      },
    },
    {
      key: 'subtotal',
      label: '行小计',
      align: 'right',
      editable: false,
    },
  ], [editableNow]);

  const lineRows = useMemo<InlineEditableRow[]>(() => draft.items.map(item => ({
    id: item.id,
    values: {
      spec: item.productLabel ?? item.productCode ?? item.spec ?? '',
      qty: item.qty,
      unitPrice: item.unitPrice,
      discount: item.discount,
      taxRate: item.taxRate,
      subtotal: item.subtotal ?? '--',
    },
  })), [draft.items]);

  const diffEntries = useMemo<FieldDiffEntry[]>(() => {
    if (!latestForDiff) return [];
    return [
      { field: '锁版本', before: `v${draft.lockVersion ?? '-'}`, after: `v${latestForDiff.lockVersion ?? '-'}` },
      { field: '状态', before: QUOTE_STATUS_LABELS[detailRecord?.status ?? 'draft'], after: QUOTE_STATUS_LABELS[latestForDiff.status] },
      { field: '币种', before: draft.currency, after: latestForDiff.currency },
      { field: '有效期', before: draft.expiresAt, after: toDateInputValue(latestForDiff.expiresAt) },
      { field: '行项目数', before: `${draft.items.length} 行`, after: `${latestForDiff.items?.length ?? 0} 行` },
      { field: '含税总额', before: preview?.grossTotal ?? detailRecord?.grossTotal ?? '--', after: latestForDiff.grossTotal },
    ];
  }, [detailRecord, draft.currency, draft.expiresAt, draft.items.length, draft.lockVersion, latestForDiff, preview?.grossTotal]);

  const requiresApproval = preview?.requiresApproval ?? detailRecord?.requiresApproval ?? false;
  const approvalLevel = preview?.approvalLevel ?? detailRecord?.approvalLevel ?? 0;
  const displayNet = preview?.netTotal ?? detailRecord?.netTotal ?? '--';
  const displayGross = preview?.grossTotal ?? detailRecord?.grossTotal ?? '--';
  const displayCurrency = preview?.currency ?? draft.currency ?? detailRecord?.currency ?? 'CNY';

  const canRevise = detailState === 'ready' && !isMasked && detailRecord?.status === 'approved' && detailRecord.allowedActions.includes('revise');
  const canVoid = detailState === 'ready' && !isMasked && (detailRecord?.status === 'draft' || detailRecord?.status === 'approved') && detailRecord.allowedActions.includes('void');
  const canExport = detailState === 'ready' && !isMasked && detailRecord?.status === 'approved' && detailRecord.allowedActions.includes('export');
  const canSend = detailState === 'ready' && !isMasked && detailRecord?.status === 'approved' && detailRecord.allowedActions.includes('send');

  if (detailState === 'loading') {
    return (
      <div className="flex flex-col gap-4" data-testid="quote-editor-loading">
        <WorkbenchLoading message="正在加载报价单完整明细…" />
        <div className="flex items-center justify-end gap-2 border-t border-[var(--sw-border)] pt-3">
          <Button variant="outline" disabled>保存草稿</Button>
          <Button variant="default" disabled>提交确认</Button>
        </div>
      </div>
    );
  }

  if (detailState === 'forbidden') {
    return (
      <div data-testid="quote-editor-forbidden">
        <WorkbenchForbidden message={detailError ?? '当前账号暂无访问该报价单的权限'} />
      </div>
    );
  }

  if (detailState === 'error') {
    return (
      <div className="flex flex-col gap-4" data-testid="quote-editor-error">
        <WorkbenchError
          message={detailError ?? '报价单明细加载失败，已暂停编辑以防止覆盖原行项目'}
          retryLabel="重试"
          onRetry={session.retryLoad}
        />
        <div className="flex items-center justify-end gap-2 border-t border-[var(--sw-border)] pt-3">
          <Button variant="outline" disabled>保存草稿</Button>
          <Button variant="default" disabled>提交确认</Button>
        </div>
      </div>
    );
  }

  if (isMasked && detailRecord) {
    return (
      <div className="flex flex-col gap-3 rounded-md border border-[var(--sw-border)] bg-[var(--sw-surface)] p-4" data-testid="quote-masked-view">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[13px] font-medium tabular-nums">{detailRecord.quoteNo}</span>
          <StatusPill tone={QUOTE_STATUS_TONES[detailRecord.status]}>{QUOTE_STATUS_LABELS[detailRecord.status]}</StatusPill>
        </div>
        <div className="grid grid-cols-2 gap-3 text-[13px]">
          <div><span className="text-[var(--sw-muted-text)]">版本：</span><span className="tabular-nums">v{detailRecord.versionNo}</span></div>
          <div><span className="text-[var(--sw-muted-text)]">币种：</span>{detailRecord.currency}</div>
          <div><span className="text-[var(--sw-muted-text)]">不含税总额：</span><span className="tabular-nums">{formatMoney(detailRecord.netTotal, detailRecord.currency)}</span></div>
          <div><span className="text-[var(--sw-muted-text)]">含税总额：</span><span className="tabular-nums">{formatMoney(detailRecord.grossTotal, detailRecord.currency)}</span></div>
          <div><span className="text-[var(--sw-muted-text)]">有效期至：</span><span className="tabular-nums">{toDateInputValue(detailRecord.expiresAt)}</span></div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="quote-editor-ready">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {fullPage && onExitFullPage && (
            <Button variant="ghost" size="sm" onClick={onExitFullPage}>
              <ArrowLeft size={14} aria-hidden />
              返回列表
            </Button>
          )}
          {detailRecord && (
            <>
              <span className="font-mono text-[13px] font-medium tabular-nums">{detailRecord.quoteNo}</span>
              <Badge variant="outline" className="tabular-nums">v{detailRecord.versionNo}</Badge>
              <StatusPill tone={QUOTE_STATUS_TONES[detailRecord.status]}>{QUOTE_STATUS_LABELS[detailRecord.status]}</StatusPill>
            </>
          )}
          {mode === 'new' && <Badge variant="secondary">新建报价草稿</Badge>}
        </div>
        <div className="flex items-center gap-2">
          {versions.length > 1 && onSelectVersion && (
            <Select
              label="切换版本"
              value={detailRecord?.id ?? ''}
              disabled={isMutating}
              options={versions.map(v => ({
                value: v.id,
                label: `v${v.versionNo} · ${QUOTE_STATUS_LABELS[v.status]}`,
              }))}
              onValueChange={id => {
                const target = versions.find(v => v.id === id);
                if (target) onSelectVersion(target);
              }}
            />
          )}
          {!fullPage && onExpandFullPage && (
            <Button variant="outline" size="sm" onClick={onExpandFullPage}>
              <Maximize2 size={14} aria-hidden />
              整页编辑
            </Button>
          )}
          {canVoid && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={actionBusy}>更多</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setVoidOpen(true)}>作废报价单</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {detailRecord?.status === 'pending' && (
        <Alert>
          <ShieldAlert size={16} aria-hidden />
          <AlertTitle>审批中（已冻结）</AlertTitle>
          <AlertDescription>当前报价单已进入原生审批流程，等待审批完成后生效，审批期间不可修改或发出。</AlertDescription>
        </Alert>
      )}

      {detailRecord?.status === 'draft' && detailRecord.reason && (
        <Alert variant="destructive">
          <AlertTriangle size={16} aria-hidden />
          <AlertTitle>审批已驳回，可修改后重新提交</AlertTitle>
          <AlertDescription>驳回原因：{detailRecord.reason}</AlertDescription>
        </Alert>
      )}

      {requiresApproval && detailRecord?.status !== 'approved' && (
        <Alert data-testid="floor-approval-banner">
          <ShieldAlert size={16} aria-hidden />
          <AlertTitle>触发底价特批</AlertTitle>
          <AlertDescription>当前报价需经 L{approvalLevel} 审批，主操作已切换为「提交特批」。</AlertDescription>
        </Alert>
      )}

      {staleConflict && (
        <Alert variant="destructive" data-testid="quote-stale-alert">
          <AlertTriangle size={16} aria-hidden />
          <AlertTitle>版本冲突，已保留当前输入</AlertTitle>
          <AlertDescription>
            服务器端报价单已被更新，未自动覆盖您的修改。请拉取最新版本对比后决定是否采用。
          </AlertDescription>
          <div className="mt-2 flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={loadingLatest} onClick={() => void session.handleFetchLatestForDiff()}>
              <RefreshCw size={14} aria-hidden />
              拉取最新版本对比
            </Button>
            {latestForDiff && (
              <Button variant="outline" size="sm" onClick={session.adoptLatestVersion}>
                采用最新版本
              </Button>
            )}
          </div>
        </Alert>
      )}

      {latestForDiff && (
        <div className="rounded-md border border-[var(--sw-border)] bg-[var(--sw-surface)] p-3" data-testid="quote-version-diff">
          <div className="mb-2 text-[13px] font-medium">本地草稿与服务器最新版本对比</div>
          <FieldDiffList entries={diffEntries} />
        </div>
      )}

      {blockedMessage && (
        <Alert variant="destructive" data-testid="quote-blocked-alert">
          <AlertTriangle size={16} aria-hidden />
          <AlertTitle>状态限制</AlertTitle>
          <AlertDescription>{blockedMessage}</AlertDescription>
        </Alert>
      )}

      {fieldError && (
        <Alert variant="destructive" data-testid="quote-field-error">
          <AlertDescription>{fieldError}</AlertDescription>
        </Alert>
      )}

      {previewState === 'error' && previewError && (
        <Alert variant="destructive" data-testid="quote-preview-error">
          <AlertDescription>服务端复算失败：{previewError}。复算通过前禁止提交。</AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-3 rounded-md border border-[var(--sw-border)] bg-[var(--sw-surface)] p-3 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="quote-deal-select">关联商机</Label>
          <Select
            id="quote-deal-select"
            label="选择关联商机"
            value={draft.dealId}
            options={dealOptions}
            disabled={!editableNow || mode === 'existing'}
            onValueChange={dealId => session.updateDraft(prev => ({ ...prev, dealId }))}
          />
          {selectedDeal?.account?.name && (
            <span className="text-xs text-[var(--sw-muted-text)]">关联客户：{selectedDeal.account.name}</span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="quote-currency-select">报价币种</Label>
          <Select
            id="quote-currency-select"
            label="选择币种"
            value={draft.currency}
            options={CURRENCY_OPTIONS}
            disabled={!editableNow}
            onValueChange={currency => session.updateDraft(prev => ({ ...prev, currency }))}
          />
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="quote-expires-input">有效期至</Label>
          <Input
            id="quote-expires-input"
            type="date"
            value={draft.expiresAt}
            disabled={!editableNow}
            onChange={event => session.updateDraft(prev => ({ ...prev, expiresAt: event.target.value }))}
          />
        </div>

        <div className="flex items-center justify-between rounded-md border border-[var(--sw-border)] px-3 py-2">
          <div className="flex flex-col">
            <span className="text-[13px] font-medium">单价计税口径</span>
            <span className="text-xs text-[var(--sw-muted-text)]">
              {draft.taxIncluded ? '含税单价（倒推不含税）' : '不含税单价（正算含税）'}
            </span>
          </div>
          <Switch
            aria-label="单价含税"
            checked={draft.taxIncluded}
            disabled={!editableNow}
            onCheckedChange={checked => session.updateDraft(prev => ({ ...prev, taxIncluded: Boolean(checked) }))}
          />
        </div>
      </div>

      <div className={fullPage ? 'grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]' : 'flex flex-col gap-4'}>
        {canEdit && (
          <div className="flex flex-col gap-2 rounded-md border border-[var(--sw-border)] bg-[var(--sw-surface)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium">只读产品树</span>
              <Button variant="outline" size="sm" disabled={!editableNow} onClick={session.addCustomSpecItem}>
                <Plus size={14} aria-hidden />
                非标规格
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Select
                label="产品线筛选"
                value={selectedLine}
                options={productLines}
                onValueChange={setSelectedLine}
              />
              <Select
                label="产品分类筛选"
                value={selectedCategory}
                options={productCategories}
                onValueChange={setSelectedCategory}
              />
            </div>
            <ProductCategoryTree
              title="选择产品型号"
              nodes={treeNodes}
              selectedId={selectedNodeId}
              searchable
              searchPlaceholder="检索产品编码或型号"
              loading={productsLoading}
              error={productsError}
              onRetry={loadProducts}
              emptyMessage="暂无可选产品"
              onSelect={id => {
                if (!editableNow) return;
                setSelectedNodeId(id);
                if (id && id.startsWith('prod:')) {
                  const product = productByCode.get(id.slice(5));
                  if (product) session.addProductItem(product);
                }
              }}
            />
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-[var(--sw-border)] bg-[var(--sw-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium">报价行项目</span>
            <span className="text-xs text-[var(--sw-muted-text)]">
              {previewState === 'pending' ? '服务端复算中…' : `共 ${draft.items.length} 行 · 币种 ${displayCurrency}`}
            </span>
          </div>
          <InlineEditableTable
            aria-label="报价行项目"
            columns={lineColumns}
            rows={lineRows}
            readOnly={!editableNow}
            onCommitCell={session.commitLineCell}
            rowActionsLabel="移除"
            renderRowActions={canEdit ? (row => (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`移除行 ${row.id}`}
                disabled={!editableNow}
                onClick={() => session.removeItem(row.id)}
              >
                <Trash2 size={14} aria-hidden />
              </Button>
            )) : undefined}
          />
          <button
            type="button"
            className="inline-flex items-center gap-1 self-start text-xs text-[var(--sw-muted-text)]"
            onClick={() => setShowBreakdown(prev => !prev)}
          >
            {showBreakdown ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
            {showBreakdown ? '收起计价细项' : '展开计价细项'}
          </button>
          {showBreakdown && (
            <div className="rounded-md border border-[var(--sw-border)] bg-[var(--sw-muted-surface)] p-2 text-xs text-[var(--sw-muted-text)]">
              行小计 = 数量 × 单价 × 折扣系数，行级四舍五入后汇总；全部合计以服务端复算结果为准。
            </div>
          )}
        </div>
      </div>

      {exportedDoc && (
        <Alert data-testid="quote-export-result">
          <AlertTitle>已生成正式报价单导出数据</AlertTitle>
          <AlertDescription>
            单号 {exportedDoc.quoteNo} v{exportedDoc.versionNo} · 含税总额 {formatMoney(exportedDoc.grossTotal, exportedDoc.currency)} · 共 {exportedDoc.items.length} 行。
          </AlertDescription>
        </Alert>
      )}

      {sentDone && (
        <Alert data-testid="quote-send-result">
          <AlertTitle>正式发出已受理</AlertTitle>
          <AlertDescription>服务端已完成正式报价单发出登记。</AlertDescription>
        </Alert>
      )}

      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sw-border)] bg-[var(--sw-surface)] pt-3">
        <div className="flex flex-wrap items-center gap-4 text-[13px]">
          <div>
            <span className="text-[var(--sw-muted-text)]">不含税总额：</span>
            <strong className="tabular-nums" data-testid="quote-net-total">{formatMoney(displayNet, displayCurrency)}</strong>
          </div>
          <div>
            <span className="text-[var(--sw-muted-text)]">含税总额：</span>
            <strong className="tabular-nums" data-testid="quote-gross-total">{formatMoney(displayGross, displayCurrency)}</strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <>
              <Button variant="outline" disabled={!canSave} onClick={() => void session.handleSave()}>
                {saving ? '保存中…' : '保存草稿'}
              </Button>
              <Button variant="default" disabled={!canSubmit} onClick={() => void session.handleSubmit()}>
                {submitting ? '提交中…' : requiresApproval ? '提交特批' : '提交确认'}
              </Button>
            </>
          )}
          {canRevise && (
            <Button variant="outline" disabled={actionBusy} onClick={() => void session.handleRevise()}>
              <GitBranch size={14} aria-hidden />
              修订新版本
            </Button>
          )}
          {canExport && (
            <Button variant="outline" disabled={actionBusy} onClick={() => void session.handleExport()}>
              <Download size={14} aria-hidden />
              正式导出
            </Button>
          )}
          {canSend && (
            <Button variant="default" disabled={actionBusy} onClick={() => void session.handleSend()}>
              <Send size={14} aria-hidden />
              正式发出
            </Button>
          )}
        </div>
      </div>

      <AlertDialog open={voidOpen} onOpenChange={setVoidOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认作废该报价单？</AlertDialogTitle>
            <AlertDialogDescription>作废后报价单不可恢复，请填写作废原因。</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-1 py-2">
            <Label htmlFor="quote-void-reason">作废原因</Label>
            <Input
              id="quote-void-reason"
              value={voidReason}
              placeholder="请输入作废原因"
              onChange={event => setVoidReason(event.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setVoidReason('')}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={!voidReason.trim() || actionBusy}
              onClick={async event => {
                event.preventDefault();
                const ok = await session.handleVoid(voidReason);
                if (ok) {
                  setVoidOpen(false);
                  setVoidReason('');
                }
              }}
            >
              确认作废
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

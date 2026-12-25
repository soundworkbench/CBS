import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CategoryTreeSidebar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldDiffList,
  type FieldDiffEntry,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  CellEmpty,
  ConfirmDangerDialog,
  Input,
  Label,
  Select,
  StatusPill,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import { ArrowLeft, ChevronDown, ChevronUp, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import type { DealRecord } from '../../api';
import {
  describeQuoteError,
  exportQuote,
  getQuote,
  isConflictCode,
  isForbiddenError,
  isUnauthorizedError,
  isValidationError,
  previewQuote,
  reviseQuote,
  saveQuote,
  sendQuote,
  submitQuote,
  voidQuote,
} from './api';
import {
  buildProductTreeNodes,
  CURRENCY_OPTIONS,
  defaultExpiryDate,
  formatIsoDate,
  hasAction,
  QUOTE_STATUS_META,
  toEndOfDayIso,
  type QuoteExportDocument,
  type QuoteItemInput,
  type QuotePreview,
  type QuoteProduct,
  type QuoteRecord,
} from './types';

interface EditableLine extends QuoteItemInput {
  key: string;
  label: string;
}

export interface QuoteEditorProps {
  quoteId?: string;
  initialDealId?: string;
  deals: readonly DealRecord[];
  products: readonly QuoteProduct[];
  listAllowedActions: readonly string[];
  readOnly: boolean;
  onBack: () => void;
  onMutated: (record: QuoteRecord) => void;
  onRevised: (record: QuoteRecord) => void;
  onQuoteApproved: (dealId: string) => void;
  onUnauthorized: () => void;
  onForbidden: () => void;
}

function toEditableLines(quote: QuoteRecord, products: readonly QuoteProduct[]): EditableLine[] {
  const byCode = new Map(products.map(p => [p.productCode, p]));
  return (quote.items ?? []).map((item, idx) => {
    const matched = item.productCode ? item.product ?? byCode.get(item.productCode) : null;
    return {
      key: `line-${idx + 1}`,
      label: item.productCode
        ? matched
          ? `${matched.model ?? matched.productCode} · ${matched.name}`
          : item.productCode
        : '非标定制',
      productCode: item.productCode ?? null,
      spec: item.spec ?? null,
      qty: String(item.qty),
      unitPrice: String(item.unitPrice),
      discount: String(item.discount),
      taxRate: String(item.taxRate),
    };
  });
}

function validateLines(lines: readonly EditableLine[]): Record<string, string> {
  const errors: Record<string, string> = {};
  if (lines.length === 0) {
    errors.items = '请至少添加一项报价明细';
    return errors;
  }
  lines.forEach((line, index) => {
    const prefix = `item-${index}`;
    if (!line.productCode && !line.spec?.trim()) {
      errors[`${prefix}-spec`] = '非标明细必须填写规格说明';
    }
    const qty = Number(line.qty);
    if (!line.qty.trim() || !Number.isFinite(qty) || qty <= 0) {
      errors[`${prefix}-qty`] = '数量须大于 0';
    }
    const price = Number(line.unitPrice);
    if (!line.unitPrice.trim() || !Number.isFinite(price) || price <= 0) {
      errors[`${prefix}-unitPrice`] = '单价须大于 0';
    }
    const discount = Number(line.discount);
    if (!line.discount.trim() || !Number.isFinite(discount) || discount <= 0 || discount > 1) {
      errors[`${prefix}-discount`] = '折扣系数须在 0 到 1 之间';
    }
    const taxRate = Number(line.taxRate);
    if (!line.taxRate.trim() || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) {
      errors[`${prefix}-taxRate`] = '税率须在 0 到 1 之间';
    }
  });
  return errors;
}

export function QuoteEditor({
  quoteId,
  initialDealId,
  deals,
  products,
  listAllowedActions,
  readOnly,
  onBack,
  onMutated,
  onRevised,
  onQuoteApproved,
  onUnauthorized,
  onForbidden,
}: QuoteEditorProps) {
  const mountedRef = useRef(true);
  const sessionEpochRef = useRef(0);
  const previewSeqRef = useRef(0);
  const lineSeqRef = useRef(1);

  const isCurrentSession = useCallback(
    (epoch: number) => mountedRef.current && sessionEpochRef.current === epoch,
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionEpochRef.current += 1;
    };
  }, []);

  const [detailState, setDetailState] = useState<'loading' | 'ready' | 'error'>(
    quoteId ? 'loading' : 'ready',
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [quote, setQuote] = useState<QuoteRecord | null>(null);

  const [dealId, setDealId] = useState<string>(initialDealId ?? '');
  const [currency, setCurrency] = useState<string>('CNY');
  const [taxIncluded, setTaxIncluded] = useState<boolean>(false);
  const [expiresAt, setExpiresAt] = useState<string>(defaultExpiryDate);
  const [lines, setLines] = useState<EditableLine[]>([]);
  const [dirty, setDirty] = useState<boolean>(false);

  const [selectedLineFilter, setSelectedLineFilter] = useState<string>('');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('');
  const [selectedTreeNodeId, setSelectedTreeNodeId] = useState<string | null>(null);

  const [preview, setPreview] = useState<QuotePreview | null>(null);
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [showBreakdown, setShowBreakdown] = useState<boolean>(false);

  const [saving, setSaving] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [mutating, setMutating] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; message: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [staleConflict, setStaleConflict] = useState<boolean>(false);
  const [latestQuote, setLatestQuote] = useState<QuoteRecord | null>(null);
  const [loadingLatest, setLoadingLatest] = useState<boolean>(false);

  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState<boolean>(false);
  const [voidDialogOpen, setVoidDialogOpen] = useState<boolean>(false);
  const [voidReason, setVoidReason] = useState<string>('');
  const [voidReasonError, setVoidReasonError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<QuoteExportDocument | null>(null);

  const actionBusy = saving || submitting || mutating;

  const currentDeal = useMemo(
    () => deals.find(d => d.id === dealId) ?? null,
    [deals, dealId],
  );

  const handleApiError = useCallback(
    (error: unknown): boolean => {
      if (isUnauthorizedError(error)) {
        onUnauthorized();
        return true;
      }
      if (isForbiddenError(error)) {
        onForbidden();
        return true;
      }
      return false;
    },
    [onForbidden, onUnauthorized],
  );

  const loadExistingQuote = useCallback(
    async (targetId: string) => {
      sessionEpochRef.current += 1;
      previewSeqRef.current += 1;
      const epoch = sessionEpochRef.current;
      setDetailState('loading');
      setLoadError(null);
      setFeedback(null);
      setStaleConflict(false);
      setLatestQuote(null);
      try {
        const record = await getQuote(targetId);
        if (!isCurrentSession(epoch)) return;
        setQuote(record);
        setDealId(record.dealId ?? '');
        setCurrency(record.currency);
        setTaxIncluded(Boolean(record.taxIncluded));
        setExpiresAt(formatIsoDate(record.expiresAt) || defaultExpiryDate());
        const loadedLines = toEditableLines(record, products);
        lineSeqRef.current = loadedLines.length + 1;
        setLines(loadedLines);
        setDirty(false);
        setPreview({
          currency: record.currency,
          taxIncluded: Boolean(record.taxIncluded),
          items: record.items ?? [],
          netTotal: record.netTotal,
          grossTotal: record.grossTotal,
          requiresApproval: Boolean(record.requiresApproval),
          approvalLevel: Number(record.approvalLevel ?? 0),
        });
        setPreviewStatus('ready');
        setPreviewError(null);
        setDetailState('ready');
      } catch (error) {
        if (!isCurrentSession(epoch)) return;
        if (handleApiError(error)) return;
        setLoadError(describeQuoteError(error));
        setDetailState('error');
      }
    },
    [handleApiError, isCurrentSession, products],
  );

  useEffect(() => {
    if (!quoteId) {
      sessionEpochRef.current += 1;
      previewSeqRef.current += 1;
      setDetailState('ready');
      setLoadError(null);
      setQuote(null);
      setDealId(initialDealId ?? '');
      setCurrency('CNY');
      setTaxIncluded(false);
      setExpiresAt(defaultExpiryDate());
      setLines([]);
      setDirty(false);
      setPreview(null);
      setPreviewStatus('idle');
      setPreviewError(null);
      setStaleConflict(false);
      setLatestQuote(null);
      return;
    }
    void loadExistingQuote(quoteId);
  }, [quoteId, initialDealId, loadExistingQuote]);

  const effectiveActions = quote ? quote.allowedActions : listAllowedActions;
  const isDraft = !quote || quote.status === 'draft';
  const canEdit =
    !readOnly &&
    detailState === 'ready' &&
    isDraft &&
    hasAction(effectiveActions, 'save');
  const canSubmit =
    !readOnly &&
    detailState === 'ready' &&
    isDraft &&
    hasAction(effectiveActions, 'submit');
  const canRevise =
    !readOnly &&
    detailState === 'ready' &&
    quote?.status === 'approved' &&
    hasAction(quote.allowedActions, 'revise');
  const canVoid =
    !readOnly &&
    detailState === 'ready' &&
    Boolean(quote) &&
    (quote?.status === 'draft' || quote?.status === 'approved') &&
    hasAction(quote?.allowedActions, 'void');
  const canExport =
    !readOnly &&
    detailState === 'ready' &&
    quote?.status === 'approved' &&
    hasAction(quote.allowedActions, 'export');
  const canSend =
    !readOnly &&
    detailState === 'ready' &&
    quote?.status === 'approved' &&
    hasAction(quote.allowedActions, 'send');

  const productLineOptions = useMemo(() => {
    const set = new Set(products.map(p => p.line));
    return [
      { value: '', label: '全部产线' },
      ...[...set].sort().map(line => ({ value: line, label: line })),
    ];
  }, [products]);

  const categoryOptions = useMemo(() => {
    const scoped = products.filter(
      p =>
        (!currentDeal?.productLine || p.line === currentDeal.productLine) &&
        (!selectedLineFilter || p.line === selectedLineFilter),
    );
    const set = new Set(scoped.map(p => p.category));
    return [
      { value: '', label: '全部分类' },
      ...[...set].sort().map(cat => ({ value: cat, label: cat })),
    ];
  }, [products, currentDeal?.productLine, selectedLineFilter]);

  const visibleProducts = useMemo(
    () =>
      products.filter(
        p =>
          (!currentDeal?.productLine || p.line === currentDeal.productLine) &&
          (!selectedLineFilter || p.line === selectedLineFilter) &&
          (!selectedCategoryFilter || p.category === selectedCategoryFilter),
      ),
    [products, currentDeal?.productLine, selectedLineFilter, selectedCategoryFilter],
  );

  const productTreeNodes = useMemo(
    () => buildProductTreeNodes(visibleProducts),
    [visibleProducts],
  );

  const triggerPreview = useCallback(
    async (
      nextDealId: string,
      nextCurrency: string,
      nextTaxIncluded: boolean,
      nextExpiresAt: string,
      nextLines: readonly EditableLine[],
    ) => {
      if (!canEdit) return;
      const errors = validateLines(nextLines);
      if (!nextDealId) errors.dealId = '请先选择关联商机';
      if (!nextExpiresAt) errors.expiresAt = '请填写报价有效期';
      if (Object.keys(errors).length > 0) {
        previewSeqRef.current += 1;
        setPreviewStatus('idle');
        setPreviewError(null);
        return;
      }

      const epoch = sessionEpochRef.current;
      const seq = ++previewSeqRef.current;
      setPreviewStatus('loading');
      setPreviewError(null);

      try {
        const result = await previewQuote({
          ...(quote && quote.lockVersion !== undefined
            ? { id: quote.id, lockVersion: quote.lockVersion }
            : {}),
          dealId: nextDealId,
          currency: nextCurrency,
          taxIncluded: nextTaxIncluded,
          expiresAt: toEndOfDayIso(nextExpiresAt),
          items: nextLines.map(({ productCode, spec, qty, unitPrice, discount, taxRate }) => ({
            productCode,
            spec,
            qty,
            unitPrice,
            discount,
            taxRate,
          })),
        });
        if (!isCurrentSession(epoch) || previewSeqRef.current !== seq) return;
        setPreview(result);
        setPreviewStatus('ready');
        setPreviewError(null);
      } catch (error) {
        if (!isCurrentSession(epoch) || previewSeqRef.current !== seq) return;
        if (handleApiError(error)) return;
        setPreviewStatus('error');
        setPreviewError(describeQuoteError(error));
      }
    },
    [canEdit, handleApiError, isCurrentSession, quote],
  );

  const applyDraftChange = (patch: {
    dealId?: string;
    currency?: string;
    taxIncluded?: boolean;
    expiresAt?: string;
    lines?: EditableLine[];
  }) => {
    if (!canEdit) return;
    const nextDealId = patch.dealId ?? dealId;
    const nextCurrency = patch.currency ?? currency;
    const nextTaxIncluded = patch.taxIncluded ?? taxIncluded;
    const nextExpiresAt = patch.expiresAt ?? expiresAt;
    const nextLines = patch.lines ?? lines;
    if (patch.dealId !== undefined) setDealId(nextDealId);
    if (patch.currency !== undefined) setCurrency(nextCurrency);
    if (patch.taxIncluded !== undefined) setTaxIncluded(nextTaxIncluded);
    if (patch.expiresAt !== undefined) setExpiresAt(nextExpiresAt);
    if (patch.lines !== undefined) setLines(nextLines);
    setDirty(true);
    setFeedback(null);
    setFieldErrors({});
    void triggerPreview(nextDealId, nextCurrency, nextTaxIncluded, nextExpiresAt, nextLines);
  };

  const handleSelectProductNode = (id: string | null) => {
    setSelectedTreeNodeId(id);
    if (!canEdit || !id || !id.startsWith('prod:')) return;
    const code = id.slice('prod:'.length);
    const product = products.find(p => p.productCode === code);
    if (!product) return;
    const nextKey = `line-${lineSeqRef.current++}`;
    const nextLine: EditableLine = {
      key: nextKey,
      label: product.model ? `${product.model} · ${product.name}` : `${product.productCode} · ${product.name}`,
      productCode: product.productCode,
      spec: null,
      qty: '1',
      unitPrice: '100',
      discount: '1',
      taxRate: '0.13',
    };
    applyDraftChange({ lines: [...lines, nextLine] });
  };

  const handleAddNonstandardLine = () => {
    if (!canEdit) return;
    const nextKey = `line-${lineSeqRef.current++}`;
    const nextLine: EditableLine = {
      key: nextKey,
      label: '非标定制',
      productCode: null,
      spec: '',
      qty: '1',
      unitPrice: '100',
      discount: '1',
      taxRate: '0.13',
    };
    applyDraftChange({ lines: [...lines, nextLine] });
  };

  const handleUpdateLine = (index: number, patch: Partial<EditableLine>) => {
    if (!canEdit) return;
    const nextLines = lines.map((line, i) => (i === index ? { ...line, ...patch } : line));
    applyDraftChange({ lines: nextLines });
  };

  const handleRemoveLine = (index: number) => {
    if (!canEdit) return;
    const nextLines = lines.filter((_, i) => i !== index);
    applyDraftChange({ lines: nextLines });
  };

  const validateBeforeSave = (): boolean => {
    const errors = validateLines(lines);
    if (!dealId) errors.dealId = '请先选择关联商机';
    if (!expiresAt) errors.expiresAt = '请填写报价有效期';
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const executeSave = async (): Promise<QuoteRecord | null> => {
    if (!canEdit || actionBusy) return null;
    if (!validateBeforeSave()) {
      setFeedback({ tone: 'error', message: '请先完善标红字段后再保存' });
      return null;
    }
    const epoch = sessionEpochRef.current;
    setSaving(true);
    setFeedback(null);
    setStaleConflict(false);
    try {
      const saved = await saveQuote({
        ...(quote && quote.lockVersion !== undefined
          ? { id: quote.id, lockVersion: quote.lockVersion }
          : {}),
        dealId,
        currency,
        taxIncluded,
        expiresAt: toEndOfDayIso(expiresAt),
        items: lines.map(({ productCode, spec, qty, unitPrice, discount, taxRate }) => ({
          productCode,
          spec,
          qty,
          unitPrice,
          discount,
          taxRate,
        })),
      });
      if (!isCurrentSession(epoch)) return null;
      setQuote(saved);
      setDirty(false);
      setLatestQuote(null);
      setFeedback({ tone: 'info', message: `草稿已保存（${saved.quoteNo} v${saved.versionNo}）` });
      onMutated(saved);
      return saved;
    } catch (error) {
      if (!isCurrentSession(epoch)) return null;
      if (handleApiError(error)) return null;
      if (isConflictCode(error, 'STALE')) {
        setStaleConflict(true);
        setFeedback({ tone: 'error', message: describeQuoteError(error) });
        return null;
      }
      if (isConflictCode(error, 'BLOCKED')) {
        setFeedback({ tone: 'error', message: describeQuoteError(error) });
        if (quote?.id) void loadExistingQuote(quote.id);
        return null;
      }
      if (isValidationError(error)) {
        setFieldErrors(prev => ({ ...prev, form: describeQuoteError(error) }));
      }
      setFeedback({ tone: 'error', message: describeQuoteError(error) });
      return null;
    } finally {
      if (isCurrentSession(epoch)) setSaving(false);
    }
  };

  const handleSubmitQuote = async () => {
    if (!canSubmit || actionBusy) return;
    if (previewStatus !== 'ready' || !preview) {
      setFeedback({ tone: 'error', message: '价格重算未完成或失败，暂不可提交' });
      return;
    }
    const epoch = sessionEpochRef.current;
    setSubmitting(true);
    setFeedback(null);
    setStaleConflict(false);
    try {
      let target = quote;
      if (!target || target.lockVersion === undefined || dirty) {
        if (!validateBeforeSave()) {
          setFeedback({ tone: 'error', message: '请先完善标红字段后再提交' });
          return;
        }
        const saved = await saveQuote({
          ...(target && target.lockVersion !== undefined
            ? { id: target.id, lockVersion: target.lockVersion }
            : {}),
          dealId,
          currency,
          taxIncluded,
          expiresAt: toEndOfDayIso(expiresAt),
          items: lines.map(({ productCode, spec, qty, unitPrice, discount, taxRate }) => ({
            productCode,
            spec,
            qty,
            unitPrice,
            discount,
            taxRate,
          })),
        });
        if (!isCurrentSession(epoch)) return;
        target = saved;
        setQuote(saved);
        setDirty(false);
        onMutated(saved);
      }
      if (!target || target.lockVersion === undefined) return;
      const submitted = await submitQuote({ id: target.id, lockVersion: target.lockVersion });
      if (!isCurrentSession(epoch)) return;
      setQuote(submitted);
      onMutated(submitted);
      if (submitted.status === 'approved' && submitted.dealId) {
        onQuoteApproved(submitted.dealId);
        setFeedback({ tone: 'info', message: '报价已批准生效，已刷新关联商机与时间轴' });
      } else {
        setFeedback({ tone: 'info', message: '已提交底价特批，等待审批处理' });
      }
    } catch (error) {
      if (!isCurrentSession(epoch)) return;
      if (handleApiError(error)) return;
      if (isConflictCode(error, 'STALE')) {
        setStaleConflict(true);
      } else if (isConflictCode(error, 'BLOCKED') && quote?.id) {
        void loadExistingQuote(quote.id);
      }
      setFeedback({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (isCurrentSession(epoch)) setSubmitting(false);
    }
  };

  const handleFetchLatestForConflict = async () => {
    if (!quote?.id) return;
    const epoch = sessionEpochRef.current;
    setLoadingLatest(true);
    try {
      const serverRecord = await getQuote(quote.id);
      if (!isCurrentSession(epoch)) return;
      setLatestQuote(serverRecord);
    } catch (error) {
      if (!isCurrentSession(epoch)) return;
      if (handleApiError(error)) return;
      setFeedback({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (isCurrentSession(epoch)) setLoadingLatest(false);
    }
  };

  const handleApplyLatestQuote = () => {
    if (!latestQuote) return;
    setQuote(latestQuote);
    setDealId(latestQuote.dealId ?? '');
    setCurrency(latestQuote.currency);
    setTaxIncluded(Boolean(latestQuote.taxIncluded));
    setExpiresAt(formatIsoDate(latestQuote.expiresAt) || defaultExpiryDate());
    const loadedLines = toEditableLines(latestQuote, products);
    lineSeqRef.current = loadedLines.length + 1;
    setLines(loadedLines);
    setDirty(false);
    setStaleConflict(false);
    setLatestQuote(null);
    setPreview({
      currency: latestQuote.currency,
      taxIncluded: Boolean(latestQuote.taxIncluded),
      items: latestQuote.items ?? [],
      netTotal: latestQuote.netTotal,
      grossTotal: latestQuote.grossTotal,
      requiresApproval: Boolean(latestQuote.requiresApproval),
      approvalLevel: Number(latestQuote.approvalLevel ?? 0),
    });
    setPreviewStatus('ready');
    setFeedback({ tone: 'info', message: '已切换为服务端最新版本' });
  };

  const handleRevise = async () => {
    if (!quote || quote.lockVersion === undefined || !canRevise || actionBusy) return;
    const epoch = sessionEpochRef.current;
    setMutating(true);
    setFeedback(null);
    try {
      const revised = await reviseQuote({ id: quote.id, lockVersion: quote.lockVersion });
      if (!isCurrentSession(epoch)) return;
      onMutated(revised);
      onRevised(revised);
    } catch (error) {
      if (!isCurrentSession(epoch)) return;
      if (handleApiError(error)) return;
      if (isConflictCode(error, 'BLOCKED') && quote.id) void loadExistingQuote(quote.id);
      setFeedback({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (isCurrentSession(epoch)) setMutating(false);
    }
  };

  const handleConfirmVoid = async () => {
    if (!quote || quote.lockVersion === undefined || !canVoid || actionBusy) return;
    const trimmed = voidReason.trim();
    if (!trimmed) {
      setVoidReasonError('请填写作废原因');
      return;
    }
    const epoch = sessionEpochRef.current;
    setMutating(true);
    setVoidReasonError(null);
    try {
      const voided = await voidQuote({ id: quote.id, lockVersion: quote.lockVersion, reason: trimmed });
      if (!isCurrentSession(epoch)) return;
      setQuote(voided);
      setVoidDialogOpen(false);
      setVoidReason('');
      onMutated(voided);
      setFeedback({ tone: 'info', message: '报价单已作废' });
    } catch (error) {
      if (!isCurrentSession(epoch)) return;
      if (handleApiError(error)) return;
      if (isConflictCode(error, 'STALE')) setStaleConflict(true);
      if (isConflictCode(error, 'BLOCKED')) void loadExistingQuote(quote.id);
      setFeedback({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (isCurrentSession(epoch)) setMutating(false);
    }
  };

  const handleExport = async () => {
    if (!quote || quote.lockVersion === undefined || !canExport || actionBusy) return;
    const epoch = sessionEpochRef.current;
    setMutating(true);
    setFeedback(null);
    try {
      const doc = await exportQuote({ id: quote.id, lockVersion: quote.lockVersion });
      if (!isCurrentSession(epoch)) return;
      setExportResult(doc);
      setFeedback({ tone: 'info', message: `服务端已生成正式报价单（${doc.quoteNo} v${doc.versionNo}）` });
    } catch (error) {
      if (!isCurrentSession(epoch)) return;
      if (handleApiError(error)) return;
      if (isConflictCode(error, 'BLOCKED')) void loadExistingQuote(quote.id);
      setFeedback({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (isCurrentSession(epoch)) setMutating(false);
    }
  };

  const handleSend = async () => {
    if (!quote || quote.lockVersion === undefined || !canSend || actionBusy) return;
    const epoch = sessionEpochRef.current;
    setMutating(true);
    setFeedback(null);
    try {
      await sendQuote({ id: quote.id, lockVersion: quote.lockVersion });
      if (!isCurrentSession(epoch)) return;
      setFeedback({ tone: 'info', message: '正式报价单已通过服务端发出' });
    } catch (error) {
      if (!isCurrentSession(epoch)) return;
      if (handleApiError(error)) return;
      if (isConflictCode(error, 'BLOCKED')) void loadExistingQuote(quote.id);
      setFeedback({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (isCurrentSession(epoch)) setMutating(false);
    }
  };

  const handleBackClick = () => {
    if (actionBusy) return;
    if (dirty && canEdit) {
      setLeaveConfirmOpen(true);
      return;
    }
    onBack();
  };

  const conflictDiffs: FieldDiffEntry[] = useMemo(() => {
    if (!latestQuote) return [];
    return [
      {
        field: '锁版本',
        before: quote?.lockVersion != null ? `L${quote.lockVersion}` : '—',
        after: latestQuote.lockVersion != null ? `L${latestQuote.lockVersion}` : '—',
      },
      { field: '币种', before: currency, after: latestQuote.currency },
      { field: '计税口径', before: taxIncluded ? '含税单价' : '未税单价', after: latestQuote.taxIncluded ? '含税单价' : '未税单价' },
      { field: '有效期', before: expiresAt, after: formatIsoDate(latestQuote.expiresAt) },
      { field: '含税总额', before: preview?.grossTotal ?? '—', after: latestQuote.grossTotal },
      { field: '明细行数', before: String(lines.length), after: String(latestQuote.items?.length ?? 0) },
    ];
  }, [latestQuote, quote?.lockVersion, currency, taxIncluded, expiresAt, preview?.grossTotal, lines.length]);

  const dealOptions = useMemo(
    () =>
      deals.map(d => ({
        value: d.id,
        label: d.account?.name ? `${d.name}（${d.account.name}）` : d.name,
      })),
    [deals],
  );

  const requiresApproval = Boolean(preview?.requiresApproval ?? quote?.requiresApproval);
  const approvalLevel = Number(preview?.approvalLevel ?? quote?.approvalLevel ?? 0);
  const submitDisabled =
    !canSubmit ||
    actionBusy ||
    previewStatus !== 'ready' ||
    !preview ||
    lines.length === 0 ||
    !dealId;

  const statusMeta = quote ? QUOTE_STATUS_META[quote.status] : QUOTE_STATUS_META.draft;

  return (
    <section
      className="sw-crm-quotes-root"
      aria-label="报价单编辑"
      onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && ['p', 's'].includes(event.key.toLowerCase())) {
          event.preventDefault();
        }
      }}
    >
      <div className="sw-crm-quotes-card">
        <div className="sw-crm-quotes-actions-row">
          <Button
            variant="outline"
            size="sm"
            disabled={actionBusy}
            onClick={handleBackClick}
          >
            <ArrowLeft size={14} aria-hidden />
            返回列表
          </Button>
          {quote ? (
            <>
              <CellCode className="sw-crm-quotes-mono">{`${quote.quoteNo} v${quote.versionNo}`}</CellCode>
              <StatusPill tone={statusMeta.tone}>{statusMeta.label}</StatusPill>
            </>
          ) : (
            <StatusPill tone="neutral">新建草稿</StatusPill>
          )}
          {canRevise && (
            <Button variant="outline" size="sm" disabled={actionBusy} onClick={() => void handleRevise()}>
              修订新版本
            </Button>
          )}
          {canSend && (
            <Button variant="outline" size="sm" disabled={actionBusy} onClick={() => void handleSend()}>
              正式发出
            </Button>
          )}
          {canExport && (
            <Button variant="default" size="sm" disabled={actionBusy} onClick={() => void handleExport()}>
              正式导出
            </Button>
          )}
          {canVoid && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label="更多操作" disabled={actionBusy}>
                  <MoreHorizontal size={14} aria-hidden />
                  更多
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    setVoidReason('');
                    setVoidReasonError(null);
                    setVoidDialogOpen(true);
                  }}
                >
                  作废报价
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {detailState === 'loading' && <WorkbenchLoading message="正在加载报价单详情…" />}

        {detailState === 'error' && (
          <Alert variant="destructive" role="alert">
            <div>{loadError ?? '报价单详情加载失败，已禁用编辑与保存'}</div>
            <div className="sw-crm-quotes-actions-row">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (quoteId) void loadExistingQuote(quoteId);
                }}
              >
                重试
              </Button>
            </div>
          </Alert>
        )}

        {feedback && (
          <Alert variant={feedback.tone === 'error' ? 'destructive' : 'default'} role={feedback.tone === 'error' ? 'alert' : 'status'}>
            <div>{feedback.message}</div>
            {staleConflict && quote?.id && (
              <div className="sw-crm-quotes-actions-row">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loadingLatest}
                  onClick={() => void handleFetchLatestForConflict()}
                >
                  {loadingLatest ? '正在拉取…' : '拉取最新版本对比'}
                </Button>
              </div>
            )}
          </Alert>
        )}

        {quote?.status === 'draft' && quote.reason && (
          <Alert variant="destructive" role="status">
            驳回原因：{quote.reason}
          </Alert>
        )}

        {latestQuote && (
          <div className="sw-crm-quotes-card" data-testid="quote-conflict-compare">
            <div>版本对比（已保留当前输入，未自动覆盖）</div>
            <FieldDiffList entries={conflictDiffs} />
            <div className="sw-crm-quotes-actions-row">
              <Button variant="outline" size="sm" onClick={handleApplyLatestQuote}>
                采用最新版本
              </Button>
            </div>
          </div>
        )}

        {exportResult && (
          <div className="sw-crm-quotes-card" role="status">
            <div>
              已获取正式报价单：{exportResult.quoteNo} v{exportResult.versionNo} · 含税总额 {exportResult.currency}{' '}
              <span className="sw-crm-quotes-num">{exportResult.grossTotal}</span>
            </div>
          </div>
        )}

        <div className="sw-crm-quotes-form-grid">
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-deal-select">关联商机</Label>
            <Select
              id="quote-deal-select"
              label="选择授权商机"
              value={dealId}
              options={dealOptions}
              disabled={!canEdit || Boolean(quote?.id) || actionBusy}
              onValueChange={val => applyDraftChange({ dealId: val })}
            />
            {fieldErrors.dealId && <span className="sw-crm-quotes-field-error">{fieldErrors.dealId}</span>}
          </div>

          {currentDeal?.account?.name && (
            <div className="sw-crm-quotes-field">
              <Label>关联客户</Label>
              <Input value={currentDeal.account.name} readOnly aria-label="关联客户" />
            </div>
          )}

          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-currency-select">币种</Label>
            <Select
              id="quote-currency-select"
              label="选择币种"
              value={currency}
              options={CURRENCY_OPTIONS}
              disabled={!canEdit || actionBusy}
              onValueChange={val => applyDraftChange({ currency: val })}
            />
          </div>

          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-expiry-input">有效期</Label>
            <Input
              id="quote-expiry-input"
              type="date"
              value={expiresAt}
              disabled={!canEdit || actionBusy}
              onChange={event => applyDraftChange({ expiresAt: event.currentTarget.value })}
            />
            {fieldErrors.expiresAt && <span className="sw-crm-quotes-field-error">{fieldErrors.expiresAt}</span>}
          </div>

          <div className="sw-crm-quotes-field">
            <Label>单价计税口径</Label>
            <div className="sw-crm-quotes-actions-row">
              <Switch
                aria-label="单价含税"
                checked={taxIncluded}
                disabled={!canEdit || actionBusy}
                onCheckedChange={checked => applyDraftChange({ taxIncluded: Boolean(checked) })}
              />
              <span>{taxIncluded ? '含税单价' : '未税单价'}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="sw-crm-quotes-editor-layout">
        <div className="sw-crm-quotes-card">
          <div className="sw-crm-quotes-form-grid">
            <div className="sw-crm-quotes-field">
              <Label htmlFor="quote-product-line">产品线</Label>
              <Select
                id="quote-product-line"
                label="筛选产品线"
                value={selectedLineFilter}
                options={productLineOptions}
                disabled={detailState !== 'ready'}
                onValueChange={val => {
                  setSelectedLineFilter(val);
                  setSelectedCategoryFilter('');
                }}
              />
            </div>
            <div className="sw-crm-quotes-field">
              <Label htmlFor="quote-product-cat">产品分类</Label>
              <Select
                id="quote-product-cat"
                label="筛选产品分类"
                value={selectedCategoryFilter}
                options={categoryOptions}
                disabled={detailState !== 'ready'}
                onValueChange={setSelectedCategoryFilter}
              />
            </div>
          </div>
          <CategoryTreeSidebar
            title="产品目录"
            nodes={productTreeNodes}
            selectedId={selectedTreeNodeId}
            onSelect={handleSelectProductNode}
            searchable
            searchPlaceholder="查找型号或产品名称…"
            emptyMessage="当前条件下暂无可选产品"
          />
        </div>

        <div className="sw-crm-quotes-card">
          <div className="sw-crm-quotes-actions-row">
            <span>报价行项目（{lines.length} 项）</span>
            {canEdit && (
              <Button
                variant="outline"
                size="sm"
                disabled={actionBusy}
                onClick={handleAddNonstandardLine}
              >
                <Plus size={14} aria-hidden />
                新增非标明细
              </Button>
            )}
          </div>

          {fieldErrors.items && (
            <div className="sw-crm-quotes-field-error" role="alert">
              {fieldErrors.items}
            </div>
          )}

          {lines.length === 0 ? (
            <div role="status">请从左侧产品目录点选型号，或新增非标明细。</div>
          ) : (
            <Table aria-label="报价行项目">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">产品 / 规格</TableHead>
                  <TableHead scope="col" align="right">数量</TableHead>
                  <TableHead scope="col" align="right">{taxIncluded ? '含税单价' : '未税单价'}</TableHead>
                  <TableHead scope="col" align="right">折扣系数</TableHead>
                  <TableHead scope="col" align="right">税率</TableHead>
                  <TableHead scope="col" align="right">行小计</TableHead>
                  {canEdit && <TableHead scope="col" align="center">操作</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line, index) => {
                  const previewItem = preview?.items[index];
                  const prefix = `item-${index}`;
                  return (
                    <TableRow key={line.key}>
                      <TableCell>
                        {line.productCode ? (
                          <div>
                            <CellCode className="sw-crm-quotes-mono">{line.productCode}</CellCode>
                            <div>{line.label}</div>
                          </div>
                        ) : (
                          <div>
                            <Input
                              aria-label={`第 ${index + 1} 行非标规格`}
                              placeholder="填写非标规格说明"
                              value={line.spec ?? ''}
                              disabled={!canEdit || actionBusy}
                              onChange={event => handleUpdateLine(index, { spec: event.currentTarget.value })}
                            />
                            {fieldErrors[`${prefix}-spec`] && (
                              <span className="sw-crm-quotes-field-error">{fieldErrors[`${prefix}-spec`]}</span>
                            )}
                          </div>
                        )}
                      </TableCell>
                      <TableCell align="right">
                        <Input
                          aria-label={`第 ${index + 1} 行数量`}
                          type="number"
                          step="any"
                          value={line.qty}
                          disabled={!canEdit || actionBusy}
                          onChange={event => handleUpdateLine(index, { qty: event.currentTarget.value })}
                        />
                        {fieldErrors[`${prefix}-qty`] && (
                          <span className="sw-crm-quotes-field-error">{fieldErrors[`${prefix}-qty`]}</span>
                        )}
                      </TableCell>
                      <TableCell align="right">
                        <Input
                          aria-label={`第 ${index + 1} 行单价`}
                          type="number"
                          step="any"
                          value={line.unitPrice}
                          disabled={!canEdit || actionBusy}
                          onChange={event => handleUpdateLine(index, { unitPrice: event.currentTarget.value })}
                        />
                        {fieldErrors[`${prefix}-unitPrice`] && (
                          <span className="sw-crm-quotes-field-error">{fieldErrors[`${prefix}-unitPrice`]}</span>
                        )}
                      </TableCell>
                      <TableCell align="right">
                        <Input
                          aria-label={`第 ${index + 1} 行折扣系数`}
                          type="number"
                          step="0.01"
                          value={line.discount}
                          disabled={!canEdit || actionBusy}
                          onChange={event => handleUpdateLine(index, { discount: event.currentTarget.value })}
                        />
                        {fieldErrors[`${prefix}-discount`] && (
                          <span className="sw-crm-quotes-field-error">{fieldErrors[`${prefix}-discount`]}</span>
                        )}
                      </TableCell>
                      <TableCell align="right">
                        <Input
                          aria-label={`第 ${index + 1} 行税率`}
                          type="number"
                          step="0.01"
                          value={line.taxRate}
                          disabled={!canEdit || actionBusy}
                          onChange={event => handleUpdateLine(index, { taxRate: event.currentTarget.value })}
                        />
                        {fieldErrors[`${prefix}-taxRate`] && (
                          <span className="sw-crm-quotes-field-error">{fieldErrors[`${prefix}-taxRate`]}</span>
                        )}
                      </TableCell>
                      <TableCell align="right">
                        <span className="sw-crm-quotes-num">
                          {previewItem?.subtotal ?? <CellEmpty />}
                        </span>
                      </TableCell>
                      {canEdit && (
                        <TableCell align="center">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`移除第 ${index + 1} 行`}
                            disabled={actionBusy}
                            onClick={() => handleRemoveLine(index)}
                          >
                            <Trash2 size={14} aria-hidden />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {previewStatus === 'error' && previewError && (
            <Alert variant="destructive" role="alert">
              价格重算失败：{previewError}
            </Alert>
          )}

          {requiresApproval && (
            <Alert variant="default" role="status" data-testid="floor-price-approval-notice">
              触发底价特批（审批级别：L{approvalLevel}），审批流与转签由服务端自动处理。
            </Alert>
          )}

          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowBreakdown(prev => !prev)}
            >
              {showBreakdown ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
              {showBreakdown ? '收起计算细项' : '展开计算细项'}
            </Button>
            {showBreakdown && preview && (
              <div className="sw-crm-quotes-breakdown">
                {preview.items.map((item, idx) => (
                  <div key={idx} className="sw-crm-quotes-num">
                    第 {idx + 1} 行：小计 {item.subtotal} · 未税 {item.net} · 含税 {item.gross}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="sw-crm-quotes-sticky-bar" data-testid="quote-sticky-summary">
        <div className="sw-crm-quotes-totals">
          <div className="sw-crm-quotes-total-item">
            <span className="sw-crm-quotes-total-label">不含税总额</span>
            <span className="sw-crm-quotes-total-value">
              {currency} {previewStatus === 'loading' ? '计算中…' : preview?.netTotal ?? '—'}
            </span>
          </div>
          <div className="sw-crm-quotes-total-item">
            <span className="sw-crm-quotes-total-label">含税总额</span>
            <span className="sw-crm-quotes-total-value">
              {currency} {previewStatus === 'loading' ? '计算中…' : preview?.grossTotal ?? '—'}
            </span>
          </div>
        </div>

        <div className="sw-crm-quotes-actions-row">
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              disabled={actionBusy}
              onClick={() => void executeSave()}
            >
              {saving ? '保存中…' : '保存草稿'}
            </Button>
          )}
          {canSubmit && (
            <Button
              variant="default"
              size="sm"
              disabled={submitDisabled}
              onClick={() => void handleSubmitQuote()}
            >
              {submitting ? '提交中…' : requiresApproval ? '提交特批' : '提交确认'}
            </Button>
          )}
        </div>
      </div>

      <ConfirmDangerDialog
        open={leaveConfirmOpen}
        onOpenChange={setLeaveConfirmOpen}
        title="离开当前报价编辑？"
        impactSummary="当前存在未保存的修改，返回列表后这些修改将丢失。"
        confirmLabel="放弃并返回"
        cancelLabel="继续编辑"
        onConfirm={() => {
          setLeaveConfirmOpen(false);
          onBack();
        }}
      />

      <ConfirmDangerDialog
        open={voidDialogOpen}
        onOpenChange={setVoidDialogOpen}
        title="确认作废该报价单？"
        impactSummary="作废后该版本将无法再编辑、提交、导出或发出。"
        description={
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-void-reason">作废原因（必填）</Label>
            <Textarea
              id="quote-void-reason"
              value={voidReason}
              onChange={event => {
                setVoidReason(event.currentTarget.value);
                setVoidReasonError(null);
              }}
              placeholder="请填写作废原因"
            />
            {voidReasonError && <span className="sw-crm-quotes-field-error">{voidReasonError}</span>}
          </div>
        }
        confirmLabel="确认作废"
        cancelLabel="取消"
        loading={mutating}
        onConfirm={() => void handleConfirmVoid()}
      />
    </section>
  );
}

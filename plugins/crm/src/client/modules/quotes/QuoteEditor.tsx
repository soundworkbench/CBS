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
  FieldDiffList,
  InlineEditableTable,
  type InlineEditableColumn,
  type InlineEditableRow,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Combobox,
  Input,
  Label,
  Select,
  StatusPill,
  Switch,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  getQuote,
  isBlockedConflictError,
  isForbiddenError,
  isStaleConflictError,
  isUnauthorizedError,
  isValidationError,
  listQuoteProducts,
  previewQuote,
  refreshAssociatedDeal,
  saveQuote,
  submitQuote,
  type QuoteDealOption,
  type QuoteItemInput,
  type QuotePreviewResponse,
  type QuoteProduct,
  type QuoteRecord,
} from './api';
import {
  CURRENCY_OPTIONS,
  defaultExpiryDate,
  formatDateShort,
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_TONES,
  toEndOfDayIso,
} from './labels';

interface DraftLine extends QuoteItemInput {
  rowId: string;
  label: string;
  subtotal: string;
  net: string;
  gross: string;
}

export interface QuoteEditorProps {
  quoteId?: string | null;
  initialDealId?: string | null;
  deals: readonly QuoteDealOption[];
  readOnly?: boolean;
  onClose: () => void;
  onSaved: (record: QuoteRecord) => void;
  onSubmitted: (record: QuoteRecord) => void;
  onAuthError: (error: unknown) => void;
}

const ALL_VALUE = '__all__';

function makeRowId(prefix: string, idx: number): string {
  return `${prefix}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

export function QuoteEditor({
  quoteId,
  initialDealId,
  deals,
  readOnly = false,
  onClose,
  onSaved,
  onSubmitted,
  onAuthError,
}: QuoteEditorProps) {
  const mountedRef = useRef(true);
  const sessionEpochRef = useRef(0);
  const previewSeqRef = useRef(0);

  const [recordId, setRecordId] = useState<string | undefined>(quoteId ?? undefined);
  const [quoteNo, setQuoteNo] = useState<string | null>(null);
  const [versionNo, setVersionNo] = useState<number>(1);
  const [lockVersion, setLockVersion] = useState<number | undefined>(undefined);
  const [status, setStatus] = useState<QuoteRecord['status']>('draft');
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);
  const [allowedActions, setAllowedActions] = useState<string[]>(['save', 'submit', 'preview']);

  const [dealId, setDealId] = useState<string>(initialDealId ?? '');
  const [currency, setCurrency] = useState<string>('CNY');
  const [taxIncluded, setTaxIncluded] = useState<boolean>(true);
  const [expiresAt, setExpiresAt] = useState<string>(() => defaultExpiryDate(30));
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [dirty, setDirty] = useState<boolean>(false);

  const [detailLoading, setDetailLoading] = useState<boolean>(Boolean(quoteId));
  const [detailLoadError, setDetailLoadError] = useState<string | null>(null);
  const [detailRetryTick, setDetailRetryTick] = useState<number>(0);

  const [products, setProducts] = useState<QuoteProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState<boolean>(false);
  const [selectedLine, setSelectedLine] = useState<string>(ALL_VALUE);
  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_VALUE);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [customSpec, setCustomSpec] = useState<string>('');

  const [preview, setPreview] = useState<QuotePreviewResponse | null>(null);
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [breakdownOpen, setBreakdownOpen] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [conflictState, setConflictState] = useState<{
    message: string;
    latest: QuoteRecord | null;
    loadingLatest: boolean;
  } | null>(null);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hydrateFromRecord = useCallback((rec: QuoteRecord) => {
    setRecordId(rec.id);
    setQuoteNo(rec.quoteNo);
    setVersionNo(rec.versionNo);
    setLockVersion(rec.lockVersion);
    setStatus(rec.status);
    setRejectionReason(rec.reason ?? null);
    setAllowedActions(rec.allowedActions ?? []);
    if (rec.dealId) setDealId(rec.dealId);
    setCurrency(rec.currency || 'CNY');
    setTaxIncluded(rec.taxIncluded ?? true);
    setExpiresAt(formatDateShort(rec.expiresAt));
    const hydrated: DraftLine[] = (rec.items ?? []).map((item, idx) => ({
      rowId: makeRowId('line', idx),
      productCode: item.productCode,
      spec: item.spec,
      label: item.product?.name ?? item.productCode ?? item.spec ?? `行项目 ${idx + 1}`,
      qty: String(item.qty),
      unitPrice: String(item.unitPrice),
      discount: String(item.discount),
      taxRate: String(item.taxRate),
      subtotal: item.subtotal,
      net: item.net,
      gross: item.gross,
    }));
    setLines(hydrated);
    setPreview({
      currency: rec.currency,
      taxIncluded: rec.taxIncluded ?? true,
      items: rec.items ?? [],
      netTotal: rec.netTotal,
      grossTotal: rec.grossTotal,
      requiresApproval: Boolean(rec.requiresApproval),
      approvalLevel: Number(rec.approvalLevel ?? 0),
    });
    setPreviewStatus(hydrated.length > 0 ? 'ready' : 'idle');
    setDirty(false);
  }, []);

  useEffect(() => {
    sessionEpochRef.current += 1;
    const epoch = sessionEpochRef.current;
    if (!quoteId) {
      setDetailLoading(false);
      setDetailLoadError(null);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailLoadError(null);
    getQuote(quoteId, controller.signal)
      .then(rec => {
        if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
        hydrateFromRecord(rec);
        setDetailLoading(false);
      })
      .catch(error => {
        if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
        if (controller.signal.aborted) return;
        if (isUnauthorizedError(error) || isForbiddenError(error)) {
          onAuthError(error);
          return;
        }
        setDetailLoadError('报价详情加载失败，已锁定编辑与保存，请重试。');
        setDetailLoading(false);
      });
    return () => controller.abort();
  }, [quoteId, detailRetryTick, hydrateFromRecord, onAuthError]);

  useEffect(() => {
    const controller = new AbortController();
    setProductsLoading(true);
    listQuoteProducts(
      {
        line: selectedLine === ALL_VALUE ? undefined : selectedLine,
        category: selectedCategory === ALL_VALUE ? undefined : selectedCategory,
      },
      controller.signal,
    )
      .then(res => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setProducts(res.rows ?? []);
        setProductsLoading(false);
      })
      .catch(error => {
        if (!mountedRef.current || controller.signal.aborted) return;
        if (isUnauthorizedError(error) || isForbiddenError(error)) {
          onAuthError(error);
          return;
        }
        setProducts([]);
        setProductsLoading(false);
      });
    return () => controller.abort();
  }, [selectedLine, selectedCategory, onAuthError]);

  const isLocked = readOnly || detailLoading || Boolean(detailLoadError) || status !== 'draft' || !allowedActions.includes('save');

  const selectedDeal = useMemo(
    () => deals.find(d => d.id === dealId) ?? null,
    [deals, dealId],
  );

  const lineOptions = useMemo(() => {
    const set = new Set(products.map(p => p.line));
    if (selectedLine !== ALL_VALUE) set.add(selectedLine);
    return [
      { value: ALL_VALUE, label: '全部产品线' },
      ...[...set].sort().map(v => ({ value: v, label: v })),
    ];
  }, [products, selectedLine]);

  const categoryOptions = useMemo(() => {
    const set = new Set(products.map(p => p.category));
    if (selectedCategory !== ALL_VALUE) set.add(selectedCategory);
    return [
      { value: ALL_VALUE, label: '全部分类' },
      ...[...set].sort().map(v => ({ value: v, label: v })),
    ];
  }, [products, selectedCategory]);

  const productTree = useMemo(() => {
    const groups = new Map<string, QuoteProduct[]>();
    for (const product of products) {
      const key = `${product.line} / ${product.category}`;
      const list = groups.get(key) ?? [];
      list.push(product);
      groups.set(key, list);
    }
    return [...groups.entries()];
  }, [products]);

  const runPreview = useCallback(
    (nextDealId: string, nextCurrency: string, nextTaxIncluded: boolean, nextExpiresAt: string, nextLines: DraftLine[]) => {
      if (!nextDealId || nextLines.length === 0 || detailLoading || detailLoadError) {
        setPreview(null);
        setPreviewStatus('idle');
        setPreviewError(null);
        return;
      }
      const seq = ++previewSeqRef.current;
      const epoch = sessionEpochRef.current;
      setPreviewStatus('loading');
      setPreviewError(null);

      previewQuote({
        ...(recordId !== undefined && lockVersion !== undefined ? { id: recordId, lockVersion } : {}),
        dealId: nextDealId,
        currency: nextCurrency,
        taxIncluded: nextTaxIncluded,
        expiresAt: toEndOfDayIso(nextExpiresAt),
        items: nextLines.map(item => ({
          productCode: item.productCode,
          spec: item.spec,
          qty: item.qty,
          unitPrice: item.unitPrice,
          discount: item.discount,
          taxRate: item.taxRate,
        })),
      })
        .then(res => {
          if (!mountedRef.current || epoch !== sessionEpochRef.current || seq !== previewSeqRef.current) return;
          setPreview(res);
          setPreviewStatus('ready');
          setPreviewError(null);
          setLines(prev =>
            prev.map((row, idx) => {
              const priced = res.items[idx];
              if (!priced) return row;
              return { ...row, subtotal: priced.subtotal, net: priced.net, gross: priced.gross };
            }),
          );
        })
        .catch(error => {
          if (!mountedRef.current || epoch !== sessionEpochRef.current || seq !== previewSeqRef.current) return;
          if (isUnauthorizedError(error) || isForbiddenError(error)) {
            onAuthError(error);
            return;
          }
          setPreviewStatus('error');
          setPreviewError('服务端复算暂未完成，请核对行项目参数或稍后重试。');
        });
    },
    [recordId, lockVersion, detailLoading, detailLoadError, onAuthError],
  );

  const handleAddProduct = (product: QuoteProduct) => {
    if (isLocked) return;
    const nextLine: DraftLine = {
      rowId: makeRowId('prod', lines.length),
      productCode: product.productCode,
      spec: null,
      label: `${product.name} (${product.model ?? product.productCode})`,
      qty: '1',
      unitPrice: '1000',
      discount: '1',
      taxRate: '0.13',
      subtotal: '—',
      net: '—',
      gross: '—',
    };
    const next = [...lines, nextLine];
    setLines(next);
    setDirty(true);
    setFieldErrors(prev => ({ ...prev, items: '' }));
    runPreview(dealId, currency, taxIncluded, expiresAt, next);
  };

  const handleAddCustomSpec = () => {
    if (isLocked) return;
    const trimmed = customSpec.trim();
    if (!trimmed) {
      setFieldErrors(prev => ({ ...prev, customSpec: '请填写非标规格说明' }));
      return;
    }
    const nextLine: DraftLine = {
      rowId: makeRowId('spec', lines.length),
      productCode: null,
      spec: trimmed,
      label: trimmed,
      qty: '1',
      unitPrice: '1000',
      discount: '1',
      taxRate: '0.13',
      subtotal: '—',
      net: '—',
      gross: '—',
    };
    const next = [...lines, nextLine];
    setLines(next);
    setCustomSpec('');
    setDirty(true);
    setFieldErrors(prev => ({ ...prev, customSpec: '', items: '' }));
    runPreview(dealId, currency, taxIncluded, expiresAt, next);
  };

  const handleRemoveLine = (rowId: string) => {
    if (isLocked) return;
    const next = lines.filter(l => l.rowId !== rowId);
    setLines(next);
    setDirty(true);
    runPreview(dealId, currency, taxIncluded, expiresAt, next);
  };

  const handleCommitCell = (rowId: string, colKey: string, nextValue: string | number): void => {
    if (isLocked) return;
    const raw = String(nextValue).trim();
    const next = lines.map(line => {
      if (line.rowId !== rowId) return line;
      if (colKey === 'spec') return { ...line, spec: raw, label: raw };
      if (colKey === 'qty') return { ...line, qty: raw };
      if (colKey === 'unitPrice') return { ...line, unitPrice: raw };
      if (colKey === 'discount') return { ...line, discount: raw };
      if (colKey === 'taxRate') return { ...line, taxRate: raw };
      return line;
    });
    setLines(next);
    setDirty(true);
    runPreview(dealId, currency, taxIncluded, expiresAt, next);
  };

  const validateBeforeSave = (): boolean => {
    const errors: Record<string, string> = {};
    if (!dealId) errors.dealId = '请选择关联商机';
    if (!expiresAt || !/^\d{4}-\d{2}-\d{2}/.test(expiresAt)) errors.expiresAt = '请选择有效截止日期';
    if (lines.length === 0) errors.items = '请至少添加一项报价明细';
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const performSave = async (): Promise<QuoteRecord | null> => {
    if (isLocked || !validateBeforeSave()) return null;
    const epoch = sessionEpochRef.current;
    setSaving(true);
    setFormError(null);
    try {
      const saved = await saveQuote({
        ...(recordId !== undefined && lockVersion !== undefined ? { id: recordId, lockVersion } : {}),
        dealId,
        currency,
        taxIncluded,
        expiresAt: toEndOfDayIso(expiresAt),
        items: lines.map(item => ({
          productCode: item.productCode,
          spec: item.spec,
          qty: item.qty,
          unitPrice: item.unitPrice,
          discount: item.discount,
          taxRate: item.taxRate,
        })),
      });
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return null;
      setRecordId(saved.id);
      setQuoteNo(saved.quoteNo);
      setVersionNo(saved.versionNo);
      setLockVersion(saved.lockVersion);
      setStatus(saved.status);
      setAllowedActions(saved.allowedActions ?? allowedActions);
      setConflictState(null);
      setDirty(false);
      onSaved(saved);
      return saved;
    } catch (error) {
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return null;
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return null;
      }
      if (isStaleConflictError(error)) {
        setConflictState({
          message: '检测到版本冲突：服务器已有更新版本，您的输入已保留，请拉取最新版本对比。',
          latest: null,
          loadingLatest: false,
        });
        return null;
      }
      if (isValidationError(error)) {
        setFormError('部分字段格式或数值不合规，请核对后重试。');
        return null;
      }
      setFormError(error instanceof Error ? error.message : '保存草稿失败，请稍后重试。');
      return null;
    } finally {
      if (mountedRef.current && epoch === sessionEpochRef.current) {
        setSaving(false);
      }
    }
  };

  const handleSubmit = async () => {
    if (isLocked || previewStatus !== 'ready' || submitting || saving) return;
    const epoch = sessionEpochRef.current;
    setSubmitting(true);
    setFormError(null);
    try {
      const saved = await performSave();
      if (!saved || !mountedRef.current || epoch !== sessionEpochRef.current) return;
      if (saved.lockVersion === undefined) return;
      const submitted = await submitQuote({ id: saved.id, lockVersion: saved.lockVersion });
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      setStatus(submitted.status);
      setLockVersion(submitted.lockVersion);
      setAllowedActions(submitted.allowedActions ?? []);
      setDirty(false);
      if (submitted.status === 'approved' && dealId) {
        void refreshAssociatedDeal(dealId);
      }
      onSubmitted(submitted);
    } catch (error) {
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      if (isStaleConflictError(error)) {
        setConflictState({
          message: '提交时检测到版本冲突：您的输入已保留，请拉取最新版本对比后再操作。',
          latest: null,
          loadingLatest: false,
        });
        return;
      }
      if (isBlockedConflictError(error)) {
        setFormError('当前单据状态不允许提交，请刷新核对最新状态。');
        return;
      }
      setFormError(error instanceof Error ? error.message : '提交报价失败，请稍后重试。');
    } finally {
      if (mountedRef.current && epoch === sessionEpochRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleFetchLatestForCompare = async () => {
    if (!recordId) return;
    const epoch = sessionEpochRef.current;
    setConflictState(prev => (prev ? { ...prev, loadingLatest: true } : null));
    try {
      const latest = await getQuote(recordId);
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      setConflictState(prev => (prev ? { ...prev, latest, loadingLatest: false } : null));
    } catch (error) {
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      setConflictState(prev => (prev ? { ...prev, loadingLatest: false } : null));
      setFormError('拉取最新版本失败，请稍后重试。');
    }
  };

  const handleRequestClose = () => {
    if (dirty && !isLocked) {
      setLeaveConfirmOpen(true);
      return;
    }
    onClose();
  };

  const editableColumns = useMemo<InlineEditableColumn[]>(
    () => [
      { key: 'label', label: '产品 / 规格', editable: false },
      {
        key: 'qty',
        label: '数量',
        inputType: 'number',
        editable: !isLocked,
        validate: v => (Number(v) > 0 ? null : '数量须大于 0'),
      },
      {
        key: 'unitPrice',
        label: `单价 (${currency})`,
        inputType: 'number',
        editable: !isLocked,
        validate: v => (Number(v) > 0 ? null : '单价须大于 0'),
      },
      {
        key: 'discount',
        label: '折扣系数',
        inputType: 'number',
        editable: !isLocked,
        validate: v => (Number(v) > 0 && Number(v) <= 1 ? null : '折扣系数须在 (0, 1] 范围内'),
      },
      {
        key: 'taxRate',
        label: '税率',
        inputType: 'number',
        editable: !isLocked,
        validate: v => (Number(v) >= 0 && Number(v) <= 1 ? null : '税率须在 [0, 1] 范围内'),
      },
      { key: 'subtotal', label: '行小计', align: 'right', editable: false },
    ],
    [currency, isLocked],
  );

  const editableRows = useMemo<InlineEditableRow[]>(
    () =>
      lines.map(line => ({
        id: line.rowId,
        values: {
          label: line.label,
          qty: line.qty,
          unitPrice: line.unitPrice,
          discount: line.discount,
          taxRate: line.taxRate,
          subtotal: line.subtotal,
        },
      })),
    [lines],
  );

  const dealOptions = useMemo(
    () =>
      deals.map(d => ({
        value: d.id,
        label: d.accountName ? `${d.name} (${d.accountName})` : d.name,
      })),
    [deals],
  );

  const primarySubmitLabel = preview?.requiresApproval ? '提交特批' : '提交报价';
  const canSubmit = !isLocked && previewStatus === 'ready' && lines.length > 0 && !saving && !submitting;

  return (
    <section className="sw-crm-quotes-shell" aria-label="报价单编辑器">
      <header className="sw-crm-quotes-editor-header">
        <div className="sw-crm-quotes-actions">
          <Button variant="outline" size="sm" onClick={handleRequestClose}>
            <ArrowLeft size={14} aria-hidden />
            返回列表
          </Button>
          <strong className={quoteNo ? 'sw-crm-quotes-mono' : undefined}>
            {quoteNo ? `${quoteNo} v${versionNo}` : '新建报价单'}
          </strong>
          <StatusPill tone={QUOTE_STATUS_TONES[status]}>{QUOTE_STATUS_LABELS[status]}</StatusPill>
          {preview?.requiresApproval && (
            <Badge variant="destructive" data-testid="floor-approval-badge">
              <ShieldAlert size={13} aria-hidden />
              触发底价特批 · 审批级别 L{preview.approvalLevel}
            </Badge>
          )}
        </div>
        <div className="sw-crm-quotes-muted">
          {taxIncluded ? '单价口径：含税' : '单价口径：不含税'} · 币种：{currency}
        </div>
      </header>

      {detailLoading && <WorkbenchLoading message="正在加载报价单详情…" />}

      {detailLoadError && (
        <Alert
          variant="destructive"
          onRetry={() => setDetailRetryTick(t => t + 1)}
          retryLabel="重试"
        >
          <AlertTitle>详情加载失败</AlertTitle>
          <AlertDescription>{detailLoadError}</AlertDescription>
        </Alert>
      )}

      {rejectionReason && status === 'draft' && (
        <Alert variant="destructive">
          <AlertTitle>审批驳回原因</AlertTitle>
          <AlertDescription>{rejectionReason}</AlertDescription>
        </Alert>
      )}

      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      {conflictState && (
        <Alert variant="destructive">
          <AlertTitle>版本冲突</AlertTitle>
          <AlertDescription>
            <div>{conflictState.message}</div>
            <div className="sw-crm-quotes-actions" style={{ marginTop: 8 }}>
              <Button
                variant="outline"
                size="sm"
                disabled={conflictState.loadingLatest}
                onClick={handleFetchLatestForCompare}
              >
                <RefreshCw size={14} aria-hidden />
                {conflictState.loadingLatest ? '正在拉取…' : '拉取最新版本对比'}
              </Button>
              {conflictState.latest && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    sessionEpochRef.current += 1;
                    hydrateFromRecord(conflictState.latest!);
                    setConflictState(null);
                  }}
                >
                  采用最新版本覆盖当前输入
                </Button>
              )}
            </div>
            {conflictState.latest && (
              <div style={{ marginTop: 10 }}>
                <FieldDiffList
                  entries={[
                    { field: '锁版本', before: String(lockVersion ?? '—'), after: String(conflictState.latest.lockVersion ?? '—') },
                    { field: '含税总额', before: preview?.grossTotal ?? '—', after: conflictState.latest.grossTotal },
                    { field: '有效期', before: expiresAt, after: formatDateShort(conflictState.latest.expiresAt) },
                    { field: '明细行数', before: String(lines.length), after: String(conflictState.latest.items?.length ?? 0) },
                  ]}
                />
              </div>
            )}
          </AlertDescription>
        </Alert>
      )}

      <div className="sw-crm-quotes-card">
        <div className="sw-crm-quotes-meta-grid">
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-deal-select">关联商机</Label>
            <Combobox
              id="quote-deal-select"
              label="关联商机"
              value={dealId}
              options={dealOptions}
              disabled={isLocked || Boolean(recordId)}
              placeholder="请选择授权商机"
              onValueChange={next => {
                setDealId(next);
                setDirty(true);
                setFieldErrors(prev => ({ ...prev, dealId: '' }));
                runPreview(next, currency, taxIncluded, expiresAt, lines);
              }}
            />
            {selectedDeal?.accountName && (
              <span className="sw-crm-quotes-muted">关联客户：{selectedDeal.accountName}</span>
            )}
            {fieldErrors.dealId && <span className="sw-crm-quotes-field-error">{fieldErrors.dealId}</span>}
          </div>

          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-currency-select">币种</Label>
            <Select
              id="quote-currency-select"
              label="币种"
              value={currency}
              options={CURRENCY_OPTIONS}
              disabled={isLocked}
              onValueChange={next => {
                setCurrency(next);
                setDirty(true);
                runPreview(dealId, next, taxIncluded, expiresAt, lines);
              }}
            />
          </div>

          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-expires-input">有效期至</Label>
            <Input
              id="quote-expires-input"
              type="date"
              value={expiresAt}
              disabled={isLocked}
              onChange={e => {
                const next = e.target.value;
                setExpiresAt(next);
                setDirty(true);
                setFieldErrors(prev => ({ ...prev, expiresAt: '' }));
                runPreview(dealId, currency, taxIncluded, next, lines);
              }}
            />
            {fieldErrors.expiresAt && <span className="sw-crm-quotes-field-error">{fieldErrors.expiresAt}</span>}
          </div>

          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-tax-switch">单价含税口径</Label>
            <div className="sw-crm-quotes-actions" style={{ minHeight: 32 }}>
              <Switch
                id="quote-tax-switch"
                checked={taxIncluded}
                disabled={isLocked}
                aria-label="单价含税"
                onCheckedChange={checked => {
                  setTaxIncluded(checked);
                  setDirty(true);
                  runPreview(dealId, currency, checked, expiresAt, lines);
                }}
              />
              <span>{taxIncluded ? '含税单价' : '不含税单价'}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="sw-crm-quotes-editor-layout">
        <div className="sw-crm-quotes-tree-pane" aria-label="产品目录树">
          <strong>产品目录树</strong>
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-product-line">产品线</Label>
            <Select
              id="quote-product-line"
              label="产品线"
              value={selectedLine}
              options={lineOptions}
              onValueChange={setSelectedLine}
            />
          </div>
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-product-category">产品分类</Label>
            <Select
              id="quote-product-category"
              label="产品分类"
              value={selectedCategory}
              options={categoryOptions}
              onValueChange={setSelectedCategory}
            />
          </div>

          {productsLoading ? (
            <span className="sw-crm-quotes-muted">正在加载产品主档…</span>
          ) : productTree.length === 0 ? (
            <span className="sw-crm-quotes-muted">当前筛选下暂无可选产品</span>
          ) : (
            productTree.map(([groupKey, groupProducts]) => {
              const isOpen = expandedGroups[groupKey] ?? true;
              return (
                <Collapsible
                  key={groupKey}
                  open={isOpen}
                  onOpenChange={open => setExpandedGroups(prev => ({ ...prev, [groupKey]: open }))}
                  className="sw-crm-quotes-tree-group"
                >
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" style={{ justifyContent: 'flex-start' }}>
                      {isOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                      <span>{groupKey}</span>
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="sw-crm-quotes-tree-list">
                    {groupProducts.map(product => (
                      <button
                        key={product.productCode}
                        type="button"
                        className="sw-crm-quotes-tree-item"
                        disabled={isLocked}
                        onClick={() => handleAddProduct(product)}
                      >
                        <span>{product.name}</span>
                        <span className="sw-crm-quotes-mono sw-crm-quotes-muted">{product.model ?? product.productCode}</span>
                      </button>
                    ))}
                  </CollapsibleContent>
                </Collapsible>
              );
            })
          )}

          <div className="sw-crm-quotes-field" style={{ borderTop: '1px solid var(--sw-border)', paddingTop: 12 }}>
            <Label htmlFor="quote-custom-spec">非标规格</Label>
            <Input
              id="quote-custom-spec"
              placeholder="输入非标定制规格"
              value={customSpec}
              disabled={isLocked}
              onChange={e => setCustomSpec(e.target.value)}
            />
            {fieldErrors.customSpec && <span className="sw-crm-quotes-field-error">{fieldErrors.customSpec}</span>}
            <Button variant="outline" size="sm" disabled={isLocked} onClick={handleAddCustomSpec}>
              <Plus size={14} aria-hidden />
              添加非标行
            </Button>
          </div>
        </div>

        <div className="sw-crm-quotes-editor-main">
          <div className="sw-crm-quotes-card sw-crm-quotes-table-wrap">
            <div className="sw-crm-quotes-actions" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <strong>报价行项目</strong>
              <span className="sw-crm-quotes-muted">行小计 = 数量 × 单价 × 折扣系数（以服务端复算为准）</span>
            </div>
            {fieldErrors.items && <div className="sw-crm-quotes-field-error">{fieldErrors.items}</div>}
            <InlineEditableTable
              aria-label="报价行项目表格"
              columns={editableColumns}
              rows={editableRows}
              readOnly={isLocked}
              onCommitCell={handleCommitCell}
              rowActionsLabel="操作"
              renderRowActions={
                isLocked
                  ? undefined
                  : row => (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`移除行项目 ${row.values.label}`}
                        onClick={() => handleRemoveLine(row.id)}
                      >
                        <Trash2 size={14} aria-hidden />
                      </Button>
                    )
              }
            />

            {previewError && (
              <Alert variant="destructive" style={{ marginTop: 12 }}>
                <AlertDescription>{previewError}</AlertDescription>
              </Alert>
            )}

            <Collapsible open={breakdownOpen} onOpenChange={setBreakdownOpen} style={{ marginTop: 12 }}>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm">
                  {breakdownOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                  计算细项说明
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="sw-crm-quotes-muted" style={{ paddingTop: 8 }}>
                <div>计税口径：{taxIncluded ? '含税单价反算不含税总额' : '不含税单价加计税额得出含税总额'}</div>
                <div>复算状态：{previewStatus === 'loading' ? '服务端复算中…' : previewStatus === 'ready' ? '已同步服务端复算结果' : previewStatus === 'error' ? '复算失败，已禁用提交' : '待添加行项目'}</div>
              </CollapsibleContent>
            </Collapsible>
          </div>

          <div className="sw-crm-quotes-sticky-bar" data-testid="quote-sticky-summary">
            <div className="sw-crm-quotes-totals">
              <div className="sw-crm-quotes-total-item">
                <span className="sw-crm-quotes-muted">含税总额</span>
                <span className="sw-crm-quotes-total-value" data-testid="quote-gross-total">
                  {preview ? `${preview.currency} ${preview.grossTotal}` : '—'}
                </span>
              </div>
              <div className="sw-crm-quotes-total-item">
                <span className="sw-crm-quotes-muted">不含税总额</span>
                <span className="sw-crm-quotes-total-value" data-testid="quote-net-total">
                  {preview ? `${preview.currency} ${preview.netTotal}` : '—'}
                </span>
              </div>
            </div>

            {!isLocked && (
              <div className="sw-crm-quotes-actions">
                <Button variant="outline" disabled={saving || submitting} onClick={() => void performSave()}>
                  <Save size={14} aria-hidden />
                  {saving ? '保存中…' : '保存草稿'}
                </Button>
                <Button variant="default" disabled={!canSubmit} onClick={() => void handleSubmit()}>
                  <Send size={14} aria-hidden />
                  {submitting ? '提交中…' : primarySubmitLabel}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      <AlertDialog open={leaveConfirmOpen} onOpenChange={setLeaveConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>离开报价编辑？</AlertDialogTitle>
            <AlertDialogDescription>当前存在未保存的修改，离开后将丢失这些更改。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续编辑</AlertDialogCancel>
            <AlertDialogAction onClick={onClose}>放弃并离开</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FilterBar,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  CellEmpty,
  Combobox,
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
} from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import {
  exportQuote,
  getQuote,
  isQuoteForbiddenError,
  listQuoteProducts,
  previewQuote,
  refreshDealSummary,
  reviseQuote,
  saveQuote,
  sendQuote,
  submitQuote,
  voidQuote,
  QuoteApiError,
  type AuthorizedDealOption,
  type QuoteDetail,
  type QuoteItemInput,
  type QuotePreviewResult,
  type QuoteProduct,
  type QuoteStatus,
  type QuoteSummary,
} from './api';

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: '草稿',
  pending: '审批中',
  approved: '已批准',
  expired: '已失效',
  void: '已作废',
};

export const QUOTE_STATUS_TONES: Record<QuoteStatus, 'neutral' | 'info' | 'ok' | 'warn' | 'danger'> = {
  draft: 'neutral',
  pending: 'info',
  approved: 'ok',
  expired: 'warn',
  void: 'danger',
};

interface DraftLine {
  key: string;
  productCode: string | null;
  productName: string;
  spec: string;
  qty: string;
  unitPrice: string;
  discount: string;
  taxRate: string;
}

export interface QuoteEditorPanelProps {
  mode: 'create' | 'edit';
  quote: QuoteDetail | null;
  deals: readonly AuthorizedDealOption[];
  initialDealId?: string;
  fullPage?: boolean;
  readOnly?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onOpenFullPage?: () => void;
  onExitFullPage?: () => void;
  onSaved: (summary: QuoteSummary) => void;
  onForbidden: () => void;
  onClose?: () => void;
}

const CURRENCY_OPTIONS = [
  { value: 'CNY', label: '人民币 (CNY)' },
  { value: 'USD', label: '美元 (USD)' },
  { value: 'EUR', label: '欧元 (EUR)' },
] as const;

function defaultExpiryDate(): string {
  const date = new Date(Date.now() + 30 * 86_400_000);
  return date.toISOString().slice(0, 10);
}

function toDateInput(iso?: string): string {
  if (!iso) return defaultExpiryDate();
  return iso.slice(0, 10);
}

function toIsoExpiry(dateStr: string): string {
  if (!dateStr) return '';
  return dateStr.includes('T') ? dateStr : `${dateStr}T23:59:59.000Z`;
}

function toDraftLines(quote: QuoteDetail | null): DraftLine[] {
  if (!quote?.items?.length) return [];
  return quote.items.map((item, idx) => ({
    key: `line-${idx}-${item.productCode ?? 'custom'}`,
    productCode: item.productCode,
    productName: item.product?.name ?? item.productCode ?? '',
    spec: item.spec ?? '',
    qty: String(item.qty),
    unitPrice: String(item.unitPrice),
    discount: String(item.discount),
    taxRate: String(item.taxRate),
  }));
}

export function QuoteEditorPanel({
  mode,
  quote,
  deals,
  initialDealId,
  fullPage = false,
  readOnly = false,
  onDirtyChange,
  onOpenFullPage,
  onExitFullPage,
  onSaved,
  onForbidden,
  onClose,
}: QuoteEditorPanelProps) {
  const [dealId, setDealId] = useState<string>(quote?.dealId ?? initialDealId ?? '');
  const [currency, setCurrency] = useState<string>(quote?.currency ?? 'CNY');
  const [taxIncluded, setTaxIncluded] = useState<boolean>(quote?.taxIncluded ?? true);
  const [expiresAt, setExpiresAt] = useState<string>(toDateInput(quote?.expiresAt));
  const [lines, setLines] = useState<DraftLine[]>(() => toDraftLines(quote));
  const [lockVersion, setLockVersion] = useState<number | undefined>(quote?.lockVersion);
  const [currentQuote, setCurrentQuote] = useState<QuoteDetail | null>(quote);

  const [products, setProducts] = useState<QuoteProduct[]>([]);
  const [productSearch, setProductSearch] = useState<string>('');
  const [lineFilter, setLineFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');

  const [preview, setPreview] = useState<QuotePreviewResult | null>(null);
  const [previewState, setPreviewState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [previewError, setPreviewError] = useState<string>('');
  const previewSeqRef = useRef(0);

  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [fieldError, setFieldError] = useState<string>('');
  const [staleConflict, setStaleConflict] = useState(false);
  const [latestCompare, setLatestCompare] = useState<QuoteDetail | null>(null);
  const [showBreakdown, setShowBreakdown] = useState(false);

  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [leaveOpen, setLeaveOpen] = useState(false);

  const lineCounterRef = useRef(100);
  const itemsFingerprint = Array.isArray(quote?.items)
    ? `loaded:${quote.items.map(i => `${i.productCode ?? ''}|${i.spec ?? ''}|${i.qty}|${i.unitPrice}|${i.discount}|${i.taxRate}`).join(';')}`
    : 'summary';
  const syncKey = `${quote?.id ?? ''}:${quote?.lockVersion ?? ''}:${quote?.status ?? ''}:${itemsFingerprint}:${initialDealId ?? ''}:${mode}`;
  const lastSyncKeyRef = useRef(syncKey);

  useEffect(() => {
    if (lastSyncKeyRef.current === syncKey) return;
    lastSyncKeyRef.current = syncKey;
    setCurrentQuote(quote);
    setDealId(quote?.dealId ?? initialDealId ?? '');
    setCurrency(quote?.currency ?? 'CNY');
    setTaxIncluded(quote?.taxIncluded ?? true);
    setExpiresAt(toDateInput(quote?.expiresAt));
    setLines(toDraftLines(quote));
    setLockVersion(quote?.lockVersion);
    setDirty(false);
    setStaleConflict(false);
    setLatestCompare(null);
    setNotice('');
    setErrorMsg('');
    setFieldError('');
    setPreview(null);
    setPreviewState('idle');
  }, [syncKey, quote, initialDealId]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const actions = currentQuote?.allowedActions ?? [];
  const status: QuoteStatus = currentQuote?.status ?? 'draft';
  const canEdit =
    !readOnly &&
    (mode === 'create' || (status === 'draft' && actions.includes('save')));
  const canSubmit =
    !readOnly &&
    (mode === 'create' || (status === 'draft' && actions.includes('submit')));
  const canRevise = !readOnly && status === 'approved' && actions.includes('revise');
  const canVoid = !readOnly && (status === 'draft' || status === 'approved') && actions.includes('void');
  const canExport = !readOnly && status === 'approved' && actions.includes('export');
  const canSend = !readOnly && status === 'approved' && actions.includes('send');

  useEffect(() => {
    if (!canEdit) return;
    const controller = new AbortController();
    listQuoteProducts(
      { line: lineFilter || undefined, category: categoryFilter || undefined },
      controller.signal,
    )
      .then(res => setProducts(res.rows))
      .catch(err => {
        if (controller.signal.aborted) return;
        if (isQuoteForbiddenError(err)) onForbidden();
      });
    return () => controller.abort();
  }, [canEdit, lineFilter, categoryFilter, onForbidden]);

  const selectedDeal = useMemo(
    () => deals.find(d => d.id === dealId),
    [deals, dealId],
  );

  const productLines = useMemo(
    () => Array.from(new Set(products.map(p => p.line))).sort(),
    [products],
  );
  const categories = useMemo(
    () => Array.from(new Set(products.map(p => p.category))).sort(),
    [products],
  );

  const productTree = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const grouped = new Map<string, Map<string, QuoteProduct[]>>();
    for (const p of products) {
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.productCode.toLowerCase().includes(q) &&
        !(p.model ?? '').toLowerCase().includes(q)
      ) {
        continue;
      }
      let byCat = grouped.get(p.line);
      if (!byCat) {
        byCat = new Map();
        grouped.set(p.line, byCat);
      }
      const list = byCat.get(p.category) ?? [];
      list.push(p);
      byCat.set(p.category, list);
    }
    return grouped;
  }, [products, productSearch]);

  const buildPayload = useCallback(() => {
    const items: QuoteItemInput[] = lines.map(item => ({
      productCode: item.productCode ? item.productCode : null,
      spec: item.productCode ? null : item.spec.trim() || null,
      qty: item.qty.trim(),
      unitPrice: item.unitPrice.trim(),
      discount: item.discount.trim(),
      taxRate: item.taxRate.trim(),
    }));
    return {
      ...(currentQuote?.id ? { id: currentQuote.id, lockVersion } : {}),
      dealId,
      currency,
      taxIncluded,
      expiresAt: toIsoExpiry(expiresAt),
      items,
    };
  }, [lines, currentQuote?.id, lockVersion, dealId, currency, taxIncluded, expiresAt]);

  const hasValidDraftInputs = useMemo(() => {
    if (!dealId || !expiresAt || !lines.length) return false;
    return lines.every(
      item =>
        (Boolean(item.productCode) !== Boolean(item.spec.trim())) &&
        Number(item.qty) > 0 &&
        Number(item.unitPrice) > 0 &&
        Number(item.discount) > 0 &&
        Number(item.discount) <= 1 &&
        Number(item.taxRate) >= 0,
    );
  }, [dealId, expiresAt, lines]);

  // Automatic preview with monotonic sequence guard against out-of-order responses.
  useEffect(() => {
    if (!canEdit) return;
    if (!hasValidDraftInputs) {
      setPreview(null);
      setPreviewState('idle');
      setPreviewError('');
      return;
    }
    const seq = ++previewSeqRef.current;
    setPreviewState('loading');
    setPreviewError('');
    const controller = new AbortController();
    previewQuote(buildPayload(), controller.signal)
      .then(result => {
        if (seq !== previewSeqRef.current) return;
        setPreview(result);
        setPreviewState('ready');
      })
      .catch(err => {
        if (controller.signal.aborted || seq !== previewSeqRef.current) return;
        if (isQuoteForbiddenError(err)) {
          onForbidden();
          return;
        }
        setPreview(null);
        setPreviewState('error');
        setPreviewError(err instanceof QuoteApiError ? err.message : '金额复算失败，请检查行项目');
      });
    return () => controller.abort();
  }, [canEdit, hasValidDraftInputs, buildPayload, onForbidden]);

  const markDirty = () => {
    setDirty(true);
    setNotice('');
    setErrorMsg('');
    setFieldError('');
  };

  const addProductLine = (product: QuoteProduct) => {
    markDirty();
    setLines(prev => [
      ...prev,
      {
        key: `line-${++lineCounterRef.current}`,
        productCode: product.productCode,
        productName: product.name,
        spec: '',
        qty: '1',
        unitPrice: '100',
        discount: '1',
        taxRate: '0.13',
      },
    ]);
  };

  const addNonStandardLine = () => {
    markDirty();
    setLines(prev => [
      ...prev,
      {
        key: `line-${++lineCounterRef.current}`,
        productCode: null,
        productName: '非标规格',
        spec: '',
        qty: '1',
        unitPrice: '100',
        discount: '1',
        taxRate: '0.13',
      },
    ]);
  };

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    markDirty();
    setLines(prev => prev.map(item => (item.key === key ? { ...item, ...patch } : item)));
  };

  const removeLine = (key: string) => {
    markDirty();
    setLines(prev => prev.filter(item => item.key !== key));
  };

  const handleApiError = async (err: unknown) => {
    if (isQuoteForbiddenError(err)) {
      onForbidden();
      return;
    }
    if (err instanceof QuoteApiError) {
      if (err.status === 409 && err.code === 'STALE') {
        setStaleConflict(true);
        setErrorMsg(err.message);
        return;
      }
      if (err.status === 409 && err.code === 'BLOCKED') {
        setErrorMsg(err.message);
        if (currentQuote?.id) {
          try {
            const fresh = await getQuote(currentQuote.id);
            setCurrentQuote(fresh);
            setLockVersion(fresh.lockVersion);
            onSaved(fresh);
          } catch {
            // Keep message visible.
          }
        }
        return;
      }
      if (err.status === 422) {
        setFieldError(err.field ? `${err.field}: ${err.message}` : err.message);
        return;
      }
      setErrorMsg(err.message);
      return;
    }
    setErrorMsg('操作未完成，请稍后重试');
  };

  const handleSave = async (): Promise<QuoteSummary | null> => {
    if (!canEdit || busy || previewState !== 'ready') return null;
    setBusy(true);
    setErrorMsg('');
    setFieldError('');
    try {
      const saved = await saveQuote(buildPayload());
      setCurrentQuote(prev => ({ ...(prev ?? saved), ...saved, items: preview?.items ?? prev?.items }));
      setLockVersion(saved.lockVersion);
      setDirty(false);
      setStaleConflict(false);
      setLatestCompare(null);
      setNotice('草稿已保存');
      onSaved(saved);
      return saved;
    } catch (err) {
      await handleApiError(err);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAndSubmit = async () => {
    if (!canSubmit || busy || previewState !== 'ready') return;
    setBusy(true);
    setErrorMsg('');
    setFieldError('');
    try {
      const saved = await saveQuote(buildPayload());
      setLockVersion(saved.lockVersion);
      const submitted = await submitQuote(saved.id, saved.lockVersion ?? 1);
      setCurrentQuote(prev => ({ ...(prev ?? submitted), ...submitted, items: preview?.items ?? prev?.items }));
      setLockVersion(submitted.lockVersion);
      setDirty(false);
      setStaleConflict(false);
      setLatestCompare(null);
      setNotice(submitted.status === 'pending' ? '已提交底价特批，等待审批处理' : '报价已生效确认');
      if (submitted.status === 'approved' && (submitted.dealId ?? dealId)) {
        await refreshDealSummary(submitted.dealId ?? dealId);
      }
      onSaved(submitted);
    } catch (err) {
      await handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handlePullLatest = async () => {
    if (!currentQuote?.id) return;
    setBusy(true);
    try {
      const latest = await getQuote(currentQuote.id);
      setLatestCompare(latest);
    } catch (err) {
      await handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleRevise = async () => {
    if (!currentQuote?.id || lockVersion == null || !canRevise || busy) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const revised = await reviseQuote(currentQuote.id, lockVersion);
      const detail = await getQuote(revised.id);
      setCurrentQuote(detail);
      setLockVersion(detail.lockVersion);
      setLines(toDraftLines(detail));
      setExpiresAt(toDateInput(detail.expiresAt));
      setDirty(false);
      setNotice(`已基于当前版本创建修订草稿 V${detail.versionNo}`);
      onSaved(detail);
    } catch (err) {
      await handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVoid = async () => {
    if (!currentQuote?.id || lockVersion == null || !voidReason.trim() || busy) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const voided = await voidQuote(currentQuote.id, lockVersion, voidReason.trim());
      setCurrentQuote(prev => (prev ? { ...prev, ...voided } : voided));
      setLockVersion(voided.lockVersion);
      setVoidOpen(false);
      setVoidReason('');
      setDirty(false);
      setNotice('报价已作废');
      onSaved(voided);
    } catch (err) {
      await handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    if (!currentQuote?.id || lockVersion == null || !canExport || busy) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const doc = await exportQuote(currentQuote.id, lockVersion);
      setNotice(`服务端已生成正式报价单 ${doc.quoteNo} V${doc.versionNo}`);
    } catch (err) {
      await handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async () => {
    if (!currentQuote?.id || lockVersion == null || !canSend || busy) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await sendQuote(currentQuote.id, lockVersion);
      setNotice('已由服务端正式发出报价单');
    } catch (err) {
      await handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = () => {
    if (dirty) {
      setLeaveOpen(true);
      return;
    }
    if (fullPage) onExitFullPage?.();
    else onClose?.();
  };

  const requiresApproval = preview?.requiresApproval ?? currentQuote?.requiresApproval ?? false;
  const approvalLevel = preview?.approvalLevel ?? currentQuote?.approvalLevel ?? 0;
  const displayNet = preview?.netTotal ?? currentQuote?.netTotal ?? '—';
  const displayGross = preview?.grossTotal ?? currentQuote?.grossTotal ?? '—';

  const blockProtectedShortcut = (event: React.KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && ['p', 's', 'c'].includes(event.key.toLowerCase()) && status !== 'approved') {
      event.preventDefault();
    }
  };

  return (
    <div
      className="sw-crm-quotes"
      onContextMenu={event => event.preventDefault()}
      onKeyDown={blockProtectedShortcut}
    >
      <div className="sw-crm-quotes-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {currentQuote?.quoteNo ? (
              <CellCode className="sw-crm-quotes-mono">{currentQuote.quoteNo}</CellCode>
            ) : (
              <span className="font-medium">新建报价草稿</span>
            )}
            {currentQuote?.versionNo != null && (
              <span className="sw-crm-quotes-num">V{currentQuote.versionNo}</span>
            )}
            <StatusPill tone={QUOTE_STATUS_TONES[status]}>{QUOTE_STATUS_LABELS[status]}</StatusPill>
            {requiresApproval && approvalLevel > 0 && (
              <StatusPill tone="warn">触发底价特批 · {approvalLevel}级审批</StatusPill>
            )}
          </div>
          <div className="sw-crm-quotes-row-actions">
            {!fullPage && onOpenFullPage && (
              <Button variant="ghost" size="sm" onClick={onOpenFullPage}>
                整页编辑
              </Button>
            )}
            {fullPage && (
              <Button variant="outline" size="sm" onClick={handleLeave}>
                返回列表
              </Button>
            )}
            {canRevise && (
              <Button variant="outline" size="sm" disabled={busy} onClick={handleRevise}>
                修订新版本
              </Button>
            )}
            {canExport && (
              <Button variant="outline" size="sm" disabled={busy} onClick={handleExport}>
                正式导出
              </Button>
            )}
            {canSend && (
              <Button variant="outline" size="sm" disabled={busy} onClick={handleSend}>
                正式发出
              </Button>
            )}
            {canVoid && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" aria-label="更多操作">
                    <MoreHorizontal size={16} aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setVoidOpen(true)}>作废报价</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>

        {status === 'pending' && (
          <div className="mt-3">
            <Alert>当前报价处于审批中，内容已冻结，审批结果将通过系统工作流回写。</Alert>
          </div>
        )}
        {status === 'draft' && currentQuote?.reason && (
          <div className="mt-3">
            <Alert>驳回原因：{currentQuote.reason}</Alert>
          </div>
        )}
        {status === 'void' && currentQuote?.reason && (
          <div className="mt-3">
            <Alert>作废原因：{currentQuote.reason}</Alert>
          </div>
        )}
        {notice && (
          <div className="mt-3" role="status">
            <Alert>{notice}</Alert>
          </div>
        )}
        {errorMsg && (
          <div className="mt-3" role="alert">
            <Alert>{errorMsg}</Alert>
          </div>
        )}
        {fieldError && (
          <div className="mt-2 sw-crm-quotes-field-error" role="alert">
            {fieldError}
          </div>
        )}
        {staleConflict && (
          <div className="mt-3 sw-crm-quotes-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>当前输入已保留，未自动覆盖。可拉取服务端最新版本进行对比。</span>
              <Button variant="outline" size="sm" disabled={busy} onClick={handlePullLatest}>
                拉取最新版本对比
              </Button>
            </div>
            {latestCompare && (
              <div className="mt-2 text-xs">
                服务端最新版本：V{latestCompare.versionNo}（锁版本 {latestCompare.lockVersion}）·
                状态 {QUOTE_STATUS_LABELS[latestCompare.status]} ·
                含税总额 <span className="sw-crm-quotes-num">{latestCompare.grossTotal}</span> ·
                不含税总额 <span className="sw-crm-quotes-num">{latestCompare.netTotal}</span>
              </div>
            )}
          </div>
        )}

        <div className="sw-crm-quotes-grid mt-3">
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-deal">关联商机</Label>
            {canEdit && mode === 'create' ? (
              <Combobox
                id="quote-deal"
                label="选择关联商机"
                value={dealId}
                options={deals.map(d => ({
                  value: d.id,
                  label: d.accountName ? `${d.name}（${d.accountName}）` : d.name,
                }))}
                onValueChange={val => {
                  markDirty();
                  setDealId(val);
                }}
                placeholder="请选择授权商机"
              />
            ) : (
              <div>{selectedDeal?.name || currentQuote?.dealName || currentQuote?.dealId || <CellEmpty />}</div>
            )}
          </div>

          <div className="sw-crm-quotes-field">
            <Label>关联客户</Label>
            <div>{selectedDeal?.accountName || currentQuote?.accountName || <CellEmpty />}</div>
          </div>

          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-currency">币种</Label>
            {canEdit ? (
              <Select
                id="quote-currency"
                label="币种"
                value={currency}
                options={CURRENCY_OPTIONS}
                onValueChange={val => {
                  markDirty();
                  setCurrency(val);
                }}
              />
            ) : (
              <div>{currency}</div>
            )}
          </div>

          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-expires">有效期</Label>
            {canEdit ? (
              <Input
                id="quote-expires"
                type="date"
                value={expiresAt}
                onChange={e => {
                  markDirty();
                  setExpiresAt(e.target.value);
                }}
              />
            ) : (
              <div className="sw-crm-quotes-num">{toDateInput(currentQuote?.expiresAt)}</div>
            )}
          </div>

          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-tax-mode">单价计税口径</Label>
            <div className="flex items-center gap-2">
              <Switch
                id="quote-tax-mode"
                checked={taxIncluded}
                disabled={!canEdit}
                onCheckedChange={checked => {
                  markDirty();
                  setTaxIncluded(Boolean(checked));
                }}
              />
              <span>{taxIncluded ? '含税单价' : '未税单价'}</span>
            </div>
          </div>
        </div>
      </div>

      <div className={canEdit ? 'sw-crm-quotes-editor-split' : 'sw-crm-quotes'}>
        {canEdit && (
          <div className="sw-crm-quotes-card">
            <div className="flex items-center justify-between gap-2 mb-2">
              <strong>只读产品树</strong>
              <Button variant="outline" size="sm" onClick={addNonStandardLine}>
                <Plus size={14} aria-hidden />
                非标规格
              </Button>
            </div>
            <div className="mb-2">
              <FilterBar
                search={productSearch}
                onSearchChange={setProductSearch}
                searchLabel="搜索产品"
                placeholder="搜索产品名称或型号…"
                filters={
                  <>
                    <Select
                      label="按产品线筛选"
                      value={lineFilter}
                      options={[{ value: '', label: '全部产品线' }, ...productLines.map(v => ({ value: v, label: v }))]}
                      onValueChange={setLineFilter}
                    />
                    <Select
                      label="按分类筛选"
                      value={categoryFilter}
                      options={[{ value: '', label: '全部分类' }, ...categories.map(v => ({ value: v, label: v }))]}
                      onValueChange={setCategoryFilter}
                    />
                  </>
                }
                activeCount={(productSearch.trim() ? 1 : 0) + (lineFilter ? 1 : 0) + (categoryFilter ? 1 : 0)}
                onReset={() => {
                  setProductSearch('');
                  setLineFilter('');
                  setCategoryFilter('');
                }}
              />
            </div>
            <div className="sw-crm-quotes-tree" role="tree" aria-label="产品树">
              {productTree.size === 0 ? (
                <div className="text-xs">暂无可选产品，可添加非标规格行</div>
              ) : (
                Array.from(productTree.entries()).map(([lineName, byCategory]) => (
                  <div key={lineName} className="sw-crm-quotes-tree-group" role="treeitem" aria-expanded>
                    <div className="font-medium">{lineName}</div>
                    {Array.from(byCategory.entries()).map(([catName, list]) => (
                      <div key={catName} className="pl-2 sw-crm-quotes-tree-group">
                        <div className="text-xs">{catName}</div>
                        {list.map(prod => (
                          <button
                            key={prod.productCode}
                            type="button"
                            className="sw-crm-quotes-tree-item"
                            onClick={() => addProductLine(prod)}
                          >
                            <span>{prod.name}</span>
                            <span className="sw-crm-quotes-mono text-xs">{prod.model ?? prod.productCode}</span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <div className="sw-crm-quotes-card">
          <div className="flex items-center justify-between gap-2 mb-2">
            <strong>报价行项目</strong>
            {previewState === 'loading' && <span role="status">正在由服务端复算金额…</span>}
            {previewState === 'error' && (
              <span className="sw-crm-quotes-field-error" role="alert">
                {previewError}
              </span>
            )}
          </div>

          <Table className="sw-crm-quotes-table">
            <TableHeader>
              <TableRow>
                <TableHead>产品 / 非标规格</TableHead>
                <TableHead>数量</TableHead>
                <TableHead>单价 ({currency})</TableHead>
                <TableHead>折扣系数</TableHead>
                <TableHead>税率</TableHead>
                <TableHead>行小计</TableHead>
                {canEdit && <TableHead>操作</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={canEdit ? 7 : 6}>
                    <CellEmpty />
                  </TableCell>
                </TableRow>
              ) : (
                lines.map((row, idx) => {
                  const previewItem = preview?.items[idx] ?? currentQuote?.items?.[idx];
                  return (
                    <TableRow key={row.key}>
                      <TableCell>
                        {row.productCode ? (
                          <div>
                            <div>{row.productName || row.productCode}</div>
                            <CellCode className="sw-crm-quotes-mono">{row.productCode}</CellCode>
                          </div>
                        ) : canEdit ? (
                          <Input
                            aria-label={`第${idx + 1}行非标规格`}
                            placeholder="填写非标规格"
                            value={row.spec}
                            onChange={e => updateLine(row.key, { spec: e.target.value })}
                          />
                        ) : (
                          <span>{row.spec || <CellEmpty />}</span>
                        )}
                      </TableCell>
                      <TableCell className="sw-crm-quotes-num">
                        {canEdit ? (
                          <Input
                            aria-label={`第${idx + 1}行数量`}
                            value={row.qty}
                            onChange={e => updateLine(row.key, { qty: e.target.value })}
                          />
                        ) : (
                          row.qty
                        )}
                      </TableCell>
                      <TableCell className="sw-crm-quotes-num">
                        {canEdit ? (
                          <Input
                            aria-label={`第${idx + 1}行单价`}
                            value={row.unitPrice}
                            onChange={e => updateLine(row.key, { unitPrice: e.target.value })}
                          />
                        ) : (
                          row.unitPrice
                        )}
                      </TableCell>
                      <TableCell className="sw-crm-quotes-num">
                        {canEdit ? (
                          <Input
                            aria-label={`第${idx + 1}行折扣系数`}
                            value={row.discount}
                            onChange={e => updateLine(row.key, { discount: e.target.value })}
                          />
                        ) : (
                          row.discount
                        )}
                      </TableCell>
                      <TableCell className="sw-crm-quotes-num">
                        {canEdit ? (
                          <Input
                            aria-label={`第${idx + 1}行税率`}
                            value={row.taxRate}
                            onChange={e => updateLine(row.key, { taxRate: e.target.value })}
                          />
                        ) : (
                          row.taxRate
                        )}
                      </TableCell>
                      <TableCell className="sw-crm-quotes-num">
                        {previewItem?.subtotal ?? '—'}
                      </TableCell>
                      {canEdit && (
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`移除第${idx + 1}行`}
                            onClick={() => removeLine(row.key)}
                          >
                            <Trash2 size={14} aria-hidden />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>

          <div className="mt-2">
            <Button variant="ghost" size="sm" onClick={() => setShowBreakdown(v => !v)}>
              <ChevronDown size={14} aria-hidden />
              {showBreakdown ? '收起计算细项' : '展开计算细项'}
            </Button>
            {showBreakdown && (
              <div className="mt-2 text-xs sw-crm-quotes-num">
                口径：{taxIncluded ? '含税单价' : '未税单价'} · 币种：{currency} · 行小计 = 数量 x 单价 x 折扣系数（以服务端复算为准）
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="sw-crm-quotes-sticky">
        <div className="flex flex-wrap items-center gap-4 sw-crm-quotes-num">
          <div>
            <span>不含税总额：</span>
            <strong>{currency} {displayNet}</strong>
          </div>
          <div>
            <span>含税总额：</span>
            <strong>{currency} {displayGross}</strong>
          </div>
        </div>
        {canEdit && (
          <div className="sw-crm-quotes-row-actions">
            <Button variant="outline" disabled={busy || previewState !== 'ready'} onClick={handleSave}>
              保存草稿
            </Button>
            {canSubmit && (
              <Button
                variant="default"
                disabled={busy || previewState !== 'ready'}
                onClick={handleSaveAndSubmit}
              >
                {requiresApproval ? '提交特批' : '提交报价'}
              </Button>
            )}
          </div>
        )}
      </div>

      <Dialog open={voidOpen} onOpenChange={setVoidOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认作废报价</DialogTitle>
          </DialogHeader>
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-void-reason">作废原因</Label>
            <Textarea
              id="quote-void-reason"
              placeholder="请填写作废原因"
              value={voidReason}
              onChange={e => setVoidReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVoidOpen(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={!voidReason.trim() || busy}
              onClick={handleConfirmVoid}
            >
              确认作废
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDangerDialog
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        title="放弃未保存的报价修改？"
        description="离开后当前未保存的行项目与参数调整将会丢失。"
        impactSummary="将丢失当前报价草稿中未保存的变更"
        confirmLabel="放弃并离开"
        cancelLabel="继续编辑"
        onConfirm={() => {
          setLeaveOpen(false);
          setDirty(false);
          if (fullPage) onExitFullPage?.();
          else onClose?.();
        }}
      />
    </div>
  );
}

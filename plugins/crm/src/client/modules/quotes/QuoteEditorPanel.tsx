import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CategoryTreeSidebar as ProductCategoryTree,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldDiffList,
  type FieldDiffEntry,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  CellCode,
  CellEmpty,
  ConfirmDangerDialog,
  EmptyState,
  Input,
  Label,
  Select,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Maximize2,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  exportQuote,
  fetchQuoteDetail,
  isQuotesConflict,
  isQuotesForbidden,
  isQuotesUnauthorized,
  isQuotesValidationError,
  previewQuote,
  reviseQuote,
  saveQuote,
  sendQuote,
  submitQuote,
  voidQuote,
} from './api';
import {
  buildProductTree,
  CURRENCY_OPTIONS,
  defaultExpiryDate,
  formatShortDate,
  parseTreeSelection,
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_TONES,
  TAX_MODE_OPTIONS,
  toIsoExpiry,
} from './helpers';
import type {
  AuthorizedDealOption,
  QuoteDraftPayload,
  QuoteExportDocument,
  QuoteLineInput,
  QuotePreviewResponse,
  QuoteProduct,
  QuoteRecord,
} from './types';

interface EditableLine extends QuoteLineInput {
  key: string;
  productName?: string;
}

export interface QuoteEditorPanelProps {
  mode: 'drawer' | 'full';
  quote: QuoteRecord | null;
  deals: readonly AuthorizedDealOption[];
  initialDealId?: string;
  products: readonly QuoteProduct[];
  readOnly: boolean;
  listAllowedActions: readonly string[];
  onDirtyChange(dirty: boolean): void;
  onSaved(record: QuoteRecord): void;
  onQuoteConfirmed(dealId: string, record: QuoteRecord): void;
  onUnauthorized(): void;
  onForbidden(message: string): void;
  onOpenFullPage?(): void;
  onBackToList?(): void;
}

function makeLineKey(seed: number): string {
  return `line-${seed}`;
}

function toEditableLines(record: QuoteRecord | null, nextKey: () => string): EditableLine[] {
  if (!record?.items?.length) return [];
  return record.items.map(item => ({
    key: nextKey(),
    productCode: item.productCode ?? null,
    spec: item.spec ?? null,
    productName: item.product?.name ?? undefined,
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
  products,
  readOnly,
  listAllowedActions,
  onDirtyChange,
  onSaved,
  onQuoteConfirmed,
  onUnauthorized,
  onForbidden,
  onOpenFullPage,
  onBackToList,
}: QuoteEditorPanelProps) {
  const keySeedRef = useRef(1);
  const nextLineKey = useCallback(() => {
    keySeedRef.current += 1;
    return makeLineKey(keySeedRef.current);
  }, []);

  const [record, setRecord] = useState<QuoteRecord | null>(quote);
  const [dealId, setDealId] = useState<string>(quote?.dealId ?? initialDealId ?? deals[0]?.id ?? '');
  const [currency, setCurrency] = useState<string>(quote?.currency ?? 'CNY');
  const [taxIncluded, setTaxIncluded] = useState<boolean>(quote?.taxIncluded ?? false);
  const [expiresAt, setExpiresAt] = useState<string>(
    quote?.expiresAt ? formatShortDate(quote.expiresAt) : defaultExpiryDate(30),
  );
  const [lines, setLines] = useState<EditableLine[]>(() => toEditableLines(quote, nextLineKey));
  const [dirty, setDirty] = useState(false);

  const [selectedTreeId, setSelectedTreeId] = useState<string | null>('all');
  const [showCalcDetails, setShowCalcDetails] = useState(false);

  const [preview, setPreview] = useState<QuotePreviewResponse | null>(null);
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'pending' | 'ready' | 'error'>('idle');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewSeqRef = useRef(0);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [staleConflict, setStaleConflict] = useState(false);
  const [latestSnapshot, setLatestSnapshot] = useState<QuoteRecord | null>(null);
  const [exportedDoc, setExportedDoc] = useState<QuoteExportDocument | null>(null);

  const [voidTarget, setVoidTarget] = useState<{ id: string; lockVersion: number } | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);

  const activeActions = useMemo(() => {
    if (readOnly) return new Set<string>();
    if (record) return new Set(record.allowedActions);
    return new Set(listAllowedActions);
  }, [readOnly, record, listAllowedActions]);

  const status = record?.status ?? 'draft';
  const isDraft = status === 'draft';
  const canSave = !readOnly && isDraft && activeActions.has('save');
  const canSubmit = !readOnly && isDraft && activeActions.has('submit');
  const canEdit = canSave || canSubmit;
  const canRevise = !readOnly && status === 'approved' && activeActions.has('revise');
  const canVoid =
    !readOnly && (status === 'draft' || status === 'approved') && activeActions.has('void');
  const canExport = !readOnly && status === 'approved' && activeActions.has('export');
  const canSend = !readOnly && status === 'approved' && activeActions.has('send');

  useEffect(() => {
    setRecord(quote);
    setDealId(quote?.dealId ?? initialDealId ?? deals[0]?.id ?? '');
    setCurrency(quote?.currency ?? 'CNY');
    setTaxIncluded(quote?.taxIncluded ?? false);
    setExpiresAt(quote?.expiresAt ? formatShortDate(quote.expiresAt) : defaultExpiryDate(30));
    setLines(toEditableLines(quote, nextLineKey));
    setDirty(false);
    setStaleConflict(false);
    setLatestSnapshot(null);
    setActionError(null);
    setActionNotice(null);
    setFieldErrors({});
    setExportedDoc(null);
    setPreview(null);
    setPreviewStatus('idle');
    setPreviewError(null);
  }, [quote?.id, quote?.lockVersion, initialDealId, nextLineKey]);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dealId && deals.length > 0) {
      setDealId(initialDealId ?? deals[0].id);
    }
  }, [dealId, deals, initialDealId]);

  const selectedDeal = useMemo(
    () => deals.find(item => item.id === dealId) ?? null,
    [deals, dealId],
  );

  const dealProductLine = selectedDeal?.productLine;
  const scopedProducts = useMemo(() => {
    if (!dealProductLine) return products;
    return products.filter(item => item.line === dealProductLine);
  }, [products, dealProductLine]);

  const treeNodes = useMemo(() => buildProductTree(scopedProducts), [scopedProducts]);

  const visibleProducts = useMemo(() => {
    const { line, category } = parseTreeSelection(selectedTreeId);
    return scopedProducts.filter(
      item => (!line || item.line === line) && (!category || item.category === category),
    );
  }, [scopedProducts, selectedTreeId]);

  const buildPayload = useCallback((): QuoteDraftPayload | null => {
    if (!dealId || !expiresAt.trim() || lines.length === 0) return null;
    const validItems: QuoteLineInput[] = [];
    for (const line of lines) {
      const code = line.productCode?.trim() || null;
      const spec = line.spec?.trim() || null;
      if ((code ? 1 : 0) === (spec ? 1 : 0)) return null;
      if (!line.qty.trim() || !line.unitPrice.trim() || !line.discount.trim() || !line.taxRate.trim()) {
        return null;
      }
      validItems.push({
        ...(code ? { productCode: code } : { spec }),
        qty: line.qty.trim(),
        unitPrice: line.unitPrice.trim(),
        discount: line.discount.trim(),
        taxRate: line.taxRate.trim(),
      });
    }
    return {
      ...(record?.id && record.lockVersion != null
        ? { id: record.id, lockVersion: record.lockVersion }
        : {}),
      dealId,
      currency,
      taxIncluded,
      expiresAt: toIsoExpiry(expiresAt),
      items: validItems,
    };
  }, [dealId, expiresAt, lines, record?.id, record?.lockVersion, currency, taxIncluded]);

  // Trigger live server preview whenever editable draft inputs change.
  useEffect(() => {
    if (!canEdit) return;
    const payload = buildPayload();
    if (!payload) {
      previewSeqRef.current += 1;
      setPreview(null);
      setPreviewStatus('idle');
      setPreviewError(null);
      return;
    }

    const seq = ++previewSeqRef.current;
    const controller = new AbortController();
    setPreviewStatus('pending');
    setPreviewError(null);

    previewQuote(payload, controller.signal)
      .then(res => {
        if (seq !== previewSeqRef.current || controller.signal.aborted) return;
        setPreview(res);
        setPreviewStatus('ready');
      })
      .catch(err => {
        if (seq !== previewSeqRef.current || controller.signal.aborted) return;
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (isQuotesUnauthorized(err)) {
          onUnauthorized();
          return;
        }
        if (isQuotesForbidden(err)) {
          onForbidden(err.message);
          return;
        }
        setPreview(null);
        setPreviewStatus('error');
        setPreviewError(err instanceof Error ? err.message : '金额复算失败，请核对后重试');
      });

    return () => {
      controller.abort();
    };
  }, [canEdit, buildPayload, onUnauthorized, onForbidden]);

  const markDirty = useCallback(() => {
    setDirty(true);
    setActionNotice(null);
    setActionError(null);
    setFieldErrors({});
  }, []);

  const handlePickProduct = useCallback(
    (product: QuoteProduct) => {
      if (!canEdit) return;
      markDirty();
      setLines(prev => [
        ...prev,
        {
          key: nextLineKey(),
          productCode: product.productCode,
          spec: null,
          productName: product.name,
          qty: '1',
          unitPrice: '100',
          discount: '1',
          taxRate: '0.13',
        },
      ]);
    },
    [canEdit, markDirty, nextLineKey],
  );

  const handleAddCustomSpecLine = useCallback(() => {
    if (!canEdit) return;
    markDirty();
    setLines(prev => [
      ...prev,
      {
        key: nextLineKey(),
        productCode: null,
        spec: '定制规格',
        qty: '1',
        unitPrice: '100',
        discount: '1',
        taxRate: '0.13',
      },
    ]);
  }, [canEdit, markDirty, nextLineKey]);

  const handleUpdateLine = useCallback(
    (key: string, patch: Partial<EditableLine>) => {
      if (!canEdit) return;
      markDirty();
      setLines(prev => prev.map(item => (item.key === key ? { ...item, ...patch } : item)));
    },
    [canEdit, markDirty],
  );

  const handleRemoveLine = useCallback(
    (key: string) => {
      if (!canEdit) return;
      markDirty();
      setLines(prev => prev.filter(item => item.key !== key));
    },
    [canEdit, markDirty],
  );

  const handleApiError = useCallback(
    (err: unknown) => {
      if (isQuotesUnauthorized(err)) {
        onUnauthorized();
        return;
      }
      if (isQuotesForbidden(err)) {
        onForbidden(err.message);
        return;
      }
      if (isQuotesConflict(err, 'STALE')) {
        setStaleConflict(true);
        setActionError('记录版本已更新，当前输入已保留，请先拉取最新版本对比后再操作');
        return;
      }
      if (isQuotesValidationError(err)) {
        setActionError(err.message);
        if (err.fields) setFieldErrors(err.fields);
        return;
      }
      setActionError(err instanceof Error ? err.message : '操作未能完成，请稍后重试');
    },
    [onUnauthorized, onForbidden],
  );

  const handleSave = useCallback(async () => {
    const payload = buildPayload();
    if (!payload) {
      setActionError('请完善商机、有效期和至少一条有效产品明细');
      return;
    }
    setBusyAction('save');
    setActionError(null);
    setActionNotice(null);
    try {
      const saved = await saveQuote(payload);
      setRecord(prev => ({
        ...(prev ?? saved),
        ...saved,
        items: preview?.items ?? prev?.items,
      }));
      setDirty(false);
      setStaleConflict(false);
      setLatestSnapshot(null);
      setActionNotice('草稿已保存');
      onSaved(saved);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyAction(null);
    }
  }, [buildPayload, preview?.items, onSaved, handleApiError]);

  const handleSubmit = useCallback(async () => {
    const payload = buildPayload();
    if (!payload || previewStatus !== 'ready') {
      setActionError('金额复算尚未完成，暂不可提交');
      return;
    }
    setBusyAction('submit');
    setActionError(null);
    setActionNotice(null);
    try {
      const saved = await saveQuote(payload);
      const latestLock = saved.lockVersion ?? 1;
      const submitted = await submitQuote({ id: saved.id, lockVersion: latestLock });
      setRecord(prev => ({
        ...(prev ?? submitted),
        ...submitted,
        items: preview?.items ?? prev?.items,
      }));
      setDirty(false);
      setStaleConflict(false);
      setLatestSnapshot(null);
      onSaved(submitted);
      if (submitted.status === 'approved') {
        setActionNotice('报价已批准生效，关联商机预估金额与时间轴已同步刷新');
        onQuoteConfirmed(dealId, submitted);
      } else {
        setActionNotice('已提交底价特批，单据已冻结等待审批');
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyAction(null);
    }
  }, [buildPayload, previewStatus, preview?.items, onSaved, onQuoteConfirmed, dealId, handleApiError]);

  const handlePullLatest = useCallback(async () => {
    if (!record?.id) return;
    setBusyAction('pull');
    setActionError(null);
    try {
      const latest = await fetchQuoteDetail(record.id);
      setLatestSnapshot(latest);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyAction(null);
    }
  }, [record?.id, handleApiError]);

  const handleRevise = useCallback(async () => {
    if (!record?.id || record.lockVersion == null) return;
    setBusyAction('revise');
    setActionError(null);
    setActionNotice(null);
    try {
      const revised = await reviseQuote({ id: record.id, lockVersion: record.lockVersion });
      const detail = await fetchQuoteDetail(revised.id).catch(() => revised);
      setRecord(detail);
      setLines(toEditableLines(detail, nextLineKey));
      setDirty(false);
      setActionNotice(`已另起新版本 v${detail.versionNo}`);
      onSaved(detail);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyAction(null);
    }
  }, [record?.id, record?.lockVersion, nextLineKey, onSaved, handleApiError]);

  const handleConfirmVoid = useCallback(async () => {
    if (!voidTarget) return;
    const trimmed = voidReason.trim();
    if (!trimmed) {
      setFieldErrors({ voidReason: '请填写作废原因' });
      return;
    }
    setBusyAction('void');
    setActionError(null);
    setActionNotice(null);
    try {
      const voided = await voidQuote({
        id: voidTarget.id,
        lockVersion: voidTarget.lockVersion,
        reason: trimmed,
        confirmed: true,
      });
      setRecord(prev => (prev && prev.id === voided.id ? { ...prev, ...voided } : prev));
      setVoidTarget(null);
      setVoidReason('');
      setDirty(false);
      setActionNotice('报价单已作废');
      onSaved(voided);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyAction(null);
    }
  }, [voidTarget, voidReason, onSaved, handleApiError]);

  const handleOfficialAction = useCallback(
    async (kind: 'export' | 'send') => {
      if (!record?.id || record.lockVersion == null || record.status !== 'approved') return;
      setBusyAction(kind);
      setActionError(null);
      setActionNotice(null);
      try {
        if (kind === 'export') {
          const doc = await exportQuote({ id: record.id, lockVersion: record.lockVersion });
          setExportedDoc(doc);
          setActionNotice(`已完成正式导出：${doc.quoteNo} v${doc.versionNo}`);
        } else {
          await sendQuote({ id: record.id, lockVersion: record.lockVersion });
          setActionNotice(`已正式发出报价单 ${record.quoteNo} v${record.versionNo}`);
        }
      } catch (err) {
        if (isQuotesConflict(err, 'BLOCKED')) {
          setActionError('当前报价状态已变更，禁止执行正式导出或发出，已为您刷新最新状态');
          try {
            const refreshed = await fetchQuoteDetail(record.id);
            setRecord(refreshed);
            onSaved(refreshed);
          } catch {
            // Keep the blocked state explanation if refresh also fails.
          }
          return;
        }
        handleApiError(err);
      } finally {
        setBusyAction(null);
      }
    },
    [record?.id, record?.lockVersion, record?.status, record?.quoteNo, record?.versionNo, onSaved, handleApiError],
  );

  const requiresApproval = preview?.requiresApproval ?? record?.requiresApproval ?? false;
  const approvalLevel = preview?.approvalLevel ?? record?.approvalLevel ?? 0;
  const displayNetTotal = preview?.netTotal ?? record?.netTotal ?? '—';
  const displayGrossTotal = preview?.grossTotal ?? record?.grossTotal ?? '—';

  const diffEntries = useMemo<FieldDiffEntry[]>(() => {
    if (!latestSnapshot) return [];
    return [
      {
        field: '锁版本',
        before: String(record?.lockVersion ?? '—'),
        after: String(latestSnapshot.lockVersion ?? '—'),
      },
      {
        field: '状态',
        before: QUOTE_STATUS_LABELS[status],
        after: QUOTE_STATUS_LABELS[latestSnapshot.status],
      },
      {
        field: '有效期',
        before: expiresAt || '—',
        after: formatShortDate(latestSnapshot.expiresAt) || '—',
      },
      {
        field: '含税总额',
        before: displayGrossTotal,
        after: latestSnapshot.grossTotal,
      },
    ];
  }, [latestSnapshot, record?.lockVersion, status, expiresAt, displayGrossTotal]);

  const dealOptions = useMemo(
    () =>
      deals.map(item => ({
        value: item.id,
        label: `${item.name}（${item.accountName}）`,
      })),
    [deals],
  );

  const handleRequestBack = useCallback(() => {
    if (dirty) {
      setLeaveConfirmOpen(true);
    } else {
      onBackToList?.();
    }
  }, [dirty, onBackToList]);

  return (
    <div
      className="sw-crm-quotes-editor"
      data-testid="quote-editor-panel"
      onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && ['p', 's'].includes(event.key.toLowerCase())) {
          event.preventDefault();
        }
      }}
    >
      <div className="sw-crm-quotes-lines-head">
        <div className="sw-crm-quotes-version-row">
          {mode === 'full' && onBackToList && (
            <Button variant="outline" size="sm" onClick={handleRequestBack}>
              <ArrowLeft size={14} aria-hidden />
              返回列表
            </Button>
          )}
          {record ? (
            <>
              <CellCode className="sw-crm-quotes-code">{record.quoteNo}</CellCode>
              <span className="sw-crm-quotes-muted sw-crm-quotes-num">v{record.versionNo}</span>
              <StatusPill tone={QUOTE_STATUS_TONES[status]}>
                {QUOTE_STATUS_LABELS[status]}
              </StatusPill>
            </>
          ) : (
            <StatusPill tone="neutral">新建草稿</StatusPill>
          )}
        </div>

        <div className="sw-crm-quotes-actions-row">
          {mode === 'drawer' && onOpenFullPage && (
            <Button variant="ghost" size="sm" onClick={onOpenFullPage}>
              <Maximize2 size={14} aria-hidden />
              整页编辑
            </Button>
          )}
          {canRevise && (
            <Button
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={handleRevise}
            >
              <RefreshCw size={14} aria-hidden />
              修订新版本
            </Button>
          )}
          {canExport && (
            <Button
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={() => handleOfficialAction('export')}
            >
              <Download size={14} aria-hidden />
              正式导出
            </Button>
          )}
          {canSend && (
            <Button
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={() => handleOfficialAction('send')}
            >
              <Send size={14} aria-hidden />
              正式发出
            </Button>
          )}
          {canVoid && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" aria-label="更多操作">
                  更多
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => {
                    if (!record?.id || record.lockVersion == null) return;
                    setVoidTarget({ id: record.id, lockVersion: record.lockVersion });
                    setVoidReason('');
                    setFieldErrors({});
                  }}
                >
                  作废报价单
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="sw-crm-quotes-banner-stack">
        {status === 'pending' && (
          <Alert>
            <AlertTitle>审批中已冻结</AlertTitle>
            <AlertDescription>
              当前报价单正在原生审批流中处理，审批完成前不可编辑，亦不可正式导出或发出。
            </AlertDescription>
          </Alert>
        )}

        {isDraft && record?.reason && (
          <Alert variant="destructive">
            <AlertTitle>审批已驳回</AlertTitle>
            <AlertDescription>驳回原因：{record.reason}。修改后可重新提交。</AlertDescription>
          </Alert>
        )}

        {status === 'void' && record?.reason && (
          <Alert>
            <AlertTitle>报价单已作废</AlertTitle>
            <AlertDescription>作废原因：{record.reason}</AlertDescription>
          </Alert>
        )}

        {requiresApproval && (
          <Alert data-testid="floor-price-approval-banner">
            <ShieldAlert size={16} aria-hidden />
            <AlertTitle>触发底价特批</AlertTitle>
            <AlertDescription>
              当前报价需走特批流程，审批级别：L{approvalLevel}（审批详情由原生工作流处理）。
            </AlertDescription>
          </Alert>
        )}

        {staleConflict && (
          <Alert variant="destructive" data-testid="quote-stale-conflict">
            <AlertTitle>版本冲突</AlertTitle>
            <AlertDescription>
              服务器上的报价版本已更新。您的输入已保留，系统不会自动覆盖。
            </AlertDescription>
            <Button
              variant="outline"
              size="sm"
              disabled={busyAction === 'pull'}
              onClick={handlePullLatest}
            >
              拉取最新版本对比
            </Button>
          </Alert>
        )}

        {latestSnapshot && diffEntries.length > 0 && (
          <div className="sw-crm-quotes-surface" data-testid="quote-version-diff">
            <FieldDiffList entries={diffEntries} />
          </div>
        )}

        {actionError && (
          <Alert variant="destructive">
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        )}

        {previewError && (
          <Alert variant="destructive">
            <AlertDescription>{previewError}</AlertDescription>
          </Alert>
        )}

        {actionNotice && (
          <Alert>
            <AlertDescription>{actionNotice}</AlertDescription>
          </Alert>
        )}

        {exportedDoc && (
          <div className="sw-crm-quotes-calc-box" data-testid="quote-export-summary">
            <div className="sw-crm-quotes-version-row">
              <FileText size={14} aria-hidden />
              <span>服务端导出单据已生成：</span>
              <CellCode className="sw-crm-quotes-code">{exportedDoc.quoteNo}</CellCode>
              <span className="sw-crm-quotes-num">v{exportedDoc.versionNo}</span>
              <span className="sw-crm-quotes-num">
                含税总额 {exportedDoc.currency} {exportedDoc.grossTotal}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Header fields */}
      <div className="sw-crm-quotes-form-grid">
        {!readOnly && (
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-deal-select">关联商机</Label>
            {dealOptions.length > 0 ? (
              <Select
                id="quote-deal-select"
                label="关联商机"
                value={dealId}
                options={dealOptions}
                disabled={!canEdit || Boolean(record?.id)}
                onValueChange={val => {
                  markDirty();
                  setDealId(val);
                }}
              />
            ) : (
              <span className="sw-crm-quotes-muted">
                {record?.dealId ? `商机 #${record.dealId}` : '暂无可选授权商机'}
              </span>
            )}
            {selectedDeal?.accountName && (
              <span className="sw-crm-quotes-muted">关联客户：{selectedDeal.accountName}</span>
            )}
            {fieldErrors.dealId && (
              <span className="sw-crm-quotes-field-error">{fieldErrors.dealId}</span>
            )}
          </div>
        )}

        <div className="sw-crm-quotes-field">
          <Label htmlFor="quote-currency-select">币种</Label>
          <Select
            id="quote-currency-select"
            label="币种"
            value={currency}
            options={CURRENCY_OPTIONS}
            disabled={!canEdit}
            onValueChange={val => {
              markDirty();
              setCurrency(val);
            }}
          />
        </div>

        {!readOnly && (
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-tax-mode-select">单价计税口径</Label>
            <Select
              id="quote-tax-mode-select"
              label="单价计税口径"
              value={taxIncluded ? 'inclusive' : 'exclusive'}
              options={TAX_MODE_OPTIONS}
              disabled={!canEdit}
              onValueChange={val => {
                markDirty();
                setTaxIncluded(val === 'inclusive');
              }}
            />
          </div>
        )}

        <div className="sw-crm-quotes-field">
          <Label htmlFor="quote-expiry-input">有效期</Label>
          <Input
            id="quote-expiry-input"
            aria-label="有效期"
            type="date"
            value={expiresAt}
            disabled={!canEdit}
            onChange={event => {
              markDirty();
              setExpiresAt(event.target.value);
            }}
          />
          {fieldErrors.expiresAt && (
            <span className="sw-crm-quotes-field-error">{fieldErrors.expiresAt}</span>
          )}
        </div>
      </div>

      {/* Product tree + Line items */}
      <div className={canEdit ? 'sw-crm-quotes-editor-layout' : 'sw-crm-quotes-editor'}>
        {canEdit && (
          <div className="sw-crm-quotes-tree-box" data-testid="quote-product-tree">
            <ProductCategoryTree
              title="只读产品树"
              shortcuts={[{ id: 'all', label: '全部产品', count: scopedProducts.length }]}
              nodes={treeNodes}
              selectedId={selectedTreeId}
              onSelect={id => setSelectedTreeId(id ?? 'all')}
              allowDeselect={false}
              defaultExpandedLevel={2}
              collapsible={false}
            />
            <div className="sw-crm-quotes-tree-products">
              {visibleProducts.length === 0 ? (
                <span className="sw-crm-quotes-muted">当前分类暂无可选型号</span>
              ) : (
                visibleProducts.map(item => (
                  <button
                    key={item.productCode}
                    type="button"
                    className="sw-crm-quotes-product-pick"
                    onClick={() => handlePickProduct(item)}
                  >
                    <span>
                      {item.name}（{item.model ?? item.productCode}）
                    </span>
                    <Plus size={14} aria-hidden />
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        <div className="sw-crm-quotes-editor">
          <div className="sw-crm-quotes-lines-head">
            <span className="sw-crm-quotes-muted">
              行项目明细（行小计 = 数量 × 单价 × 折扣系数，以服务端复算为准）
            </span>
            {canEdit && (
              <Button variant="outline" size="sm" onClick={handleAddCustomSpecLine}>
                <Plus size={14} aria-hidden />
                添加非标规格
              </Button>
            )}
          </div>

          {lines.length === 0 ? (
            <EmptyState
              title="暂无报价明细"
              description={
                canEdit ? '请从左侧产品树选择型号，或添加非标规格行。' : '该报价单暂未展开明细。'
              }
            />
          ) : (
            <div className="sw-crm-quotes-table-wrap">
              <Table aria-label="报价行项目">
                <TableHeader>
                  <TableRow>
                    <TableHead>产品 / 非标规格</TableHead>
                    <TableHead align="right">数量</TableHead>
                    <TableHead align="right">单价</TableHead>
                    <TableHead align="right">折扣系数</TableHead>
                    <TableHead align="right">税率</TableHead>
                    <TableHead align="right">行小计</TableHead>
                    {canEdit && <TableHead align="right">操作</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((line, index) => {
                    const computed = preview?.items[index] ?? record?.items?.[index];
                    const isCustom = !line.productCode;
                    return (
                      <TableRow key={line.key} data-testid={`quote-line-row-${index}`}>
                        <TableCell>
                          {isCustom ? (
                            canEdit ? (
                              <Input
                                aria-label={`第 ${index + 1} 行非标规格`}
                                value={line.spec ?? ''}
                                onChange={event =>
                                  handleUpdateLine(line.key, { spec: event.target.value })
                                }
                              />
                            ) : (
                              <span>{line.spec || <CellEmpty />}</span>
                            )
                          ) : (
                            <div className="sw-crm-quotes-version-row">
                              <CellCode className="sw-crm-quotes-code">{line.productCode}</CellCode>
                              {line.productName && (
                                <span className="sw-crm-quotes-muted">{line.productName}</span>
                              )}
                            </div>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          {canEdit ? (
                            <Input
                              aria-label={`第 ${index + 1} 行数量`}
                              className="sw-crm-quotes-inline-input sw-crm-quotes-num"
                              value={line.qty}
                              onChange={event =>
                                handleUpdateLine(line.key, { qty: event.target.value })
                              }
                            />
                          ) : (
                            <span className="sw-crm-quotes-num">{line.qty}</span>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          {canEdit ? (
                            <Input
                              aria-label={`第 ${index + 1} 行单价`}
                              className="sw-crm-quotes-inline-input sw-crm-quotes-num"
                              value={line.unitPrice}
                              onChange={event =>
                                handleUpdateLine(line.key, { unitPrice: event.target.value })
                              }
                            />
                          ) : (
                            <span className="sw-crm-quotes-num">{line.unitPrice}</span>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          {canEdit ? (
                            <Input
                              aria-label={`第 ${index + 1} 行折扣系数`}
                              className="sw-crm-quotes-inline-input sw-crm-quotes-num"
                              value={line.discount}
                              onChange={event =>
                                handleUpdateLine(line.key, { discount: event.target.value })
                              }
                            />
                          ) : (
                            <span className="sw-crm-quotes-num">{line.discount}</span>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          {canEdit ? (
                            <Input
                              aria-label={`第 ${index + 1} 行税率`}
                              className="sw-crm-quotes-inline-input sw-crm-quotes-num"
                              value={line.taxRate}
                              onChange={event =>
                                handleUpdateLine(line.key, { taxRate: event.target.value })
                              }
                            />
                          ) : (
                            <span className="sw-crm-quotes-num">{line.taxRate}</span>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <span className="sw-crm-quotes-num">
                            {computed ? computed.subtotal : '—'}
                          </span>
                        </TableCell>
                        {canEdit && (
                          <TableCell align="right">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`移除第 ${index + 1} 行`}
                              onClick={() => handleRemoveLine(line.key)}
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
            </div>
          )}

          {/* Collapsible calculation breakdown */}
          {!readOnly && (preview?.items.length || record?.items?.length) ? (
            <div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowCalcDetails(prev => !prev)}
                aria-expanded={showCalcDetails}
              >
                {showCalcDetails ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                {showCalcDetails ? '折叠计算细项' : '展开计算细项'}
              </Button>
              {showCalcDetails && (
                <div className="sw-crm-quotes-calc-box" data-testid="quote-calc-details">
                  <div>
                    计税口径：{taxIncluded ? '含税单价' : '不含税单价'} · 币种：{currency}
                  </div>
                  {(preview?.items ?? record?.items ?? []).map((item, idx) => (
                    <div key={idx} className="sw-crm-quotes-num">
                      第 {idx + 1} 行：不含税 {item.net} / 含税 {item.gross}（税率 {item.taxRate}）
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {/* Sticky totals & primary action bar */}
      <div className="sw-crm-quotes-sticky-bar" data-testid="quote-sticky-summary">
        <div className="sw-crm-quotes-totals">
          <span className="sw-crm-quotes-total-item">
            <span className="sw-crm-quotes-muted">不含税总额</span>
            <span className="sw-crm-quotes-total-value">
              {currency} {displayNetTotal}
            </span>
          </span>
          <span className="sw-crm-quotes-total-item">
            <span className="sw-crm-quotes-muted">含税总额</span>
            <span className="sw-crm-quotes-total-value">
              {currency} {displayGrossTotal}
            </span>
          </span>
          {previewStatus === 'pending' && (
            <span className="sw-crm-quotes-muted">正在复算金额…</span>
          )}
        </div>

        {canEdit && (
          <div className="sw-crm-quotes-actions-row">
            {canSave && (
              <Button
                variant="outline"
                disabled={busyAction !== null || !buildPayload()}
                onClick={handleSave}
              >
                保存草稿
              </Button>
            )}
            {canSubmit && (
              <Button
                variant="default"
                disabled={busyAction !== null || previewStatus !== 'ready'}
                onClick={handleSubmit}
              >
                {requiresApproval ? '提交特批' : '提交报价'}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Void confirmation dialog with required reason */}
      <Dialog
        open={voidTarget !== null}
        onOpenChange={open => {
          if (!open) setVoidTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认作废报价单</DialogTitle>
            <DialogDescription>
              作废后该报价版本不可恢复或继续审批，请填写作废原因。
            </DialogDescription>
          </DialogHeader>
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-void-reason">作废原因</Label>
            <Textarea
              id="quote-void-reason"
              aria-label="作废原因"
              value={voidReason}
              onChange={event => {
                setVoidReason(event.target.value);
                setFieldErrors(prev => ({ ...prev, voidReason: '' }));
              }}
            />
            {fieldErrors.voidReason && (
              <span className="sw-crm-quotes-field-error">{fieldErrors.voidReason}</span>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVoidTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={busyAction === 'void' || !voidReason.trim()}
              onClick={handleConfirmVoid}
            >
              确认作废
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unsaved leave confirmation in full-page edit mode */}
      <ConfirmDangerDialog
        open={leaveConfirmOpen}
        onOpenChange={setLeaveConfirmOpen}
        title="放弃未保存的更改？"
        impactSummary="当前报价草稿有未保存修改，返回列表后这些修改将丢失。"
        confirmLabel="放弃并返回"
        cancelLabel="继续编辑"
        onConfirm={() => {
          setLeaveConfirmOpen(false);
          setDirty(false);
          onBackToList?.();
        }}
      />
    </div>
  );
}

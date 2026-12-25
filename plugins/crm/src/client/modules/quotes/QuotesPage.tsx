import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CollectionView,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  type CollectionColumnOption,
  type CollectionFilterDef,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  CellEmpty,
  CellText,
  ConfirmDangerDialog,
  DetailDrawer,
  Label,
  PageHeader,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  WorkbenchForbidden,
  WorkbenchPage,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, ChevronUp, MoreHorizontal, Plus } from 'lucide-react';
import {
  fetchAccess,
  fetchDealDetail,
  fetchDealList,
  fetchDealTimeline,
  isPreviewSession,
  type DealRecord,
} from '../../api';
import {
  describeQuoteError,
  exportQuote,
  getQuote,
  isConflictCode,
  isForbiddenError,
  isUnauthorizedError,
  listQuoteProducts,
  listQuotes,
  reviseQuote,
  sendQuote,
  voidQuote,
} from './api';
import { ChannelRegistrationPanel } from './ChannelRegistrationPanel';
import { QuoteEditor } from './QuoteEditor';
import { QUOTES_STYLES } from './styles';
import {
  formatIsoDate,
  groupQuotesByNo,
  hasAction,
  QUOTE_STATUS_META,
  type QuoteExportDocument,
  type QuoteGroupRow,
  type QuoteProduct,
  type QuoteRecord,
} from './types';

export interface QuotesPageProps {
  onOpenBlueprint?: () => void;
  onOpenAccount?: (path: string) => void;
  onRequireLogin?: () => void;
}

type EditorTarget =
  | { mode: 'create'; dealId?: string; nonce: number }
  | { mode: 'edit'; quoteId: string };

function readDealIdParam(): string | undefined {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const val = new URLSearchParams(window.location.search).get('dealId')?.trim();
      return val || undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function QuotesPage({ onOpenBlueprint, onRequireLogin }: QuotesPageProps) {
  const mountedRef = useRef(true);
  const drawerSeqRef = useRef(0);
  const createNonceRef = useRef(1);
  const deepLinkAppliedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      drawerSeqRef.current += 1;
    };
  }, []);

  const [tab, setTab] = useState<'quotes' | 'channel'>('quotes');
  const [unauthorized, setUnauthorized] = useState<boolean>(false);
  const [forbidden, setForbidden] = useState<boolean>(false);
  const [readOnly, setReadOnly] = useState<boolean>(() => isPreviewSession());

  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [quotesTotal, setQuotesTotal] = useState<number>(0);
  const [listAllowedActions, setListAllowedActions] = useState<string[]>([]);
  const [quotesLoading, setQuotesLoading] = useState<boolean>(true);
  const [quotesError, setQuotesError] = useState<string | null>(null);

  const [deals, setDeals] = useState<DealRecord[]>([]);
  const [products, setProducts] = useState<QuoteProduct[]>([]);

  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);

  const [activeQuoteNo, setActiveQuoteNo] = useState<string | null>(null);
  const [drawerQuote, setDrawerQuote] = useState<QuoteRecord | null>(null);
  const [drawerLoading, setDrawerLoading] = useState<boolean>(false);
  const [drawerNotice, setDrawerNotice] = useState<{ tone: 'info' | 'error'; message: string } | null>(null);
  const [drawerBusy, setDrawerBusy] = useState<boolean>(false);
  const [drawerShowBreakdown, setDrawerShowBreakdown] = useState<boolean>(false);
  const [drawerExportDoc, setDrawerExportDoc] = useState<QuoteExportDocument | null>(null);
  const [drawerVoidOpen, setDrawerVoidOpen] = useState<boolean>(false);
  const [drawerVoidReason, setDrawerVoidReason] = useState<string>('');
  const [drawerVoidReasonError, setDrawerVoidReasonError] = useState<string | null>(null);

  const handleUnauthorized = useCallback(() => {
    setQuotes([]);
    setQuotesTotal(0);
    setDeals([]);
    setProducts([]);
    setEditorTarget(null);
    setActiveQuoteNo(null);
    setDrawerQuote(null);
    setUnauthorized(true);
    if (onRequireLogin) {
      onRequireLogin();
    } else if (typeof window !== 'undefined' && !/jsdom/i.test(window.navigator?.userAgent ?? '')) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.assign(`/signin?redirect=${next}`);
    }
  }, [onRequireLogin]);

  const handleForbidden = useCallback(() => {
    setQuotes([]);
    setQuotesTotal(0);
    setDeals([]);
    setProducts([]);
    setEditorTarget(null);
    setActiveQuoteNo(null);
    setDrawerQuote(null);
    setForbidden(true);
  }, []);

  const loadQuotesData = useCallback(async () => {
    setQuotesLoading(true);
    setQuotesError(null);
    try {
      const [accessRes, listRes, productsRes, dealsRes] = await Promise.allSettled([
        fetchAccess(),
        listQuotes({ page: 1, pageSize: 100 }),
        listQuoteProducts(),
        fetchDealList({ view: 'personal', page: 1, pageSize: 100 }),
      ]);
      if (!mountedRef.current) return;

      if (listRes.status === 'rejected') {
        if (isUnauthorizedError(listRes.reason)) {
          handleUnauthorized();
          return;
        }
        if (isForbiddenError(listRes.reason)) {
          handleForbidden();
          return;
        }
        setQuotesError(describeQuoteError(listRes.reason));
        return;
      }

      const accessReadOnly =
        isPreviewSession() ||
        (accessRes.status === 'fulfilled' && Boolean(accessRes.value.readOnly));
      const allowed = Array.isArray(listRes.value.allowedActions) ? listRes.value.allowedActions : [];
      const effectiveReadOnly = accessReadOnly || (!hasAction(allowed, 'save') && !hasAction(allowed, 'submit'));

      setReadOnly(effectiveReadOnly);
      setQuotes(Array.isArray(listRes.value.rows) ? listRes.value.rows : []);
      setQuotesTotal(typeof listRes.value.total === 'number' ? listRes.value.total : 0);
      setListAllowedActions(allowed);
      if (productsRes.status === 'fulfilled' && Array.isArray(productsRes.value.rows)) {
        setProducts(productsRes.value.rows);
      }
      if (dealsRes.status === 'fulfilled' && Array.isArray(dealsRes.value.items)) {
        setDeals(dealsRes.value.items);
      }

      const paramDealId = readDealIdParam();
      if (paramDealId && !deepLinkAppliedRef.current) {
        deepLinkAppliedRef.current = true;
        if (!effectiveReadOnly && hasAction(allowed, 'save')) {
          setEditorTarget({
            mode: 'create',
            dealId: paramDealId,
            nonce: createNonceRef.current++,
          });
        }
      }
    } finally {
      if (mountedRef.current) setQuotesLoading(false);
    }
  }, [handleForbidden, handleUnauthorized]);

  useEffect(() => {
    void loadQuotesData();
  }, [loadQuotesData]);

  const dealsById = useMemo(() => new Map(deals.map(d => [d.id, d])), [deals]);
  const groupedQuotes = useMemo(() => groupQuotesByNo(quotes), [quotes]);

  const activeGroup = useMemo(
    () => (activeQuoteNo ? groupedQuotes.find(g => g.quoteNo === activeQuoteNo) ?? null : null),
    [activeQuoteNo, groupedQuotes],
  );

  const loadDrawerQuote = useCallback(
    async (record: QuoteRecord) => {
      const seq = ++drawerSeqRef.current;
      setDrawerQuote(record);
      setDrawerNotice(null);
      setDrawerExportDoc(null);
      setDrawerShowBreakdown(false);
      setDrawerLoading(true);
      try {
        const fresh = await getQuote(record.id);
        if (!mountedRef.current || drawerSeqRef.current !== seq) return;
        setDrawerQuote(fresh);
        setQuotes(prev => prev.map(item => (item.id === fresh.id ? fresh : item)));
      } catch (error) {
        if (!mountedRef.current || drawerSeqRef.current !== seq) return;
        if (isUnauthorizedError(error)) {
          handleUnauthorized();
          return;
        }
        if (isForbiddenError(error)) {
          handleForbidden();
          return;
        }
        setDrawerNotice({ tone: 'error', message: describeQuoteError(error) });
      } finally {
        if (mountedRef.current && drawerSeqRef.current === seq) setDrawerLoading(false);
      }
    },
    [handleForbidden, handleUnauthorized],
  );

  const handleQuoteMutated = useCallback((record: QuoteRecord) => {
    setQuotes(prev => {
      const exists = prev.some(item => item.id === record.id);
      if (exists) return prev.map(item => (item.id === record.id ? record : item));
      return [record, ...prev];
    });
    setDrawerQuote(prev => (prev && prev.id === record.id ? record : prev));
  }, []);

  const handleQuoteApproved = useCallback(async (dealId: string) => {
    const [detailRes] = await Promise.allSettled([
      fetchDealDetail(dealId),
      fetchDealTimeline({ dealId }),
    ]);
    if (!mountedRef.current) return;
    if (detailRes.status === 'fulfilled' && detailRes.value.deal) {
      const updatedDeal = detailRes.value.deal;
      setDeals(prev => {
        const exists = prev.some(d => d.id === updatedDeal.id);
        if (exists) return prev.map(d => (d.id === updatedDeal.id ? updatedDeal : d));
        return [updatedDeal, ...prev];
      });
    }
  }, []);

  const handleDrawerRevise = async () => {
    if (!drawerQuote || drawerQuote.lockVersion === undefined || drawerBusy) return;
    setDrawerBusy(true);
    setDrawerNotice(null);
    try {
      const revised = await reviseQuote({ id: drawerQuote.id, lockVersion: drawerQuote.lockVersion });
      if (!mountedRef.current) return;
      handleQuoteMutated(revised);
      setActiveQuoteNo(null);
      setDrawerQuote(null);
      setEditorTarget({ mode: 'edit', quoteId: revised.id });
    } catch (error) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(error)) { handleUnauthorized(); return; }
      if (isForbiddenError(error)) { handleForbidden(); return; }
      if (isConflictCode(error, 'BLOCKED')) void loadDrawerQuote(drawerQuote);
      setDrawerNotice({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (mountedRef.current) setDrawerBusy(false);
    }
  };

  const handleDrawerExport = async () => {
    if (!drawerQuote || drawerQuote.lockVersion === undefined || drawerBusy) return;
    setDrawerBusy(true);
    setDrawerNotice(null);
    try {
      const doc = await exportQuote({ id: drawerQuote.id, lockVersion: drawerQuote.lockVersion });
      if (!mountedRef.current) return;
      setDrawerExportDoc(doc);
      setDrawerNotice({ tone: 'info', message: `服务端已生成正式报价单（${doc.quoteNo} v${doc.versionNo}）` });
    } catch (error) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(error)) { handleUnauthorized(); return; }
      if (isForbiddenError(error)) { handleForbidden(); return; }
      if (isConflictCode(error, 'BLOCKED')) void loadDrawerQuote(drawerQuote);
      setDrawerNotice({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (mountedRef.current) setDrawerBusy(false);
    }
  };

  const handleDrawerSend = async () => {
    if (!drawerQuote || drawerQuote.lockVersion === undefined || drawerBusy) return;
    setDrawerBusy(true);
    setDrawerNotice(null);
    try {
      await sendQuote({ id: drawerQuote.id, lockVersion: drawerQuote.lockVersion });
      if (!mountedRef.current) return;
      setDrawerNotice({ tone: 'info', message: '正式报价单已通过服务端发出' });
    } catch (error) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(error)) { handleUnauthorized(); return; }
      if (isForbiddenError(error)) { handleForbidden(); return; }
      if (isConflictCode(error, 'BLOCKED')) void loadDrawerQuote(drawerQuote);
      setDrawerNotice({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (mountedRef.current) setDrawerBusy(false);
    }
  };

  const handleDrawerVoid = async () => {
    if (!drawerQuote || drawerQuote.lockVersion === undefined || drawerBusy) return;
    const reason = drawerVoidReason.trim();
    if (!reason) {
      setDrawerVoidReasonError('请填写作废原因');
      return;
    }
    setDrawerBusy(true);
    setDrawerVoidReasonError(null);
    try {
      const voided = await voidQuote({
        id: drawerQuote.id,
        lockVersion: drawerQuote.lockVersion,
        reason,
      });
      if (!mountedRef.current) return;
      handleQuoteMutated(voided);
      setDrawerVoidOpen(false);
      setDrawerVoidReason('');
      setDrawerNotice({ tone: 'info', message: '报价单已作废' });
    } catch (error) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(error)) { handleUnauthorized(); return; }
      if (isForbiddenError(error)) { handleForbidden(); return; }
      if (isConflictCode(error, 'BLOCKED')) void loadDrawerQuote(drawerQuote);
      setDrawerNotice({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (mountedRef.current) setDrawerBusy(false);
    }
  };

  const quoteColumns: CollectionColumnOption<QuoteGroupRow>[] = useMemo(
    () => [
      {
        key: 'quoteNo',
        label: '报价单号',
        primary: true,
        render: group => (
          <span className="sw-crm-quotes-actions-row">
            <CellCode className="sw-crm-quotes-mono">{group.quoteNo}</CellCode>
            <span className="sw-crm-quotes-num">v{group.latest.versionNo}</span>
            {group.versions.length > 1 && (
              <span className="sw-crm-quotes-kv-label">共 {group.versions.length} 版</span>
            )}
          </span>
        ),
      },
      {
        key: 'deal',
        label: '客户 / 商机',
        render: group => {
          const deal = group.latest.dealId ? dealsById.get(group.latest.dealId) : null;
          if (!deal) return <CellEmpty />;
          const label = deal.account?.name ? `${deal.account.name} · ${deal.name}` : deal.name;
          return <CellText truncate>{label}</CellText>;
        },
      },
      {
        key: 'grossTotal',
        label: '含税总额',
        align: 'right',
        render: group => (
          <span className="sw-crm-quotes-num">
            {group.latest.currency} {group.latest.grossTotal}
          </span>
        ),
      },
      {
        key: 'status',
        label: '状态',
        render: group => {
          const meta = QUOTE_STATUS_META[group.latest.status] ?? {
            label: group.latest.status,
            tone: 'neutral' as const,
          };
          return <StatusPill tone={meta.tone}>{meta.label}</StatusPill>;
        },
      },
      {
        key: 'expiresAt',
        label: '有效期',
        render: group => (
          <span className="sw-crm-quotes-num">{formatIsoDate(group.latest.expiresAt)}</span>
        ),
      },
    ],
    [dealsById],
  );

  const quoteFilters: CollectionFilterDef<QuoteGroupRow>[] = useMemo(
    () => [
      {
        key: 'status',
        label: '状态',
        getValue: group => group.latest.status,
        options: [
          { value: 'draft', label: '草稿' },
          { value: 'pending', label: '审批中' },
          { value: 'approved', label: '已批准' },
          { value: 'expired', label: '已失效' },
          { value: 'void', label: '已作废' },
        ],
      },
    ],
    [],
  );

  const canCreateQuote = !readOnly && hasAction(listAllowedActions, 'save');
  const editorKey = editorTarget
    ? editorTarget.mode === 'edit'
      ? `edit:${editorTarget.quoteId}`
      : `create:${editorTarget.dealId ?? 'pick'}:${editorTarget.nonce}`
    : null;

  const canDrawerEdit =
    !readOnly &&
    drawerQuote?.status === 'draft' &&
    hasAction(drawerQuote.allowedActions, 'save');
  const canDrawerRevise =
    !readOnly &&
    drawerQuote?.status === 'approved' &&
    hasAction(drawerQuote.allowedActions, 'revise');
  const canDrawerExport =
    !readOnly &&
    drawerQuote?.status === 'approved' &&
    hasAction(drawerQuote.allowedActions, 'export');
  const canDrawerSend =
    !readOnly &&
    drawerQuote?.status === 'approved' &&
    hasAction(drawerQuote.allowedActions, 'send');
  const canDrawerVoid =
    !readOnly &&
    Boolean(drawerQuote) &&
    (drawerQuote?.status === 'draft' || drawerQuote?.status === 'approved') &&
    hasAction(drawerQuote?.allowedActions, 'void');

  return (
    <WorkbenchPage>
      <div className="sw-crm-quotes-root">
        <style>{QUOTES_STYLES}</style>
        <PageHeader
          title="报价与国内渠道报备"
          description="按商机编制报价版本、触发底价特批并管理国内渠道报备保护期。"
          actions={
            <div className="sw-crm-quotes-actions-row">
              {onOpenBlueprint && (
                <Button variant="outline" size="sm" onClick={onOpenBlueprint}>
                  系统蓝图
                </Button>
              )}
              {!unauthorized && !forbidden && tab === 'quotes' && !editorTarget && canCreateQuote && (
                <Button
                  variant="default"
                  size="sm"
                  onClick={() =>
                    setEditorTarget({ mode: 'create', nonce: createNonceRef.current++ })
                  }
                >
                  <Plus size={14} aria-hidden />
                  新建报价
                </Button>
              )}
            </div>
          }
        />

        {unauthorized ? (
          <Alert variant="destructive" role="alert">
            <div>登录状态已失效，请前往统一登录入口重新登录。</div>
            <div className="sw-crm-quotes-actions-row">
              <Button variant="outline" size="sm" onClick={handleUnauthorized}>
                前往统一登录
              </Button>
            </div>
          </Alert>
        ) : forbidden ? (
          <WorkbenchForbidden message="当前账号无权查看或操作报价与国内渠道报备" />
        ) : (
          <>
            <WorkbenchTabs
              label="报价与报备页签"
              items={[
                { key: 'quotes', label: '报价管理' },
                { key: 'channel', label: '渠道报备' },
              ]}
              value={tab}
              onChange={next => {
                setTab(next);
                if (next === 'channel') {
                  setActiveQuoteNo(null);
                  setDrawerQuote(null);
                }
              }}
            />

            {tab === 'quotes' && editorTarget && editorKey ? (
              <QuoteEditor
                key={editorKey}
                quoteId={editorTarget.mode === 'edit' ? editorTarget.quoteId : undefined}
                initialDealId={editorTarget.mode === 'create' ? editorTarget.dealId : undefined}
                deals={deals}
                products={products}
                listAllowedActions={listAllowedActions}
                readOnly={readOnly}
                onBack={() => {
                  setEditorTarget(null);
                  void loadQuotesData();
                }}
                onMutated={handleQuoteMutated}
                onRevised={revised => setEditorTarget({ mode: 'edit', quoteId: revised.id })}
                onQuoteApproved={dealId => void handleQuoteApproved(dealId)}
                onUnauthorized={handleUnauthorized}
                onForbidden={handleForbidden}
              />
            ) : tab === 'quotes' ? (
              <div
                onContextMenu={event => event.preventDefault()}
                onKeyDown={event => {
                  if ((event.ctrlKey || event.metaKey) && ['p', 's'].includes(event.key.toLowerCase())) {
                    event.preventDefault();
                  }
                }}
              >
                <CollectionView
                  label="报价列表"
                  items={groupedQuotes}
                  totalCount={quotesTotal}
                  getItemId={group => group.quoteNo}
                  columns={quoteColumns}
                  filters={quoteFilters}
                  searchable
                  searchPlaceholder="按报价单号或商机搜索…"
                  getSearchText={group => {
                    const deal = group.latest.dealId ? dealsById.get(group.latest.dealId) : null;
                    return [group.quoteNo, deal?.name ?? '', deal?.account?.name ?? ''].join(' ');
                  }}
                  loading={quotesLoading}
                  loadingMessage="正在加载报价列表…"
                  error={quotesError}
                  onRetry={() => void loadQuotesData()}
                  emptyTitle="暂无报价记录"
                  emptyDescription="选择授权商机创建草稿后，报价版本将按报价单号归集展示。"
                  exportable={false}
                  activeId={activeQuoteNo}
                  onActiveIdChange={nextNo => {
                    if (!nextNo) {
                      setActiveQuoteNo(null);
                      setDrawerQuote(null);
                      return;
                    }
                    const found = groupedQuotes.find(g => g.quoteNo === nextNo);
                    if (found) {
                      setActiveQuoteNo(nextNo);
                      void loadDrawerQuote(found.latest);
                    }
                  }}
                />

                <DetailDrawer
                  open={Boolean(activeQuoteNo && drawerQuote)}
                  onOpenChange={open => {
                    if (!open) {
                      setActiveQuoteNo(null);
                      setDrawerQuote(null);
                    }
                  }}
                  title={
                    drawerQuote
                      ? `报价单 ${drawerQuote.quoteNo}`
                      : '报价详情'
                  }
                  code={drawerQuote ? `${drawerQuote.quoteNo} v${drawerQuote.versionNo}` : undefined}
                  status={
                    drawerQuote ? (
                      <StatusPill tone={QUOTE_STATUS_META[drawerQuote.status]?.tone ?? 'neutral'}>
                        {QUOTE_STATUS_META[drawerQuote.status]?.label ?? drawerQuote.status}
                      </StatusPill>
                    ) : undefined
                  }
                  size="lg"
                  recordKey={drawerQuote?.id}
                  fullDetailLabel="整页编辑"
                  onOpenFullDetail={
                    canDrawerEdit && drawerQuote
                      ? () => {
                          const targetId = drawerQuote.id;
                          setActiveQuoteNo(null);
                          setDrawerQuote(null);
                          setEditorTarget({ mode: 'edit', quoteId: targetId });
                        }
                      : undefined
                  }
                  footer={
                    drawerQuote && (canDrawerEdit || canDrawerRevise || canDrawerExport || canDrawerSend || canDrawerVoid) ? (
                      <div className="sw-crm-quotes-actions-row">
                        {canDrawerEdit && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              const targetId = drawerQuote.id;
                              setActiveQuoteNo(null);
                              setDrawerQuote(null);
                              setEditorTarget({ mode: 'edit', quoteId: targetId });
                            }}
                          >
                            整页编辑
                          </Button>
                        )}
                        {canDrawerRevise && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={drawerBusy}
                            onClick={() => void handleDrawerRevise()}
                          >
                            修订新版本
                          </Button>
                        )}
                        {canDrawerSend && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={drawerBusy}
                            onClick={() => void handleDrawerSend()}
                          >
                            正式发出
                          </Button>
                        )}
                        {canDrawerExport && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={drawerBusy}
                            onClick={() => void handleDrawerExport()}
                          >
                            正式导出
                          </Button>
                        )}
                        {canDrawerVoid && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="sm" aria-label="更多操作" disabled={drawerBusy}>
                                <MoreHorizontal size={14} aria-hidden />
                                更多
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={() => {
                                  setDrawerVoidReason('');
                                  setDrawerVoidReasonError(null);
                                  setDrawerVoidOpen(true);
                                }}
                              >
                                作废报价
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    ) : undefined
                  }
                >
                  {drawerQuote && (
                    <div
                      className="sw-crm-quotes-root"
                      data-testid="quote-detail-drawer"
                      onContextMenu={event => event.preventDefault()}
                    >
                      {drawerLoading && <div role="status">正在同步最新报价详情…</div>}

                      {activeGroup && activeGroup.versions.length > 1 && (
                        <div className="sw-crm-quotes-version-strip" aria-label="历史版本切换">
                          {activeGroup.versions.map(ver => (
                            <Button
                              key={ver.id}
                              variant={ver.id === drawerQuote.id ? 'secondary' : 'outline'}
                              size="sm"
                              onClick={() => void loadDrawerQuote(ver)}
                            >
                              v{ver.versionNo} · {QUOTE_STATUS_META[ver.status]?.label ?? ver.status}
                            </Button>
                          ))}
                        </div>
                      )}

                      {drawerNotice && (
                        <Alert variant={drawerNotice.tone === 'error' ? 'destructive' : 'default'}>
                          {drawerNotice.message}
                        </Alert>
                      )}

                      {drawerQuote.requiresApproval && (
                        <Alert variant="default" role="status">
                          触发底价特批（审批级别：L{drawerQuote.approvalLevel ?? 0}）
                        </Alert>
                      )}

                      {drawerQuote.reason && (
                        <Alert variant="destructive" role="status">
                          {drawerQuote.status === 'void' ? '作废原因' : '驳回原因'}：{drawerQuote.reason}
                        </Alert>
                      )}

                      {drawerExportDoc && (
                        <div className="sw-crm-quotes-card" role="status">
                          服务端正式报价单已就绪：{drawerExportDoc.quoteNo} v{drawerExportDoc.versionNo} ·{' '}
                          <span className="sw-crm-quotes-num">
                            {drawerExportDoc.currency} {drawerExportDoc.grossTotal}
                          </span>
                        </div>
                      )}

                      <div className="sw-crm-quotes-detail-grid">
                        <div className="sw-crm-quotes-kv">
                          <span className="sw-crm-quotes-kv-label">不含税总额</span>
                          <span className="sw-crm-quotes-kv-value sw-crm-quotes-num">
                            {drawerQuote.currency} {drawerQuote.netTotal}
                          </span>
                        </div>
                        <div className="sw-crm-quotes-kv">
                          <span className="sw-crm-quotes-kv-label">含税总额</span>
                          <span className="sw-crm-quotes-kv-value sw-crm-quotes-num">
                            {drawerQuote.currency} {drawerQuote.grossTotal}
                          </span>
                        </div>
                        <div className="sw-crm-quotes-kv">
                          <span className="sw-crm-quotes-kv-label">有效期</span>
                          <span className="sw-crm-quotes-kv-value sw-crm-quotes-num">
                            {formatIsoDate(drawerQuote.expiresAt)}
                          </span>
                        </div>
                        {drawerQuote.taxIncluded !== undefined && (
                          <div className="sw-crm-quotes-kv">
                            <span className="sw-crm-quotes-kv-label">单价计税口径</span>
                            <span className="sw-crm-quotes-kv-value">
                              {drawerQuote.taxIncluded ? '含税单价' : '未税单价'}
                            </span>
                          </div>
                        )}
                      </div>

                      {Array.isArray(drawerQuote.items) && drawerQuote.items.length > 0 && (
                        <div className="sw-crm-quotes-card">
                          <div>报价明细（{drawerQuote.items.length} 项）</div>
                          <Table aria-label="报价详情行项目">
                            <TableHeader>
                              <TableRow>
                                <TableHead scope="col">产品 / 规格</TableHead>
                                <TableHead scope="col" align="right">数量</TableHead>
                                <TableHead scope="col" align="right">单价</TableHead>
                                <TableHead scope="col" align="right">折扣系数</TableHead>
                                <TableHead scope="col" align="right">行小计</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {drawerQuote.items.map((item, index) => (
                                <TableRow key={index}>
                                  <TableCell>
                                    {item.productCode ? (
                                      <CellCode className="sw-crm-quotes-mono">{item.productCode}</CellCode>
                                    ) : (
                                      <CellText>{item.spec ?? '非标定制'}</CellText>
                                    )}
                                  </TableCell>
                                  <TableCell align="right" className="sw-crm-quotes-num">{item.qty}</TableCell>
                                  <TableCell align="right" className="sw-crm-quotes-num">{item.unitPrice}</TableCell>
                                  <TableCell align="right" className="sw-crm-quotes-num">{item.discount}</TableCell>
                                  <TableCell align="right" className="sw-crm-quotes-num">{item.subtotal}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                          <div>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setDrawerShowBreakdown(prev => !prev)}
                            >
                              {drawerShowBreakdown ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                              {drawerShowBreakdown ? '收起计算细项' : '展开计算细项'}
                            </Button>
                            {drawerShowBreakdown && (
                              <div className="sw-crm-quotes-breakdown">
                                {drawerQuote.items.map((item, idx) => (
                                  <div key={idx} className="sw-crm-quotes-num">
                                    第 {idx + 1} 行：税率 {item.taxRate} · 未税 {item.net} · 含税 {item.gross}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </DetailDrawer>

                <ConfirmDangerDialog
                  open={drawerVoidOpen}
                  onOpenChange={setDrawerVoidOpen}
                  title="确认作废该报价单？"
                  impactSummary="作废后该版本将无法再编辑、提交、导出或发出。"
                  description={
                    <div className="sw-crm-quotes-field">
                      <Label htmlFor="drawer-void-reason">作废原因（必填）</Label>
                      <Textarea
                        id="drawer-void-reason"
                        value={drawerVoidReason}
                        onChange={event => {
                          setDrawerVoidReason(event.currentTarget.value);
                          setDrawerVoidReasonError(null);
                        }}
                        placeholder="请填写作废原因"
                      />
                      {drawerVoidReasonError && (
                        <span className="sw-crm-quotes-field-error">{drawerVoidReasonError}</span>
                      )}
                    </div>
                  }
                  confirmLabel="确认作废"
                  cancelLabel="取消"
                  loading={drawerBusy}
                  onConfirm={() => void handleDrawerVoid()}
                />
              </div>
            ) : (
              <ChannelRegistrationPanel
                products={products}
                readOnly={readOnly}
                onUnauthorized={handleUnauthorized}
                onForbidden={handleForbidden}
              />
            )}
          </>
        )}
      </div>
    </WorkbenchPage>
  );
}

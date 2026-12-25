import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import {
  Alert,
  AlertDescription,
  Button,
  CellCode,
  CellEmpty,
  DetailDrawer,
  StatusPill,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchPage,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { Plus } from 'lucide-react';
import { fetchDealDetail, fetchDealList, fetchDealTimeline } from '../../api';
import {
  fetchChannelList,
  fetchQuoteDetail,
  fetchQuoteList,
  fetchQuoteProducts,
  isQuotesForbidden,
  isQuotesUnauthorized,
} from './api';
import { ChannelRegistrationTab } from './ChannelRegistrationTab';
import {
  formatShortDate,
  groupQuotesByNumber,
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_TONES,
  type GroupedQuoteRow,
} from './helpers';
import { QuoteEditorPanel } from './QuoteEditorPanel';
import { quotesStyles } from './styles';
import type {
  AuthorizedDealOption,
  ChannelRegistrationRecord,
  QuoteProduct,
  QuoteRecord,
  QuotesTab,
} from './types';

export interface QuotesWorkspaceProps {
  onOpenBlueprint?(): void;
  onOpenAccount?(path: string): void;
}

const WORKSPACE_TABS: readonly { key: QuotesTab; label: string }[] = [
  { key: 'quotes', label: '报价管理' },
  { key: 'channel', label: '渠道报备' },
];

function readInitialParams(): { tab: QuotesTab; dealId?: string; wantsNew: boolean } {
  if (typeof window === 'undefined' || !window.location?.search) {
    return { tab: 'quotes', wantsNew: false };
  }
  try {
    const sp = new URLSearchParams(window.location.search);
    const tab: QuotesTab = sp.get('tab') === 'channel' ? 'channel' : 'quotes';
    const dealId = sp.get('dealId')?.trim() || undefined;
    const wantsNew = sp.get('action') === 'new' || Boolean(dealId);
    return { tab, dealId, wantsNew };
  } catch {
    return { tab: 'quotes', wantsNew: false };
  }
}

export function QuotesWorkspace({ onOpenAccount }: QuotesWorkspaceProps) {
  const initial = useMemo(() => readInitialParams(), []);
  const [activeTab, setActiveTab] = useState<QuotesTab>(initial.tab);

  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [quotesTotal, setQuotesTotal] = useState(0);
  const [quoteActions, setQuoteActions] = useState<string[]>([]);
  const [quotesLoading, setQuotesLoading] = useState(true);
  const [quotesError, setQuotesError] = useState<string | null>(null);

  const [channels, setChannels] = useState<ChannelRegistrationRecord[]>([]);
  const [channelsTotal, setChannelsTotal] = useState(0);
  const [channelActions, setChannelActions] = useState<string[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [channelsError, setChannelsError] = useState<string | null>(null);

  const [products, setProducts] = useState<QuoteProduct[]>([]);
  const [deals, setDeals] = useState<AuthorizedDealOption[]>([]);

  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [deepLinkNotice, setDeepLinkNotice] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [fullPageOpen, setFullPageOpen] = useState(false);
  const [activeQuote, setActiveQuote] = useState<QuoteRecord | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const deepLinkAppliedRef = useRef(false);
  const quoteDetailSeqRef = useRef(0);
  const quoteDetailAbortRef = useRef<AbortController | null>(null);

  const cancelPendingQuoteDetail = useCallback(() => {
    quoteDetailSeqRef.current += 1;
    quoteDetailAbortRef.current?.abort();
    quoteDetailAbortRef.current = null;
  }, []);

  useEffect(() => () => cancelPendingQuoteDetail(), [cancelPendingQuoteDetail]);

  const handleUnauthorized = useCallback(() => {
    cancelPendingQuoteDetail();
    setQuotes([]);
    setChannels([]);
    setActiveQuote(null);
    setDrawerOpen(false);
    setFullPageOpen(false);
    if (onOpenAccount) onOpenAccount('/signin');
    else if (typeof window !== 'undefined') window.location.assign('/signin');
  }, [cancelPendingQuoteDetail, onOpenAccount]);

  const handleForbidden = useCallback(
    (message: string) => {
      cancelPendingQuoteDetail();
      setQuotes([]);
      setChannels([]);
      setActiveQuote(null);
      setDrawerOpen(false);
      setFullPageOpen(false);
      setForbiddenMessage(message);
    },
    [cancelPendingQuoteDetail],
  );

  const handleTabChange = useCallback(
    (next: QuotesTab) => {
      cancelPendingQuoteDetail();
      setActiveTab(next);
    },
    [cancelPendingQuoteDetail],
  );

  const isQuoteReadOnly = useMemo(
    () =>
      !quoteActions.some(action =>
        ['save', 'submit', 'revise', 'void', 'export', 'send'].includes(action),
      ),
    [quoteActions],
  );

  const isChannelReadOnly = useMemo(
    () => !channelActions.some(action => ['submit', 'approve', 'reject'].includes(action)),
    [channelActions],
  );

  const canCreateQuote = !isQuoteReadOnly && quoteActions.includes('save');

  useEffect(() => {
    const controller = new AbortController();
    setQuotesLoading(true);
    setQuotesError(null);
    setChannelsLoading(true);
    setChannelsError(null);

    fetchQuoteList({ page: 1, pageSize: 50 }, controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        setQuotes(res.rows);
        setQuotesTotal(res.total);
        setQuoteActions(res.allowedActions);
        setQuotesLoading(false);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (isQuotesUnauthorized(err)) {
          handleUnauthorized();
          return;
        }
        if (isQuotesForbidden(err)) {
          handleForbidden(err.message);
          return;
        }
        setQuotesError(err instanceof Error ? err.message : '报价列表加载失败，请重试');
        setQuotesLoading(false);
      });

    fetchChannelList({ page: 1, pageSize: 50 }, controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        setChannels(res.rows);
        setChannelsTotal(res.total);
        setChannelActions(res.allowedActions);
        setChannelsLoading(false);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (isQuotesUnauthorized(err)) {
          handleUnauthorized();
          return;
        }
        if (isQuotesForbidden(err)) {
          handleForbidden(err.message);
          return;
        }
        setChannelsError(err instanceof Error ? err.message : '渠道报备列表加载失败，请重试');
        setChannelsLoading(false);
      });

    fetchQuoteProducts({}, controller.signal)
      .then(res => {
        if (!controller.signal.aborted) setProducts(res.rows);
      })
      .catch(() => {
        // Read-only users without product write scope keep an empty catalog without failing the page.
      });

    fetchDealList({ page: 1, pageSize: 50 }, controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        setDeals(
          res.items.map(deal => ({
            id: deal.id,
            name: deal.name,
            accountId: deal.accountId,
            accountName: deal.account?.name ?? '',
            productLine: deal.productLine,
            stage: deal.stage,
            amount: deal.amount,
          })),
        );
      })
      .catch(() => {
        // Keep authorized deal selector empty when user has no deal read scope.
      });

    return () => controller.abort();
  }, [reloadTick, handleUnauthorized, handleForbidden]);

  // Handle deep-link entry from an associated deal (?dealId=... or ?action=new).
  useEffect(() => {
    if (quotesLoading || deepLinkAppliedRef.current) return;
    if (!initial.wantsNew) return;
    deepLinkAppliedRef.current = true;
    if (!canCreateQuote) {
      setDeepLinkNotice('当前账号为只读权限，已拦截新建或编辑报价操作');
      return;
    }
    setActiveQuote(null);
    setDrawerOpen(true);
  }, [quotesLoading, initial.wantsNew, canCreateQuote]);

  const dealMap = useMemo(() => new Map(deals.map(item => [item.id, item])), [deals]);
  const groupedQuotes = useMemo(() => groupQuotesByNumber(quotes), [quotes]);

  const openQuoteRecord = useCallback(
    async (row: QuoteRecord) => {
      cancelPendingQuoteDetail();
      const seq = quoteDetailSeqRef.current;
      const controller = new AbortController();
      quoteDetailAbortRef.current = controller;
      setActiveQuote(row);
      setDrawerOpen(true);
      setFullPageOpen(false);
      try {
        const detail = await fetchQuoteDetail(row.id, controller.signal);
        if (seq !== quoteDetailSeqRef.current || controller.signal.aborted) return;
        setActiveQuote(detail);
      } catch (err) {
        if (seq !== quoteDetailSeqRef.current || controller.signal.aborted) return;
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (isQuotesUnauthorized(err)) handleUnauthorized();
        else if (isQuotesForbidden(err)) handleForbidden(err.message);
      }
    },
    [cancelPendingQuoteDetail, handleUnauthorized, handleForbidden],
  );

  const handleOpenNewQuote = useCallback(() => {
    if (!canCreateQuote) return;
    cancelPendingQuoteDetail();
    setActiveQuote(null);
    setFullPageOpen(false);
    setDrawerOpen(true);
  }, [canCreateQuote, cancelPendingQuoteDetail]);

  const handleQuoteSaved = useCallback(
    (saved: QuoteRecord) => {
      cancelPendingQuoteDetail();
      setQuotes(prev => {
        const idx = prev.findIndex(item => item.id === saved.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...saved };
          return next;
        }
        return [saved, ...prev];
      });
      setActiveQuote(prev => (prev && prev.id === saved.id ? { ...prev, ...saved } : saved));
    },
    [cancelPendingQuoteDetail],
  );

  const handleQuoteConfirmed = useCallback(
    async (dealId: string) => {
      // Refresh associated deal estimated amount and unified timeline without duplicate writes.
      try {
        const detail = await fetchDealDetail(dealId);
        const deal = detail.deal;
        setDeals(prev =>
          prev.map(item =>
            item.id === deal.id
              ? {
                  ...item,
                  amount: deal.amount,
                  stage: deal.stage,
                  accountName: deal.account?.name ?? item.accountName,
                }
              : item,
          ),
        );
        await fetchDealTimeline({ dealId: deal.id, accountId: deal.accountId });
      } catch {
        // Non-blocking refresh: server transaction already persisted deal amount and timeline event.
      }
      setReloadTick(t => t + 1);
    },
    [],
  );

  const quoteColumns = useMemo<CollectionColumnOption<GroupedQuoteRow>[]>(() => {
    const base: CollectionColumnOption<GroupedQuoteRow>[] = [
      {
        key: 'quoteNo',
        label: '报价单号',
        primary: true,
        render: item => (
          <div className="sw-crm-quotes-version-row">
            <CellCode className="sw-crm-quotes-code">{item.quoteNo}</CellCode>
            <span className="sw-crm-quotes-muted sw-crm-quotes-num">v{item.versionNo}</span>
            {item.versionCount > 1 && item.isLatestVersion && (
              <span className="sw-crm-quotes-muted sw-crm-quotes-num">
                共 {item.versionCount} 版
              </span>
            )}
          </div>
        ),
      },
    ];
    if (!isQuoteReadOnly) {
      base.push({
        key: 'deal',
        label: '客户与商机',
        render: item => {
          const deal = item.dealId ? dealMap.get(item.dealId) : undefined;
          const label = [deal?.accountName ?? item.customerName, deal?.name ?? item.dealName]
            .filter(Boolean)
            .join(' · ');
          return label ? <span>{label}</span> : <CellEmpty />;
        },
      });
    }
    base.push(
      {
        key: 'grossTotal',
        label: '含税总额',
        align: 'right',
        render: item => (
          <span className="sw-crm-quotes-num">
            {item.currency} {item.grossTotal}
          </span>
        ),
      },
      {
        key: 'status',
        label: '状态',
        render: item => (
          <StatusPill tone={QUOTE_STATUS_TONES[item.status]}>
            {QUOTE_STATUS_LABELS[item.status]}
          </StatusPill>
        ),
      },
      {
        key: 'expiresAt',
        label: '有效期',
        render: item => (
          <span className="sw-crm-quotes-num">{formatShortDate(item.expiresAt)}</span>
        ),
      },
    );
    return base;
  }, [isQuoteReadOnly, dealMap]);

  return (
    <WorkbenchPage className="sw-crm-quotes">
      <style>{quotesStyles}</style>
      <WorkbenchPageHeader
        title="报价与渠道报备"
        actions={
          forbiddenMessage ? undefined : (
            <div className="sw-crm-quotes-header-actions">
              <WorkbenchTabs
                label="报价工作台页签"
                items={WORKSPACE_TABS}
                value={activeTab}
                onChange={handleTabChange}
              />
              {isQuoteReadOnly && isChannelReadOnly && (
                <StatusPill tone="neutral">全量只读</StatusPill>
              )}
            </div>
          )
        }
      />

      {forbiddenMessage ? (
        <WorkbenchForbidden message={forbiddenMessage} />
      ) : (
        <>
          {deepLinkNotice && (
            <Alert>
              <AlertDescription>{deepLinkNotice}</AlertDescription>
            </Alert>
          )}

          {activeTab === 'quotes' ? (
        fullPageOpen ? (
          <div className="sw-crm-quotes-surface" style={{ padding: 16 }}>
            <QuoteEditorPanel
              mode="full"
              quote={activeQuote}
              deals={deals}
              initialDealId={initial.dealId}
              products={products}
              readOnly={isQuoteReadOnly}
              listAllowedActions={quoteActions}
              onDirtyChange={setEditorDirty}
              onSaved={handleQuoteSaved}
              onQuoteConfirmed={handleQuoteConfirmed}
              onUnauthorized={handleUnauthorized}
              onForbidden={handleForbidden}
              onBackToList={() => setFullPageOpen(false)}
            />
          </div>
        ) : quotesError ? (
          <WorkbenchError
            message={quotesError}
            retryLabel="重试"
            onRetry={() => setReloadTick(t => t + 1)}
          />
        ) : (
          <div
            className="sw-crm-quotes-table-wrap"
            data-testid="quotes-list-section"
            onContextMenu={event => event.preventDefault()}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && ['p', 's'].includes(event.key.toLowerCase())) {
                event.preventDefault();
              }
            }}
          >
            <CollectionView
              key={isQuoteReadOnly ? 'quotes-ro' : 'quotes-rw'}
              label="报价单列表"
              items={groupedQuotes}
              getItemId={item => item.id}
              totalCount={quotesTotal}
              loading={quotesLoading}
              loadingMessage="正在加载报价单…"
              columns={quoteColumns}
              searchable
              searchPlaceholder="搜索报价单号、客户或商机"
              exportable={false}
              activeId={drawerOpen ? activeQuote?.id ?? null : null}
              onActiveIdChange={id => {
                if (!id) {
                  cancelPendingQuoteDetail();
                  setDrawerOpen(false);
                  return;
                }
                const found = quotes.find(item => item.id === id);
                if (found) void openQuoteRecord(found);
              }}
              emptyTitle="暂无报价单"
              emptyDescription={
                canCreateQuote
                  ? '可从关联商机进入报价，或点击新建报价草稿。'
                  : '当前权限范围内暂无报价单记录。'
              }
              actions={
                canCreateQuote ? (
                  <Button variant="default" size="sm" onClick={handleOpenNewQuote}>
                    <Plus size={14} aria-hidden />
                    新建报价
                  </Button>
                ) : undefined
              }
            />

            <DetailDrawer
              open={drawerOpen}
              onOpenChange={open => {
                if (!open) cancelPendingQuoteDetail();
                setDrawerOpen(open);
              }}
              size="xl"
              dirty={editorDirty}
              title={activeQuote ? `报价单 ${activeQuote.quoteNo}` : '新建报价草稿'}
              code={activeQuote?.quoteNo}
              status={
                activeQuote ? (
                  <StatusPill tone={QUOTE_STATUS_TONES[activeQuote.status]}>
                    {QUOTE_STATUS_LABELS[activeQuote.status]}
                  </StatusPill>
                ) : undefined
              }
              onOpenFullDetail={() => {
                setDrawerOpen(false);
                setFullPageOpen(true);
              }}
              fullDetailLabel="整页编辑"
            >
              <QuoteEditorPanel
                mode="drawer"
                quote={activeQuote}
                deals={deals}
                initialDealId={initial.dealId}
                products={products}
                readOnly={isQuoteReadOnly}
                listAllowedActions={quoteActions}
                onDirtyChange={setEditorDirty}
                onSaved={handleQuoteSaved}
                onQuoteConfirmed={handleQuoteConfirmed}
                onUnauthorized={handleUnauthorized}
                onForbidden={handleForbidden}
                onOpenFullPage={() => {
                  setDrawerOpen(false);
                  setFullPageOpen(true);
                }}
              />
            </DetailDrawer>
          </div>
        )
      ) : (
        <ChannelRegistrationTab
          rows={channels}
          total={channelsTotal}
          loading={channelsLoading}
          error={channelsError}
          listAllowedActions={channelActions}
          products={products}
          readOnly={isChannelReadOnly}
          onRetry={() => setReloadTick(t => t + 1)}
          onRefresh={() => setReloadTick(t => t + 1)}
          onUnauthorized={handleUnauthorized}
          onForbidden={handleForbidden}
        />
      )}
        </>
      )}
    </WorkbenchPage>
  );
}

export default QuotesWorkspace;

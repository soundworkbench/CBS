import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FilterBar, RecordCollectionView } from '@soundworkbench/workbench-kit';
import {
  Button,
  CellCode,
  CellEmpty,
  DetailDrawer,
  PageHeader,
  Select,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import {
  getQuote,
  isQuoteForbiddenError,
  listAuthorizedDeals,
  listQuotes,
  QuoteApiError,
  type AuthorizedDealOption,
  type QuoteDetail,
  type QuoteStatus,
  type QuoteSummary,
} from './api';
import { ChannelRegistrationsTab } from './ChannelRegistrationsTab';
import { QUOTE_STATUS_LABELS, QUOTE_STATUS_TONES, QuoteEditorPanel } from './QuoteEditorPanel';

export type QuotesTabKey = 'quotes' | 'channel';

interface QuoteGroup {
  quoteNo: string;
  latest: QuoteSummary;
  versions: QuoteSummary[];
}

export interface QuotesWorkspaceProps {
  onOpenBlueprint?: () => void;
  onOpenAccount?: (path: string) => void;
  initialTab?: QuotesTabKey;
}

const TAB_ITEMS: readonly { key: QuotesTabKey; label: string }[] = [
  { key: 'quotes', label: '报价单' },
  { key: 'channel', label: '渠道报备' },
];

function readInitialQuery(): { dealId?: string; tab?: QuotesTabKey; create?: boolean } {
  try {
    if (typeof window === 'undefined' || !window.location?.search) return {};
    const sp = new URLSearchParams(window.location.search);
    const tab = sp.get('tab') === 'channel' ? 'channel' : undefined;
    const dealId = sp.get('dealId')?.trim() || undefined;
    const create = sp.get('new') === '1' || Boolean(dealId);
    return { dealId, tab, create };
  } catch {
    return {};
  }
}

export function QuotesWorkspace({ onOpenBlueprint, initialTab }: QuotesWorkspaceProps) {
  const initialQuery = useMemo(readInitialQuery, []);
  const [activeTab, setActiveTab] = useState<QuotesTabKey>(initialTab ?? initialQuery.tab ?? 'quotes');

  const [rows, setRows] = useState<QuoteSummary[]>([]);
  const [allowedActions, setAllowedActions] = useState<string[]>([]);
  const [deals, setDeals] = useState<AuthorizedDealOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  const [selectedQuote, setSelectedQuote] = useState<QuoteDetail | null>(null);
  const [drawerMode, setDrawerMode] = useState<'create' | 'edit' | null>(null);
  const [fullPageMode, setFullPageMode] = useState(false);
  const [drawerDirty, setDrawerDirty] = useState(false);
  const [deepLinkHandled, setDeepLinkHandled] = useState(false);
  const openDetailSeqRef = useRef(0);

  const loadQuotes = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await listQuotes(1, 50, signal);
      setRows(res.rows);
      setAllowedActions(res.allowedActions);
      setForbidden(false);
    } catch (err) {
      if (signal?.aborted) return;
      if (isQuoteForbiddenError(err)) {
        setRows([]);
        setAllowedActions([]);
        setForbidden(true);
      } else {
        setLoadError(err instanceof QuoteApiError ? err.message : '报价列表加载失败');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadQuotes(controller.signal);
    return () => controller.abort();
  }, [loadQuotes]);

  const canCreate = allowedActions.includes('save');
  const readOnly = !allowedActions.some(a => a !== 'get' && a !== 'list' && a !== 'products');

  useEffect(() => {
    if (!canCreate) return;
    const controller = new AbortController();
    listAuthorizedDeals(controller.signal).then(setDeals);
    return () => controller.abort();
  }, [canCreate]);

  // Honor deep-link (?dealId=...) only when the user actually has write permission.
  useEffect(() => {
    if (deepLinkHandled || loading) return;
    setDeepLinkHandled(true);
    if (initialQuery.create && canCreate) {
      setSelectedQuote(null);
      setDrawerMode('create');
    }
  }, [deepLinkHandled, loading, initialQuery.create, canCreate]);

  const dealById = useMemo(() => new Map(deals.map(d => [d.id, d])), [deals]);

  const groups = useMemo<QuoteGroup[]>(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter(row => {
      if (statusFilter && row.status !== statusFilter) return false;
      if (!q) return true;
      const deal = row.dealId ? dealById.get(row.dealId) : undefined;
      return (
        row.quoteNo.toLowerCase().includes(q) ||
        (deal?.name ?? row.dealName ?? '').toLowerCase().includes(q) ||
        (deal?.accountName ?? row.accountName ?? '').toLowerCase().includes(q)
      );
    });
    const map = new Map<string, QuoteSummary[]>();
    for (const item of filtered) {
      const list = map.get(item.quoteNo) ?? [];
      list.push(item);
      map.set(item.quoteNo, list);
    }
    return Array.from(map.entries()).map(([quoteNo, versions]) => {
      const sorted = [...versions].sort((a, b) => b.versionNo - a.versionNo);
      return { quoteNo, latest: sorted[0], versions: sorted };
    });
  }, [rows, search, statusFilter, dealById]);

  const openQuoteDetail = async (summary: QuoteSummary) => {
    const seq = ++openDetailSeqRef.current;
    setDrawerMode('edit');
    setSelectedQuote(summary);
    try {
      const detail = await getQuote(summary.id);
      if (seq !== openDetailSeqRef.current) return;
      setSelectedQuote({ ...summary, ...detail });
    } catch (err) {
      if (seq !== openDetailSeqRef.current) return;
      if (isQuoteForbiddenError(err)) {
        setRows([]);
        setSelectedQuote(null);
        setDrawerMode(null);
        setForbidden(true);
      }
    }
  };

  const handleSaved = () => {
    loadQuotes();
  };

  const handleForbidden = () => {
    setRows([]);
    setAllowedActions([]);
    setSelectedQuote(null);
    setDrawerMode(null);
    setFullPageMode(false);
    setForbidden(true);
  };

  const handleTabChange = (next: QuotesTabKey) => {
    setActiveTab(next);
    setFullPageMode(false);
  };

  const activeFilters = (search.trim() ? 1 : 0) + (statusFilter ? 1 : 0);

  return (
    <div className="sw-crm-quotes">
      <PageHeader
        title="报价与渠道报备"
        description="管理报价单版本、底价特批及国内渠道报备。"
        actions={
          onOpenBlueprint ? (
            <Button variant="outline" onClick={onOpenBlueprint}>
              系统蓝图
            </Button>
          ) : undefined
        }
      />

      <WorkbenchTabs<QuotesTabKey>
        label="报价与渠道报备模块"
        items={TAB_ITEMS}
        value={activeTab}
        onChange={handleTabChange}
      />

      {activeTab === 'channel' ? (
        <ChannelRegistrationsTab />
      ) : forbidden ? (
        <WorkbenchForbidden message="当前账号无权查看报价数据" />
      ) : fullPageMode && drawerMode ? (
        <QuoteEditorPanel
          mode={drawerMode}
          quote={selectedQuote}
          deals={deals}
          initialDealId={initialQuery.dealId}
          fullPage
          readOnly={readOnly}
          onDirtyChange={setDrawerDirty}
          onExitFullPage={() => {
            openDetailSeqRef.current += 1;
            setFullPageMode(false);
            setDrawerMode(null);
            setSelectedQuote(null);
          }}
          onSaved={handleSaved}
          onForbidden={handleForbidden}
        />
      ) : loading && rows.length === 0 ? (
        <WorkbenchLoading message="正在加载报价列表…" />
      ) : loadError && rows.length === 0 ? (
        <WorkbenchError message={loadError} retryLabel="重新加载" onRetry={() => loadQuotes()} />
      ) : (
        <>
          <RecordCollectionView
            items={groups}
            getItemId={g => g.quoteNo}
            filters={
              <FilterBar
                search={search}
                onSearchChange={setSearch}
                searchLabel="搜索报价单"
                placeholder="搜索报价单号、商机或客户…"
                filters={
                  <Select
                    label="报价状态"
                    value={statusFilter}
                    options={[
                      { value: '', label: '全部状态' },
                      { value: 'draft', label: '草稿' },
                      { value: 'pending', label: '审批中' },
                      { value: 'approved', label: '已批准' },
                      { value: 'expired', label: '已失效' },
                      { value: 'void', label: '已作废' },
                    ]}
                    onValueChange={setStatusFilter}
                  />
                }
                activeCount={activeFilters}
                onReset={() => {
                  setSearch('');
                  setStatusFilter('');
                }}
              />
            }
            actions={
              canCreate ? (
                <Button
                  variant="default"
                  onClick={() => {
                    openDetailSeqRef.current += 1;
                    setSelectedQuote(null);
                    setDrawerMode('create');
                  }}
                >
                  新建报价
                </Button>
              ) : undefined
            }
            emptyTitle="暂无报价记录"
            emptyDescription="关联授权商机后即可创建报价草稿。"
            renderList={items => (
              <div className="sw-crm-quotes-card" onContextMenu={e => e.preventDefault()}>
                <Table className="sw-crm-quotes-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>报价单号与版本</TableHead>
                      <TableHead>客户 / 商机</TableHead>
                      <TableHead>含税总额</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead>有效期</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map(group => {
                      const latest = group.latest;
                      const deal = latest.dealId ? dealById.get(latest.dealId) : undefined;
                      const accountLabel = deal?.accountName || latest.accountName;
                      const dealLabel = deal?.name || latest.dealName;
                      return (
                        <TableRow
                          key={group.quoteNo}
                          onClick={() => openQuoteDetail(latest)}
                          style={{ cursor: 'pointer' }}
                        >
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-2">
                              <CellCode className="sw-crm-quotes-mono">{group.quoteNo}</CellCode>
                              <span className="sw-crm-quotes-num">V{latest.versionNo}</span>
                              {group.versions.length > 1 && (
                                <span className="text-xs sw-crm-quotes-num">
                                  共 {group.versions.length} 个版本
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            {accountLabel || dealLabel ? (
                              <div>
                                {accountLabel && <div>{accountLabel}</div>}
                                {dealLabel && <div className="text-xs">{dealLabel}</div>}
                              </div>
                            ) : (
                              <CellEmpty />
                            )}
                          </TableCell>
                          <TableCell className="sw-crm-quotes-num">
                            {latest.currency} {latest.grossTotal}
                          </TableCell>
                          <TableCell>
                            <StatusPill tone={QUOTE_STATUS_TONES[latest.status as QuoteStatus]}>
                              {QUOTE_STATUS_LABELS[latest.status as QuoteStatus]}
                            </StatusPill>
                          </TableCell>
                          <TableCell className="sw-crm-quotes-num">
                            {latest.expiresAt.slice(0, 10)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          />

          <DetailDrawer
            open={Boolean(drawerMode) && !fullPageMode}
            onOpenChange={open => {
              if (!open) {
                openDetailSeqRef.current += 1;
                setDrawerMode(null);
                setSelectedQuote(null);
                setDrawerDirty(false);
              }
            }}
            title={drawerMode === 'create' ? '新建报价' : '报价详情'}
            code={selectedQuote?.quoteNo}
            size="lg"
            dirty={drawerDirty}
            recordKey={selectedQuote?.id ?? 'new-quote'}
            onOpenFullDetail={() => setFullPageMode(true)}
            fullDetailLabel="整页编辑"
          >
            {drawerMode && (
              <QuoteEditorPanel
                mode={drawerMode}
                quote={selectedQuote}
                deals={deals}
                initialDealId={initialQuery.dealId}
                readOnly={readOnly}
                onDirtyChange={setDrawerDirty}
                onOpenFullPage={() => setFullPageMode(true)}
                onSaved={handleSaved}
                onForbidden={handleForbidden}
                onClose={() => {
                  openDetailSeqRef.current += 1;
                  setDrawerMode(null);
                  setSelectedQuote(null);
                }}
              />
            )}
          </DetailDrawer>
        </>
      )}
    </div>
  );
}

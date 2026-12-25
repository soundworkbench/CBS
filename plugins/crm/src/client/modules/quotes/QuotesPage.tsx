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
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import {
  Badge,
  Button,
  CellEmpty,
  DetailDrawer,
  PageHeader,
  StatusPill,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchPage,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { Plus } from 'lucide-react';
import type { DealRecord } from '../../api';
import {
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_TONES,
  fetchAuthorizedDeals,
  fetchQuoteList,
  formatMoney,
  formatSafeError,
  isQuotesForbidden,
  refreshRelatedDeal,
  toDateInputValue,
  type QuoteSummary,
} from './api';
import { ChannelPanel } from './ChannelPanel';
import { QuoteEditor, useQuoteEditorSession } from './QuoteEditor';

export interface QuotesPageProps {
  onOpenBlueprint: () => void;
  onOpenAccount?: (path: string) => void;
}

type QuotesTab = 'quotes' | 'channel';
type EditorSurface = 'closed' | 'drawer' | 'fullpage';

interface GroupedQuoteRow {
  latest: QuoteSummary;
  versions: QuoteSummary[];
}

function readUrlParams(): { tab: QuotesTab; dealId: string | null; quoteId: string | null } {
  if (typeof window === 'undefined') return { tab: 'quotes', dealId: null, quoteId: null };
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab') === 'channel' ? 'channel' : 'quotes';
  return {
    tab,
    dealId: params.get('dealId')?.trim() || null,
    quoteId: params.get('quoteId')?.trim() || null,
  };
}

export function QuotesPage({ onOpenBlueprint }: QuotesPageProps) {
  const initialParams = useMemo(readUrlParams, []);
  const [tab, setTab] = useState<QuotesTab>(initialParams.tab);
  const [rows, setRows] = useState<QuoteSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [quoteAllowedActions, setQuoteAllowedActions] = useState<string[]>([]);
  const [channelAllowedActions, setChannelAllowedActions] = useState<string[]>([]);
  const [deals, setDeals] = useState<DealRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [editorSurface, setEditorSurface] = useState<EditorSurface>('closed');
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [channelCreateSignal, setChannelCreateSignal] = useState(0);
  const consumedDeepLinkRef = useRef(false);

  const loadQuotes = useCallback((targetPage = page) => {
    setLoading(true);
    setError(null);
    void fetchQuoteList({ page: targetPage, pageSize }).then(
      res => {
        setForbidden(false);
        setRows(res.rows ?? []);
        setTotal(res.total ?? 0);
        setQuoteAllowedActions(res.allowedActions ?? []);
        setLoading(false);
      },
      err => {
        if (isQuotesForbidden(err)) {
          setRows([]);
          setTotal(0);
          setQuoteAllowedActions([]);
          setForbidden(true);
          setError(formatSafeError(err));
          setLoading(false);
          return;
        }
        setError(formatSafeError(err));
        setLoading(false);
      },
    );
  }, [page]);

  useEffect(() => {
    loadQuotes(page);
  }, [loadQuotes, page]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchAuthorizedDeals(controller.signal).then(setDeals);
    return () => controller.abort();
  }, []);

  const handleApproved = useCallback((dealId: string) => {
    void refreshRelatedDeal(dealId);
    void fetchAuthorizedDeals().then(setDeals);
  }, []);

  const session = useQuoteEditorSession({
    onMutated: () => loadQuotes(page),
    onApproved: handleApproved,
  });

  // Handle deep-link ?dealId=... or ?quoteId=... once list permissions are known.
  useEffect(() => {
    if (consumedDeepLinkRef.current || loading || forbidden) return;
    if (initialParams.quoteId) {
      consumedDeepLinkRef.current = true;
      const matched = rows.find(row => row.id === initialParams.quoteId);
      session.openExisting(
        matched ?? {
          id: initialParams.quoteId,
          quoteNo: '',
          versionNo: 1,
          status: 'draft',
          currency: 'CNY',
          netTotal: '0',
          grossTotal: '0',
          expiresAt: '',
          allowedActions: ['get'],
        },
      );
      setEditorSurface('drawer');
      return;
    }
    if (initialParams.dealId && quoteAllowedActions.includes('save')) {
      consumedDeepLinkRef.current = true;
      session.openNew(initialParams.dealId);
      setEditorSurface('drawer');
    }
  }, [forbidden, initialParams.dealId, initialParams.quoteId, loading, quoteAllowedActions, rows, session]);

  useEffect(() => {
    if (!session.dirty || typeof window === 'undefined') return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [session.dirty]);

  const dealMap = useMemo(() => new Map(deals.map(deal => [deal.id, deal])), [deals]);

  const groupedRows = useMemo<GroupedQuoteRow[]>(() => {
    const groups = new Map<string, QuoteSummary[]>();
    for (const row of rows) {
      const list = groups.get(row.quoteNo) ?? [];
      list.push(row);
      groups.set(row.quoteNo, list);
    }
    return [...groups.values()].map(list => {
      const sorted = [...list].sort((a, b) => b.versionNo - a.versionNo);
      return { latest: sorted[0], versions: sorted };
    });
  }, [rows]);

  const activeVersions = useMemo(() => {
    const quoteNo = session.detailRecord?.quoteNo;
    if (!quoteNo) return [];
    return groupedRows.find(group => group.latest.quoteNo === quoteNo)?.versions ?? [];
  }, [groupedRows, session.detailRecord?.quoteNo]);

  const openQuoteRow = useCallback((group: GroupedQuoteRow) => {
    session.openExisting(group.latest);
    setEditorSurface('drawer');
  }, [session]);

  const openNewQuote = useCallback(() => {
    session.openNew(initialParams.dealId ?? '');
    setEditorSurface('drawer');
  }, [initialParams.dealId, session]);

  const closeEditor = useCallback(() => {
    session.reset();
    setEditorSurface('closed');
  }, [session]);

  const requestExitFullPage = useCallback(() => {
    if (session.dirty) {
      setLeaveConfirmOpen(true);
      return;
    }
    closeEditor();
  }, [closeEditor, session.dirty]);

  const canCreateQuote = quoteAllowedActions.includes('save');
  const canCreateChannel = channelAllowedActions.includes('submit');

  const quoteColumns = useMemo<CollectionColumnOption<GroupedQuoteRow>[]>(() => [
    {
      key: 'quoteNo',
      label: '报价单号',
      primary: true,
      render: group => (
        <div className="inline-flex items-center gap-2">
          <span className="font-mono text-[13px] font-medium tabular-nums">{group.latest.quoteNo}</span>
          <Badge variant="outline" className="tabular-nums">
            v{group.latest.versionNo}{group.versions.length > 1 ? ` · 共${group.versions.length}版` : ''}
          </Badge>
        </div>
      ),
    },
    {
      key: 'deal',
      label: '客户 / 商机',
      render: group => {
        const deal = group.latest.dealId ? dealMap.get(group.latest.dealId) : undefined;
        if (deal) {
          return (
            <div className="flex flex-col">
              <span className="text-[13px]">{deal.account?.name ?? '未关联客户'}</span>
              <span className="text-xs text-[var(--sw-muted-text)]">{deal.name}</span>
            </div>
          );
        }
        return group.latest.dealId ? <span className="text-xs text-[var(--sw-muted-text)]">商机 #{group.latest.dealId}</span> : <CellEmpty />;
      },
    },
    {
      key: 'grossTotal',
      label: '含税总额',
      align: 'right',
      render: group => (
        <span className="font-medium tabular-nums">
          {formatMoney(group.latest.grossTotal, group.latest.currency)}
        </span>
      ),
    },
    {
      key: 'status',
      label: '状态',
      render: group => (
        <StatusPill tone={QUOTE_STATUS_TONES[group.latest.status]}>
          {QUOTE_STATUS_LABELS[group.latest.status]}
        </StatusPill>
      ),
    },
    {
      key: 'expiresAt',
      label: '有效期至',
      render: group => <span className="tabular-nums text-xs">{toDateInputValue(group.latest.expiresAt)}</span>,
    },
  ], [dealMap]);

  const drawerTitle = session.mode === 'new'
    ? '新建报价单'
    : session.detailRecord?.quoteNo || '报价单详情';

  return (
    <WorkbenchPage>
      <PageHeader
        title="报价与渠道报备"
        description="按报价单号归集版本并由服务端复算金额，支持底价特批与国内渠道四维查重报备。"
        actions={(
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onOpenBlueprint}>系统蓝图</Button>
            {tab === 'quotes' && editorSurface !== 'fullpage' && canCreateQuote && (
              <Button variant="default" onClick={openNewQuote}>
                <Plus size={14} aria-hidden />
                新建报价
              </Button>
            )}
            {tab === 'channel' && canCreateChannel && (
              <Button variant="default" onClick={() => setChannelCreateSignal(n => n + 1)}>
                <Plus size={14} aria-hidden />
                新建报备
              </Button>
            )}
          </div>
        )}
      />

      {editorSurface !== 'fullpage' && (
        <WorkbenchTabs
          label="报价与渠道报备页签"
          value={tab}
          onChange={key => setTab(key === 'channel' ? 'channel' : 'quotes')}
          items={[
            { key: 'quotes', label: '报价单' },
            { key: 'channel', label: '国内渠道报备' },
          ]}
        />
      )}

      {tab === 'quotes' && editorSurface === 'fullpage' ? (
        <div className="rounded-md border border-[var(--sw-border)] bg-[var(--sw-surface)] p-4" data-testid="quote-fullpage-editor">
          <QuoteEditor
            session={session}
            deals={deals}
            versions={activeVersions}
            fullPage
            onExitFullPage={requestExitFullPage}
            onSelectVersion={summary => session.openExisting(summary)}
          />
        </div>
      ) : tab === 'quotes' ? (
        forbidden ? (
          <WorkbenchForbidden message={error ?? '当前账号暂无访问报价单的权限'} />
        ) : error && !loading ? (
          <WorkbenchError message={error} retryLabel="重试" onRetry={() => loadQuotes(page)} />
        ) : (
          <div
            data-testid="quotes-list-surface"
            onContextMenu={event => event.preventDefault()}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && ['p', 'e'].includes(event.key.toLowerCase())) {
                event.preventDefault();
              }
            }}
          >
            <CollectionView
              label="报价单列表"
              items={groupedRows}
              getItemId={group => group.latest.id}
              columns={quoteColumns}
              manual
              totalCount={total}
              pageSize={pageSize}
              offset={(page - 1) * pageSize}
              onPageChange={offset => setPage(Math.floor(offset / pageSize) + 1)}
              activeId={editorSurface === 'drawer' ? session.activeId : null}
              onActiveIdChange={id => {
                if (!id) return;
                const matched = groupedRows.find(group => group.latest.id === id);
                if (matched) openQuoteRow(matched);
              }}
              loading={loading}
              loadingMessage="正在加载报价单…"
              emptyTitle="暂无报价单"
              emptyDescription={canCreateQuote ? '点击右上角「新建报价」选择授权商机开始报价。' : '当前范围内没有可查看的报价单。'}
            />
          </div>
        )
      ) : (
        <ChannelPanel
          createSignal={channelCreateSignal}
          onAllowedActionsChange={setChannelAllowedActions}
        />
      )}

      <DetailDrawer
        open={editorSurface === 'drawer'}
        onOpenChange={open => {
          if (!open) closeEditor();
        }}
        title={drawerTitle}
        code={session.detailRecord?.quoteNo}
        status={session.detailRecord ? (
          <StatusPill tone={QUOTE_STATUS_TONES[session.detailRecord.status]}>
            {QUOTE_STATUS_LABELS[session.detailRecord.status]}
          </StatusPill>
        ) : undefined}
        size="xl"
        dirty={editorSurface === 'drawer' && session.dirty}
        busy={session.saving || session.submitting || session.actionBusy}
      >
        <QuoteEditor
          session={session}
          deals={deals}
          versions={activeVersions}
          onExpandFullPage={() => setEditorSurface('fullpage')}
          onSelectVersion={summary => session.openExisting(summary)}
        />
      </DetailDrawer>

      <AlertDialog open={leaveConfirmOpen} onOpenChange={setLeaveConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>放弃未保存的更改？</AlertDialogTitle>
            <AlertDialogDescription>当前报价草稿有未保存的修改，返回列表将丢失这些更改。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续编辑</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setLeaveConfirmOpen(false);
                closeEditor();
              }}
            >
              放弃并返回
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </WorkbenchPage>
  );
}

export default QuotesPage;

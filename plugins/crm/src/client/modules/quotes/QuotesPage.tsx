import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CellCode,
  CellEmpty,
  CellText,
  PageHeader,
  StatusPill,
  WorkbenchForbidden,
  WorkbenchPage,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { Plus } from 'lucide-react';
import {
  isForbiddenError,
  isUnauthorizedError,
  listAuthorizedDeals,
  listQuotes,
  redirectToLogin,
  type QuoteDealOption,
  type QuoteRecord,
} from './api';
import { ChannelRegistrationTab } from './ChannelRegistrationTab';
import { formatDateShort, QUOTE_STATUS_LABELS, QUOTE_STATUS_TONES } from './labels';
import { QuoteDetailDrawer } from './QuoteDetailDrawer';
import { QuoteEditor } from './QuoteEditor';
import { quotesStyles } from './styles';

export interface QuotesPageProps {
  onOpenBlueprint?: () => void;
  onOpenAccount?: (path: string) => void;
}

type QuotesTabKey = 'quotes' | 'channels';

interface QuoteGroupRow {
  id: string;
  quoteNo: string;
  latest: QuoteRecord;
  versions: QuoteRecord[];
}

interface EditorSession {
  quoteId: string | null;
  dealId: string | null;
  nonce: number;
}

const TABS = [
  { key: 'quotes', label: '报价管理' },
  { key: 'channels', label: '国内渠道报备' },
] as const;

function readInitialQuery(): { tab: QuotesTabKey; dealId: string | null; create: boolean } {
  if (typeof window === 'undefined' || !window.location?.search) {
    return { tab: 'quotes', dealId: null, create: false };
  }
  try {
    const sp = new URLSearchParams(window.location.search);
    const tabParam = sp.get('tab');
    const tab: QuotesTabKey = tabParam === 'channels' ? 'channels' : 'quotes';
    const dealId = sp.get('dealId')?.trim() || null;
    const create = sp.get('create') === '1' || sp.get('action') === 'new';
    return { tab, dealId, create };
  } catch {
    return { tab: 'quotes', dealId: null, create: false };
  }
}

export function QuotesPage({ onOpenBlueprint }: QuotesPageProps) {
  const initial = useMemo(() => readInitialQuery(), []);
  const mountedRef = useRef(true);
  const editorNonceRef = useRef(1);

  const [activeTab, setActiveTab] = useState<QuotesTabKey>(initial.tab);
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [quoteTotal, setQuoteTotal] = useState(0);
  const [quoteAllowedActions, setQuoteAllowedActions] = useState<string[]>([]);
  const [channelAllowedActions, setChannelAllowedActions] = useState<string[]>([]);
  const [deals, setDeals] = useState<QuoteDealOption[] | null>([]);

  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [selectedQuote, setSelectedQuote] = useState<QuoteRecord | null>(null);
  const [editorState, setEditorState] = useState<EditorSession | null>(
    initial.dealId && initial.create
      ? { quoteId: null, dealId: initial.dealId, nonce: 1 }
      : null,
  );
  const [channelCreateOpen, setChannelCreateOpen] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleAuthError = useCallback((error: unknown) => {
    if (isUnauthorizedError(error)) {
      redirectToLogin();
      return;
    }
    if (isForbiddenError(error)) {
      setQuotes([]);
      setQuoteTotal(0);
      setQuoteAllowedActions([]);
      setChannelAllowedActions([]);
      setDeals([]);
      setSelectedQuote(null);
      setEditorState(null);
      setChannelCreateOpen(false);
      setForbiddenMessage(error.message || '当前账号无权访问报价或渠道报备数据。');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setErrorText(null);
    Promise.all([
      listQuotes({ page: 1, pageSize: 100 }, controller.signal),
      listAuthorizedDeals(controller.signal).catch(() => null),
    ])
      .then(([quoteRes, dealList]) => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setQuotes(quoteRes.rows ?? []);
        setQuoteTotal(quoteRes.total ?? 0);
        setQuoteAllowedActions(quoteRes.allowedActions ?? []);
        setDeals(dealList);
        setForbiddenMessage(null);
        setLoading(false);
      })
      .catch(error => {
        if (!mountedRef.current || controller.signal.aborted) return;
        if (isUnauthorizedError(error) || isForbiddenError(error)) {
          handleAuthError(error);
          setLoading(false);
          return;
        }
        setErrorText(error instanceof Error ? error.message : '报价列表加载失败，请稍后重试。');
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick, handleAuthError]);

  const dealMap = useMemo(() => {
    const map = new Map<string, QuoteDealOption>();
    for (const deal of deals ?? []) map.set(deal.id, deal);
    return map;
  }, [deals]);

  const groupedQuotes = useMemo<QuoteGroupRow[]>(() => {
    const byNo = new Map<string, QuoteRecord[]>();
    for (const row of quotes) {
      const list = byNo.get(row.quoteNo) ?? [];
      list.push(row);
      byNo.set(row.quoteNo, list);
    }
    const groups: QuoteGroupRow[] = [];
    for (const [quoteNo, versions] of byNo.entries()) {
      versions.sort((a, b) => b.versionNo - a.versionNo);
      const latest = versions[0];
      if (!latest) continue;
      groups.push({ id: latest.id, quoteNo, latest, versions });
    }
    return groups;
  }, [quotes]);

  const versionsByQuoteNo = useMemo(() => {
    const map = new Map<string, QuoteRecord[]>();
    for (const group of groupedQuotes) map.set(group.quoteNo, group.versions);
    return map;
  }, [groupedQuotes]);

  const canCreateQuote = quoteAllowedActions.includes('save');
  const canCreateChannel = channelAllowedActions.includes('submit');

  const openNewQuote = () => {
    if (!canCreateQuote) return;
    editorNonceRef.current += 1;
    setSelectedQuote(null);
    setEditorState({
      quoteId: null,
      dealId: initial.dealId,
      nonce: editorNonceRef.current,
    });
  };

  const openEditQuote = (quoteId: string) => {
    editorNonceRef.current += 1;
    setSelectedQuote(null);
    setEditorState({
      quoteId,
      dealId: null,
      nonce: editorNonceRef.current,
    });
  };

  const quoteColumns = useMemo<CollectionColumnOption<QuoteGroupRow>[]>(
    () => [
      {
        key: 'quoteNo',
        label: '报价单号',
        primary: true,
        render: item => (
          <div className="sw-crm-quotes-actions">
            <CellCode>{item.quoteNo}</CellCode>
            <Badge variant="outline">v{item.latest.versionNo}</Badge>
            {item.versions.length > 1 && (
              <span className="sw-crm-quotes-muted">共 {item.versions.length} 版</span>
            )}
          </div>
        ),
      },
      {
        key: 'deal',
        label: '客户与商机',
        render: item => {
          const deal = item.latest.dealId ? dealMap.get(item.latest.dealId) : undefined;
          if (!deal) return <CellEmpty />;
          return (
            <CellText truncate>
              {deal.accountName ? `${deal.accountName} / ${deal.name}` : deal.name}
            </CellText>
          );
        },
      },
      {
        key: 'grossTotal',
        label: '含税总额',
        align: 'right',
        render: item => (
          <span className="sw-crm-quotes-num">
            {item.latest.currency} {item.latest.grossTotal}
          </span>
        ),
      },
      {
        key: 'status',
        label: '状态',
        render: item => (
          <StatusPill tone={QUOTE_STATUS_TONES[item.latest.status]}>
            {QUOTE_STATUS_LABELS[item.latest.status]}
          </StatusPill>
        ),
      },
      {
        key: 'expiresAt',
        label: '有效期',
        render: item => <span className="sw-crm-quotes-num">{formatDateShort(item.latest.expiresAt)}</span>,
      },
    ],
    [dealMap],
  );

  const blockBypassShortcuts = (event: React.KeyboardEvent) => {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === 'c' || key === 'p' || key === 's')) {
      event.preventDefault();
    }
  };

  const editorKey = editorState
    ? editorState.quoteId
      ? `quote:${editorState.quoteId}`
      : `new:${editorState.dealId ?? 'none'}:${editorState.nonce}`
    : null;

  const headerActions = (
    <div className="sw-crm-quotes-actions">
      {!editorState && activeTab === 'quotes' && canCreateQuote && (
        <Button variant="default" onClick={openNewQuote}>
          <Plus size={14} aria-hidden />
          新建报价
        </Button>
      )}
      {!editorState && activeTab === 'channels' && canCreateChannel && (
        <Button variant="default" onClick={() => setChannelCreateOpen(true)}>
          <Plus size={14} aria-hidden />
          新建报备
        </Button>
      )}
      {onOpenBlueprint && (
        <Button variant="outline" onClick={onOpenBlueprint}>
          系统蓝图
        </Button>
      )}
    </div>
  );

  return (
    <WorkbenchPage>
      <style>{quotesStyles}</style>
      <PageHeader
        title="报价与报备"
        description="按报价单号归集版本并执行服务端价格与审批校验，统一管理国内渠道报备查重与保护期审批。"
        actions={forbiddenMessage ? undefined : headerActions}
      />

      {forbiddenMessage ? (
        <WorkbenchForbidden message={forbiddenMessage} />
      ) : (
        <div className="sw-crm-quotes-shell">
          {!editorState && (
            <WorkbenchTabs
              label="报价与渠道报备页签"
              items={TABS}
              value={activeTab}
              onChange={key => setActiveTab(key === 'channels' ? 'channels' : 'quotes')}
            />
          )}

          {notice && (
            <Alert>
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          )}

          {deals === null && canCreateQuote && activeTab === 'quotes' && (
            <Alert onRetry={loading ? undefined : () => setReloadTick(t => t + 1)}>
              <AlertDescription>关联商机加载失败。</AlertDescription>
            </Alert>
          )}

          {editorState && editorKey ? (
            <QuoteEditor
              key={editorKey}
              quoteId={editorState.quoteId}
              initialDealId={editorState.dealId}
              deals={deals ?? []}
              readOnly={!canCreateQuote}
              onClose={() => setEditorState(null)}
              onSaved={saved => {
                setNotice(`已保存报价草稿 ${saved.quoteNo} v${saved.versionNo}`);
                setReloadTick(t => t + 1);
              }}
              onSubmitted={submitted => {
                setNotice(
                  submitted.status === 'pending'
                    ? `报价单 ${submitted.quoteNo} v${submitted.versionNo} 已提交特批审批`
                    : `报价单 ${submitted.quoteNo} v${submitted.versionNo} 已批准生效`,
                );
                setEditorState(null);
                setReloadTick(t => t + 1);
              }}
              onAuthError={handleAuthError}
            />
          ) : activeTab === 'quotes' ? (
            <div
              className="sw-crm-quotes-table-wrap"
              onKeyDown={blockBypassShortcuts}
              onContextMenu={e => e.preventDefault()}
            >
              <CollectionView
                label="报价单列表"
                items={groupedQuotes}
                getItemId={item => item.id}
                columns={quoteColumns}
                loading={loading}
                error={errorText}
                onRetry={() => setReloadTick(t => t + 1)}
                totalCount={quoteTotal}
                exportable={false}
                activeId={selectedQuote?.id ?? null}
                onActiveIdChange={id => {
                  if (!id) {
                    setSelectedQuote(null);
                    return;
                  }
                  const found = groupedQuotes.find(g => g.id === id)?.latest
                    ?? quotes.find(q => q.id === id)
                    ?? null;
                  setSelectedQuote(found);
                }}
                emptyTitle="暂无报价单"
                emptyDescription="选择授权商机创建报价单后，将按报价单号归集展示全部版本。"
              />
            </div>
          ) : (
            <ChannelRegistrationTab
              createOpen={channelCreateOpen}
              onCreateOpenChange={setChannelCreateOpen}
              onAllowedActionsChange={setChannelAllowedActions}
              onAuthError={handleAuthError}
            />
          )}

          <QuoteDetailDrawer
            open={Boolean(selectedQuote)}
            quote={selectedQuote}
            versions={selectedQuote ? versionsByQuoteNo.get(selectedQuote.quoteNo) ?? [selectedQuote] : []}
            dealMap={dealMap}
            onOpenChange={open => {
              if (!open) setSelectedQuote(null);
            }}
            onSelectVersion={version => setSelectedQuote(version)}
            onEditFullPage={openEditQuote}
            onMutated={(msg, updated) => {
              setNotice(msg);
              if (updated) setSelectedQuote(updated);
              setReloadTick(t => t + 1);
            }}
            onAuthError={handleAuthError}
          />
        </div>
      )}
    </WorkbenchPage>
  );
}

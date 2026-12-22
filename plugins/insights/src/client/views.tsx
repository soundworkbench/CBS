import {
  Button, Checkbox, CollectionView, Label, Select, StatusPill,
  WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchStatCard, WorkbenchStatGrid,
  type CollectionColumnOption, type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import { Boxes, Building2, Gavel, Newspaper } from 'lucide-react';
import React from 'react';
import { beijingTime, display, errorMessage, InsightsRuntime, request, useLocation, useRead, type InsightsRow, type Overview, type Page } from './api';
import { ActionLink, Detail, detailNavigation, ResultState, RowList, sectionLabel } from './components';
import { DigestPreview } from './news';
import type { Json, JsonObject } from '../server/sync/contracts';

const healthText = { healthy: '正常', stale: '滞后', waiting: '待首次同步', error: '读取失败' };
const LEDGER_PAGE_SIZE = 20;
const ledgerKinds = new Set(['follows', 'triage', 'conversions']);
const targetTypeLabels: Record<string, string> = {
  company: '企业', product_family: '产品族', industry: '行业', application: '应用', keyword: '关键词',
};
const conversionActionLabels: Record<string, string> = {
  tender_to_opportunity: '招投标转商机',
  product_to_benchmark: '对标机型入库',
  market_to_planning_gap: '市场空白推送',
};
const statusNames: Record<string, string> = {
  pending: '待处理', queued_for_target: '待目标工作台处理', completed: '已完成', failed: '待重试',
  useful: '有用', noise: '噪音', watchlist: '待观察', unreviewed: '待研判', converted: '已转化',
};

function isEngineeringToken(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/^urn:/i.test(trimmed)) return true;
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) return true;
  return false;
}

function cleanBusinessText(value: Json | undefined): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return isEngineeringToken(trimmed) ? '' : trimmed;
}

function sectionFromUrn(urn: Json | undefined): string {
  if (typeof urn !== 'string') return '';
  for (const section of ['news', 'tenders', 'companies', 'products', 'exhibitions', 'industries', 'applications', 'taxonomy']) {
    if (urn.includes(`:${section}:`)) return sectionLabel(section);
  }
  return '';
}

function ledgerObjectTitle(ledger: string, row: JsonObject): string {
  const direct = cleanBusinessText(row.label) || cleanBusinessText(row.title) || cleanBusinessText(row.name);
  if (direct) return direct;
  if (ledger === 'conversions') {
    const raw = row.payload_json;
    const payload = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : undefined;
    if (payload) {
      const modelCode = cleanBusinessText(payload.modelCode);
      const targetModelCode = cleanBusinessText(payload.targetModelCode);
      const modelTitle = modelCode && targetModelCode ? `${modelCode} → ${targetModelCode}` : modelCode;
      const fromPayload = cleanBusinessText(payload.title)
        || cleanBusinessText(payload.name)
        || cleanBusinessText(payload.label)
        || modelTitle
        || cleanBusinessText(payload.buyerName)
        || cleanBusinessText(payload.summary);
      if (fromPayload) return fromPayload;
    }
    const action = typeof row.action === 'string' ? row.action : '';
    return conversionActionLabels[action] ?? '本体转化记录';
  }
  if (ledger === 'follows') {
    const type = typeof row.target_type === 'string' ? targetTypeLabels[row.target_type] : '';
    return type ? `${type}关注对象` : '关注对象';
  }
  const section = sectionFromUrn(row.source_urn);
  return section ? `${section}研判记录` : '研判记录';
}

function StaffLedger({ ledger }: { ledger: string }) {
  const [page, setPage] = React.useState(1);
  const [refresh, setRefresh] = React.useState(0);
  const [searchInput, setSearchInput] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');
  const follows = ledger === 'follows';
  const triage = ledger === 'triage';
  const collection = follows ? 'ins_user_follows' : triage ? 'ins_triage_records' : 'ins_ontology_conversions';
  const title = follows ? '我的关注' : triage ? '我的研判' : '我的本体转化';

  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === query) return;
    if (!trimmed) {
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => setQuery(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, query]);

  const result = useRead<Page<JsonObject>>('list', {
    collection,
    page,
    pageSize: LEDGER_PAGE_SIZE,
    ...(query && { q: query }),
    ...(!follows && statusFilter ? { status: statusFilter } : {}),
  }, refresh, true);

  const views: CollectionViewPreset<JsonObject>[] | undefined = triage
    ? [
      { id: 'all', label: '全部' },
      { id: 'useful', label: '有用' },
      { id: 'watchlist', label: '待观察' },
      { id: 'noise', label: '噪音' },
    ]
    : !follows
      ? [
        { id: 'all', label: '全部' },
        { id: 'completed', label: '已完成' },
        { id: 'queued_for_target', label: '待目标工作台处理' },
        { id: 'pending', label: '待处理' },
      ]
      : undefined;

  const columns: CollectionColumnOption<JsonObject>[] = follows
    ? [
      { key: 'title', label: '关注对象', primary: true, locked: true, render: row => ledgerObjectTitle(ledger, row) },
      { key: 'targetType', label: '类型', render: row => (typeof row.target_type === 'string' && targetTypeLabels[row.target_type]) || '其他' },
      { key: 'createdAt', label: '关注时间', render: row => beijingTime(typeof row.created_at === 'string' ? row.created_at : undefined) },
    ]
    : triage
      ? [
        { key: 'title', label: '研判对象', primary: true, locked: true, render: row => ledgerObjectTitle(ledger, row) },
        {
          key: 'status',
          label: '状态',
          render: row => {
            const code = typeof row.status === 'string' ? row.status : '';
            return <StatusPill tone={code === 'useful' || code === 'converted' ? 'ok' : 'quiet'}>{statusNames[code] ?? '待研判'}</StatusPill>;
          },
        },
        { key: 'tags', label: '标签', render: row => Array.isArray(row.tags) && row.tags.length ? row.tags.map(display).join('、') : '—' },
        { key: 'note', label: '研判备注', render: row => cleanBusinessText(row.note) || '—' },
        { key: 'updatedAt', label: '更新时间', render: row => beijingTime(typeof row.updated_at === 'string' ? row.updated_at : typeof row.created_at === 'string' ? row.created_at : undefined) },
      ]
      : [
        { key: 'title', label: '业务对象', primary: true, locked: true, render: row => ledgerObjectTitle(ledger, row) },
        { key: 'action', label: '转化类型', render: row => (typeof row.action === 'string' && conversionActionLabels[row.action]) || '本体转化' },
        {
          key: 'status',
          label: '状态',
          render: row => {
            const code = typeof row.status === 'string' ? row.status : '';
            return <StatusPill tone={code === 'completed' ? 'ok' : code === 'failed' ? 'danger' : 'quiet'}>{statusNames[code] ?? '待处理'}</StatusPill>;
          },
        },
        { key: 'updatedAt', label: '更新时间', render: row => beijingTime(typeof row.updated_at === 'string' ? row.updated_at : typeof row.created_at === 'string' ? row.created_at : undefined) },
      ];

  return <section className="cry-ins-catalog" aria-label={title}>
    <h2>{title}</h2>
    <CollectionView<JsonObject>
      label={title}
      manual
      items={result.value?.items ?? []}
      totalCount={result.value?.total}
      getItemId={(row) => display(row.id)}
      views={views}
      defaultViewId={views ? 'all' : undefined}
      onViewChange={(view) => {
        setStatusFilter(view.id === 'all' ? '' : view.id);
        setPage(1);
      }}
      savedViews={[]}
      searchable
      searchPlaceholder={follows ? '搜索关注对象' : triage ? '搜索研判记录' : '搜索转化记录'}
      search={searchInput}
      onSearchChange={(next) => {
        setSearchInput(next);
        setPage(1);
      }}
      columns={columns}
      modes={['list']}
      pageSize={LEDGER_PAGE_SIZE}
      offset={(page - 1) * LEDGER_PAGE_SIZE}
      onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / LEDGER_PAGE_SIZE) + 1)}
      loading={result.loading}
      loadingMessage={`正在加载${title}…`}
      error={result.error || undefined}
      onRetry={() => setRefresh((value) => value + 1)}
      emptyTitle={`暂无${title}记录`}
      actions={<ActionLink href="/insights">返回概览</ActionLink>}
    />
  </section>;
}

export function SyncSettings() {
  const api = React.useContext(InsightsRuntime)?.api;
  const [refresh, setRefresh] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ status?: string; error?: string }>();
  const [section, setSection] = React.useState('');
  const [force, setForce] = React.useState(false);
  const result = useRead<Overview>('overview', {}, refresh, true);
  const data = result.value;
  const healthy = data?.health.filter(({ status }) => status === 'healthy').length ?? 0;

  async function sync() {
    if (!api || busy || !data?.canSync || data.syncBusy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await request<{ results: { section: string; error?: string; created: number; updated: number; deleted: number }[] }>(
        api, 'syncNow', 'post', { ...(section ? { section } : {}), forceFullResync: force },
      );
      const failed = response.results.filter((item) => item.error);
      setMessage(failed.length
        ? { error: '同步失败栏目：' + failed.map((item) => sectionLabel(item.section)).join('、') }
        : { status: `已同步 ${response.results.length} 个栏目` });
      setRefresh((generation) => generation + 1);
    } catch (error) {
      setMessage({ error: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return <>
    <ResultState {...result} />
    {data && <>
      {data.canSync && <form className="sw-card sw-form-card cry-ins-panel" onSubmit={(event) => {
        event.preventDefault();
        void sync();
      }}>
        <div className="sw-form-grid">
          <Label>栏目<Select label="栏目" value={section} onValueChange={setSection}
            options={[{ value: '', label: '全部' }, ...data.health.map(({ section }) => ({ value: section, label: sectionLabel(section) }))]} /></Label>
          <Label className="cry-ins-checkbox"><Checkbox className="sw-checkbox" checked={force} onCheckedChange={value => setForce(value === true)} />全量重建</Label>
        </div>
        <div className="sw-form-actions">
          <Button type="submit" disabled={busy || data.syncBusy}>
            {busy || data.syncBusy ? '正在同步' : '立即同步'}
          </Button>
        </div>
      </form>}
      <WorkbenchDataTable label="同步健康度" rows={data.health} rowKey={item => item.section} pagination={null}
        empty="暂无同步记录"
        toolbar={<WorkbenchDataTableToolbar
          filters={<h2>同步健康度 · {healthy} / {data.health.length} 个栏目正常</h2>}
          actions={<Button variant="outline" disabled={busy} onClick={() => setRefresh(value => value + 1)}>刷新状态</Button>} />}
        columns={[
          { key: 'section', header: '栏目', cell: item => sectionLabel(item.section) },
          { key: 'status', header: '状态', cell: item => <StatusPill tone={item.status === 'healthy' ? 'ok' : item.status === 'error' ? 'danger' : item.status === 'stale' ? 'warn' : 'quiet'}>
            {healthText[item.status]}</StatusPill> },
          { key: 'lastSuccessfulAt', header: '最近同步成功（北京时间）', cell: item => item.lastSuccessfulAt
            ? <time dateTime={item.lastSuccessfulAt}>{beijingTime(item.lastSuccessfulAt)}</time> : '—' },
        ]} />
    </>}
    {message?.status && <p role="status">{message.status}</p>}
    <ResultState error={message?.error} />
  </>;
}

function DashboardOverview() {
  const { navigate } = useLocation();
  const [refresh, setRefresh] = React.useState(0);
  const [open, setOpen] = React.useState<InsightsRow>();
  const result = useRead<Overview>('overview', {}, refresh, true);
  const data = result.value;

  const allCards = data ? [
    {
      key: 'news7d',
      label: '近 7 天动态',
      count: data.counts.news7d,
      icon: Newspaper,
      description: `全部动态 ${data.counts.news.toLocaleString('zh-CN')} 条`,
      href: '/insights/news',
    },
    {
      key: 'tenders',
      label: '进行中招标',
      count: data.counts.tenders,
      icon: Gavel,
      description: data.counts.pendingTriage > 0
        ? `待研判 ${data.counts.pendingTriage.toLocaleString('zh-CN')} 条`
        : '点击查看进行中招标',
      href: '/insights/tenders?status=active',
    },
    {
      key: 'companies',
      label: '对标企业',
      count: data.counts.companies,
      icon: Building2,
      description: data.counts.markets > 0
        ? `行业场景 ${data.counts.markets.toLocaleString('zh-CN')} 个`
        : '点击查看企业库',
      href: '/insights/companies',
    },
    {
      key: 'products',
      label: '对标机型',
      count: data.counts.products,
      icon: Boxes,
      description: '点击查看机型参数',
      href: '/insights/products',
    },
  ] : [];
  const nonZeroCards = allCards.filter((card) => card.count > 0);
  const statCards = nonZeroCards.length > 0 ? nonZeroCards : allCards.slice(0, 2);

  return <>
    <ResultState {...result} />
    {data && <>
      <WorkbenchStatGrid>
        {statCards.map((card) => (
          <WorkbenchStatCard
            key={card.key}
            label={card.label}
            value={card.count.toLocaleString('zh-CN')}
            icon={card.icon}
            description={card.description}
            onClick={() => navigate(card.href)}
          />
        ))}
      </WorkbenchStatGrid>
      <DigestPreview overview />
      <div className="cry-ins-boards">
        <section className="sw-card cry-ins-panel">
          <div className="cry-ins-panel-heading"><h2>最新行业动态</h2><ActionLink href="/insights/news">查看全部</ActionLink></div>
          <RowList rows={data.news} open={setOpen} />
          <ResultState empty={!data.news.length} />
        </section>
        <section className="sw-card cry-ins-panel">
          <div className="cry-ins-panel-heading"><h2>进行中招标</h2><ActionLink href="/insights/tenders?status=active">查看进行中招标</ActionLink></div>
          <RowList rows={data.tenders} open={setOpen} />
          <ResultState empty={!data.tenders.length} />
        </section>
      </div>
    </>}
    {open && <Detail row={open} close={() => setOpen(undefined)}
      onChange={() => setRefresh((generation) => generation + 1)}
      {...detailNavigation(open.section === 'news' ? data?.news : open.section === 'tenders' ? data?.tenders : undefined, (item) => item.sourceId === open.sourceId, setOpen)} />}
  </>;
}

export function Dashboard({ ledger }: { ledger: string | null }) {
  if (ledger && ledgerKinds.has(ledger)) {
    return <StaffLedger key={ledger} ledger={ledger} />;
  }
  return <DashboardOverview />;
}

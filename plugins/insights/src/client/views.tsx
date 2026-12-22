import { StatusPill, Button, Checkbox, Label, Select, WorkbenchDataTable, WorkbenchDataTableToolbar } from '@soundworkbench/workbench-kit';
import React from 'react';
import { beijingTime, display, errorMessage, InsightsRuntime, request, useRead, type InsightsRow, type Overview, type Page } from './api';
import { ActionLink, Detail, detailNavigation, Pager, ResultState, RowList, sectionLabel } from './components';
import { DigestPreview } from './news';
import type { JsonObject } from '../server/sync/contracts';

const healthText = { healthy: '正常', stale: '滞后', waiting: '待首次同步', error: '读取失败' };
const overviewLabels = [
  ['news7d', '近 7 天动态'], ['news', '全部动态'], ['tenders', '活跃招标'], ['companies', '对标企业'],
  ['products', '对标机型'], ['markets', '行业场景'], ['follows', '我的关注'], ['pendingTriage', '待研判'],
] as const;

function StaffLedger({ ledger }: { ledger: string }) {
  const [page, setPage] = React.useState(1);
  const follows = ledger === 'follows';
  const triage = ledger === 'triage';
  const collection = follows ? 'ins_user_follows' : triage ? 'ins_triage_records' : 'ins_ontology_conversions';
  const result = useRead<Page<JsonObject>>('list', { collection, page });
  const statusNames: Record<string, string> = {
    pending: '待处理', queued_for_target: '待目标工作台处理', completed: '已完成',
    useful: '有用', noise: '噪音', watchlist: '待观察', unreviewed: '待研判', converted: '已转化',
  };
  return <section className="sw-card cry-ins-panel">
    <h2>{follows ? '我的关注' : triage ? '我的研判' : '我的本体转化'}</h2>
    <ResultState {...result} empty={result.value?.total === 0} />
    {result.value && <>
      <ul className="cry-ins-list">
        {result.value.items.map((row) => <li key={display(row.id)} className="cry-ins-staff-row">
          <strong>{display(row.label ?? row.payload_json ?? row.source_urn)}</strong>
          {!follows && <StatusPill tone="quiet">{statusNames[display(row.status)] ?? display(row.status)}</StatusPill>}
        </li>)}
      </ul>
      <Pager page={result.value} setPage={setPage} />
    </>}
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

export function Dashboard({ ledger }: { ledger: string | null }) {
  const [refresh, setRefresh] = React.useState(0);
  const [open, setOpen] = React.useState<InsightsRow>();
  const result = useRead<Overview>('overview', {}, refresh, true);
  const data = result.value;
  return <>
    <ResultState {...result} />
    {data && <>
      <dl className="sw-stat-grid">
        {overviewLabels.map(([key, label]) => <div className="sw-card sw-stat-card" key={key}>
          <dt className="sw-stat-description">{label}</dt>
          <dd className="sw-stat-value">{data.counts[key].toLocaleString('zh-CN')}</dd>
        </div>)}
      </dl>
      <DigestPreview overview />
      <div className="cry-ins-boards">
        <section className="sw-card cry-ins-panel">
          <div className="cry-ins-panel-heading"><h2>最新行业动态</h2><ActionLink href="/insights/news">查看全部</ActionLink></div>
          <RowList rows={data.news} open={setOpen} />
          <ResultState empty={!data.news.length} />
        </section>
        <section className="sw-card cry-ins-panel">
          <div className="cry-ins-panel-heading"><h2>优先招投标</h2><ActionLink href="/insights/tenders?status=active">查看活跃线索</ActionLink></div>
          <RowList rows={data.tenders} open={setOpen} />
          <ResultState empty={!data.tenders.length} />
        </section>
      </div>
    </>}
    {ledger && ['follows', 'triage', 'conversions'].includes(ledger) && <StaffLedger key={ledger} ledger={ledger} />}
    {open && <Detail row={open} close={() => setOpen(undefined)}
      onChange={() => setRefresh((generation) => generation + 1)}
      {...detailNavigation(open.section === 'news' ? data?.news : open.section === 'tenders' ? data?.tenders : undefined, (item) => item.sourceId === open.sourceId, setOpen)} />}
  </>;
}

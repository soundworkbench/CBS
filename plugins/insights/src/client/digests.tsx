import React from 'react';
import type { DigestArchive, DigestIssue, DigestKind, DigestEntry } from '../shared/digests';
import { parseBeijingTime } from '../shared/beijing-time';
import { beijingTime, errorMessage, InsightsRuntime, request, useRead, type InsightsRow, type Page } from './api';
import { Segments } from './catalog-ui';
import { Detail, ExternalLink, ResultState } from './components';

const titles = { daily: '情报日报', weekly: '情报周报' };
const weekdays = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'short' });
const issueDate = (issue: DigestIssue) =>
  /^(?:daily|weekly):(\d{4}-\d\d-\d\d)$/.exec(issue.edition_key)?.[1] ??
  /^\d{4}-\d\d-\d\d/.exec(issue.period_label)?.[0] ?? beijingTime(issue.published_at).slice(0, 10);

function DigestItem({ item, open }: { item: DigestEntry; open(item: DigestEntry): void }) {
  return <li className="cry-ins-digest-item">
    <h3>{item.sourceId ?
      <button data-slot="button" className="cry-ins-title-button" type="button" onClick={() => open(item)}>{item.title}</button> : item.title}</h3>
    <div className="cry-ins-reading-meta">
      {[item.source, item.publishedAt && beijingTime(item.publishedAt).split(' ')[0]].filter(Boolean).join(' · ')}
      <ExternalLink value={item.url}>原文 ↗</ExternalLink>
    </div>
    {item.summary && <p>{item.summary}</p>}
  </li>;
}

export function Digests({ params }: { params: URLSearchParams }) {
  const [kind, setKind] = React.useState<DigestKind>(params.get('kind') === 'weekly' ? 'weekly' : 'daily');
  const [selected, setSelected] = React.useState(params.get('edition') ?? '');
  const [months, setMonths] = React.useState<Record<string, boolean>>({});
  const [refresh, setRefresh] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ error?: string; status?: string }>();
  const [detail, setDetail] = React.useState<{ section: DigestEntry['section']; sourceId: string }>();
  const api = React.useContext(InsightsRuntime)?.api;
  const archive = useRead<DigestArchive>('listDigests', { kind }, refresh);
  const latest = archive.value?.edition;
  const readingArchive = Boolean(selected && selected !== latest?.edition_key);
  const specific = useRead<DigestArchive>('listDigests', readingArchive ? { kind, editionKey: selected } : null, refresh);
  const current = (readingArchive ? specific : archive).value;
  const issue = current?.edition;
  const canSave = current?.canGenerate && issue?.origin === 'generated' && !issue.save_locked;
  const detailResult = useRead<Page<InsightsRow>>('list', detail ? {
    collection: detail.section === 'news' ? 'ins_news_items' : 'ins_tenders', sourceId: detail.sourceId,
  } : null);
  const grouped = new Map<string, DigestIssue[]>();
  for (const edition of archive.value?.issues ?? []) {
    const month = issueDate(edition).slice(0, 7);
    grouped.set(month, [...grouped.get(month) ?? [], edition]);
  }

  async function generate() {
    if (!api || busy || !issue || !canSave) return;
    setMessage(undefined);
    setBusy(true);
    try {
      const result = await request<{ edition_key: string; locked?: true }>(api, 'generateDigest', 'post', {
        kind: issue.kind, period: issueDate(issue),
      });
      setSelected(result.edition_key);
      setRefresh((value) => value + 1);
      setMessage(result.locked ? { error: '该刊期由上游维护' } : { status: '已保存刊期' });
    } catch (error) {
      setMessage({ error: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return <div className="cry-ins-digest-layout">
    <aside className="sw-card cry-ins-reader-panel cry-ins-digest-archive" aria-label="往期目录">
      <Segments<DigestKind> label="选择刊种" value={kind}
        options={[{ code: 'daily', label: '日报' }, { code: 'weekly', label: '周报' }]}
        onChange={(key) => {
          setKind(key); setSelected(''); setMonths({}); setMessage(undefined); setDetail(undefined);
        }} />
      <h2>往期归档</h2>
      <ResultState {...archive} empty={Boolean(archive.value && !archive.value.issues.length)} />
      {[...grouped].map(([month, issues], index) => {
        const open = months[month] ?? (index === 0 || issues.some((entry) => entry.edition_key === selected));
        const [year, number] = month.split('-');
        return <section className="cry-ins-archive-month" key={month}>
          <button data-slot="button" type="button" className="cry-ins-month-toggle" aria-expanded={open}
            onClick={() => setMonths((value) => ({ ...value, [month]: !open }))}>
            <span>{year} 年 {Number(number)} 月</span><span>{issues.length}</span>
          </button>
          {open && <ul>{issues.map((entry) => {
            const date = issueDate(entry);
            const time = parseBeijingTime(date);
            return <li key={entry.edition_key}>
              <button data-slot="button" type="button" className="cry-ins-issue-button" aria-pressed={entry.edition_key === (selected || latest?.edition_key)}
                onClick={() => { setSelected(entry.edition_key); setDetail(undefined); setMessage(undefined); }}>
                <span><strong>{date.slice(8)}</strong><small>{Number.isFinite(time) ? weekdays.format(time) : ''}</small></span>
                <span className="cry-ins-issue-preview">{entry.highlights_json[0]?.title || entry.period_label}</span>
              </button>
            </li>;
          })}</ul>}
        </section>;
      })}
    </aside>
    <article className="sw-card cry-ins-reader-panel cry-ins-edition">
      <ResultState loading={archive.loading || specific.loading} error={archive.error || specific.error} />
      {archive.value && !issue && !specific.loading && !specific.error && <p>暂无此刊期的归档内容。</p>}
      {issue && <>
        <header>
          <div className="cry-ins-edition-stamp">
            <span>{beijingTime(issue.published_at)} 出刊 · 第 {issue.issue_no} 期</span>
            {canSave &&
              <button data-slot="button" type="button" disabled={busy} onClick={() => void generate()}>保存刊期</button>}
          </div>
          <p className="cry-ins-edition-counts">{issue.item_count} 条情报 · {issue.source_count} 个来源 · 约 {issue.read_minutes} 分钟</p>
          <h2>{titles[kind]} <span>{issue.period_label}</span></h2>
        </header>
        <ResultState error={message?.error} />
        {message?.status && <p role="status">{message.status}</p>}
        {!!issue.highlights_json.length && <section className="cry-ins-edition-highlights">
          <h3>{kind === 'daily' ? '今日要点' : '本周要点'}</h3>
          <ol>{issue.highlights_json.map(({ title, detail }, index) => <li key={index}>{title}{detail && <p>{detail}</p>}</li>)}</ol>
        </section>}
        {issue.sections_json.map((section, index) => <section className="cry-ins-edition-section" key={index}>
          <h3>{section.title}</h3>
          <ul>{section.items.map((item, itemIndex) => <DigestItem key={item.sourceId ?? itemIndex} item={item}
            open={(entry) => { if (entry.sourceId) setDetail({ section: entry.section, sourceId: entry.sourceId }); }} />)}</ul>
        </section>)}
      </>}
      <ResultState {...detailResult} empty={Boolean(detailResult.value && !detailResult.value.items.length)} />
      {detailResult.value?.items[0] && <Detail key={detailResult.value.items[0].id}
        row={detailResult.value.items[0]} close={() => setDetail(undefined)} />}
    </article>
  </div>;
}

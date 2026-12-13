import React, { useState } from 'react';
import { Select, ViewTabs } from '../ui/page';
import { Button } from '@soundworkbench/workbench-kit';
import { Card, StatusBadge } from '../ui/cards';
import { budgetPhases, type Budget, type BudgetPhase, type Chapter, type Unit } from '../../shared/panels';
import { annualLink } from '../../shared/workbench';
import { DataState, errorMessage, useData, usePlanningApi } from '../api';
import { ChapterGrid } from '../ui/grid';
import { EditableTable } from '../ui/editable-table';
import { Dialog, DialogClose } from '../ui/dialog';

type Category = 'all' | 'budget' | 'resources' | 'staff' | 'confirmation';
const categories = [
  { id: 'all', label: '费用与编制', matches: /费用包|年度预算|预算编制|721|资源配置|人力|人员|编制口径/ },
  { id: 'budget', label: '费用包', matches: /费用包|年度预算|预算编制/ },
  { id: 'resources', label: '资源 721', matches: /721|资源配置/ },
  { id: 'staff', label: '人力编制', matches: /人力|人员|编制口径/ },
  { id: 'confirmation', label: '待确认', matches: /待确认|待审|已有数据|已预填/ },
] as const;
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

function ChapterDetail({ unit, chapter, container }: { unit: Unit; chapter: Chapter; container: HTMLElement }) {
  const [stale, setStale] = useState(false);
  const load = useData('chapter', { line: unit.id, section: chapter.number });
  return <DataState load={load}>{(live) => <Card title={live.number.replace(/^〇/, '0') + ' ' + live.title} actions={
    <Button variant="outline" onClick={() => { setStale(false); load.reload(); }}>重新加载</Button>
  }>
    {live.guidance && <details className="plan-guidance"><summary>填写指引</summary><p>{live.guidance}</p></details>}
    {stale && live.tables.length > 1 && <p className="plan-muted">已保存。重新加载可刷新本节其他表格的派生值。</p>}
    {!live.tables.length && <p className="plan-muted">本节提供填写指引。</p>}
    {live.tables.map((table) => <EditableTable key={table.index + ':' + table.revision} table={table} unit={unit} chapter={live} container={container} onSaved={() => setStale(true)} />)}
  </Card>}</DataState>;
}

function Versions({ unit, data, reload }: { unit: Unit; data: Budget; reload(): void }) {
  const api = usePlanningApi();
  const [phase, setPhase] = useState<BudgetPhase>('budget');
  const [version, select] = useState('');
  const [feedback, setFeedback] = useState('');
  const [working, setWorking] = useState(false);
  const load = useData('budgetVersion', { line: unit.id, id: version }, Boolean(version));
  const save = async () => {
    setWorking(true);
    setFeedback('');
    try {
      const saved = await api('saveBudgetVersion', { line: unit.id, phase });
      select(saved.id);
      reload();
    } catch (error) {
      setFeedback(errorMessage(error));
    } finally { setWorking(false); }
  };
  const versions = data.versions.filter((item) => item.phase === phase);
  return <Card title="四算费用包">
    <ViewTabs<BudgetPhase> label="费用包阶段" value={phase} onChange={(value) => { setPhase(value); select(''); }}
      options={(Object.keys(budgetPhases) as BudgetPhase[]).map((value) => ({ value, label: budgetPhases[value], disabled: working }))}>
      <div className="plan-controls">
        {versions.length > 0 && <div>历史版本 <Select label="历史版本" value={version} onValueChange={(next) => select(next)}
        options={[{ value: '', label: '选择版本' }, ...versions.map(item => ({ value: item.id, label: date(item.at) + ' · ' + item.actor }))]} /></div>}
        {data.canSaveVersion && <Button variant="outline" onClick={() => void save()} disabled={working}>将当前费用包存为{budgetPhases[phase]}</Button>}
      </div>
      {feedback && <p className="plan-error" role="alert">{feedback}</p>}
      {!versions.length && <p className="plan-message" role="status" data-state="empty">该阶段暂无保存的版本。</p>}
      <DataState load={load}>{(snapshot) => <>
        <p className="plan-muted">{budgetPhases[snapshot.phase]} · {date(snapshot.at)} · {snapshot.actor}</p>
        {snapshot.chapters.flatMap((chapter) => chapter.tables.map((table) => <ChapterGrid key={chapter.number + ':' + table.index}
          table={table} name={chapter.title + ' · ' + table.name} />))}
      </>}</DataState>
    </ViewTabs>
  </Card>;
}

function AiDownload({ unit, container, close }: { unit: Unit; container: HTMLElement; close(): void }) {
  const api = usePlanningApi();
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState('');
  const download = async () => {
    setWorking(true);
    setFailure('');
    try {
      const payload = await api('aiPackage', { line: unit.id });
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = '规划填报-' + unit.id.replace(/[^\p{L}\p{N}_.-]/gu, '_') + '.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setFailure(errorMessage(error));
    } finally { setWorking(false); }
  };
  return <Dialog container={container} title="AI 编制资料包" description={unit.name + '的填报指引、表格和规划自查项。'} onClose={close}>
    <p>下载 JSON 后可提供给有访问权限的助手生成草案，再回到填报表格确认和保存。</p>
    {failure && <p className="plan-error" role="alert">{failure}</p>}
    <div className="plan-controls">
      <DialogClose>关闭</DialogClose>
      <Button variant="default" disabled={working} onClick={() => void download()}>{working ? '正在生成…' : '下载资料包'}</Button>
    </div>
  </Dialog>;
}

export function BudgetPanel({ unit, params, path, container }: {
  unit: Unit; params: URLSearchParams; path: string; container: HTMLElement;
}) {
  const load = useData('budget', { line: unit.id });
  const initial = params.get('status') === 'confirmation' ? 'confirmation' : 'all';
  const [category, setCategory] = useState<Category>(initial);
  const [selection, setSelection] = useState('');
  const [ai, setAi] = useState(false);
  const suffix = path.split('/')[4];
  const requested = params.get('section') || params.get('sec') || suffix || '';
  const sectionMatches = (number: string) => number.replace(/^〇/, '0') === requested.replace(/^〇/, '0') ||
    (requested && number.replace(/^〇/, '0').startsWith(requested + '.'));
  return <DataState load={load}>{(data) => {
    const selectedCategory = categories.find(({ id }) => id === category)!;
    const list = data.sections.filter((chapter) => (category === initial && sectionMatches(chapter.number)) ||
      selectedCategory.matches.test(category === 'confirmation' ? chapter.status : chapter.title));
    const chapter = list.find(({ number }) => number === selection) ?? list.find(({ number }) => sectionMatches(number)) ?? list[0];
    return <>
      <Card title="预算填报" actions={<Button variant="outline" onClick={() => setAi(true)}>AI 编制资料包</Button>}>
        <ViewTabs<Category> label="填报类别" value={category} options={categories.map(({ id, label }) => ({ value: id, label }))}
          onChange={(id) => { setCategory(id); setSelection(''); }}>
          {list.length > 0 && <div>章节 <Select label="章节" value={chapter?.number ?? ''} onValueChange={(next) => setSelection(next)}
        options={list.map(({ number, title, status }) => ({ value: number, label: number.replace(/^〇/, '0') + ' ' + title + ' · ' + status }))} /></div>}
        </ViewTabs>
        {chapter && <p className="plan-muted">{chapter.group} · {chapter.status}{chapter.deadline && ' · 截止 ' + chapter.deadline}
          {' · '}<a href={annualLink(unit.id, chapter.number)}>在年度计划中打开</a></p>}
        {!chapter && <p className="plan-message" role="status" data-state="empty">当前类别暂无填报板块。</p>}
      </Card>
      {ai && <AiDownload unit={unit} container={container} close={() => setAi(false)} />}
      {params.get('status') === 'review' && <Card title="待审核草稿">
        {data.draftReviews.length ? <ul className="plan-checks">{data.draftReviews.map((draft) =>
          <li key={draft.id}>草稿 {draft.id} · {date(draft.at)} · {draft.status}</li>)}</ul> : <p className="plan-message" role="status" data-state="empty">该规划单元暂无待审核草稿。</p>}
      </Card>}
      {chapter && <ChapterDetail key={chapter.number} unit={unit} chapter={{ ...chapter, guidance: '', tables: [] }} container={container} />}
      {(category === 'budget' || category === 'all') && <Versions unit={unit} data={data} reload={load.reload} />}
      {data.checks.length > 0 && <Card title="规划自查">
        <ul className="plan-checks">
          {data.checks.map((item) => <li key={item.id}>
            <div className="plan-card-line"><strong>{item.title}</strong>
              <StatusBadge status={item.result === '通过' ? 'online' : 'warning'}>{item.result}</StatusBadge></div>
            <p>{item.summary}</p>
            {item.items?.length > 0 && <details><summary>查看明细（{item.items.length}）</summary><ul>{item.items.map(({ name, detail }, index) =>
              <li key={index}>{name} · {detail}</li>)}</ul></details>}
          </li>)}
        </ul>
      </Card>}
    </>;
  }}</DataState>;
}

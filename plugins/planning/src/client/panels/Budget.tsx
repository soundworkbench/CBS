import { PlanningStatus } from '../ui/status';
import { Ledger } from '../ui/ledger';
import React, { useState } from 'react';
import { ViewTabs } from '../ui/page';
import {
  CollectionView, Select, Alert, EmptyState, Button, WorkbenchDataTableToolbar,
  Dialog, DialogPortal, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { Card } from '../ui/cards';
import { budgetPhases, type Budget, type BudgetPhase, type Chapter, type SectionSummary, type Unit } from '../../shared/panels';
import { annualLink } from '../../shared/workbench';
import { DataState, errorMessage, useData, usePlanningApi } from '../api';
import { ChapterLedger } from '../ui/grid';
import { EditableTable } from '../ui/editable-table';
import { useDialogReturnFocus } from '../ui/use-dialog-return-focus';
import {
  categories, CONFIRMATION_STATUS_KEY, isConfirmationStatus,
} from '../budget-categories';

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
      <WorkbenchDataTableToolbar filters={versions.length > 0 &&
        <Select label="历史版本" value={version} onValueChange={select}
          options={[{ value: '', label: '选择历史版本' }, ...versions.map(item => ({ value: item.id, label: date(item.at) + ' · ' + item.actor }))]} />}
        actions={data.canSaveVersion && <Button variant="outline" onClick={() => void save()} disabled={working}>将当前费用包存为{budgetPhases[phase]}</Button>}
        summary={`共 ${versions.length} 个历史版本`} />
      {feedback && <Alert variant="destructive">{feedback}</Alert>}
      {!versions.length && <EmptyState title="该阶段暂无保存的版本。" />}
      <DataState load={load}>{(snapshot) => <>
        <p className="plan-muted">{budgetPhases[snapshot.phase]} · {date(snapshot.at)} · {snapshot.actor}</p>
        {snapshot.chapters.flatMap((chapter) => chapter.tables.map((table) => <ChapterLedger key={chapter.number + ':' + table.index}
          table={table} name={chapter.title + ' · ' + table.name} />))}
      </>}</DataState>
    </ViewTabs>
  </Card>;
}

function AiDownload({ unit, container, close }: { unit: Unit; container: HTMLElement; close(): void }) {
  const onCloseAutoFocus = useDialogReturnFocus();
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
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogPortal container={container}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>AI 编制资料包</DialogTitle>
          <DialogDescription>{unit.name + '的填报指引、表格和规划自查项。'}</DialogDescription>
        </DialogHeader>
        <p>下载 JSON 后可提供给有访问权限的助手生成草案，再回到填报表格确认和保存。</p>
        {failure && <Alert variant="destructive">{failure}</Alert>}
        <DialogFooter className="plan-controls">
          <DialogClose asChild><Button variant="outline">关闭</Button></DialogClose>
          <Button variant="default" disabled={working} onClick={() => void download()}>{working ? '正在生成…' : '下载资料包'}</Button>
        </DialogFooter>
      </DialogContent>
    </DialogPortal>
  </Dialog>;
}

const sectionSearchText = (item: SectionSummary) =>
  [item.number.replace(/^〇/, '0'), item.title, item.group, item.status].filter(Boolean).join(' ');

const chapterColumns: CollectionColumnOption<SectionSummary>[] = [
  {
    key: 'title',
    label: '章节',
    primary: true,
    locked: true,
    render: (item) => item.number.replace(/^〇/, '0') + ' ' + item.title,
  },
  {
    key: 'group',
    label: '所属板块',
    render: (item) => item.group || '—',
  },
  {
    key: 'status',
    label: '状态',
    render: (item) => <PlanningStatus value={item.status} />,
  },
  {
    key: 'tableCount',
    label: '表格数',
    render: (item) => `${item.tableCount} 张`,
  },
  {
    key: 'deadline',
    label: '截止时间',
    render: (item) => item.deadline || '—',
  },
];

export function BudgetPanel({ unit, params, path, container }: {
  unit: Unit; params: URLSearchParams; path: string; container: HTMLElement;
}) {
  const load = useData('budget', { line: unit.id });
  const isConfirmationLink = params.get('status') === 'confirmation';
  const [search, setSearch] = useState('');
  const [filterValues, setFilterValues] = useState<CollectionFilterValues>((): CollectionFilterValues =>
    isConfirmationLink ? { status: [CONFIRMATION_STATUS_KEY] } : { category: ['all'] });
  const [selection, setSelection] = useState('');
  const [ai, setAi] = useState(false);
  const suffix = path.split('/')[4];
  const requested = params.get('section') || params.get('sec') || suffix || '';
  const sectionMatches = (number: string) => number.replace(/^〇/, '0') === requested.replace(/^〇/, '0') ||
    (Boolean(requested) && number.replace(/^〇/, '0').startsWith(requested + '.'));
  return <DataState load={load}>{(data) => {
    const budgetSections = data.sections.filter((item) =>
      categories[0].matches.test(item.title) || sectionMatches(item.number) || isConfirmationStatus(item.status));

    const matchesCategory = (item: SectionSummary, selected: readonly string[]) =>
      selected.some((id) => {
        if (id === 'all' && sectionMatches(item.number)) return true;
        const found = categories.find((entry) => entry.id === id);
        return found ? found.matches.test(item.title) : false;
      });

    const matchesStatus = (item: SectionSummary, selected: readonly string[]) =>
      selected.some((value) => (value === CONFIRMATION_STATUS_KEY
        ? isConfirmationStatus(item.status)
        : item.status === value));

    const otherStatuses = [...new Set(budgetSections.map((item) => item.status).filter((value) => Boolean(value) && value !== '待确认'))];
    const statusOptions = [
      { value: CONFIRMATION_STATUS_KEY, label: '待确认' },
      ...otherStatuses.map((value) => ({ value, label: value })),
    ];

    const filters: CollectionFilterDef<SectionSummary>[] = [
      {
        key: 'category',
        label: '填报类别',
        pinned: true,
        options: categories.map(({ id, label }) => ({ value: id, label })),
        matches: matchesCategory,
      },
      {
        key: 'status',
        label: '章节状态',
        pinned: true,
        options: statusOptions,
        matches: matchesStatus,
      },
    ];

    const selectedCategories = filterValues.category ?? [];
    const selectedStatuses = filterValues.status ?? [];
    const needle = search.trim().toLocaleLowerCase();
    const visibleSections = budgetSections.filter((item) => {
      if (needle && !sectionSearchText(item).toLocaleLowerCase().includes(needle)) return false;
      if (selectedCategories.length && !matchesCategory(item, selectedCategories)) return false;
      if (selectedStatuses.length && !matchesStatus(item, selectedStatuses)) return false;
      return true;
    });

    const chapter = visibleSections.find(({ number }) => number === selection)
      ?? visibleSections.find(({ number }) => sectionMatches(number))
      ?? visibleSections[0];

    const showVersions = selectedCategories.length === 0 ||
      selectedCategories.includes('all') ||
      selectedCategories.includes('budget');

    return <>
      <Card title="预算填报">
        <CollectionView<SectionSummary>
          label="预算填报章节"
          items={budgetSections}
          getItemId={(item) => item.number}
          searchable
          searchPlaceholder="筛选章节编号、名称或状态"
          getSearchText={sectionSearchText}
          search={search}
          onSearchChange={setSearch}
          filters={filters}
          filterValues={filterValues}
          onFilterValuesChange={setFilterValues}
          columns={chapterColumns}
          modes={['list']}
          defaultDisplayMode="list"
          density="compact"
          activeId={chapter?.number ?? null}
          onActiveIdChange={(id) => { if (id) setSelection(id); }}
          actions={<Button variant="outline" onClick={() => setAi(true)}>AI 编制资料包</Button>}
          emptyTitle="当前筛选条件暂无填报章节。"
        />
        {chapter && <p className="plan-muted">{chapter.group} <PlanningStatus value={chapter.status} />{chapter.deadline && ' · 截止 ' + chapter.deadline}
          {' · '}<a href={annualLink(unit.id, chapter.number)}>在年度计划中打开</a></p>}
      </Card>
      {ai && <AiDownload unit={unit} container={container} close={() => setAi(false)} />}
      {params.get('status') === 'review' && <Card title="待审核草稿">
        {data.draftReviews.length ? <Ledger label="待审核草稿"
        facet={{ label: '状态', value: row => row.status }} rows={data.draftReviews} rowKey={row => row.id}
          columns={[
            { key: 'id', header: '草稿', cell: row => row.id },
            { key: 'at', header: '提交时间', accessor: row => date(row.at), cell: row => date(row.at) },
            { key: 'status', header: '状态', cell: row => <PlanningStatus value={row.status} /> },
          ]} /> : <EmptyState title="该规划单元暂无待审核草稿。" />}
      </Card>}
      {chapter && <ChapterDetail key={chapter.number} unit={unit} chapter={{ ...chapter, guidance: '', tables: [] }} container={container} />}
      {showVersions && <Versions unit={unit} data={data} reload={load.reload} />}
      {data.checks.length > 0 && <Card title="规划自查">
        <ul className="plan-checks">
          {data.checks.map((item) => <li key={item.id}>
            <div className="plan-card-line"><strong>{item.title}</strong>
              <PlanningStatus value={item.result} /></div>
            <p>{item.summary}</p>
            {item.items?.length > 0 && <details><summary>查看明细（{item.items.length}）</summary><ul>{item.items.map(({ name, detail }, index) =>
              <li key={index}>{name} · {detail}</li>)}</ul></details>}
          </li>)}
        </ul>
      </Card>}
    </>;
  }}</DataState>;
}

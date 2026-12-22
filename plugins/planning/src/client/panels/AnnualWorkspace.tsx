import { PlanningStatus } from '../ui/status';
import React, { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  WorkbenchPageHeader, Alert, EmptyState, Button, Popover, PopoverClose, PopoverTrigger, PopoverContent,
  WorkbenchDataTableToolbar, WorkbenchPagination,
  Dialog, DialogPortal, DialogContent, DialogHeader, DialogTitle,
} from '@soundworkbench/workbench-kit';
import { displaySectionNumber, planningProvider } from '../../shared/legacy/planning-copy';
import type { AnnualHistory, Chapter, Unit } from '../../shared/panels';
import { annualLink, planningPath } from '../../shared/workbench';
import { DataState, errorMessage, useData, usePlanningApi } from '../api';
import { AnnualProgress, sectionGroups, sectionTone } from '../ui/annual-progress';
import { AnnualDownload, AnnualUpload } from '../ui/annual-transfer';
import { EditableTable } from '../ui/editable-table';
import { useDialogReturnFocus } from '../ui/use-dialog-return-focus';
import { AnnualReview } from './AnnualReview';

const time = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const auditLabels: Record<string, string> = {
  set_cells: '编辑单元格', add_row: '新增行', delete_row: '删除行', upload_cells: '上传 Excel',
  template_update: '模板修订', confirm_section: '确认本章',
};

function TransferMenu({ label, children }: React.PropsWithChildren<{ label: string }>) {
  return <Popover>
    <PopoverTrigger asChild><Button size="sm" variant="outline">{label}</Button></PopoverTrigger>
    <PopoverContent align="end" aria-label={label} className="plan-download-menu">{children}</PopoverContent>
  </Popover>;
}

function Drafts({ line, container, close }: { line: string; container: HTMLElement; close(): void }) {
  const onCloseAutoFocus = useDialogReturnFocus();
  const [page, select] = useState(1);
  const load = useData('annualDrafts', { line, page });
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogPortal container={container}>
      <DialogContent aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>草稿</DialogTitle>
        </DialogHeader>
        <DataState load={load}>{({ items, total, pageSize }) => <>
          <WorkbenchDataTableToolbar summary={`共 ${total} 份草稿`}
            pagination={<WorkbenchPagination label="分页" previous="上一页" next="下一页" pageSize={pageSize}
              offset={(page - 1) * pageSize} nextOffset={page * pageSize < total ? page * pageSize : null}
              onChange={offset => select(1 + offset / pageSize)} />} />
          {items.length ? <ul className="plan-annual-log">{items.map((item) => <li key={item.id}>
            <strong>{time(item.at)}</strong><span>{item.submitter} <PlanningStatus value={item.status} /></span>
            <span>{item.sections.length ? '涉及章节 ' + item.sections.map(displaySectionNumber).join('、') : '暂无已识别的章节变更'}</span>
          </li>)}</ul> : <EmptyState title="暂无已提交草稿。" />}
        </>}</DataState>
      </DialogContent>
    </DialogPortal>
  </Dialog>;
}

const fieldLabels: Record<string, string> = {
  status: '状态', title: '标题', guidance: '填写指引', deadline: '截止日期',
  providers: '责任角色', tables: '表格配置', columns: '表头列', rows: '数据行',
  name: '名称', note: '备注',
};

type DiffEntry = { label: string; before: string; after: string };
type StoredRowShape = { key?: string; deleted?: boolean; cells: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStoredRow(value: unknown): value is StoredRowShape {
  return isRecord(value) && isRecord(value.cells);
}

function isRowMap(before: unknown, after: unknown) {
  const objects = [before, after].filter(isRecord);
  if (!objects.length) return false;
  const values = objects.flatMap((obj) => Object.values(obj));
  return values.some(isStoredRow) && values.every((value) => value === null || isStoredRow(value));
}

function unwrapCell(cell: unknown): unknown {
  return isRecord(cell) && 'v' in cell ? cell.v : cell;
}

function formatAuditValue(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'string') return value.trim() === '' ? '—' : value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) {
    if (!value.length) return '—';
    const simple = value.every((item) => item == null || ['string', 'number', 'boolean'].includes(typeof item));
    return simple ? value.map(formatAuditValue).join('、') : `共 ${value.length} 项`;
  }
  if (isRecord(value)) {
    if ('v' in value) return formatAuditValue(value.v);
    if (typeof value.name === 'string' && value.name.trim()) return value.name;
    if (typeof value.title === 'string' && value.title.trim()) return value.title;
    const count = Object.keys(value).length;
    return count ? `共 ${count} 项` : '—';
  }
  return '—';
}

function columnLabel(columns: string[], key: string) {
  const index = Number(key);
  if (Number.isInteger(index) && index >= 0) return columns[index] || `第 ${index + 1} 列`;
  return fieldLabels[key] ?? key;
}

function rowCaption(row: StoredRowShape | null, fallbackKey: string) {
  if (row) {
    const first = formatAuditValue(unwrapCell(row.cells['0'] ?? Object.values(row.cells)[0]));
    if (first !== '—') return first;
  }
  return fallbackKey;
}

function extractChangeDiffs(item: AnnualHistory, columns: string[]): { summaries: string[]; entries: DiffEntry[] } {
  const summaries: string[] = [];
  const entries: DiffEntry[] = [];

  if (isRowMap(item.before, item.after)) {
    const beforeMap = isRecord(item.before) ? item.before : {};
    const afterMap = isRecord(item.after) ? item.after : {};
    const rowKeys = Array.from(new Set([...Object.keys(beforeMap), ...Object.keys(afterMap)]));
    for (const rowKey of rowKeys) {
      const beforeRow = isStoredRow(beforeMap[rowKey]) ? beforeMap[rowKey] : null;
      const afterRow = isStoredRow(afterMap[rowKey]) ? afterMap[rowKey] : null;
      const prefix = rowKeys.length > 1 ? `${rowCaption(afterRow ?? beforeRow, rowKey)} · ` : '';
      if (item.operation === 'add_row' || (!beforeRow && afterRow && !afterRow.deleted)) {
        const filled = Object.entries(afterRow?.cells ?? {})
          .map(([colKey, cell]) => ({ colKey, value: formatAuditValue(unwrapCell(cell)) }))
          .filter(({ value }) => value !== '—');
        summaries.push(filled.length ? `新增行（${rowCaption(afterRow, rowKey)}）` : `新增空白行（${rowKey}）`);
        for (const { colKey, value } of filled) {
          entries.push({ label: prefix + columnLabel(columns, colKey), before: '—', after: value });
        }
        continue;
      }
      if (item.operation === 'delete_row' || (beforeRow && (!afterRow || afterRow.deleted))) {
        summaries.push(`删除行（${rowCaption(beforeRow, rowKey)}）`);
        for (const [colKey, cell] of Object.entries(beforeRow?.cells ?? {})) {
          const value = formatAuditValue(unwrapCell(cell));
          if (value !== '—') {
            entries.push({ label: prefix + columnLabel(columns, colKey), before: value, after: '—' });
          }
        }
        continue;
      }
      const colKeys = Array.from(new Set([
        ...Object.keys(beforeRow?.cells ?? {}),
        ...Object.keys(afterRow?.cells ?? {}),
      ])).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
      for (const colKey of colKeys) {
        const beforeValue = formatAuditValue(unwrapCell(beforeRow?.cells[colKey]));
        const afterValue = formatAuditValue(unwrapCell(afterRow?.cells[colKey]));
        if (beforeValue !== afterValue) {
          entries.push({ label: prefix + columnLabel(columns, colKey), before: beforeValue, after: afterValue });
        }
      }
    }
  } else if (isRecord(item.before) || isRecord(item.after)) {
    const beforeObj = isRecord(item.before) ? item.before : {};
    const afterObj = isRecord(item.after) ? item.after : {};
    if (item.operation === 'add_row') summaries.push('新增行');
    else if (item.operation === 'delete_row') summaries.push('删除行');
    const keys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]));
    for (const key of keys) {
      const beforeValue = formatAuditValue(beforeObj[key]);
      const afterValue = formatAuditValue(afterObj[key]);
      if (beforeValue !== afterValue) {
        entries.push({ label: fieldLabels[key] ?? key, before: beforeValue, after: afterValue });
      }
    }
  } else {
    const beforeValue = formatAuditValue(item.before);
    const afterValue = formatAuditValue(item.after);
    if (beforeValue !== afterValue) {
      entries.push({ label: '内容', before: beforeValue, after: afterValue });
    }
  }

  if (!summaries.length && !entries.length) {
    if (item.operation === 'add_row') summaries.push('新增空白行');
    else if (item.operation === 'delete_row') summaries.push('删除行');
    else summaries.push('无字段值变化');
  }
  return { summaries, entries };
}

function HistoryDiff({ item, columns }: { item: AnnualHistory; columns: string[] }) {
  const { summaries, entries } = extractChangeDiffs(item, columns);
  return <div className="plan-change-values">
    {summaries.map((text, index) => <p key={'summary-' + index} className="plan-change-summary">{text}</p>)}
    {entries.length > 0 && <dl className="plan-change-list">
      {entries.map((entry, index) => <div key={index} className="plan-change-row">
        <dt className="plan-change-field">{entry.label}：</dt>
        <dd>
          <span className="plan-change-before">{entry.before}</span>
          <span className="plan-change-arrow"> → </span>
          <span className="plan-change-after">{entry.after}</span>
        </dd>
      </div>)}
    </dl>}
  </div>;
}

function History({ line, chapter, container, close }: { line: string; chapter: Chapter; container: HTMLElement; close(): void }) {
  const onCloseAutoFocus = useDialogReturnFocus();
  const [page, select] = useState(1);
  const load = useData('annualHistory', { line, section: chapter.number, page });
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogPortal container={container}>
      <DialogContent aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{'记录 · ' + chapter.title}</DialogTitle>
        </DialogHeader>
        <DataState load={load}>{({ items, more, pageSize }) => <>
          {items.length ? <ul className="plan-annual-log">{items.map((item) => {
            const table = item.table !== null ? chapter.tables.find(({ index }) => index === item.table) : undefined;
            return <li key={item.id}>
              <strong>{auditLabels[item.operation] ?? item.operation}{item.table !== null && ' · ' + (table?.name ?? '表 ' + (item.table + 1))}</strong>
              <span>{time(item.at)}{item.actor && ' · ' + item.actor}{item.revision && ' · 修订 ' + item.revision}</span>
              <details><summary>查看变更内容</summary>
                <HistoryDiff item={item} columns={table?.columns ?? []} />
              </details>
            </li>;
          })}</ul> : <EmptyState title="本章暂无变更记录。" />}
          <WorkbenchDataTableToolbar summary={`本页 ${items.length} 条变更`}
            pagination={<WorkbenchPagination label="分页" previous="上一页" next="下一页" pageSize={pageSize}
              offset={(page - 1) * pageSize} nextOffset={more ? page * pageSize : null}
              onChange={offset => select(1 + offset / pageSize)} />} />
        </>}</DataState>
      </DialogContent>
    </DialogPortal>
  </Dialog>;
}

function ChapterBody({ unit, section, container, refresh }: {
  unit: Unit; section: string; container: HTMLElement; refresh(): void;
}) {
  const api = usePlanningApi();
  const load = useData('chapter', { line: unit.id, section });
  const [history, showHistory] = useState(false);
  const [upload, setUpload] = useState<number>();
  const [revisions, revise] = useState<Record<number, number>>({});
  const [confirming, setConfirming] = useState(false);
  const [confirmed, setConfirmed] = useState<Chapter>();
  const [error, setError] = useState('');
  return <DataState load={load}>{(live) => {
    const chapter = confirmed ?? live;
    const input = { line: unit.id, section: chapter.number };
    const editableTables = chapter.tables.filter(({ editable }) => editable);
    const confirm = async () => {
      setConfirming(true);
      setError('');
      try {
        setConfirmed(await api('confirmChapter', { ...input, revisions: chapter.tables.map(({ index, revision }) => Math.max(revision, revisions[index] ?? 0)) }));
        refresh();
      } catch (cause) {
        setError(errorMessage(cause));
        load.reload();
      } finally { setConfirming(false); }
    };
    return <article className="plan-annual-chapter">
      <header className="plan-chapter-heading">
        <div className="plan-chapter-label">
          <div className="plan-annual-title">
            <h2>{displaySectionNumber(chapter.number)} {chapter.title}</h2>
            <PlanningStatus value={chapter.status} />
          </div>
          {!!chapter.providers?.length && <p className="plan-muted">责任角色 · {chapter.providers.map(planningProvider).join('、')}</p>}
          {chapter.deadline && <p className="plan-muted">截止 {chapter.deadline}</p>}
        </div>
        <div className="plan-controls plan-chapter-actions" role="group" aria-label="章节操作">
          <TransferMenu label="下载本章">
              <AnnualDownload input={{ ...input, mode: 'markdown' }}>Markdown</AnnualDownload>
              <AnnualDownload input={{ ...input, mode: 'chapter' }}>Excel</AnnualDownload>
          </TransferMenu>
          <AnnualDownload input={{ line: unit.id, mode: 'unit' }}>下载 Excel（本单元）</AnnualDownload>
          {unit.scope === 'product_line' && <AnnualDownload input={{ ...input, mode: 'lines' }}>下载三线</AnnualDownload>}
          {chapter.tables.length > 0 && (editableTables.length > 1
            ? <TransferMenu label="上传">{editableTables.map(table =>
              <PopoverClose asChild key={table.index}>
                <Button size="sm" variant="outline" onClick={() => setUpload(table.index)}>{table.name}</Button>
              </PopoverClose>)}</TransferMenu>
            : <Button size="sm" variant="outline" disabled={!editableTables.length} onClick={() => setUpload(editableTables[0]?.index)}>上传</Button>)}
          <Button size="sm" variant="outline" onClick={() => showHistory(true)}>记录</Button>
          {chapter.canConfirm && <Button size="sm" variant="default" disabled={confirming} onClick={() => void confirm()}>确认本章</Button>}
        </div>
      </header>
      {error && <Alert variant="destructive">{error}</Alert>}
      {chapter.guidance && <details className="plan-guidance"><summary>填写指引</summary><p>{chapter.guidance}</p></details>}
      {chapter.tables.map((table) => <EditableTable key={table.index + ':' + chapter.status} table={table} unit={unit} chapter={chapter} container={container} details
        onSaved={(saved) => { revise((current) => ({ ...current, [saved.index]: saved.revision })); load.reload(); refresh(); }}
        tools={(current, save) => <>
          <AnnualDownload input={{ ...input, table: current.index, mode: 'table' }}>下载 Excel（本表）</AnnualDownload>
          {upload === current.index && current.editable && <AnnualUpload {...input} table={current} container={container}
            save={save} close={() => setUpload(undefined)} />}
        </>} />)}
      {!!chapter.checks?.length && <ul className="plan-checks" aria-label="规划自查">{chapter.checks.map(({ id, title, result, summary, items }) =>
        <li key={id}><strong>{title}</strong> <PlanningStatus value={result} /><p>{summary}</p>
          {items.length > 0 && <ul>{items.map(({ name, detail }, index) => <li key={index}>{name} · {detail}</li>)}</ul>}
        </li>)}</ul>}
      {!chapter.tables.length && !chapter.guidance && !chapter.checks?.length && <EmptyState title="暂无章节正文。" />}
      {history && <History line={unit.id} chapter={chapter} container={container} close={() => showHistory(false)} />}
    </article>;
  }}</DataState>;
}

export function AnnualWorkspace({ line, requested, container, navigate }: {
  line: string; requested: string; container: HTMLElement; navigate?(path: string): void;
}) {
  const load = useData('annualWorkspace', { line });
  const [localSection, setLocalSection] = useState('');
  const [drafts, showDrafts] = useState(false);
  const [revision, setRevision] = useState(0);
  const directory = useRef<HTMLElement>(null);
  const displayed = localSection || requested;
  const pick = (event: MouseEvent<HTMLAnchorElement>, section: string, unit: Unit) => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (navigate) {
      event.preventDefault();
      navigate(annualLink(unit.id, section));
    } else setLocalSection(section);
  };
  useEffect(() => {
    const nav = directory.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!nav || !current) return;
    const item = current.getBoundingClientRect();
    const viewport = nav.getBoundingClientRect();
    if (item.top < viewport.top || item.bottom > viewport.bottom) nav.scrollTop += item.top - viewport.top - 36;
  }, [displayed, load.data]);
  if (!load.data) return <>
    <WorkbenchPageHeader title="年度计划" description="查看规划单元的章节和评审进度。" />
    <DataState load={load}>{() => null}</DataState>
  </>;
  return <DataState load={load}>{({ unit, sections, draftCount, owner }) => {
    const requestedSection = displaySectionNumber(displayed);
    const active = sections.find(({ number }) => displaySectionNumber(number) === requestedSection) ??
      sections.find(({ number }) => displaySectionNumber(number).startsWith(requestedSection + '.')) ?? sections[0];
    const href = (section: string) => annualLink(unit.id, section);
    return <div className="plan-annual-workspace space-y-6">
      <WorkbenchPageHeader title={unit.name + ' · ' + (owner || '负责人未配置')}
        description={<>已确认 {sections.filter(({ status }) => status === '已确认').length} / {sections.length} 章</>}
        actions={<>
          <a className="plan-annual-back" href={planningPath} aria-label="返回年度计划总览">返回年度计划</a>
          <Button size="sm" variant="outline" onClick={() => showDrafts(true)}>草稿 {draftCount}</Button>
        </>} />
      <section className="plan-unit-summary">
        <AnnualReview line={unit.id} container={container} compact
          onTransition={() => { setRevision((value) => value + 1); load.reload(); }} />
        <AnnualProgress sections={sections} label="章节进度" href={href} onPick={(event, section) => pick(event, section, unit)} />
      </section>
      <div className="plan-annual-layout">
        <nav className="plan-annual-directory" aria-label="规划目录" ref={directory}>
          {sectionGroups(sections).map(([group, items]) => <section key={group}>
            <h2>{group}</h2>
            {items.map((item) => <a key={item.number} href={href(item.number)} onClick={(event) => pick(event, item.number, unit)}
              aria-current={item.number === active?.number ? 'location' : undefined} title={item.title + ' · ' + item.status}>
              <span className="plan-section-dot" data-tone={sectionTone(item.status)} aria-label={item.status} role="img" />
              <span>{item.title}</span>
            </a>)}
          </section>)}
        </nav>
        {active ? <ChapterBody key={active.number + ':' + revision} unit={unit} section={active.number} container={container} refresh={load.reload} /> :
          <EmptyState title="暂无可用章节。" />}
      </div>
      {drafts && <Drafts line={unit.id} container={container} close={() => showDrafts(false)} />}
    </div>;
  }}</DataState>;
}

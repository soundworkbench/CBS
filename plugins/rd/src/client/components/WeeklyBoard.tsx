import React, { useEffect, useState } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@soundworkbench/workbench-kit';
import { Button, StatusPill, Textarea, WorkbenchDataTable } from '@soundworkbench/workbench-kit/patterns';
import { weeklyFields, weeklyMonday, weeklyTextLimit, type Weekly, type WeeklySnapshot } from '../../shared/weekly';
import type { RdProject } from '../../shared/types';
import { errorText } from '../api/feedback';
import { fetchWeeklyHistory, updateIpdProject } from '../ipd/ipdEngineApi';
import { RdSelect } from '../ui/RdSelect';
import { useListPage } from '../ui/useListPage';
import type { OpenProject, ProjectRow } from './projectModel';

const choices = [
  { value: 'unset', label: '未填写' }, { value: 'yes', label: '是' }, { value: 'no', label: '否' },
];
function meeting(value?: boolean | null) {
  return value == null ? 'unset' : value ? 'yes' : 'no';
}
const wrap: React.CSSProperties = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };

function History({ id }: { id: string }) {
  const [items, setItems] = useState<WeeklySnapshot[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetchWeeklyHistory(id, controller.signal).then(result => {
      if (!controller.signal.aborted) setItems(result.items);
    }).catch(err => {
      if (!controller.signal.aborted) setError(errorText(err, '周会记录加载失败'));
    });
    return () => controller.abort();
  }, [id]);
  if (error) return <p role="alert">{error}</p>;
  if (!items) return <p role="status">正在加载周会记录…</p>;
  if (!items.length) return <p>暂无周会记录</p>;
  return <div>{items.map(item => <section key={item.weekStart} style={{ borderBottom: '1px solid var(--border)' }}>
    <h3>{item.weekStart} 当周</h3>
    <dl>{weeklyFields.map(({ key, label }) => <React.Fragment key={key}>
      <dt>{label}</dt>
      <dd style={wrap}>{key === 'required' ? choices.find(c => c.value === meeting(item.required))?.label
        : item[key] || '未填写'}</dd>
    </React.Fragment>)}</dl>
  </section>)}</div>;
}

function WeeklyEditor({ project, close, saved }: {
  project: RdProject; close: () => void; saved: (project: RdProject) => void;
}) {
  const [draft, setDraft] = useState<Partial<Weekly>>(project.weekly ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changes = Object.fromEntries(weeklyFields.flatMap(({ key }) => {
    const input = draft[key];
    const value = typeof input === 'string' ? input.trim() || null : input ?? null;
    return value === (project.weekly?.[key] ?? null) ? [] : [[key, value]];
  }));
  return <form style={{ display: 'grid', gap: 16 }} onSubmit={async event => {
    event.preventDefault();
    if (busy || !project.lockVersion || !Object.keys(changes).length) return;
    setBusy(true);
    setError('');
    try {
      const result = await updateIpdProject({
        projectId: project.id, expectedLockVersion: project.lockVersion, weekly: changes,
      });
      saved({ ...project, weekly: result.project.weekly, lockVersion: result.project.lockVersion });
    } catch (err) {
      setError(errorText(err, '周会内容保存失败，请刷新后重试'));
      setBusy(false);
    }
  }}>
    {weeklyFields.map(({ key, label }) => key === 'required'
      ? <label key={key}>{label}<RdSelect aria-label={label} disabled={busy} options={choices}
          value={meeting(draft.required)} onValueChange={v => setDraft({ ...draft, required: v === 'unset' ? null : v === 'yes' })} /></label>
      : <label key={key}>{label}<Textarea aria-label={label} disabled={busy} rows={4} maxLength={weeklyTextLimit}
          value={draft[key] ?? ''} onChange={e => setDraft({ ...draft, [key]: e.target.value })} /></label>)}
    {error && <p role="alert">{error}</p>}
    <div><Button type="button" variant="ghost" disabled={busy} onClick={close}>取消</Button>
      <Button type="submit" disabled={busy || !Object.keys(changes).length}>{busy ? '保存中…' : '保存周会'}</Button></div>
  </form>;
}

export function WeeklyBoard({ rows, open, filterKey, canWrite, refresh }: {
  rows: ProjectRow[]; open: OpenProject; filterKey: string; canWrite?: boolean; refresh?: () => void;
}) {
  const [filter, setFilter] = useState('all');
  const [panel, setPanel] = useState<{ project: RdProject; edit: boolean }>();
  const [updates, setUpdates] = useState<Map<string, RdProject>>(new Map());
  const current = rows.map(row => {
    const saved = updates.get(row.project.id);
    return saved && (saved.lockVersion ?? 0) > (row.project.lockVersion ?? 0) ? { ...row, project: saved } : row;
  });
  const visible = current.filter(({ project }) => filter === 'all' || meeting(project.weekly?.required) === filter);
  const page = useListPage(visible, '周会看板分页', filterKey + filter, 20);
  const close = () => setPanel(undefined);
  return <>
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, padding: '10px 14px' }}>
      <strong>{weeklyMonday(Date.now())} 当周</strong>
      <span>需要周会 {current.filter(row => row.project.weekly?.required).length} / {current.length}</span>
      <RdSelect aria-label="筛选是否需要周会" value={filter} onValueChange={setFilter}
        options={[{ value: 'all', label: '全部项目' }, ...choices]} />
    </div>
    <div style={{ overflowX: 'auto' }}>
      <WorkbenchDataTable<ProjectRow> label="周会看板" rows={page.rows} rowKey={row => row.project.id}
        empty="当前筛选条件下暂无项目" pagination={null} columns={[
          { key: 'project', header: '项目 / 负责人', cell: ({ project, owner }) => <>
            <button type="button" className="rd-row-link" onClick={() => open(project)}>{project.n}</button>
            <div>{owner} · {project.st}</div>
          </> },
          ...weeklyFields.map(({ key, label }) => ({ key, header: label, cell: ({ project }: ProjectRow) =>
            key === 'required' ? <StatusPill tone={project.weekly?.required ? 'info' : 'neutral'}>
              {choices.find(c => c.value === meeting(project.weekly?.required))?.label}</StatusPill>
              : <div style={{ ...wrap, minWidth: 150, maxWidth: 320 }}>{project.weekly?.[key] || '—'}</div> })),
          { key: 'actions', header: '操作', cell: ({ project }) => <>
            {canWrite && project.lockVersion && project.status !== 'archived' &&
              <Button size="sm" variant="outline" onClick={() => setPanel({ project, edit: true })}>编辑周会</Button>}
            <Button size="sm" variant="ghost" onClick={() => setPanel({ project, edit: false })}>周会记录</Button>
          </> },
        ]} />
    </div>
    {page.pagination}
    {panel && <Sheet open onOpenChange={value => { if (!value) close(); }}>
      <SheetContent side="right" style={{ overflowY: 'auto' }}>
        <SheetTitle>{panel.edit ? '编辑周会' : '周会记录'}</SheetTitle>
        <SheetDescription>{panel.project.n} · {panel.project.id}</SheetDescription>
        {panel.edit ? canWrite && <WeeklyEditor project={panel.project} close={close} saved={project => {
          setUpdates(prev => new Map(prev).set(project.id, project));
          close();
          refresh?.();
        }} /> : <History id={panel.project.id} />}
      </SheetContent>
    </Sheet>}
  </>;
}

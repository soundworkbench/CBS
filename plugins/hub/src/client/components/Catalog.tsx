import React, { useMemo, useState } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogTitle, AlertDialogTrigger, Badge, Button, Checkbox, Dialog, DialogContent,
  DialogDescription, DialogTitle, Label, Popover, PopoverContent, PopoverTrigger, Select,
  Sheet, SheetContent, SheetDescription, SheetTitle, Switch, Textarea, toast,
  WorkbenchDataTable, WorkbenchDataTableToolbar, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit';
import { SlidersHorizontal } from 'lucide-react';
import { findEntries, type DirectoryEntry } from '../../shared/directory.js';
import { useCatalogDraft, type HubDraft, type HubViewer } from '../lib/viewer.js';

type Props = {
  viewer: HubViewer | null;
  entries: DirectoryEntry[];
  stages?: Record<string, string>;
  selected: string | null;
  listPath: string;
  label: string;
  navigateHost?: (path: string) => void;
};

export function Catalog({ viewer, entries, stages, selected, listPath, label, navigateHost }: Props) {
  const [draft, updateDraft] = useCatalogDraft(viewer);
  const [editing, setEditing] = useState<string>();
  const entry = entries.find(item => item.id === editing);
  const groups = useMemo(() => Array.from(new Set(entries.map(item => item.group))), [entries]);
  // A shell search result must be visible even when the previous view had filters.
  const query = selected ? '' : draft.query;
  const group = !selected && groups.includes(draft.group) ? draft.group : '';
  const onlyDrafts = !selected && draft.onlyDrafts;
  const visible = useMemo(() => {
    if (selected) return entries.filter(item => item.id === selected);
    const matches = query.trim() ? findEntries(entries, query) : entries;
    return matches.filter(item => (!group || item.group === group) &&
      (!onlyDrafts || Object.hasOwn(draft.notes, item.id)));
  }, [entries, query, selected, group, onlyDrafts, draft.notes]);

  function filter(patch: Partial<Pick<HubDraft, 'query' | 'group' | 'onlyDrafts'>>) {
    const reset = selected ? { query: '', group: '', onlyDrafts: false } : {};
    updateDraft(latest => ({ ...latest, ...reset, ...patch }));
    if (selected) navigateHost?.(listPath);
  }

  function updateNote(id: string, text: string) {
    updateDraft(latest => {
      const notes = { ...latest.notes };
      if (text) notes[id] = text;
      else delete notes[id];
      return { ...latest, notes };
    });
  }

  const columns: WorkbenchColumn<DirectoryEntry>[] = [
    { key: 'name', header: '模块', cell: item => <strong>{item.name}</strong> },
  ];
  if (draft.showGroup) columns.push({ key: 'group', header: '分组', cell: item => item.group });
  if (stages) {
    const stage = (item: DirectoryEntry) => Object.hasOwn(stages, item.id) ? stages[item.id] : '未设置';
    columns.push({ key: 'stage', header: '建设阶段', accessor: stage, cell: item => <Badge>{stage(item)}</Badge> });
  }
  if (viewer) columns.push({
    key: 'note', header: '备注草稿', sortable: false,
    cell: item => <Button variant="ghost" aria-label={item.name + '备注'} onClick={() => setEditing(item.id)}>
      {Object.hasOwn(draft.notes, item.id) ? '继续编辑' : '写备注'}
    </Button>,
  });

  const filtered = query || group || onlyDrafts;
  return <>
    <WorkbenchDataTable label={label} columns={columns} rows={visible}
      rowKey={item => item.id} selected={item => item.id === selected}
      empty={selected ? '未找到该模块' : entries.length ? '没有匹配的模块' : '暂无模块'}
      toolbar={<WorkbenchDataTableToolbar
        summary={<span aria-live="polite">{filtered ? `匹配 ${visible.length} / ${entries.length} 个模块` : `共 ${visible.length} 个模块`}</span>}
        search={{
        'aria-label': '搜索', placeholder: '搜索模块或分组', value: query, maxLength: 100,
        onChange: event => filter({ query: event.target.value }),
      }} filters={<>
        <Select label="分组" value={group} onValueChange={value => filter({ group: value })}
          options={[{ label: '全部分组', value: '' }, ...groups.map(value => ({ label: value, value }))]} />
        {(selected || filtered) &&
          <Button variant="ghost" onClick={() => filter({ query: '', group: '', onlyDrafts: false })}>
            {selected ? '查看全部' : '清除筛选'}
          </Button>}
      </>} actions={<Popover>
        <PopoverTrigger asChild><Button variant="outline"><SlidersHorizontal size={16} aria-hidden />视图选项</Button></PopoverTrigger>
        <PopoverContent align="end" aria-label="视图选项" className="sw-filter-list">
          <Label><Checkbox checked={draft.showGroup}
            onCheckedChange={value => updateDraft(latest => ({ ...latest, showGroup: value === true }))} />显示分组列</Label>
          {viewer && <Label><Switch checked={onlyDrafts} onCheckedChange={value => filter({ onlyDrafts: value })} />仅看有草稿的模块</Label>}
        </PopoverContent>
      </Popover>} />} />
    {entry && viewer && <NoteEditor entry={entry} embedded={!navigateHost} close={() => setEditing(undefined)}
      value={Object.hasOwn(draft.notes, entry.id) ? draft.notes[entry.id] : ''}
      update={text => updateNote(entry.id, text)} />}
  </>;
}

function NoteEditor({ entry, value, update, close, embedded }: {
  entry: DirectoryEntry; value: string; update(text: string): void; close(): void; embedded: boolean;
}) {
  const Root = embedded ? Dialog : Sheet;
  const Content = embedded ? DialogContent : SheetContent;
  const Title = embedded ? DialogTitle : SheetTitle;
  const Description = embedded ? DialogDescription : SheetDescription;
  return <Root open onOpenChange={open => { if (!open) close(); }}>
    <Content className="hub-notes">
      <Title>{entry.name} · 备注草稿</Title>
      <Description>草稿仅在本次登录期间保留，刷新网页或退出后清除。请勿填写个人信息。</Description>
      <Textarea autoFocus rows={7} aria-label="备注草稿" value={value} onChange={event => update(event.target.value)} />
      <div className="sw-form-actions">
        <AlertDialog>
          <AlertDialogTrigger asChild><Button variant="outline" disabled={!value}>丢弃草稿</Button></AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>丢弃这条备注草稿？</AlertDialogTitle>
            <AlertDialogDescription>丢弃后无法恢复。</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={() => { update(''); close(); toast.success('已丢弃草稿'); }}>丢弃</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Button onClick={close}>完成</Button>
      </div>
    </Content>
  </Root>;
}

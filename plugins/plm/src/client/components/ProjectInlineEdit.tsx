import React, { useMemo, useRef, useState } from 'react';
import { Combobox, Input } from '@soundworkbench/workbench-kit/patterns';
import { Pencil } from 'lucide-react';
import { editableProjectLines } from '../../shared/product-lines';
import type { RdProject } from '../../shared/types';
import { usePlatformLines } from '../admin-config/runtime';
import { errorText } from '../api/feedback';
import { fetchIpdEmployeeDirectory, updateIpdProject } from '../ipd/ipdEngineApi';
import type { IpdEmployeeDirectoryItem, UpdateIpdProjectInput } from '../ipd/ipdClientTypes';
import { RdSelect } from '../ui/RdSelect';
import { useViewer } from '../viewer';

type Change = Pick<UpdateIpdProjectInput, 'name' | 'productLine' | 'isKeyProject' | 'projectCategory' | 'stage' | 'lpdtRoleCode'>;
type Save = (change: Change) => void;
type Option = { value: string; label: string; disabled?: boolean };

export function useProjectEdits(source: RdProject[], enabled: boolean, refresh?: () => void) {
  const viewer = useViewer();
  const lines = usePlatformLines();
  const lineOptions = useMemo(() => editableProjectLines(lines, source.map(p => p.ln || ''))
    .map(value => ({ value, label: value })), [lines, source]);
  const [saved, setSaved] = useState(new Map<string, RdProject>());
  const [busy, setBusy] = useState(new Set<string>());
  const [error, setError] = useState('');
  // A background refresh can arrive after a newer local save.
  const projects = useMemo(() => !saved.size ? source : source.map(p => {
    const local = saved.get(p.id);
    return local && (local.lockVersion ?? 0) > (p.lockVersion ?? 0) ? local : p;
  }), [saved, source]);

  async function save(project: RdProject, change: Change) {
    if (!enabled || busy.has(project.id) || viewer?.isCurrent() === false) return;
    setBusy(prev => new Set(prev).add(project.id));
    setError('');
    try {
      const { project: next } = await updateIpdProject({
        projectId: project.id, expectedLockVersion: project.lockVersion ?? 1, localOnly: true, ...change,
      });
      if (viewer?.isCurrent() === false) return;
      const lv = next.isKeyProject ? '公司级' : '部门级';
      const updated: RdProject = {
        ...project, n: next.name, ln: next.lineName, st: next.stage,
        category: next.projectCategory, lpdtRoleCode: next.lpdtRoleCode,
        lv, projectGradeLabel: lv, lockVersion: next.lockVersion,
        localEditedFields: next.localEditedFields,
      };
      setSaved(prev => new Map(prev).set(project.id, updated));
      refresh?.();
    } catch (err) {
      if (viewer?.isCurrent() !== false) setError(errorText(err, '项目保存失败，请刷新后重试'));
    } finally {
      setBusy(prev => { const ids = new Set(prev); ids.delete(project.id); return ids; });
    }
  }

  return {
    projects, error,
    editor: enabled ? { lineOptions, busy, save } : undefined,
  };
}

export type ProjectEditor = NonNullable<ReturnType<typeof useProjectEdits>['editor']>;

export function ProjectName({ project, disabled, save, children }: {
  project: RdProject; disabled: boolean; save: Save; children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const finished = useRef(false);
  function finish(value?: string) {
    if (finished.current) return;
    finished.current = true;
    setEditing(false);
    const name = value?.trim();
    if (name && name !== project.n) save({ name });
  }
  if (editing) return <Input autoFocus aria-label="项目名称" defaultValue={project.n} maxLength={160}
    onFocus={e => e.currentTarget.select()} onClick={e => e.stopPropagation()}
    onBlur={e => finish(e.currentTarget.value)}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        finish(e.key === 'Enter' ? e.currentTarget.value : undefined);
      }
    }} />;
  return <span className="rd-project-name rd-cell-inline">
    {children}
    <button className="rd-inline-pencil" type="button" disabled={disabled} aria-label={'编辑项目名称 ' + project.n}
      onClick={e => { e.stopPropagation(); finished.current = false; setEditing(true); }}>
      <Pencil size={14} aria-hidden="true" />
    </button>
  </span>;
}

export function ProjectChoice({ label, value, disabled, options, onChoose, children }: {
  label: string; value: string; disabled: boolean; options: Option[];
  onChoose: (value: string) => void; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="rd-inline-choice" disabled={disabled}
    aria-label={'编辑' + label} aria-haspopup="listbox"
    onClick={e => { e.stopPropagation(); setOpen(true); }}>{children}</button>;
  return <span onClick={e => e.stopPropagation()} data-inline-active="">
    <RdSelect aria-label={label} value={value} defaultOpen onOpenChange={setOpen}
      options={options} onValueChange={onChoose} />
  </span>;
}

export function ProjectManager({ value, disabled, save }: { value: string; disabled: boolean; save: Save }) {
  const [people, setPeople] = useState<IpdEmployeeDirectoryItem[]>();
  const [failure, setFailure] = useState('');
  const pending = useRef(false);
  async function load() {
    if (disabled || people || pending.current) return;
    pending.current = true;
    setFailure('');
    try {
      const result = await fetchIpdEmployeeDirectory({ limit: 1000 });
      setPeople(result.items.filter(person => person.source === 'directory'));
    } catch (err) {
      setFailure(errorText(err, '成员目录加载失败'));
    } finally {
      pending.current = false;
    }
  }
  const options = (people ?? []).map(person => ({
    value: person.userId || person.name,
    label: [person.name, person.departmentName].filter(Boolean).join(' · '),
  }));
  return <span className="rd-inline-manager rd-col-nowrap" onClickCapture={load}
    onClick={e => e.stopPropagation()}>
    <Combobox label="编辑负责人" placeholder={value} disabled={disabled} options={options}
      empty={failure || (people ? '未找到匹配的成员' : '正在加载成员…')}
      onValueChange={id => {
        const person = people?.find(item => (item.userId || item.name) === id);
        if (person && person.name !== value) save({ lpdtRoleCode: id });
      }} />
  </span>;
}

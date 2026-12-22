import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  Select, Alert, Textarea, Button, DetailDrawer, FormSection,
  Dialog, DialogPortal, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose,
} from '@soundworkbench/workbench-kit';
import type { GridEdit, GridRow } from '../../shared/legacy/planning-cell-grid';
import type { Chapter, Table, Unit } from '../../shared/panels';
import { errorMessage, usePlanningApi } from '../api';
import { ChapterLedger } from './grid';
import { Label } from './label';
import { useDialogReturnFocus } from './use-dialog-return-focus';

function TableEditor({ table, selected, onCommit, onClose, container, drawer }: {
  table: Table; selected?: GridRow; onClose(): void; container: HTMLElement; onCommit(edit: GridEdit): Promise<void>; drawer?: boolean;
}) {
  const onCloseAutoFocus = useDialogReturnFocus(!drawer);
  const rowLabel = useId();
  const [key, setKey] = useState(selected?.key ?? '');
  const [values, setValues] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState(!drawer);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState('');
  const row = table.rows.find((item) => item.key === key);
  const edit = async (operation: GridEdit) => {
    setWorking(true);
    setProblem('');
    try {
      await onCommit(operation);
      onClose();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setWorking(false);
    }
  };
  const cells = Object.entries(values).filter(([col, value]) => row?.cells[Number(col)] !== value);
  if (drawer && !editing && row) {
    return <DetailDrawer open onOpenChange={(open) => { if (!open) onClose(); }}
      title={table.name + ' · 行详情'}
      closeLabel="关闭"
      size="md"
      footer={table.editable && (row.deletable || row.locked.includes(false)) ? (
        <div className="plan-controls">
          <Button variant="default" onClick={() => setEditing(true)}>编辑本行</Button>
        </div>
      ) : undefined}>
      <dl className="plan-row-fields">{table.columns.map((column, index) => <div key={index}>
        <dt>{column}</dt><dd>{row.cells[index] || '—'}</dd>
      </div>)}</dl>
    </DetailDrawer>;
  }
  const editorForm = <form onSubmit={(event) => {
    event.preventDefault();
    if (row && cells.length) void edit({ operation: 'set_cells', cells: cells.map(([col, value]) => ({ row: row.key, col: Number(col), value })) });
  }}>
    {!drawer && <><Label htmlFor={rowLabel}>选择行</Label>
    <Select label="选择行" id={rowLabel} value={key} disabled={working} onValueChange={(next) => { setKey(next); setValues({}); }}
      options={[{ value: '', label: '请选择' }, ...table.rows.map((item, index) => ({
        value: item.key, label: '第 ' + (index + 1) + ' 行 · ' + (item.cells.find(Boolean)?.slice(0, 40) || '空白')
      }))]} /></>}
    {row && <FormSection title="填报字段" columns={2} className="plan-form-grid">
      {table.columns.map((column, index) => <Label key={index}>{column}
        {row.locked[index] ? <span className="plan-locked">{row.cells[index] || '—'}</span> : table.options[index]?.length
          ? <Select label={column} value={values[index] ?? row.cells[index]} disabled={working} onValueChange={(next) => setValues({ ...values, [index]: next })}
            options={[{ value: '', label: '请选择' }, ...[...new Set([...table.options[index], row.cells[index]].filter(Boolean))]
              .map(item => ({ value: item, label: item }))]} />
          : <Textarea rows={2} value={values[index] ?? row.cells[index] ?? ''} disabled={working}
            maxLength={4000} onChange={(event) => setValues({ ...values, [index]: event.target.value })} />}
      </Label>)}
    </FormSection>}
    {problem && <Alert variant="destructive">{problem}</Alert>}
    <DialogFooter className="plan-controls">
      {row?.deletable && <Button variant="outline" type="button" disabled={working}
        onClick={() => void edit({ operation: 'delete_row', row: row.key })}>删除该行</Button>}
      {drawer
        ? <Button variant="outline" type="button" disabled={working} onClick={onClose}>取消</Button>
        : <DialogClose asChild><Button variant="outline" type="button" disabled={working}>取消</Button></DialogClose>}
      <Button variant="default" disabled={!cells.length || working} type="submit">{working ? '正在保存…' : '保存修改'}</Button>
    </DialogFooter>
  </form>;

  if (drawer) {
    return <DetailDrawer open onOpenChange={(open) => { if (!open && !working) onClose(); }}
      title={table.name + ' · 编辑本行'}
      closeLabel="取消"
      size="md">
      {editorForm}
    </DetailDrawer>;
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !working) onClose(); }}>
    <DialogPortal container={container}>
      <DialogContent showCloseButton={!working} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{table.name}</DialogTitle>
          <DialogDescription>选择要填报的行。锁定单元格来自模板或计算。</DialogDescription>
        </DialogHeader>
        {editorForm}
      </DialogContent>
    </DialogPortal>
  </Dialog>;
}

export function EditableTable({ table, unit, chapter, container, onSaved, details, tools }: {
  table: Table; unit: Unit; chapter: Chapter; container: HTMLElement; onSaved(table: Table): void;
  details?: boolean; tools?: (table: Table, save: (edit: GridEdit, via?: 'upload') => Promise<void>) => React.ReactNode;
}) {
  const api = usePlanningApi();
  const [current, setCurrent] = useState(table);
  useEffect(() => { setCurrent(table); }, [table]);
  const [selected, setSelected] = useState<{ row?: GridRow; drawer?: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();
  const update = async (edit: GridEdit, via?: 'upload') => {
    const result = await api('saveTable', { line: unit.id, section: chapter.number, table: current.index, revision: current.revision, edit,
      ...(via && { via }) });
    setCurrent(result);
    setFeedback({ message: '已保存 · 修订 ' + result.revision, error: false });
    onSaved(result);
  };
  const add = async () => {
    setWorking(true);
    try {
      await update({ operation: 'add_row' });
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
    } finally { setWorking(false); }
  };
  const start = (row?: GridRow) => setSelected({ row });
  const detail = useCallback((row: GridRow) => setSelected({ row, drawer: true }), []);
  return <section className="plan-table-section">
    <h3>{current.name}</h3>
    {feedback?.message && (feedback.error ? <Alert variant="destructive">{feedback.message}</Alert>
      : <p className="plan-muted" role="status">{feedback.message}</p>)}
    <ChapterLedger table={current} name={current.name} wrap={details} flow={details} onDetail={details ? detail : undefined}
      onEdit={details ? detail : current.editable && !working ? start : undefined}
      actions={(tools || current.editable) && <>
        {tools?.(current, update)}
        {current.editable && <>
          {current.free && <Button variant="outline" onClick={() => void add()} disabled={working}>添加行</Button>}
          <Button variant="outline" onClick={() => start()} disabled={!current.rows.length || working}>填写表格</Button>
        </>}
      </>} />
    {selected && <TableEditor table={current} selected={selected.row} drawer={selected.drawer} onCommit={update}
      container={container} onClose={() => setSelected(null)} />}
  </section>;
}

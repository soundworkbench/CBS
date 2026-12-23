import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Select, Alert, Textarea, Button, DetailDrawer, FormSection, ConfirmDangerDialog,
  Dialog, DialogPortal, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose,
  InlineEditableTable, PropertyGrid, WorkbenchDataTableToolbar,
  type InlineEditableColumn, type InlineEditableRow,
} from '@soundworkbench/workbench-kit';
import type { GridEdit, GridRow } from '../../shared/legacy/planning-cell-grid';
import type { Chapter, Table, Unit } from '../../shared/panels';
import { errorMessage, usePlanningApi } from '../api';
import { ChapterLedger, isNumericColumn } from './grid';
import { Label } from './label';
import { useDialogReturnFocus } from './use-dialog-return-focus';

const plainNumberPattern = /^-?\d+(?:\.\d+)?$/;

export function canUseInlineEditableTable(table: Table): boolean {
  if (!table.editable) return false;
  if (table.columns.length === 0 || table.rows.length === 0 || table.rows.length > 25) return false;
  if (table.rows.length > 10 && table.columns.length > 5) return false;
  return !table.rows.some((row) => row.total || row.marks.some((mark) => mark?.pending));
}

function TableEditor({ table, selected, onCommit, onClose, container, drawer }: {
  table: Table; selected?: GridRow; onClose(): void; container: HTMLElement; onCommit(edit: GridEdit): Promise<void>; drawer?: boolean;
}) {
  const onCloseAutoFocus = useDialogReturnFocus(!drawer);
  const rowLabel = useId();
  const [key, setKey] = useState(selected?.key ?? '');
  const [values, setValues] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState(!drawer);
  const [working, setWorking] = useState(false);
  const workingRef = useRef(false);
  const [problem, setProblem] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [pendingRowKey, setPendingRowKey] = useState<string | null>(null);
  const rowIndex = table.rows.findIndex((item) => item.key === key);
  const row = rowIndex >= 0 ? table.rows[rowIndex] : undefined;
  const rowSummary = row
    ? (row.cells[0]?.trim() || row.cells.find(Boolean)?.trim() || '空白').slice(0, 40)
    : '';
  const confirming = confirmDeleteOpen || pendingRowKey !== null;
  const edit = async (operation: GridEdit) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    setProblem('');
    try {
      await onCommit(operation);
      setConfirmDeleteOpen(false);
      onClose();
    } catch (error) {
      setConfirmDeleteOpen(false);
      setProblem(errorMessage(error));
    } finally {
      workingRef.current = false;
      setWorking(false);
    }
  };
  const cells = Object.entries(values).filter(([col, value]) => row?.cells[Number(col)] !== value);
  const handleSelectRow = (next: string) => {
    if (next === key) return;
    if (cells.length === 0) {
      setKey(next);
      setValues({});
      setProblem('');
      return;
    }
    setPendingRowKey(next);
  };
  const handleConfirmDelete = () => {
    if (!row || !row.deletable || workingRef.current) return;
    void edit({ operation: 'delete_row', row: row.key });
  };
  const handleConfirmDiscardSwitch = () => {
    if (pendingRowKey === null) return;
    setKey(pendingRowKey);
    setValues({});
    setPendingRowKey(null);
    setProblem('');
  };
  const deleteConfirmDialog = (
    <ConfirmDangerDialog
      open={confirmDeleteOpen && Boolean(row?.deletable)}
      onOpenChange={(open) => { if (!open && !workingRef.current) setConfirmDeleteOpen(false); }}
      title="确认删除该行？"
      description={row ? `将从「${table.name}」删除第 ${rowIndex + 1} 行（${rowSummary}）。` : undefined}
      impactSummary={`删除后将立即提交保存并更新修订号（当前修订 ${table.revision}），该操作无法撤销。`}
      impactCount={1}
      confirmLabel="确认删除"
      cancelLabel="取消"
      loading={working}
      onConfirm={handleConfirmDelete}
    />
  );
  const discardSwitchDialog = (
    <ConfirmDangerDialog
      open={pendingRowKey !== null}
      onOpenChange={(open) => { if (!open) setPendingRowKey(null); }}
      title="放弃未保存修改并切换行？"
      description={row
        ? `当前正在编辑「${table.name}」第 ${rowIndex + 1} 行（${rowSummary}），切换行后未保存的修改将不会提交。`
        : '当前有未保存的修改，切换行后将不会提交。'}
      impactSummary={`当前有 ${cells.length} 处未保存修改，切换行后这些修改将丢失且无法恢复。`}
      impactCount={cells.length}
      confirmLabel="放弃并切换"
      cancelLabel="继续编辑"
      onConfirm={handleConfirmDiscardSwitch}
    />
  );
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
      <PropertyGrid
        columns={1}
        items={table.columns.map((column, index) => ({
          id: String(index),
          label: column,
          value: row.cells[index] || undefined,
          emptyText: '—',
        }))}
      />
    </DetailDrawer>;
  }
  const editorForm = <form onSubmit={(event) => {
    event.preventDefault();
    if (row && cells.length) void edit({ operation: 'set_cells', cells: cells.map(([col, value]) => ({ row: row.key, col: Number(col), value })) });
  }}>
    {!drawer && <><Label htmlFor={rowLabel}>选择行</Label>
    <Select label="选择行" id={rowLabel} value={key} disabled={working} onValueChange={handleSelectRow}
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
        onClick={() => { if (!working) setConfirmDeleteOpen(true); }}>删除该行</Button>}
      {drawer
        ? <Button variant="outline" type="button" disabled={working} onClick={onClose}>取消</Button>
        : <DialogClose asChild><Button variant="outline" type="button" disabled={working}>取消</Button></DialogClose>}
      <Button variant="default" disabled={!cells.length || working} type="submit">{working ? '正在保存…' : '保存修改'}</Button>
    </DialogFooter>
  </form>;

  if (drawer) {
    return <>
      <DetailDrawer open onOpenChange={(open) => { if (!open && !working && !confirming) onClose(); }}
        title={table.name + ' · 编辑本行'}
        closeLabel="取消"
        size="md">
        {editorForm}
      </DetailDrawer>
      {deleteConfirmDialog}
    </>;
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !working && !confirming) onClose(); }}>
    <DialogPortal container={container}>
      <DialogContent showCloseButton={!working} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{table.name}</DialogTitle>
          <DialogDescription>选择要填报的行。锁定单元格来自模板或计算。</DialogDescription>
        </DialogHeader>
        {editorForm}
        {deleteConfirmDialog}
        {discardSwitchDialog}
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
  const [deleteTargetKey, setDeleteTargetKey] = useState<string | null>(null);
  const deletingRef = useRef(false);
  const [deleting, setDeleting] = useState(false);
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
  const useInline = useMemo(() => canUseInlineEditableTable(current), [current]);
  const rowByKey = useMemo(
    () => new Map(current.rows.map((row) => [row.key, row])),
    [current.rows],
  );
  const inlineColumns = useMemo<InlineEditableColumn[]>(
    () => (useInline ? current.columns.map((header, index) => {
      const editable = current.rows.some((row) => !row.locked[index]);
      const colOptions = current.options?.[index];
      if (colOptions && colOptions.length > 0) {
        const merged = Array.from(
          new Set([
            ...colOptions,
            ...current.rows.map((row) => row.cells[index] ?? ''),
          ].filter((value) => value.trim().length > 0)),
        );
        return {
          key: String(index),
          label: header,
          editable,
          inputType: 'select',
          options: merged.map((value) => ({ value, label: value })),
        };
      }
      const nonEmptyValues = current.rows
        .map((row) => row.cells[index] ?? '')
        .filter((value) => value.trim().length > 0);
      const numeric = isNumericColumn(current, header, index)
        && nonEmptyValues.every((value) => plainNumberPattern.test(value));
      return {
        key: String(index),
        label: header,
        editable,
        inputType: numeric ? 'number' : 'text',
      };
    }) : []),
    [useInline, current],
  );
  const inlineRows = useMemo<InlineEditableRow[]>(
    () => (useInline ? current.rows.map((row) => ({
      id: row.key,
      values: Object.fromEntries(current.columns.map((_, index) => [String(index), row.cells[index] ?? ''])),
    })) : []),
    [useInline, current],
  );
  const isInlineCellEditable = useCallback(
    (row: InlineEditableRow, column: InlineEditableColumn) => {
      const target = rowByKey.get(row.id);
      const col = Number(column.key);
      return Boolean(current.editable && target && !target.locked[col]);
    },
    [current.editable, rowByKey],
  );
  const commitInlineCell = async (rowId: string, colKey: string, nextValue: string | number) => {
    const col = Number(colKey);
    if (!Number.isInteger(col) || col < 0 || col >= current.columns.length) return false;
    try {
      await update({
        operation: 'set_cells',
        cells: [{ row: rowId, col, value: String(nextValue) }],
      });
      return true;
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
      return false;
    }
  };
  const deleteRowIndex = deleteTargetKey ? current.rows.findIndex((item) => item.key === deleteTargetKey) : -1;
  const deleteTarget = deleteRowIndex >= 0 ? current.rows[deleteRowIndex] : undefined;
  const deleteRowSummary = deleteTarget
    ? (deleteTarget.cells[0]?.trim() || deleteTarget.cells.find(Boolean)?.trim() || '空白').slice(0, 40)
    : '';
  const confirmInlineDelete = async () => {
    if (!deleteTarget || !deleteTarget.deletable || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      await update({ operation: 'delete_row', row: deleteTarget.key });
      setDeleteTargetKey(null);
    } catch (error) {
      setDeleteTargetKey(null);
      setFeedback({ message: errorMessage(error), error: true });
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };
  const hasRowActions = Boolean(details || current.rows.some((row) => row.deletable));
  const actions = (tools || current.editable) && <>
    {tools?.(current, update)}
    {current.editable && <>
      {current.free && <Button variant="outline" onClick={() => void add()} disabled={working || deleting}>添加行</Button>}
      <Button variant="outline" onClick={() => start()} disabled={!current.rows.length || working || deleting}>填写表格</Button>
    </>}
  </>;
  return <section className="plan-table-section">
    <h3>{current.name}</h3>
    {feedback?.message && (feedback.error ? <Alert variant="destructive">{feedback.message}</Alert>
      : <p className="plan-muted" role="status">{feedback.message}</p>)}
    {useInline ? <>
      {actions && <WorkbenchDataTableToolbar className="plan-table-toolbar" actions={actions} />}
      <InlineEditableTable
        aria-label={current.name}
        columns={inlineColumns}
        rows={inlineRows}
        readOnly={working || deleting}
        onCommitCell={commitInlineCell}
        isCellEditable={isInlineCellEditable}
        rowActionsLabel="操作"
        renderRowActions={hasRowActions ? (row) => {
          const target = rowByKey.get(row.id);
          if (!target) return null;
          const canDelete = Boolean(current.editable && target.deletable);
          if (!details && !canDelete) return null;
          return (
            <div className="plan-controls">
              {details && (
                <Button size="sm" variant="link" disabled={working || deleting} onClick={() => detail(target)}>
                  详情
                </Button>
              )}
              {canDelete && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={working || deleting}
                  onClick={() => { if (!working && !deletingRef.current) setDeleteTargetKey(target.key); }}
                >
                  删除
                </Button>
              )}
            </div>
          );
        } : undefined}
      />
      <ConfirmDangerDialog
        open={Boolean(deleteTarget?.deletable)}
        onOpenChange={(open) => { if (!open && !deletingRef.current) setDeleteTargetKey(null); }}
        title="确认删除该行？"
        description={deleteTarget ? `将从「${current.name}」删除第 ${deleteRowIndex + 1} 行（${deleteRowSummary}）。` : undefined}
        impactSummary={`删除后将立即提交保存并更新修订号（当前修订 ${current.revision}），该操作无法撤销。`}
        impactCount={1}
        confirmLabel="确认删除"
        cancelLabel="取消"
        loading={deleting}
        onConfirm={() => void confirmInlineDelete()}
      />
    </> : <ChapterLedger table={current} name={current.name} wrap={details} flow={details} onDetail={details ? detail : undefined}
      onEdit={details ? detail : current.editable && !working ? start : undefined}
      actions={actions} />}
    {selected && <TableEditor table={current} selected={selected.row} drawer={selected.drawer} onCommit={update}
      container={container} onClose={() => setSelected(null)} />}
  </section>;
}

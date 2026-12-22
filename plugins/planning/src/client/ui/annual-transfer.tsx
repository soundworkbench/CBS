import React, { useState } from 'react';
import {
  Input, Label, Alert, Button, FormSection,
  Dialog, DialogPortal, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose,
} from '@soundworkbench/workbench-kit';
import { strFromU8, unzipSync } from 'fflate';
import readXlsx, { type CellValue } from 'read-excel-file';
import type { GridEdit } from '../../shared/legacy/planning-cell-grid';
import type { AnnualExportInput, Table } from '../../shared/panels';
import { errorMessage, usePlanningApi } from '../api';
import { useDialogReturnFocus } from './use-dialog-return-focus';

export function AnnualDownload({ input, children }: React.PropsWithChildren<{ input: AnnualExportInput }>) {
  const api = usePlanningApi();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const download = async () => {
    setWorking(true);
    setError('');
    try {
      const { name, mime, base64 } = await api('annualExport', input);
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const address = URL.createObjectURL(new Blob([bytes], { type: mime }));
      const link = document.createElement('a');
      link.href = address;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(address), 1000);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally { setWorking(false); }
  };
  return <span className="plan-download-action">
    <Button size="sm" variant="outline" disabled={working} aria-busy={working} onClick={() => void download()}>{children}</Button>
    {error && <Alert variant="destructive">{error}</Alert>}
  </span>;
}

const cellText = (value: CellValue | Date | null | undefined) => value instanceof Date ? value.toISOString() :
  String(value ?? '').replace(/\r\n?/g, '\n');
const maxFileBytes = 1024 * 1024;
const maxExpandedBytes = 4 * maxFileBytes;

export async function uploadCells(file: File, line: string, section: string, table: Table) {
  if (!/\.xlsx$/i.test(file.name) || file.size > maxFileBytes) throw new Error('请上传 1 MB 以内的 Excel (.xlsx) 文件。');
  const bytes = await file.arrayBuffer();
  let total = 0;
  let rows;
  try {
    const sheets = unzipSync(new Uint8Array(bytes), { filter: ({ name, originalSize, size }) => {
      total += Math.max(originalSize, size);
      if (total > maxExpandedBytes) throw new Error('文件过大');
      return /^xl\/worksheets\/[^/]+\.xml$/i.test(name);
    } });
    if (Object.keys(sheets).length !== 1) throw new Error('仅允许一个工作表');
    const sheet = new DOMParser().parseFromString(strFromU8(Object.values(sheets)[0]), 'application/xml');
    if (sheet.querySelector('parsererror') || sheet.getElementsByTagNameNS('*', 'f').length) throw new Error('工作表含公式');
    for (const cell of Array.from(sheet.getElementsByTagNameNS('*', 'c'))) {
      const [, letters, row] = /^([A-Z]{1,3})(\d{1,7})$/.exec(cell.getAttribute('r') ?? '') ?? [];
      const column = letters && [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
      if (!column || column > Math.max(5, table.columns.length + 1) || Number(row) > table.rows.length + 2) {
        throw new Error('工作表超出模板范围');
      }
    }
    rows = await readXlsx(bytes, { trim: false, parseNumber: (value) => value });
  } catch {
    throw new Error('无法读取工作表。请使用本表的导入模板，并将公式替换为值。');
  }
  const [metadata, labels, ...values] = rows.map((row) => row.map(cellText));
  const expected = ['规划工作台', line, section, String(table.index), String(table.revision)];
  if (expected.some((value, index) => metadata?.[index] !== value)) {
    throw new Error('文件与当前单元、章节或表格版本不匹配，请重新下载导入模板。');
  }
  if (labels?.[0] !== '行标识' || table.columns.some((column, index) => (labels[index + 1] ?? '') !== column) ||
    labels.slice(table.columns.length + 1).some(Boolean) || values.length !== table.rows.length) {
    throw new Error('请保留导入模板的列标题和数据行。');
  }
  const byKey = new Map(table.rows.map((row) => [row.key, row]));
  const cells: Extract<GridEdit, { operation: 'set_cells' }>['cells'] = [];
  for (const [key, ...fields] of values) {
    const row = byKey.get(key);
    if (!row || fields.slice(table.columns.length).some(Boolean)) throw new Error('行标识或列数与本表不符。');
    byKey.delete(key);
    table.columns.forEach((_, col) => {
      const value = fields[col] ?? '';
      if (value === cellText(row.cells[col])) return;
      if (row.locked[col]) throw new Error('请保留模板的锁定单元格。');
      if (value.length > 4000) throw new Error('单个单元格最多 4,000 字符。');
      cells.push({ row: key, col, value });
    });
  }
  if (cells.length > 50) throw new Error('一次最多上传 50 个变更单元格。');
  return cells;
}

export function AnnualUpload({ table, line, section, container, save, close }: {
  table: Table; line: string; section: string; container: HTMLElement;
  save: (edit: GridEdit, via: 'upload') => Promise<void>; close(): void;
}) {
  const onCloseAutoFocus = useDialogReturnFocus();
  const [file, select] = useState<File>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    if (!file) return;
    setWorking(true);
    setError('');
    try {
      const cells = await uploadCells(file, line, section, table);
      if (!cells.length) return setError('文件中没有变更。');
      await save({ operation: 'set_cells', cells }, 'upload');
      close();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally { setWorking(false); }
  };
  return <Dialog open onOpenChange={(open) => { if (!open && !working) close(); }}>
    <DialogPortal container={container}>
      <DialogContent showCloseButton={!working} aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{'上传 · ' + table.name}</DialogTitle>
        </DialogHeader>
        <p>下载导入模板，修改可编辑的单元格，保留行标识和表头。每次最多更新 50 个单元格。</p>
        <AnnualDownload input={{ mode: 'template', line, section, table: table.index }}>下载 Excel 导入模板</AnnualDownload>
        <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <FormSection title="导入文件">
            <Label>Excel 文件
              <Input type="file" accept=".xlsx" disabled={working} onChange={(event) => select(event.target.files?.[0])} />
            </Label>
          </FormSection>
          {error && <Alert variant="destructive">{error}</Alert>}
          <DialogFooter className="plan-controls">
            <DialogClose asChild><Button variant="outline" disabled={working}>取消</Button></DialogClose>
            <Button size="sm" variant="default" type="submit" disabled={!file || working}>{working ? '正在上传…' : '上传并保存'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </DialogPortal>
  </Dialog>;
}

// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@soundworkbench/workbench-kit';
import { ChapterLedger } from '../src/client/ui/grid';
import type { GridRow } from '../src/shared/legacy/planning-cell-grid';
import type { Table } from '../src/shared/panels';

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;

afterEach(cleanup);

function makeRow(key: string, columnCount: number, status = '已完成'): GridRow {
  const cells = Array.from({ length: columnCount }, (_, index) => {
    if (index === 0) return `项目-${key}`;
    if (index === 1) return status;
    return `值-${key}-${index}`;
  });
  return {
    key,
    cells,
    locked: cells.map((_, index) => index === 0),
    total: false,
    calculated: false,
    deletable: false,
    added: false,
    stored: cells.map(() => false),
    marks: cells.map(() => null),
  };
}

function makeTable(rowCount: number, columnCount: number): Table {
  const columns = Array.from({ length: columnCount }, (_, index) => {
    if (index === 0) return '科目';
    if (index === 1) return '状态';
    return `指标${index}`;
  });
  const rows = Array.from({ length: rowCount }, (_, index) =>
    makeRow(`r${index + 1}`, columnCount, index % 2 === 0 ? '已完成' : '待确认'),
  );
  return {
    index: 0,
    name: '测试章节表',
    columns,
    rows,
    revision: 1,
    editable: true,
    free: false,
    options: {},
  };
}

describe('ChapterLedger toolbar gating', () => {
  it('omits search, facet, column menu and empty toolbar chrome for small tables (<=10 rows, <=5 cols) without actions', () => {
    const { container } = render(<ChapterLedger table={makeTable(5, 4)} name="小表无操作" />);
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^状态/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '显示列' })).toBeNull();
    expect(container.querySelector('.plan-table-toolbar')).toBeNull();
  });

  it('keeps business actions while omitting search, facet and column menu for small tables (<=10 rows, <=5 cols)', () => {
    const onAction = vi.fn();
    render(
      <ChapterLedger
        table={makeTable(10, 5)}
        name="小表带操作"
        actions={<Button type="button" onClick={onAction}>填写表格</Button>}
      />,
    );
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^状态/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '显示列' })).toBeNull();
    const actionBtn = screen.getByRole('button', { name: '填写表格' });
    fireEvent.click(actionBtn);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('shows search and facet filter when rows > 10 while hiding column menu when columns <= 5', () => {
    render(
      <ChapterLedger
        table={makeTable(11, 5)}
        name="长表窄列"
        actions={<Button type="button">填写表格</Button>}
      />,
    );
    expect(screen.getByRole('searchbox', { name: '筛选长表窄列' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^状态/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '显示列' })).toBeNull();
    expect(screen.getByRole('button', { name: '填写表格' })).toBeTruthy();
  });

  it('shows column menu when columns > 5 while omitting search and facet when rows <= 10', () => {
    render(
      <ChapterLedger
        table={makeTable(6, 6)}
        name="短表宽列"
        actions={<Button type="button">填写表格</Button>}
      />,
    );
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^状态/ })).toBeNull();
    expect(screen.getByRole('button', { name: '显示列' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '填写表格' })).toBeTruthy();
  });

  it('retains search, facet filter, column menu and actions for large tables (>10 rows and >5 cols)', () => {
    render(
      <ChapterLedger
        table={makeTable(12, 6)}
        name="大表全能力"
        actions={<Button type="button">填写表格</Button>}
      />,
    );
    expect(screen.getByRole('searchbox', { name: '筛选大表全能力' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^状态/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: '显示列' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '填写表格' })).toBeTruthy();
  });
});

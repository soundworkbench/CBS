import React, { useEffect, useMemo, useRef } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import {
  groupItems,
  groupItemsByOwner,
  ListGroupHeaderRow,
  useCollapsedGroups,
  type WeeklyGroupBy,
} from '../ui/listGrouping';
import type { ProjectRow } from './projectModel';

export type WeeklyRowHeight = 'auto' | 'compact' | 'comfortable';

export const WEEKLY_ROW_HEIGHT_KEY = 'rd.weekly.rowHeight.v1';
export const WEEKLY_COL_WIDTHS_KEY = 'rd.weekly.colWidths.v1';

export const WEEKLY_ROW_HEIGHT_OPTIONS: ReadonlyArray<{ value: WeeklyRowHeight; label: string }> = [
  { value: 'auto', label: '自适应' },
  { value: 'compact', label: '紧凑' },
  { value: 'comfortable', label: '舒适' },
];

export const WEEKLY_MIN_COL_WIDTHS: Record<string, number> = {
  project: 124,
  owner: 74,
  stage: 74,
  required: 84,
  completed: 126,
  nextPlan: 126,
  risks: 126,
  actions: 148,
};

const DEFAULT_COL_WIDTHS: Record<string, number> = {
  project: 184,
  owner: 92,
  stage: 82,
  required: 94,
  completed: 240,
  nextPlan: 224,
  risks: 224,
  actions: 164,
};

export function minWidthForColumn(key: string): number {
  return WEEKLY_MIN_COL_WIDTHS[key] ?? 88;
}

export function readWeeklyRowHeight(): WeeklyRowHeight {
  try {
    const raw = localStorage.getItem(WEEKLY_ROW_HEIGHT_KEY);
    if (raw === 'auto' || raw === 'compact' || raw === 'comfortable') return raw;
  } catch { /* Browser storage can be unavailable. */ }
  return 'auto';
}

export function writeWeeklyRowHeight(value: WeeklyRowHeight): void {
  try {
    localStorage.setItem(WEEKLY_ROW_HEIGHT_KEY, value);
  } catch { /* Selection still applies in memory. */ }
}

export function readWeeklyColWidths(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(WEEKLY_COL_WIDTHS_KEY) ?? '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const out: Record<string, number> = {};
      for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          out[key] = Math.max(minWidthForColumn(key), Math.round(val));
        }
      }
      return out;
    }
  } catch { /* Browser storage can be unavailable. */ }
  return {};
}

export function writeWeeklyColWidths(widths: Record<string, number>): void {
  try {
    if (Object.keys(widths).length === 0) {
      localStorage.removeItem(WEEKLY_COL_WIDTHS_KEY);
    } else {
      localStorage.setItem(WEEKLY_COL_WIDTHS_KEY, JSON.stringify(widths));
    }
  } catch { /* Widths still apply in memory. */ }
}

function cellStyleForRowHeight(rowHeight: WeeklyRowHeight, width?: number, minWidth?: number): React.CSSProperties {
  const base: React.CSSProperties = {
    verticalAlign: rowHeight === 'compact' ? 'middle' : 'top',
    padding: rowHeight === 'compact' ? '4px 8px' : rowHeight === 'comfortable' ? '14px 10px' : '10px 10px',
    lineHeight: rowHeight === 'compact' ? 1.35 : rowHeight === 'comfortable' ? 1.65 : 1.5,
  };
  if (width) {
    base.width = width;
    base.minWidth = minWidth;
  }
  return base;
}

export interface WeeklyBoardTableProps {
  rows: ProjectRow[];
  columns: WorkbenchColumn<ProjectRow>[];
  empty: string;
  groupBy: WeeklyGroupBy;
  rowHeight: WeeklyRowHeight;
  colWidths: Record<string, number>;
  onColWidthsChange: (next: Record<string, number>) => void;
}

export function WeeklyBoardTable({
  rows,
  columns,
  empty,
  groupBy,
  rowHeight,
  colWidths,
  onColWidthsChange,
}: WeeklyBoardTableProps) {
  const { collapsedGroups, toggleGroup } = useCollapsedGroups(groupBy);
  const widthsRef = useRef(colWidths);
  widthsRef.current = colWidths;
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const groupedRows = useMemo(() => {
    if (groupBy === 'none') return null;
    if (groupBy === 'productLine') {
      return groupItems(rows, (row) => row.project.ln, '未分类产品线');
    }
    return groupItemsByOwner(rows, (row) => ({ name: row.owner }), '待分配');
  }, [groupBy, rows]);

  const startResize = (colKey: string, event: React.PointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    cleanupRef.current?.();
    const minWidth = minWidthForColumn(colKey);
    const measured = event.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
    const startWidth = widthsRef.current[colKey] ?? (measured > 0 ? measured : (DEFAULT_COL_WIDTHS[colKey] ?? minWidth));
    const startX = event.clientX;
    let latest = widthsRef.current;

    const onMove = (moveEvent: PointerEvent) => {
      if (!Number.isFinite(moveEvent.clientX) || !Number.isFinite(startX)) return;
      const nextWidth = Math.max(minWidth, Math.round(startWidth + (moveEvent.clientX - startX)));
      latest = { ...widthsRef.current, [colKey]: nextWidth };
      widthsRef.current = latest;
      onColWidthsChange(latest);
    };

    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      cleanupRef.current = null;
      writeWeeklyColWidths(latest);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    cleanupRef.current = finish;
  };

  const hasCustomWidths = Object.keys(colWidths).length > 0;

  const renderProjectRow = (row: ProjectRow) => (
    <TableRow key={row.project.id} data-weekly-row={row.project.id}>
      {columns.map((col) => {
        const minWidth = minWidthForColumn(col.key);
        const width = colWidths[col.key];
        return (
          <TableCell key={col.key} style={cellStyleForRowHeight(rowHeight, width, minWidth)}>
            {col.cell(row)}
          </TableCell>
        );
      })}
    </TableRow>
  );

  return (
    <div
      style={{ overflowX: 'auto' }}
      data-weekly-table="true"
      data-weekly-row-height={rowHeight}
      data-weekly-group-by={groupBy}
    >
      <Table
        className="rd-ledger-table"
        aria-label="周会看板"
        style={hasCustomWidths ? { tableLayout: 'fixed', width: 'max-content', minWidth: '100%' } : undefined}
      >
        {hasCustomWidths && (
          <colgroup>
            {columns.map((col) => (
              <col
                key={col.key}
                style={{ width: colWidths[col.key] ?? DEFAULT_COL_WIDTHS[col.key] ?? minWidthForColumn(col.key) }}
              />
            ))}
          </colgroup>
        )}
        <TableHeader>
          <TableRow>
            {columns.map((col) => {
              const minWidth = minWidthForColumn(col.key);
              const width = colWidths[col.key];
              const headerText = typeof col.header === 'string' ? col.header : col.key;
              return (
                <TableHead
                  key={col.key}
                  data-weekly-col={col.key}
                  style={{
                    position: 'relative',
                    paddingInline: 10,
                    minWidth,
                    ...(width ? { width } : {}),
                  }}
                >
                  <span>{col.header}</span>
                  <span
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`调整${headerText}列宽`}
                    data-col-resize-handle={col.key}
                    onPointerDown={(e) => startResize(col.key, e)}
                    style={{
                      position: 'absolute',
                      top: 0,
                      right: 0,
                      bottom: 0,
                      width: 8,
                      cursor: 'col-resize',
                      userSelect: 'none',
                      touchAction: 'none',
                    }}
                  />
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="rd-empty-cell">
                {empty}
              </TableCell>
            </TableRow>
          ) : groupedRows ? (
            groupedRows.map((group) => {
              const isCollapsed = collapsedGroups.has(group.key);
              return (
                <React.Fragment key={group.key}>
                  <ListGroupHeaderRow
                    colSpan={columns.length}
                    groupKey={group.key}
                    label={group.label}
                    count={group.items.length}
                    collapsed={isCollapsed}
                    onToggle={toggleGroup}
                  />
                  {!isCollapsed && group.items.map(renderProjectRow)}
                </React.Fragment>
              );
            })
          ) : (
            rows.map(renderProjectRow)
          )}
        </TableBody>
      </Table>
    </div>
  );
}

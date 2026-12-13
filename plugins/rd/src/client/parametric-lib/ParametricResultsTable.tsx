import React from 'react';
import type {
  ParamTemplateRecord,
  ParametricSearchHit,
} from '../../shared/parametric-lib/index';
import {
  BORDER_SUBTLE,
  CARD_STYLE,
  ReuseGradePill,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_SECONDARY,
} from './parametricLibStyles';

export interface ParametricResultsTableProps {
  rows: ParametricSearchHit[];
  total: number;
  searching: boolean;
  visibleColumns: ParamTemplateRecord[];
  onSelectPart?: (hit: ParametricSearchHit) => void;
}

export const ParametricResultsTable: React.FC<ParametricResultsTableProps> = ({
  rows,
  total,
  searching,
  visibleColumns,
  onSelectPart,
}) => (
  <section style={{ ...CARD_STYLE, padding: 0, overflow: 'hidden' }}>
    <div
      style={{
        padding: '10px 14px',
        borderBottom: BORDER_SUBTLE,
        backgroundColor: SURFACE_MUTED,
        fontSize: 12,
        color: TEXT_SECONDARY,
        display: 'flex',
        justifyContent: 'space-between',
      }}
    >
      <span>匹配物料列表</span>
      <span data-testid="parametric-search-total">共 {total} 条</span>
    </div>

    <div style={{ overflowX: 'auto' }}>
      <table
        data-testid="parametric-results-table"
        style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}
      >
        <thead>
          <tr style={{ backgroundColor: SURFACE_BASE, borderBottom: BORDER_SUBTLE, textAlign: 'left' }}>
            <th style={{ padding: '8px 10px', fontWeight: 600 }}>SAP 料号</th>
            <th style={{ padding: '8px 10px', fontWeight: 600 }}>物料名称</th>
            <th style={{ padding: '8px 10px', fontWeight: 600 }}>优选等级</th>
            {visibleColumns.map((col) => (
              <th key={col.param_key} style={{ padding: '8px 10px', fontWeight: 600 }}>
                {col.param_label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={3 + visibleColumns.length}
                style={{ padding: 20, textAlign: 'center', color: TEXT_MUTED }}
              >
                {searching ? '正在按 SI 参数检索…' : '当前筛选条件下暂无匹配物料'}
              </td>
            </tr>
          ) : (
            rows.map((hit) => (
              <tr
                key={hit.sap_code}
                data-testid={`search-hit-${hit.sap_code}`}
                onClick={() => onSelectPart?.(hit)}
                style={{
                  borderBottom: BORDER_SUBTLE,
                  cursor: onSelectPart ? 'pointer' : 'default',
                }}
              >
                <td style={{ padding: '8px 10px', fontFamily: 'monospace', fontWeight: 500 }}>
                  {hit.sap_code}
                </td>
                <td style={{ padding: '8px 10px' }}>{hit.name}</td>
                <td style={{ padding: '8px 10px' }}>
                  <ReuseGradePill grade={hit.reuse_grade} />
                </td>
                {visibleColumns.map((col) => (
                  <td key={col.param_key} style={{ padding: '8px 10px', color: TEXT_SECONDARY }}>
                    {hit.params[col.param_key]?.raw_display_value ?? '—'}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  </section>
);

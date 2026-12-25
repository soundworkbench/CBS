import {
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type {
  ParamTemplateRecord,
  ParametricSearchHit,
} from '../../shared/parametric-lib/index';
import {
  ReuseGradePill,
  TEXT_SECONDARY,
} from './parametricLibStyles';

export interface ParametricResultsTableProps {
  rows: ParametricSearchHit[];
  total: number;
  searching: boolean;
  visibleColumns: ParamTemplateRecord[];
  onSelectPart?: (hit: ParametricSearchHit) => void;
}

const LIST_ONLY_MODES = ['list'] as const;
const getParamHitId = (hit: ParametricSearchHit) => hit.sap_code;

export const ParametricResultsTable: React.FC<ParametricResultsTableProps> = ({
  rows,
  total,
  searching,
  visibleColumns,
  onSelectPart,
}) => {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const onSelectRef = useRef(onSelectPart);
  onSelectRef.current = onSelectPart;

  const handleActiveIdChange = useCallback((id: string | null) => {
    if (!id || !onSelectRef.current) return;
    const hit = rowsRef.current.find((r) => r.sap_code === id);
    if (hit) onSelectRef.current(hit);
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<ParametricSearchHit>[]>(() => {
    const cols: CollectionColumnOption<ParametricSearchHit>[] = [
      {
        key: 'sap_code',
        label: 'SAP 料号',
        primary: true,
        pinned: 'left',
        width: 164,
        minWidth: 136,
        filter: true,
        render: (hit) => (
          <span
            data-testid={`search-hit-${hit.sap_code}`}
            style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 500 }}
          >
            {hit.sap_code}
          </span>
        ),
      },
      {
        key: 'name',
        label: '物料名称',
        minWidth: 200,
        filter: true,
        render: (hit) => <span>{hit.name}</span>,
      },
      {
        key: 'reuse_grade',
        label: '优选等级',
        width: 128,
        minWidth: 108,
        filter: true,
        filterValueGetter: (hit) => hit.reuse_grade ?? '',
        render: (hit) => <ReuseGradePill grade={hit.reuse_grade} />,
      },
    ];

    for (const col of visibleColumns) {
      cols.push({
        key: `param_${col.param_key}`,
        label: col.param_label,
        minWidth: 112,
        filter: true,
        filterValueGetter: (hit) => hit.params[col.param_key]?.raw_display_value ?? '',
        render: (hit) => (
          <span style={{ color: TEXT_SECONDARY }}>
            {hit.params[col.param_key]?.raw_display_value ?? '—'}
          </span>
        ),
      });
    }

    return cols;
  }, [visibleColumns]);

  return (
    <section data-testid="parametric-results-table" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div
        style={{
          fontSize: 12,
          color: TEXT_SECONDARY,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '2px 2px',
        }}
      >
        <span>匹配物料列表</span>
        <span data-testid="parametric-search-total">共 {total} 条</span>
      </div>

      <CollectionView<ParametricSearchHit>
        label="参数检索结果"
        manual
        items={rows}
        getItemId={getParamHitId}
        totalCount={total}
        columns={columns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        exportable
        searchable={false}
        loading={searching}
        loadingMessage="正在按 SI 参数检索…"
        emptyTitle="当前筛选条件下暂无匹配物料"
        onActiveIdChange={onSelectPart ? handleActiveIdChange : undefined}
      />
    </section>
  );
};

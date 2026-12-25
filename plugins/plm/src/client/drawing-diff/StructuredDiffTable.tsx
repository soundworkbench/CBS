import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/table';
import { RdSelect } from '../ui/RdSelect';
import React, { useMemo, useState } from 'react';
import {
  ECAD_CHANGE_TYPE_LABELS,
  type DrawingDiffSummaryPayload,
  type EcadDiffChangeType,
} from '../../shared/drawing-diff/index';
import {
  BORDER_SUBTLE,
  ECAD_CHANGE_COLORS,
  INPUT_STYLE,
  SURFACE_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './styles';

type EcadDiffItem = NonNullable<DrawingDiffSummaryPayload['ecad']>['items'][number];
type DxfLayerDiffItem = NonNullable<DrawingDiffSummaryPayload['dxf']>['layer_diffs'][number];

const ECAD_DIFF_COLUMNS: readonly WorkbenchColumn<EcadDiffItem>[] = [
  {
    key: 'refdes',
    header: '位号',
    cell: (item) => <span style={{ fontWeight: 600, color: TEXT_PRIMARY }}>{item.refdes}</span>,
  },
  {
    key: 'change_type',
    header: '变更类型',
    cell: (item) => {
      const c = ECAD_CHANGE_COLORS[item.change_type];
      return (
        <span
          style={{
            display: 'inline-block',
            padding: '2px 7px',
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 500,
            backgroundColor: c.bg,
            color: c.color,
            border: `1px solid ${c.border}`,
          }}
        >
          {ECAD_CHANGE_TYPE_LABELS[item.change_type]}
        </span>
      );
    },
  },
  {
    key: 'base',
    header: '基准版 (红)',
    cell: (item) => (
      <span style={{ color: TEXT_SECONDARY }}>
        {item.base_value ?? '—'} / {item.base_footprint ?? '—'}
      </span>
    ),
  },
  {
    key: 'compare',
    header: '新版 (蓝)',
    cell: (item) => (
      <span style={{ color: TEXT_PRIMARY }}>
        {item.compare_value ?? '—'} / {item.compare_footprint ?? '—'}
      </span>
    ),
  },
  {
    key: 'summary',
    header: '差异摘要',
    cell: (item) => <span style={{ color: TEXT_SECONDARY }}>{item.summary}</span>,
  },
];

const DXF_DIFF_COLUMNS: readonly WorkbenchColumn<DxfLayerDiffItem>[] = [
  {
    key: 'layer',
    header: 'DXF 图层',
    cell: (ld) => <span style={{ fontWeight: 600, color: TEXT_PRIMARY }}>{ld.layer}</span>,
  },
  {
    key: 'base_count',
    header: '基准实体数',
    align: 'right',
    cell: (ld) => <span style={{ color: TEXT_SECONDARY }}>{ld.base_count}</span>,
  },
  {
    key: 'compare_count',
    header: '新版实体数',
    align: 'right',
    cell: (ld) => <span style={{ color: TEXT_PRIMARY }}>{ld.compare_count}</span>,
  },
  {
    key: 'delta',
    header: '净增减',
    align: 'right',
    cell: (ld) => (
      <span style={{ fontWeight: 600 }}>{ld.delta > 0 ? `+${ld.delta}` : ld.delta}</span>
    ),
  },
  {
    key: 'change_type',
    header: '状态',
    cell: (ld) => <span style={{ color: TEXT_SECONDARY }}>{ld.change_type}</span>,
  },
];

export interface StructuredDiffTableProps {
  diffSummary: DrawingDiffSummaryPayload;
}

export const StructuredDiffTable: React.FC<StructuredDiffTableProps> = ({ diffSummary }) => {
  const [ecadFilter, setEcadFilter] = useState<EcadDiffChangeType | 'ALL'>('ALL');
  const [ecadSearch, setEcadSearch] = useState<string>('');

  const filteredEcadItems = useMemo(() => {
    const items = diffSummary.ecad?.items ?? [];
    const q = ecadSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (ecadFilter !== 'ALL' && item.change_type !== ecadFilter) return false;
      if (!q) return true;
      return (
        item.refdes.toLowerCase().includes(q) ||
        (item.base_value ?? '').toLowerCase().includes(q) ||
        (item.compare_value ?? '').toLowerCase().includes(q) ||
        (item.base_footprint ?? '').toLowerCase().includes(q) ||
        (item.compare_footprint ?? '').toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q)
      );
    });
  }, [diffSummary, ecadFilter, ecadSearch]);

  return (
    <div
      data-testid="structured-diff-panel"
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      {diffSummary.ecad && (
        <>
          <div
            data-testid="ecad-analysis-scope"
            style={{
              padding: '6px 10px',
              borderRadius: 6,
              border: BORDER_SUBTLE,
              backgroundColor: SURFACE_MUTED,
              fontSize: 12,
              color: TEXT_SECONDARY,
            }}
          >
            {diffSummary.ecad.analysis_scope === 'bom_netlist_and_placement'
              ? `分析范围：BOM/网表 + PCB 器件布局坐标（坐标变更 ${diffSummary.ecad.placement_changed_count} 处）`
              : '分析范围：仅含 BOM/网表摘要（输入未包含器件坐标/板面列，未执行布局坐标比对）'}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <RdSelect
              aria-label="按变更类型筛选"
              data-testid="ecad-change-filter"
              style={{ ...INPUT_STYLE, width: 170 }}
              value={ecadFilter}
              onValueChange={(nextValue) => setEcadFilter(nextValue as EcadDiffChangeType | 'ALL')}
              options={[
                { value: 'ALL', label: `全部变更类型 (${diffSummary.ecad.items.length})` },
                ...(Object.keys(ECAD_CHANGE_TYPE_LABELS) as EcadDiffChangeType[]).map((k) => ({
                  value: k,
                  label: ECAD_CHANGE_TYPE_LABELS[k],
                })),
              ]}
            />
            <input
              type="text"
              placeholder="搜索位号 / 规格值 / 封装 / 网络…"
              value={ecadSearch}
              onChange={(e) => setEcadSearch(e.target.value)}
              style={{ ...INPUT_STYLE, width: 240 }}
            />
          </div>

          <div
            data-testid="ecad-diff-table"
            style={{ overflowX: 'auto', border: BORDER_SUBTLE, borderRadius: 8 }}
          >
            <WorkbenchDataTable<EcadDiffItem>
              label="ECAD 结构化差异列表"
              rows={filteredEcadItems}
              rowKey={(item) => item.refdes}
              columns={ECAD_DIFF_COLUMNS}
              pagination={null}
              empty="当前筛选条件下无 ECAD 器件/网表差异"
            />
          </div>
        </>
      )}

      {diffSummary.dxf && (
        <div
          data-testid="dxf-diff-table"
          style={{ overflowX: 'auto', border: BORDER_SUBTLE, borderRadius: 8 }}
        >
          <WorkbenchDataTable<DxfLayerDiffItem>
            label="DXF 图层差异列表"
            rows={diffSummary.dxf.layer_diffs}
            rowKey={(ld) => ld.layer}
            columns={DXF_DIFF_COLUMNS}
            pagination={null}
            empty="当前无 DXF 图层差异"
          />
        </div>
      )}
    </div>
  );
};

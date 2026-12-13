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
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './styles';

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
              fontSize: 11,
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

          <div style={{ overflowX: 'auto', border: BORDER_SUBTLE, borderRadius: 8 }}>
            <table
              data-testid="ecad-diff-table"
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}
            >
              <thead>
                <tr style={{ backgroundColor: SURFACE_MUTED, color: TEXT_SECONDARY }}>
                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>位号</th>
                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>变更类型</th>
                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>基准版 (红)</th>
                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>新版 (蓝)</th>
                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>差异摘要</th>
                </tr>
              </thead>
              <tbody>
                {filteredEcadItems.map((item) => {
                  const c = ECAD_CHANGE_COLORS[item.change_type];
                  return (
                    <tr key={item.refdes} style={{ borderBottom: BORDER_SUBTLE }}>
                      <td style={{ padding: '7px 10px', fontWeight: 600, color: TEXT_PRIMARY }}>
                        {item.refdes}
                      </td>
                      <td style={{ padding: '7px 10px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 7px',
                            borderRadius: 6,
                            fontSize: 11,
                            fontWeight: 500,
                            backgroundColor: c.bg,
                            color: c.color,
                            border: `1px solid ${c.border}`,
                          }}
                        >
                          {ECAD_CHANGE_TYPE_LABELS[item.change_type]}
                        </span>
                      </td>
                      <td style={{ padding: '7px 10px', color: TEXT_SECONDARY }}>
                        {item.base_value ?? '—'} / {item.base_footprint ?? '—'}
                      </td>
                      <td style={{ padding: '7px 10px', color: TEXT_PRIMARY }}>
                        {item.compare_value ?? '—'} / {item.compare_footprint ?? '—'}
                      </td>
                      <td style={{ padding: '7px 10px', color: TEXT_SECONDARY }}>{item.summary}</td>
                    </tr>
                  );
                })}
                {filteredEcadItems.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ padding: 16, textAlign: 'center', color: TEXT_MUTED }}>
                      当前筛选条件下无 ECAD 器件/网表差异
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {diffSummary.dxf && (
        <div style={{ overflowX: 'auto', border: BORDER_SUBTLE, borderRadius: 8 }}>
          <table
            data-testid="dxf-diff-table"
            style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}
          >
            <thead>
              <tr style={{ backgroundColor: SURFACE_MUTED, color: TEXT_SECONDARY }}>
                <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>DXF 图层</th>
                <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>基准实体数</th>
                <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>新版实体数</th>
                <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>净增减</th>
                <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: BORDER_SUBTLE }}>状态</th>
              </tr>
            </thead>
            <tbody>
              {diffSummary.dxf.layer_diffs.map((ld) => (
                <tr key={ld.layer} style={{ borderBottom: BORDER_SUBTLE }}>
                  <td style={{ padding: '7px 10px', fontWeight: 600, color: TEXT_PRIMARY }}>
                    {ld.layer}
                  </td>
                  <td style={{ padding: '7px 10px', textAlign: 'right', color: TEXT_SECONDARY }}>
                    {ld.base_count}
                  </td>
                  <td style={{ padding: '7px 10px', textAlign: 'right', color: TEXT_PRIMARY }}>
                    {ld.compare_count}
                  </td>
                  <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600 }}>
                    {ld.delta > 0 ? `+${ld.delta}` : ld.delta}
                  </td>
                  <td style={{ padding: '7px 10px', color: TEXT_SECONDARY }}>{ld.change_type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

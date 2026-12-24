import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/table';
import React, { useMemo, useState } from 'react';
import { MAX_COMPARED_PARTS, operatingTemperature, partKey, PROVIDER_LABELS, type PublicTierPrice, type SelectablePart } from '../../shared/part-selector';
import { PartSelectorDialog } from './PartSelectorDialog';
import { partSelectorColors as c, partStyles as s } from './partSelectorStyles';

export function formatTierPrices(prices: PublicTierPrice[], full = false): string {
  if (!prices.length) return '—';
  if (full) return prices.map(({ provider, currency, unitPrice, quantity }) =>
    `${PROVIDER_LABELS[provider]} · ${quantity}+ · ${currency} ${unitPrice}`).join('\n');
  const groups = new Map(prices.map((tier) => [`${tier.provider}/${tier.currency}`, tier]));
  return [...groups.values()].map(({ provider, currency }) => {
    const amounts = prices.filter((tier) => tier.provider === provider && tier.currency === currency).map((tier) => tier.unitPrice);
    const min = Math.min(...amounts);
    const max = Math.max(...amounts);
    return `${PROVIDER_LABELS[provider]} · ${currency} ${min === max ? min : `${min}–${max}`}`;
  }).join(' / ');
}

export { operatingTemperature };

export function PartCompareModal({ parts, onClose }: { parts: SelectablePart[]; onClose: () => void }) {
  const [differencesOnly, setDifferencesOnly] = useState(false);
  const selected = useMemo(() => parts.slice(0, MAX_COMPARED_PARTS), [parts]);
  const parameters = new Map(selected.flatMap((part) => part.parameters.map(({ key, label }) => [key, label])));
  const rows: Array<[string, string, string[]]> = [
    ['source', '来源', selected.map((part) => part.source === 'company' ? `公司库 · ${part.sapCode}` : PROVIDER_LABELS[part.provider])],
    ['manufacturer', '原厂品牌', selected.map((part) => part.manufacturer)],
    ['package', '封装', selected.map((part) => part.packageCode)],
    ['temperature', '工作温区', selected.map(operatingTemperature)],
    ['lifecycle', '生命周期', selected.map((part) => part.lifecycle)],
    ['price', '公开目录阶梯价', selected.map((part) => formatTierPrices(part.publicTierPrices, true))],
    ...[...parameters].map(([key, label]): [string, string, string[]] => [
      `param:${key}`, label, selected.map((part) => part.parameters.find((param) => param.key === key)?.value ?? ''),
    ]),
  ];
  const visible = rows
    .filter(([, , values]) => !differencesOnly || new Set(values).size > 1)
    .map(([key, label, values]) => ({ key, label, values, differs: new Set(values).size > 1 }));
  type CompareRow = (typeof visible)[number];
  const columns = useMemo<WorkbenchColumn<CompareRow>[]>(() => [
    {
      key: 'parameter',
      header: '参数',
      cell: (row) => (
        <span
          role="rowheader"
          className="rd-col-nowrap"
          style={{ fontWeight: 500 }}
          ref={(el) => {
            const tr = el?.closest('tr');
            if (tr) tr.dataset.different = String(row.differs);
          }}
        >
          {row.label}
        </span>
      ),
    },
    ...selected.map((part, index): WorkbenchColumn<CompareRow> => ({
      key: partKey(part),
      header: part.mpn || (part.source === 'company' ? part.sapCode : part.externalPartNo),
      cell: (row) => (
        <div
          style={{
            whiteSpace: 'pre-line',
            background: row.differs ? c.soft : undefined,
            borderRadius: row.differs ? 4 : undefined,
            padding: row.differs ? '2px 6px' : undefined,
          }}
        >
          {row.values[index] || '—'}
        </div>
      ),
    })),
  ], [selected]);
  return (
    <PartSelectorDialog title="器件对比" wide onClose={onClose}>
      <label style={s.row}>
        <Checkbox style={s.checkbox} checked={differencesOnly}
          onCheckedChange={(next) => setDifferencesOnly(next === true)} />仅看差异项
      </label>
      <div style={{ ...s.tableWrap, marginTop: 10 }}>
        <WorkbenchDataTable<CompareRow>
          label="器件对比表"
          rows={visible}
          columns={columns}
          rowKey={(row) => row.key}
          pagination={null}
          empty="所选器件无可显示的差异"
        />
      </div>
    </PartSelectorDialog>
  );
}

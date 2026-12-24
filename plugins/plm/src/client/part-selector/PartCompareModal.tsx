import { ComparisonMatrix, type ComparisonMatrixColumn, type ComparisonMatrixRow } from '@soundworkbench/workbench-kit';
import React, { useMemo } from 'react';
import { MAX_COMPARED_PARTS, operatingTemperature, partKey, PROVIDER_LABELS, type PublicTierPrice, type SelectablePart } from '../../shared/part-selector';
import { PartSelectorDialog } from './PartSelectorDialog';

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
  const selected = useMemo(() => parts.slice(0, MAX_COMPARED_PARTS), [parts]);
  const columns = useMemo<ComparisonMatrixColumn[]>(() => selected.map((part) => ({
    id: partKey(part),
    label: part.mpn || (part.source === 'company' ? part.sapCode : part.externalPartNo),
  })), [selected]);
  const rows = useMemo<ComparisonMatrixRow[]>(() => {
    const parameters = new Map(selected.flatMap((part) => part.parameters.map(({ key, label }) => [key, label])));
    const entries: Array<[string, string, (part: SelectablePart) => string]> = [
      ['source', '来源', (part) => part.source === 'company' ? `公司库 · ${part.sapCode}` : PROVIDER_LABELS[part.provider]],
      ['manufacturer', '原厂品牌', (part) => part.manufacturer],
      ['package', '封装', (part) => part.packageCode],
      ['temperature', '工作温区', operatingTemperature],
      ['lifecycle', '生命周期', (part) => part.lifecycle],
      ['price', '公开目录阶梯价', (part) => formatTierPrices(part.publicTierPrices, true)],
      ...[...parameters].map(([key, label]): [string, string, (part: SelectablePart) => string] => [
        `param:${key}`,
        label,
        (part) => part.parameters.find((param) => param.key === key)?.value ?? '',
      ]),
    ];
    return entries.map(([id, label, read]) => ({
      id,
      label,
      cells: Object.fromEntries(selected.map((part) => {
        const raw = read(part);
        const value = raw || null;
        return [
          partKey(part),
          id === 'price' && raw
            ? { value, display: <span style={{ whiteSpace: 'pre-line' }}>{raw}</span> }
            : value,
        ];
      })),
    }));
  }, [selected]);
  return (
    <PartSelectorDialog title="器件对比" wide onClose={onClose}>
      <ComparisonMatrix
        title="器件对比表"
        columns={columns}
        rows={rows}
        baselineId={columns[0]?.id}
      />
    </PartSelectorDialog>
  );
}

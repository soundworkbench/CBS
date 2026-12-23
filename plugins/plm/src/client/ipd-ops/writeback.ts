import type { WritebackCapabilities } from '../../shared/ipd-ops';

type RecordHint = WritebackCapabilities & { sourceSystem?: string };

export function canEdit(row: RecordHint | null | undefined, column: string) {
  return row?.sourceSystem !== 'meegle' ||
    (row.writebackEnabled === true && row.writebackFields?.includes(column) === true);
}

export function fieldOptions<T extends string>(row: RecordHint | null | undefined, column: string,
  values: readonly T[], current: T, labels?: Record<T, string>) {
  const allowed = row?.sourceSystem === 'meegle' ? row.writebackOptions?.[column] : undefined;
  // Keep the stored value visible even if it can no longer be selected.
  return values.filter(value => !allowed || allowed.includes(value) || current === value)
    .map(value => ({ value, label: labels?.[value] ?? value, disabled: !!allowed && !allowed.includes(value) }));
}

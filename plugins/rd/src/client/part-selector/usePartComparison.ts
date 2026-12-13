import { useState } from 'react';
import { MAX_COMPARED_PARTS, partKey, type SelectablePart } from '../../shared/part-selector';

export interface PartComparison {
  parts: SelectablePart[];
  onChange: (parts: SelectablePart[]) => void;
}

export function usePartComparison(controlled?: PartComparison) {
  const [local, setLocal] = useState<SelectablePart[]>([]);
  const { parts, onChange } = controlled ?? { parts: local, onChange: setLocal };
  const selected = (part: SelectablePart) => parts.some((current) => partKey(current) === partKey(part));
  const unavailable = (part: SelectablePart) => !selected(part) && parts.length >= MAX_COMPARED_PARTS;
  const toggle = (part: SelectablePart) => {
    if (selected(part)) onChange(parts.filter((current) => partKey(current) !== partKey(part)));
    else if (!unavailable(part)) onChange([...parts, part]);
  };
  return { parts, selected, unavailable, toggle };
}

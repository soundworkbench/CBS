import type { Json } from '../contracts';

const normalized = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ');

export function sameValue(a: Json, b: Json): boolean {
  if (typeof a === 'string' && typeof b === 'string') return normalized(a) === normalized(b);
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9;
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((entry, i) => sameValue(entry, b[i]!));
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key]!, b[key]!));
  }
  return false;
}

interface PropertyRow {
  field: string;
  source: string;
  value: Json;
  authoritative?: boolean;
}

export interface PropertyView {
  field: string;
  authoritative: PropertyRow | null;
  supporting: PropertyRow[];
  dissenting: PropertyRow[];
  unclassified: PropertyRow[];
}

export function propertyViews(rows: PropertyRow[]): PropertyView[] {
  const fields = new Map<string, PropertyRow[]>();
  for (const row of rows) {
    const entries = fields.get(row.field) ?? [];
    entries.push(row);
    fields.set(row.field, entries);
  }
  return Array.from(fields, ([field, entries]) => {
    const authoritative = entries.find((row) => row.authoritative) ?? null;
    const view: PropertyView = { field, authoritative, supporting: [], dissenting: [], unclassified: [] };
    for (const entry of entries) {
      if (entry === authoritative) continue;
      if (!authoritative) view.unclassified.push(entry);
      else if (sameValue(entry.value, authoritative.value)) view.supporting.push(entry);
      else view.dissenting.push(entry);
    }
    return view;
  });
}

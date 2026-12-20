export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' ||
      (typeof value === 'number' && Number.isFinite(value))) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalizeJson).join(',') + ']';
  if (typeof value !== 'object' || value instanceof Date) throw new TypeError('Expected JSON data');
  return '{' + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ':' + canonicalizeJson((value as Record<string, unknown>)[key]),
  ).join(',') + '}';
}

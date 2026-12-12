const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);

export function isSafeJson(input: unknown, maxBytes: number, maxDepth = 32): boolean {
  const pending: Array<[unknown, number]> = [[input, 0]];
  const visited = new Set<object>();
  while (pending.length > 0) {
    const [value, depth] = pending.pop()!;
    if (depth > maxDepth) return false;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') continue;
    if (typeof value === 'number' && Number.isFinite(value)) continue;
    if (!value || typeof value !== 'object' || visited.has(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) return false;
    visited.add(value);
    for (const [key, child] of Object.entries(value)) {
      if (unsafeKeys.has(key)) return false;
      pending.push([child, depth + 1]);
    }
  }
  return Buffer.byteLength(JSON.stringify(input)) <= maxBytes;
}

export function bumpMinorRev(rev: string): string {
  const clean = rev.replace(/-wip$/i, '');
  const m = clean.match(/^([A-Za-z]+)\.(\d+)$/);
  if (m && m[1] && m[2]) {
    return `${m[1]}.${Number(m[2]) + 1}`;
  }
  return `${clean}.1`;
}

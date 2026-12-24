const shanghai = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function shanghaiDay(ms: number) {
  return shanghai.format(ms);
}

export function calendarDay(value: unknown): string | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? shanghaiDay(value.getTime()) : null;
  if (typeof value !== 'string') return null;
  const date = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(date)) return null;
  const day = date.slice(0, 10);
  const ms = Date.parse(day);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day) return null;
  if (date === day) return day;
  const instant = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(date) ? date : date + '+08:00');
  return Number.isFinite(instant) ? shanghaiDay(instant) : null;
}

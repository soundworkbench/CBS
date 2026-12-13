export const BEIJING_OFFSET = '+08:00';
export function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const midnight = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(midnight) && new Date(midnight).toISOString().slice(0, 10) === value;
}

export function parseBeijingTime(value: string, endOfDay = false) {
  const date = value.trim();
  if (isCalendarDate(date)) return Date.parse(date + (endOfDay ? 'T23:59:59.999' : 'T00:00:00') + BEIJING_OFFSET);
  const parts = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(date);
  if (!parts) return NaN;
  const [, day, clock, offset = BEIJING_OFFSET] = parts;
  if (!isCalendarDate(day)) return NaN;
  return Date.parse(`${day}T${clock}${offset}`);
}

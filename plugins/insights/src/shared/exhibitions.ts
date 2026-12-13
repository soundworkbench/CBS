import organization from '../../../../org/default/organization.json';
import { parseBeijingTime } from './beijing-time';
import { externalLink, stringValue } from './reader';

const beijingDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const dateInBeijing = (timestamp: number) => beijingDay.format(timestamp);

export function exhibitionDate(value: unknown) {
  const time = parseBeijingTime(stringValue(value));
  return Number.isFinite(time) ? dateInBeijing(time) : '';
}

export function exhibitionRegion(country: unknown) {
  const name = stringValue(country).trim();
  if (/^(?:中国(?:大陆)?|中华人民共和国|china|cn|prc)$/i.test(name)) return 'domestic';
  return name ? 'overseas' : '';
}

export function exhibitionMonth(day: string) {
  return day ? `${day.slice(0, 4)}年${Number(day.slice(5, 7))}月` : '日期待核验';
}

const escapeCalendarText = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n')
  .replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]/g, '').replace(/[,;]/g, '\\$&');

function foldCalendarLine(line: string) {
  const encoder = new TextEncoder();
  let result = '';
  let bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (bytes + size > 75) { result += '\r\n '; bytes = 1; }
    result += character;
    bytes += size;
  }
  return result;
}

export function exhibitionCalendarFile(event: {
  id: string; title: string; start: string; end: string; location: string; website: unknown;
}, now = new Date()) {
  const start = exhibitionDate(event.start);
  const end = event.end.trim() ? exhibitionDate(event.end) : start;
  if (!start || !end || end < start) return null;
  const endExclusive = new Date(Date.parse(end + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
  const url = externalLink(event.website);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//' + organization.organizationId.toUpperCase() + '//Insights Workbench//ZH', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', 'UID:exhibition-' + encodeURIComponent(event.id) + '@' + organization.organizationId + '-insights',
    'DTSTAMP:' + now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z'),
    'DTSTART;VALUE=DATE:' + start.replaceAll('-', ''), 'DTEND;VALUE=DATE:' + endExclusive.replaceAll('-', ''),
    'SUMMARY:' + escapeCalendarText(event.title), 'LOCATION:' + escapeCalendarText(event.location),
    ...(url ? ['URL:' + url] : []), 'END:VEVENT', 'END:VCALENDAR', '',
  ].map(foldCalendarLine).join('\r\n');
}

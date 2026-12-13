import { companyRevenue, countryLabel, tenderBudget } from '../src/shared/localized-values';
import { expect, it } from 'vitest';
import { formatCompanyMetric } from '../src/shared/catalog';
import { exhibitionCalendarFile } from '../src/shared/exhibitions';

it.each([
  [{ value: '144406.' + '0'.repeat(18), unit: 'million CNY' }, '1,444.1 亿元'],
  [{ value: '17788.' + '0'.repeat(18), unit: 'million EUR' }, '177.9 亿 EUR'],
  [{ value: 23.46, unit: 'million USD' }, '23.5 百万 USD'],
  [{ value: '27500.25', unit: 'million', currency: 'USD' }, '275 亿 USD'],
  [{ value: '111651.' + '0'.repeat(18), unit: 'person' }, '111,651 人'],
  [{ value: '1234.2500000', unit: '台' }, '1,234.25 台'],
  [{ value: '0', unit: 'person' }, '0 人'],
  [{ value: '123 apples', unit: 'person' }, '—'],
  [{ value: '', unit: 'million USD' }, '—'],
  [null, '—'],
] as const)('formats company metric %j as %s', (value, expected) => {
  expect(formatCompanyMetric(value)).toBe(expected);
});

it('exports a UTF-8 all-day iCalendar with an exclusive end date and escaped folded lines', () => {
  const event = {
    id: 'event:1', start: '2026-12-15', end: '2026-12-17',
    title: '声学与工程国际会议'.repeat(8) + ', 冬季', location: '会场;展区\n二楼', website: 'https://example.org/exhibition',
  };
  const file = exhibitionCalendarFile(event, new Date('2026-12-11T08:00:00.000Z'))!;
  expect(file).toContain('DTSTART;VALUE=DATE:20261215\r\nDTEND;VALUE=DATE:20261218');
  expect(file).toContain('DTSTAMP:20261211T080000Z');
  expect(file).toContain('URL:https://example.org/exhibition');
  expect(file).toContain('LOCATION:会场\\;展区\\n二楼');
  expect(file.replaceAll('\r\n ', '')).toContain('SUMMARY:' + event.title.replace(',', '\\,'));
  expect(file.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  expect(exhibitionCalendarFile({ ...event, website: 'javascript:alert(1)' })).not.toContain('URL:');
  expect(exhibitionCalendarFile({ ...event, end: '2026-12-12' })).toBeNull();
});

it('rejects impossible calendar dates and strips illegal controls after newline escaping', () => {
  const event = { id: 'qa-event', start: '2028-02-29', end: '', title: 'A\x00\x08B\r\nC\x0b\x0cD',
    location: 'E\x0e\x1f\x7fF\nG\tH', website: undefined };
  const file = exhibitionCalendarFile(event);
  expect(file).toContain('SUMMARY:AB\\nCD\r\nLOCATION:EF\\nG\tH');
  expect(file).toContain('DTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301');
  expect(exhibitionCalendarFile({ ...event, start: '2026-02-31' })).toBeNull();
  expect(exhibitionCalendarFile({ ...event, start: '2026-02-31T05:00:00+08:00' })).toBeNull();
  expect(exhibitionCalendarFile({ ...event, start: '2026-02-28', end: '2026-02-31' })).toBeNull();
});

it('formats reference amounts alongside the original currency and expands country codes', () => {
  expect(tenderBudget(4360363, 'GBP', false)).toMatchObject({ label: '约 4,081.3 万元', source: '4,360,363 GBP' });
  expect(tenderBudget(200000000, 'CNY', true)?.label).toBe('2 亿元');
  expect(tenderBudget(210, 'unknown', false)?.label).toBe('210 UNKNOWN');
  expect(companyRevenue({ value: '17788.000000', unit: 'million EUR' })).toMatchObject({
    label: '1,444.1 亿元', source: '17,788 百万 EUR',
  });
  expect(companyRevenue({ value: 0, unit: 'million CHF' }).label).toBe('0 亿元');
  expect(countryLabel('US · 巴尔的摩')).toBe('🇺🇸 美国 · 巴尔的摩');
  expect(countryLabel('GB')).toBe('🇬🇧 英国');
  expect(countryLabel('德国')).toBe('🇩🇪 德国');
});

it.each([
  [123.4, '亿元', '123.4'],
  [123.4, '亿', '123.4'],
  [1_234_000, '万元', '1,234,000'],
  [1_234_000, '万', '1,234,000'],
  [12_340_000, '千元', '12,340,000'],
  [12_340_000_000, '元', '12,340,000,000'],
] as const)('applies the Chinese revenue scale for %s %s and preserves the original amount', (value, unit, source) => {
  expect(companyRevenue({ value, unit, currency: 'CNY' })).toMatchObject({
    label: '123.4 亿元', source: `${source} ${unit} CNY`, rate: 1,
  });
});

it('infers RMB from a Chinese revenue unit and preserves unknown units', () => {
  expect(companyRevenue({ value: '123.400000', unit: '亿元' })).toMatchObject({
    label: '123.4 亿元', source: '123.4 亿元 CNY',
  });
  expect(companyRevenue({ value: 123.4, unit: '自定义', currency: 'CNY' })).toEqual({
    label: '123.4 自定义 CNY', source: '123.4 自定义 CNY',
  });
});

it('chooses the tender unit from the converted value and retains the exchange-rate evidence', () => {
  expect(tenderBudget(10, 'GBP', false)).toEqual({ label: '约 94 元', source: '10 GBP', rate: 9.36 });
  expect(tenderBudget(1_000, 'GBP', false)?.label).toBe('约 9,360 元');
  expect(tenderBudget(2_000, 'GBP', false)?.label).toBe('约 1.9 万元');
  expect(tenderBudget(20_000_000, 'GBP', false)?.label).toBe('约 1.9 亿元');
});

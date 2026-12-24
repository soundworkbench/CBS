import { redactContactData } from '../shared/lead-domain';

const MAX_LENGTH = 240;
const MASK = '[已脱敏]';

const field = (value: unknown, key: string): unknown =>
  value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;

function redactMessage(text: string) {
  const masked = text
    // PostgreSQL repeats a rejected input value in its message. Names of tables, columns and constraints stay readable.
    .replace(/(:\s*|\bvalue )".*"/gsu, '$1"' + MASK + '"')
    .replace(/=\s*\([^)]*\)/gu, '=(' + MASK + ')')
    .replace(/:\/\/[^\s@]+@/gu, '://' + MASK + '@')
    .replace(/\b(?:bearer|basic)\s+[^\s"',;]+/giu, MASK)
    .replace(/([\w-]*(?:token|secret|password|passwd|pwd|authorization|api[-_]?key|access[-_]?key)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/giu,
      '$1' + MASK)
    // Long opaque strings with digits are keys or signatures rather than words.
    .replace(/\bsk-[\w-]+|(?<![\w-])(?=[\w-]*\d)[\w-]{32,}/gu, MASK);
  // Redaction comes before the cut, so half a number cannot remain at the end.
  return redactContactData(masked).replace(/\s+/gu, ' ').trim().slice(0, MAX_LENGTH);
}

// One line for the server log: name, code and a redacted message. Statement and bind values of a database error are never read.
export function safeErrorSummary(error: unknown): string {
  const name = field(error, 'name');
  const code = [error, field(error, 'parent'), field(error, 'original')].map(source => field(source, 'code'))
    .find(value => (typeof value === 'string' || typeof value === 'number') && /^[\w-]{1,40}$/.test(String(value)));
  const message = typeof error === 'string' ? error : field(error, 'message');
  return [
    typeof name === 'string' && /^[\w$.-]{1,60}$/.test(name) ? redactMessage(name) : 'Error',
    code === undefined ? '' : '[' + redactMessage(String(code)) + ']',
    typeof message === 'string' ? redactMessage(message) : '',
  ].filter(Boolean).join(' ');
}

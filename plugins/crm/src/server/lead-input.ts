import { createHash } from 'node:crypto';
import { findPhones, hasContactData, redactContactData, type LeadIntent } from '../shared/lead-domain';

export class LeadError extends Error {
  constructor(readonly status: 400 | 401 | 405 | 409 | 413 | 422 | 429 | 503, readonly code: string) {
    super(code);
  }
}

export type Input = Record<string, unknown>;
const invalid = () => new LeadError(400, 'INVALID_ARGUMENTS');

// Unknown keys are rejected, including any client supplied department, team, leader_id or owner_id.
export function strictInput(raw: unknown, allowed: readonly string[]): Input {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.keys(raw).some(key => !allowed.includes(key))) throw invalid();
  return raw as Input;
}

export function optionalText(input: Input, key: string, max = 120): string | null {
  const raw = input[key];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > max || /[\u0000-\u001f\u007f]/.test(raw)) throw invalid();
  if (hasContactData(raw)) throw new LeadError(400, 'CONTACT_DATA_FORBIDDEN');
  return raw.normalize('NFKC').trim() || null;
}

// Free text written by a person. Keeps full-width punctuation and line breaks as entered.
export function optionalNote(input: Input, key: string, max = 2_000): string | null {
  const raw = input[key];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw)) throw invalid();
  if (hasContactData(raw)) throw new LeadError(400, 'CONTACT_DATA_FORBIDDEN');
  return raw.trim() || null;
}

export function requiredText(input: Input, key: string, max = 120) {
  const value = optionalText(input, key, max);
  if (!value) throw invalid();
  return value;
}

export function optionalKey(input: Input, key: string): string | null {
  const raw = input[key];
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || !/^[A-Za-z0-9._:-]{4,120}$/.test(raw)) throw invalid();
  // Only an isolated number counts here, since random identifiers may contain long runs of digits.
  if (/(?:^|[^A-Za-z0-9])(?:86)?1[3-9]\d{9}(?:$|[^A-Za-z0-9])/.test(raw)) {
    throw new LeadError(400, 'CONTACT_DATA_FORBIDDEN');
  }
  return raw;
}

export function eventKeyOf(input: Input) {
  const key = optionalKey(input, 'eventKey');
  if (!key) throw new LeadError(400, 'EVENT_KEY_REQUIRED');
  return key;
}

export function optionalId(input: Input, key: string): string | null {
  const raw = input[key];
  if (raw === undefined || raw === null) return null;
  const id = typeof raw === 'string' || Number.isSafeInteger(raw) ? String(raw) : '';
  if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) throw invalid();
  return id;
}

export function requiredId(input: Input, key: string) {
  const id = optionalId(input, key);
  if (!id) throw invalid();
  return id;
}

export function versionOf(input: Input) {
  if (!Number.isSafeInteger(input.version) || Number(input.version) < 1) throw new LeadError(400, 'VERSION_REQUIRED');
  return Number(input.version);
}

export function oneOf<T extends string>(raw: unknown, values: readonly T[]): T {
  if (!values.includes(raw as T)) throw invalid();
  return raw as T;
}

export function optionalDate(input: Input, key: string): string | null {
  const raw = input[key];
  if (raw === undefined || raw === null) return null;
  const time = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))?$/.test(raw)
    ? Date.parse(raw) : NaN;
  if (Number.isNaN(time)) throw invalid();
  return new Date(time).toISOString();
}

export function optionalFlag(input: Input, key: string) {
  if (input[key] !== undefined && typeof input[key] !== 'boolean') throw invalid();
  return input[key] === true;
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)
      .map(([key, item]) => [key, stable(item)]));
  }
  return value;
}

export function requestHash(kind: string, input: Input) {
  return createHash('sha256').update(JSON.stringify([kind, stable(input)])).digest('hex');
}

export interface Fragment {
  seq: number;
  type: 'text' | 'image' | 'voice';
  text: string;
  reference: string | null;
}

export function fragmentsOf(raw: unknown): Fragment[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 50) throw invalid();
  const fragments = raw.map((item, index): Fragment => {
    const input = strictInput(item, ['seq', 'type', 'text', 'reference']);
    const seq = input.seq ?? index;
    const text = input.text ?? '';
    if (!Number.isSafeInteger(seq) || typeof text !== 'string' || text.length > 20_000 || text.includes('\0')) throw invalid();
    const reference = optionalKey(input, 'reference');
    if (!text.trim() && !reference) throw invalid();
    return { seq: Number(seq), type: oneOf(input.type ?? 'voice', ['text', 'image', 'voice'] as const), text, reference };
  });
  if (new Set(fragments.map(item => item.seq)).size !== fragments.length) throw new LeadError(400, 'DUPLICATE_SEQUENCE');
  return fragments.sort((a, b) => a.seq - b.seq);
}

export const storedFragments = (fragments: Fragment[]) =>
  fragments.map(item => ({ ...item, text: redactContactData(item.text) }));

export interface Extracted {
  company: string | null;
  phone: string | null;
  intent: LeadIntent | null;
  nextFollowAt: string | null;
  confidence: Record<string, number>;
  needsConfirmation: string[];
}

const CONFIDENT = 0.8;
export const DECLINED = /不需要|没有需求|不考虑|没有预算|暂不/;

export const intentOf = (text: string): LeadIntent => DECLINED.test(text) ? 'low'
  : /采购|下单|报价|签合同|尽快|预算/.test(text) ? 'high' : /了解|咨询|方案|演示|试用|资料/.test(text) ? 'medium' : 'low';

// Text rules only. Everything they cannot establish is left for a person to confirm.
export function extractLead(fragments: Fragment[], now: Date): Extracted {
  const text = fragments.map(item => item.text).join('\n').normalize('NFKC');
  const phones = findPhones(text);
  const named = text.match(/[\p{Script=Han}A-Za-z0-9()]{2,40}?(?:有限公司|集团|公司|研究院|大学)/u)?.[0]
    .replace(/^.*(?:我们是|我是|这里是|这边是|来自|客户是|单位是|公司叫)/u, '');
  const company = named && !/^(?:有限公司|集团|研究院|大学|(?:我们|你们|贵|本|该)?公司)$/.test(named) ? named : null;
  const declined = DECLINED.test(text);
  const intent = text.trim() ? intentOf(text) : null;
  const isoDay = text.match(/(?<!\d)20\d{2}-\d{2}-\d{2}(?!\d)/)?.[0];
  const relative = /后天/.test(text) ? 2 : /明天/.test(text) ? 1 : /下周/.test(text) ? 7 : 0;
  const explicitDay = isoDay !== undefined && !Number.isNaN(Date.parse(isoDay));
  const nextFollowAt = explicitDay ? new Date(isoDay).toISOString()
    : relative ? new Date(now.getTime() + relative * 86_400_000).toISOString() : null;
  const confidence: Record<string, number> = {
    company: company ? 0.6 : 0,
    // Several different numbers are ambiguous and must not decide a merge.
    phone: phones.length === 1 ? 0.95 : 0,
    intent: intent === 'high' || declined ? 0.8 : intent ? 0.5 : 0,
    nextFollowAt: explicitDay ? 0.9 : relative ? 0.6 : 0,
  };
  const needsConfirmation = Object.keys(confidence).filter(key => confidence[key] < CONFIDENT);
  if (fragments.some(item => !item.text.trim())) needsConfirmation.push('unrecognizedMedia');
  return { company, phone: phones.length === 1 ? phones[0] : null, intent, nextFollowAt, confidence, needsConfirmation };
}

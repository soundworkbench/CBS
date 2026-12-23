export const LEAD_STAGES = [
  { status: 'pending_triage', label: '待分拣' },
  { status: 'pending_dispatch', label: '待分派' },
  { status: 'assigned', label: '已分派' },
  { status: 'following', label: '跟进中' },
  { status: 'qualified', label: '意向确认' },
  { status: 'converted', label: '已转化' },
  { status: 'closed', label: '已关闭' },
] as const;

export type LeadStatus = typeof LEAD_STAGES[number]['status'];
export const LEAD_STATUSES = LEAD_STAGES.map(stage => stage.status) as LeadStatus[];

// Dispatch and conversion have their own actions and never go through a plain stage change.
export const STAGE_TRANSITIONS: Record<LeadStatus, LeadStatus[]> = {
  pending_triage: ['closed'],
  pending_dispatch: ['closed'],
  assigned: ['following', 'closed'],
  following: ['qualified', 'closed'],
  qualified: ['following', 'closed'],
  converted: [],
  closed: [],
};

export const LEAD_GRADES = ['S', 'A', 'B', 'C'] as const;
export type LeadGrade = typeof LEAD_GRADES[number];
export type LeadIntent = 'high' | 'medium' | 'low';
export const REFERRAL_SOURCE = '客户介绍';
export const PLACEHOLDER_COMPANY = '待确认';
export const CALLBACK_MERGE_HOURS = 24;
export const OVERDUE_WORK_HOURS = 48;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// Returns undefined for anything that is not a usable mobile number. Overseas numbers keep their prefix.
export function normalizePhone(raw: unknown): string | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
  let value = String(raw).normalize('NFKC').replace(/[\s().-]/g, '').replace(/^00/, '+');
  value = value.replace(/^\+?86(?=1\d{10}$)/, '');
  if (/^1[3-9]\d{9}$/.test(value)) return /0{8}$/.test(value) ? undefined : value;
  return /^\+(?!86)[1-9]\d{7,14}$/.test(value) ? value : undefined;
}

export function maskPhone(phone: string | null) {
  return phone && phone.slice(0, 3) + '****' + phone.slice(-4);
}

const MOBILE = String.raw`(?<!\d)(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)`;
const OVERSEAS = String.raw`\+\d[\d -]{6,17}\d`;
const LANDLINE = String.raw`(?<!\d)0\d{2,3}[- ]?\d{7,8}(?!\d)`;
const EMAIL = String.raw`[^\s@<>,;，；：:]+@[^\s@<>,;，；]+\.[A-Za-z]{2,}`;
const contactPattern = () => new RegExp([MOBILE, OVERSEAS, LANDLINE, EMAIL].join('|'), 'gu');

export function findPhones(text: string): string[] {
  const matches = text.normalize('NFKC').match(new RegExp(MOBILE + '|' + OVERSEAS, 'gu')) ?? [];
  const phones = matches.map(match => normalizePhone(match)).filter((phone): phone is string => !!phone);
  return [...new Set(phones)];
}

export function redactContactData(text: string) {
  return text.normalize('NFKC').replace(contactPattern(), '[已脱敏]');
}

// Keeps the original punctuation. Only a match hidden behind compatibility characters needs the normalized form.
export function redactLeadNote(text: string) {
  const redacted = text.replace(contactPattern(), '[已脱敏]');
  return hasContactData(redacted) ? redactContactData(redacted) : redacted;
}

export function hasContactData(value: unknown): boolean {
  if (typeof value === 'string' || typeof value === 'number') {
    return contactPattern().test(String(value).normalize('NFKC'));
  }
  return !!value && typeof value === 'object' && Object.values(value).some(hasContactData);
}

export function isPlaceholderCompany(name: string | null | undefined) {
  const value = (name ?? '').normalize('NFKC').trim().toLowerCase();
  return value.length < 2 ||
    /^(?:待确认|待核实|待定|未知|不详|暂无|没有|个人|测试|某.*|x+(?:公司)?|unknown|none|null|n\/a|test|-+)$/.test(value);
}

export function effectiveSource(input: { source: string; proxyPurchase: boolean; designatedBrand: string | null }) {
  return input.proxyPurchase && input.designatedBrand ? REFERRAL_SOURCE : input.source;
}

export interface ScoreInput {
  company: string;
  phone: string | null;
  source: string;
  intent: string | null;
  nextFollowAt: string | null;
  registryStatus: string;
}

export interface ScoreFactor {
  key: string;
  label: string;
  weight: number;
  points: number;
  reason: string;
}

export function scoreLead(input: ScoreInput) {
  const factor = (key: string, label: string, weight: number, points: number, reason: string): ScoreFactor =>
    ({ key, label, weight, points, reason });
  const intent = input.intent === 'high' ? 30 : input.intent === 'medium' ? 18 : 0;
  const verified = input.registryStatus === 'verified';
  const named = !isPlaceholderCompany(input.company);
  const referred = input.source === REFERRAL_SOURCE;
  const factors = [
    factor('intent', '采购意向', 30, intent, intent === 30 ? '意向明确' : intent ? '处于了解阶段' : '意向尚不明确'),
    factor('phone', '联系方式', 20, input.phone ? 20 : 0, input.phone ? '手机号有效' : '缺少有效手机号'),
    factor('registry', '主体核验', 20, verified ? 20 : 0, verified ? '登记信息一致' : '主体尚未核验通过'),
    factor('source', '来源质量', 10, referred ? 10 : 0, referred ? '客户介绍' : '常规来源'),
    factor('company', '主体名称', 10, named ? 10 : 0, named ? '已提供主体名称' : '主体名称待确认'),
    factor('follow', '跟进计划', 10, input.nextFollowAt ? 10 : 0, input.nextFollowAt ? '已约定跟进时间' : '未约定跟进时间'),
  ];
  const score = factors.reduce((sum, item) => sum + item.points, 0);
  const grade: LeadGrade = score >= 85 ? 'S' : score >= 65 ? 'A' : score >= 40 ? 'B' : 'C';
  return { score, grade, factors };
}

export interface WorkCalendar {
  holidays: string[];
  workdays: string[];
  utcOffsetMinutes: number;
}

export const DEFAULT_CALENDAR: WorkCalendar = { holidays: [], workdays: [], utcOffsetMinutes: 480 };

// Expects a time already shifted to the local offset of the calendar.
function isWorkday(local: number, calendar: WorkCalendar) {
  const day = new Date(local);
  const key = day.toISOString().slice(0, 10);
  const weekend = day.getUTCDay() === 0 || day.getUTCDay() === 6;
  return calendar.workdays.includes(key) || !weekend && !calendar.holidays.includes(key);
}

// Same time of day on the given number of working days later.
export function addWorkdays(from: Date, days: number, calendar: WorkCalendar = DEFAULT_CALENDAR) {
  const offset = calendar.utcOffsetMinutes * 60_000;
  let local = from.getTime() + offset;
  for (let left = days; left > 0;) {
    local += DAY;
    if (isWorkday(local, calendar)) left--;
  }
  return new Date(local - offset);
}

// Elapsed hours on working days. Weekends and holidays do not count, adjusted working days do.
export function workingHoursBetween(from: Date, to: Date, calendar: WorkCalendar = DEFAULT_CALENDAR) {
  const offset = calendar.utcOffsetMinutes * 60_000;
  const end = to.getTime() + offset;
  let cursor = from.getTime() + offset;
  let total = 0;
  while (cursor < end) {
    const next = Math.min((Math.floor(cursor / DAY) + 1) * DAY, end);
    if (isWorkday(cursor, calendar)) total += next - cursor;
    cursor = next;
  }
  return total / HOUR;
}

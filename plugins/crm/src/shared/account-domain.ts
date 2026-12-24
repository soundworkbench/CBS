export const OWNERSHIP_TYPES = ['wholly_owned', 'joint_venture', 'independent', 'university_research'] as const;
export type OwnershipType = typeof OWNERSHIP_TYPES[number];
export const ACCOUNT_GRADES = ['A', 'B', 'C', 'D'] as const;
export type AccountGrade = typeof ACCOUNT_GRADES[number];
// Only a merge sets the last one.
export const ACCOUNT_STATUSES = ['active', 'inactive', 'merged'] as const;
export type AccountStatus = typeof ACCOUNT_STATUSES[number];
export const CONTACT_DECISIONS = ['决策人', '技术评估', '商务采购', '财务付款', '日常对接'] as const;
export type ContactDecision = typeof CONTACT_DECISIONS[number];
export const COLLABORATION_LEVELS = ['readonly', 'collaborate'] as const;
export type CollaborationLevel = typeof COLLABORATION_LEVELS[number];
export const PARTNER_KINDS = ['integrator', 'distributor'] as const;
export type PartnerKind = typeof PARTNER_KINDS[number];

// The quick filters of the customer list.
export const ACCOUNT_SEGMENTS = ['key', 'stale', 'protected'] as const;
export type AccountSegment = typeof ACCOUNT_SEGMENTS[number];

export const STALE_DAYS = 14;
export const POOL_LOCK_DAYS = 730;
export const EXPORT_ROW_LIMIT = 500;
export const EXPORT_DAILY_LIMIT = 10;
export const TRANSFER_LIMIT = 100;
const DAY = 86_400_000;

export interface LedgerFacts {
  historicalDealAmount: number;
  activeDealCount: number;
  lastDealAt: string | null;
  hasOverseasDeal: boolean;
}

// Depends on ledger facts only, so that a stored grade never goes stale with time.
export function gradeAccount({ historicalDealAmount: amount, activeDealCount: active }: LedgerFacts): AccountGrade {
  if (amount >= 1_000_000) return 'A';
  if (amount >= 200_000 || active >= 3) return 'B';
  return amount > 0 || active > 0 ? 'C' : 'D';
}

export function poolLocks(facts: LedgerFacts, now: Date) {
  const locks: ('RECENT_DEAL' | 'OVERSEAS_DEAL')[] = [];
  if (facts.lastDealAt && now.getTime() - Date.parse(facts.lastDealAt) <= POOL_LOCK_DAYS * DAY) locks.push('RECENT_DEAL');
  if (facts.hasOverseasDeal) locks.push('OVERSEAS_DEAL');
  return locks;
}

// Joint ventures and universities are always kept apart, whatever the flag says.
export const isIsolatedOwnership = (type: OwnershipType) => type === 'joint_venture' || type === 'university_research';

export function maskEmail(email: string | null) {
  return email && email.slice(0, 1) + '***' + email.slice(email.lastIndexOf('@'));
}

export const maskHandle = (handle: string | null) => handle && handle.slice(0, 1) + '***';
export const maskCode = (code: string | null) => code && code.slice(0, 4) + '****' + code.slice(-4);

// Spreadsheets run a cell that starts with one of these, also in their full-width form or after blanks.
export function safeCell(value: unknown) {
  const text = value === null || value === undefined ? '' : String(value);
  const guarded = /^[\s\u0000-\u001f]*[=+\-@＝＋－＠|]/.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + guarded.replace(/"/g, '""') + '"';
}

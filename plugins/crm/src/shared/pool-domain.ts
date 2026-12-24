import { hasContactData } from './lead-domain';

// Only these figures are configurable. The deal lock, the overseas isolation and the masking before a claim are
// part of the code and have no switch.
export interface PoolPolicy {
  holdingLimit: number;
  monthlyClaimLimit: number;
  cooldownDays: number;
  reminderDays: number;
  // Stored with the figures, so that every snapshot says why it was made, whichever way the change took.
  reason: string;
}

export const POOL_POLICY_LIMITS = {
  holdingLimit: 10_000, monthlyClaimLimit: 1_000, cooldownDays: 365, reminderDays: 60,
} as const;
export type PoolPolicyFigure = keyof typeof POOL_POLICY_LIMITS;
export const POOL_POLICY_FIGURES = Object.keys(POOL_POLICY_LIMITS) as PoolPolicyFigure[];

export const DEFAULT_POOL_POLICY: PoolPolicy = {
  holdingLimit: 200, monthlyClaimLimit: 20, cooldownDays: 30, reminderDays: 7, reason: '初始默认值',
};

export const validPoolFigure = (key: PoolPolicyFigure, value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= POOL_POLICY_LIMITS[key];

export function validPoolPolicy(value: unknown): value is PoolPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const policy = value as Record<string, unknown>;
  const { reason } = policy;
  // An unknown key is refused as well, which includes any attempt to name one of the fixed locks.
  return Object.keys(policy).length === POOL_POLICY_FIGURES.length + 1 &&
    POOL_POLICY_FIGURES.every(key => validPoolFigure(key, policy[key])) &&
    typeof reason === 'string' && reason.trim() === reason && reason.length >= 2 && reason.length <= 200 && !hasContactData(reason);
}

// Days without a note or a new owner after which a customer counts as dormant. An owner is told in advance and keeps
// the customer. Only a customer without an owner enters the pool on its own.
export const DORMANT_DAYS = 90;

export const RETURN_REASONS = {
  no_demand: '客户暂无需求', no_budget: '客户预算取消', unreachable: '长期无法取得联系',
  business_closed: '客户停业或业务终止', out_of_territory: '不在负责区域或产品线',
} as const;
export type ReturnReason = keyof typeof RETURN_REASONS;

export const FORCE_REASONS = { owner_left: '原负责人已离岗', long_inactive: '长期未跟进', reorganized: '区域或团队调整' } as const;
export type ForceReason = keyof typeof FORCE_REASONS;

export const POOL_REASONS = { ...RETURN_REASONS, ...FORCE_REASONS, dormant_unowned: '无负责人且长期沉睡' } as const;
export type PoolReason = keyof typeof POOL_REASONS;

export const POOL_EVENTS = ['enter', 'return', 'force', 'claim', 'assign', 'release', 'blocked', 'remind'] as const;
export type PoolEvent = typeof POOL_EVENTS[number];

export const INSIGHT_DRILLS = ['claimed', 'activated', 'deals', 'protected'] as const;
export type InsightDrill = typeof INSIGHT_DRILLS[number];

// A rough range instead of the figure. The exact amount belongs to whoever owns the customer.
export const dealBand = (amount: number) => amount <= 0 ? '无历史成交' : amount < 200_000 ? '20 万以下'
  : amount < 1_000_000 ? '20 万至 100 万' : '100 万以上';

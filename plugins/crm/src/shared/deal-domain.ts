export const DEAL_STAGES = [
  { key: 'discovery', label: '需求确认' },
  { key: 'solution', label: '方案技术' },
  { key: 'quote', label: '报价' },
  { key: 'negotiation', label: '商务谈判' },
  { key: 'won', label: '赢单' },
  { key: 'lost', label: '输单' },
] as const;

export type DealStage = typeof DEAL_STAGES[number]['key'];
export const DEAL_STAGE_KEYS = DEAL_STAGES.map(stage => stage.key) as DealStage[];
export const CLOSED_STAGES: DealStage[] = ['won', 'lost'];
export const OPEN_STAGES = DEAL_STAGE_KEYS.filter(stage => !CLOSED_STAGES.includes(stage));
export const isClosed = (stage: DealStage) => CLOSED_STAGES.includes(stage);

// A closed deal only reopens through its own approved action.
export const DEAL_TRANSITIONS: Record<DealStage, DealStage[]> = {
  discovery: ['solution', 'lost'],
  solution: ['discovery', 'quote', 'lost'],
  quote: ['solution', 'negotiation', 'won', 'lost'],
  negotiation: ['quote', 'won', 'lost'],
  won: [],
  lost: [],
};
// From the quotation on, a deal needs its products and an amount.
export const PRICED_STAGES: DealStage[] = ['quote', 'negotiation', 'won'];

export const CONTROL_LEVELS = ['company', 'department', 'self'] as const;
export type ControlLevel = typeof CONTROL_LEVELS[number];
export const PRIORITY_GRADES = ['A', 'B', 'C', 'D'] as const;
export type PriorityGrade = typeof PRIORITY_GRADES[number];
export const BLOCKER_PRIORITIES = ['high', 'medium', 'low'] as const;
export type BlockerPriority = typeof BLOCKER_PRIORITIES[number];
export const BLOCKER_STATUSES = ['open', 'resolved'] as const;
export type BlockerStatus = typeof BLOCKER_STATUSES[number];

export const DEAL_COLUMNS = ['name', 'account', 'amount', 'weightedAmount', 'stage', 'probability', 'expectedEndDate',
  'owner', 'nextAction', 'controlLevel', 'priorityGrade', 'aiScore', 'updatedAt'] as const;

export interface PlaybookStep {
  key: string;
  label: string;
}

export interface DealSettings {
  stageProbabilities: Record<DealStage, number>;
  gradeThresholds: { company: number; department: number };
  // Applies above the amount, not at it.
  playbook: { aboveAmount: number; steps: PlaybookStep[] };
  health: { stagnantWorkdays: number; closingWorkdays: number };
  winReasons: string[];
  lossReasons: string[];
  defaultColumns: string[];
}

export const DEFAULT_DEAL_SETTINGS: DealSettings = {
  stageProbabilities: { discovery: 10, solution: 30, quote: 50, negotiation: 70, won: 100, lost: 0 },
  gradeThresholds: { company: 1_000_000, department: 300_000 },
  playbook: {
    aboveAmount: 300_000,
    steps: [
      { key: 'material', label: '资料' }, { key: 'insider', label: '内线' }, { key: 'market', label: '市场' },
      { key: 'technical', label: '技术' }, { key: 'executive', label: '高层' }, { key: 'closing', label: '成单' },
    ],
  },
  health: { stagnantWorkdays: 14, closingWorkdays: 7 },
  winReasons: ['技术领先', '价格合适', '交付及时', '客户关系', '服务保障', '品牌口碑'],
  lossReasons: ['价格偏高', '技术不符', '交期不符', '预算取消', '竞品替代', '需求搁置'],
  defaultColumns: ['name', 'account', 'amount', 'stage', 'expectedEndDate'],
};

const MAX_AMOUNT = 999_999_999_999;
const plainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  plainObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const whole = (value: unknown, min: number, max: number) => Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
const label = (value: unknown, max = 40): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value;
const distinct = (values: unknown[]) => new Set(values).size === values.length;
const labels = (value: unknown) => Array.isArray(value) && value.length > 0 && value.length <= 50 &&
  value.every(item => label(item)) && distinct(value);

export function validDealSettings(value: unknown): value is DealSettings {
  if (!exact(value, Object.keys(DEFAULT_DEAL_SETTINGS))) return false;
  const { stageProbabilities: odds, gradeThresholds: grades, playbook, health, winReasons, lossReasons, defaultColumns } = value;
  return exact(odds, DEAL_STAGE_KEYS) && DEAL_STAGE_KEYS.every(stage => whole(odds[stage], 0, 100)) && odds.won === 100 && odds.lost === 0 &&
    exact(grades, ['company', 'department']) && whole(grades.department, 1, MAX_AMOUNT) && whole(grades.company, 1, MAX_AMOUNT) &&
    Number(grades.company) > Number(grades.department) &&
    exact(playbook, ['aboveAmount', 'steps']) && whole(playbook.aboveAmount, 0, MAX_AMOUNT) &&
    Array.isArray(playbook.steps) && playbook.steps.length > 0 && playbook.steps.length <= 20 &&
    playbook.steps.every(step => exact(step, ['key', 'label']) && /^[a-z][a-z0-9_]{0,31}$/.test(String(step.key)) && label(step.label)) &&
    distinct(playbook.steps.map(step => step.key)) &&
    exact(health, ['stagnantWorkdays', 'closingWorkdays']) && whole(health.stagnantWorkdays, 1, 365) && whole(health.closingWorkdays, 1, 365) &&
    labels(winReasons) && labels(lossReasons) &&
    Array.isArray(defaultColumns) && defaultColumns.length > 0 && distinct(defaultColumns) &&
    defaultColumns.every(column => (DEAL_COLUMNS as readonly unknown[]).includes(column));
}

// Money is whole cents while it is computed. numeric(14,2) holds twelve digits before the point.
export const MAX_CENTS = 99_999_999_999_999;

export function toCents(raw: unknown): number | undefined {
  const text = typeof raw === 'number' || typeof raw === 'string' ? String(raw) : '';
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(text)) return undefined;
  const [units, fraction = ''] = text.split('.');
  return Number(units) * 100 + Number(fraction.padEnd(2, '0'));
}

export const centsText = (cents: number) => Math.floor(cents / 100) + '.' + String(cents % 100).padStart(2, '0');
export const amountOf = (cents: number) => Number(centsText(cents));
// The product may pass the safe integer range before the division.
export const weightedCents = (cents: number, probability: number) =>
  Number((BigInt(cents) * BigInt(probability) + 50n) / 100n);

export function controlLevelOf(cents: number, { company, department }: DealSettings['gradeThresholds']): ControlLevel {
  if (cents >= company * 100) return 'company';
  return cents >= department * 100 ? 'department' : 'self';
}

export interface Milestone extends PlaybookStep {
  done: boolean;
  doneAt: string | null;
  note: string | null;
}

// Adds what is missing once the amount passes the line. A lower amount later never takes a step away.
export function ensureMilestones(current: Milestone[], cents: number, { aboveAmount, steps }: DealSettings['playbook']): Milestone[] {
  if (cents <= aboveAmount * 100) return current;
  const known = new Set(current.map(step => step.key));
  const missing = steps.filter(step => !known.has(step.key));
  return [...current, ...missing.map(({ key, label: title }) => ({ key, label: title, done: false, doneAt: null, note: null }))];
}

export interface DealFacts {
  stage: DealStage;
  probability: number;
  amountCents: number;
  controlLevel: ControlLevel;
  milestones: Milestone[];
  nextAction: string | null;
  nextActionDueAt: string | null;
  itemCount: number;
  contactCount: number;
}

export interface DealFactor {
  key: string;
  label: string;
  weight: number;
  points: number;
  reason: string;
}

// Plain and repeatable. The factors always add up to the score, and nobody can type one in.
export function scoreDeal(facts: DealFacts) {
  const factor = (key: string, title: string, weight: number, points: number, reason: string): DealFactor =>
    ({ key, label: title, weight, points, reason });
  const done = facts.milestones.filter(step => step.done).length;
  const steps = facts.milestones.length;
  const sized = !facts.amountCents ? 0 : { company: 15, department: 10, self: 5 }[facts.controlLevel];
  const planned = facts.nextAction && facts.nextActionDueAt ? 15 : facts.nextAction ? 8 : 0;
  const factors = [
    factor('stage', '阶段进展', 30, Math.round(facts.probability * 0.3), '当前阶段成交概率 ' + facts.probability + '%'),
    factor('amount', '金额规模', 15, sized, !facts.amountCents ? '尚未填写金额' : { company: '公司级金额', department: '部门级金额', self: '销售自管金额' }[facts.controlLevel]),
    factor('milestones', '推进步骤', 20, steps ? Math.round(done / steps * 20) : 20, steps ? '已完成 ' + done + '/' + steps + ' 步' : '当前金额无需分步推进'),
    factor('next', '下一步计划', 15, planned, planned === 15 ? '已约定下一步及时间' : planned ? '下一步缺少时间' : '未约定下一步'),
    factor('items', '产品明细', 10, facts.itemCount ? 10 : 0, facts.itemCount ? '已补充意向产品' : '缺少意向产品'),
    factor('contacts', '关键联系人', 10, facts.contactCount ? 10 : 0, facts.contactCount ? '已关联客户联系人' : '未关联客户联系人'),
  ];
  return { score: factors.reduce((sum, item) => sum + item.points, 0), factors };
}

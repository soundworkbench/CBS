import {
  amountOf, centsText, controlLevelOf, ensureMilestones, isClosed, scoreDeal, toCents, weightedCents,
  type BlockerPriority, type BlockerStatus, type ControlLevel, type DealFactor, type DealSettings, type DealStage,
  type Milestone, type PriorityGrade,
} from '../shared/deal-domain';
import { redactContactData } from '../shared/lead-domain';
import { CrmDenied, type CrmActor, type SalesRecordScope } from './access';
import type { AccountStore } from './account-store';
import { LeadError } from './lead-input';
import { Binds, hasManagementView, scopeFilter, type LeadView, type Row, type Tx } from './lead-store';

export interface DealAttachment {
  reference: string;
  type: string;
  leadId: string;
}

export interface Deal extends SalesRecordScope {
  id: string;
  dealCode: string;
  name: string;
  accountId: string;
  sourceLeadId: string | null;
  createKey: string | null;
  // Whole cents in memory, numeric(14,2) in the table.
  amount: number;
  weightedAmount: number;
  stage: DealStage;
  probability: number;
  expectedEndDate: string | null;
  stageEnteredAt: string;
  nextAction: string | null;
  nextActionDueAt: string | null;
  controlLevel: ControlLevel;
  priorityGrade: PriorityGrade | null;
  isKeyDeal: boolean;
  strategicTags: string[];
  milestones: Milestone[];
  attachments: DealAttachment[];
  aiScore: number;
  aiScoreFactors: DealFactor[];
  requirementSummary: string | null;
  winLossReason: string | null;
  reviewSummary: string | null;
  contractAmount: number | null;
  orderNo: string | null;
  closedAt: string | null;
  healthNotifiedAt: string | null;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Blocker {
  id: string;
  dealId: string;
  title: string;
  description: string | null;
  targetDepartment: string;
  assigneeId: string;
  dueDate: string;
  priority: BlockerPriority;
  status: BlockerStatus;
  resolution: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  nudgedAt: string | null;
  nudgedBy: string | null;
  // At most one message waits per blocker. It stays here until the notification service has taken it.
  noticeKind: 'assigned' | 'nudge' | 'resolved' | null;
  noticeDueAt: string | null;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

const DEAL_FIELDS = {
  dealCode: 'deal_code', name: 'name', accountId: 'account_id', sourceLeadId: 'source_lead_id', createKey: 'create_key',
  ownerId: 'owner_id', department: 'department', team: 'team', region: 'region_code', productLine: 'product_line',
  amount: 'amount', weightedAmount: 'weighted_amount', stage: 'stage', probability: 'probability',
  expectedEndDate: 'expected_end_date', stageEnteredAt: 'stage_entered_at', nextAction: 'next_action',
  nextActionDueAt: 'next_action_due_at', controlLevel: 'control_level', priorityGrade: 'priority_grade', isKeyDeal: 'is_key_deal',
  strategicTags: 'strategic_tags', milestones: 'milestones_json', attachments: 'attachments_json', aiScore: 'ai_score',
  aiScoreFactors: 'ai_score_factors', requirementSummary: 'requirement_summary', winLossReason: 'win_loss_reason',
  reviewSummary: 'review_summary', contractAmount: 'contract_amount', orderNo: 'order_no', closedAt: 'closed_at',
  healthNotifiedAt: 'health_notified_at', version: 'version', createdBy: 'created_by', createdAt: 'created_at', updatedAt: 'updated_at',
} satisfies Record<Exclude<keyof Deal, 'id'>, string>;

const BLOCKER_FIELDS = {
  dealId: 'deal_id', title: 'title', description: 'description', targetDepartment: 'target_department', assigneeId: 'assignee_id',
  dueDate: 'due_date', priority: 'priority', status: 'status', resolution: 'resolution', resolvedBy: 'resolved_by',
  resolvedAt: 'resolved_at', nudgedAt: 'nudged_at', nudgedBy: 'nudged_by', noticeKind: 'notice_kind', noticeDueAt: 'notice_due_at',
  version: 'version', createdBy: 'created_by', createdAt: 'created_at', updatedAt: 'updated_at',
} satisfies Record<Exclude<keyof Blocker, 'id'>, string>;

const TABLES = { crm_deals: DEAL_FIELDS, crm_deal_blockers: BLOCKER_FIELDS } as Record<string, Record<string, string>>;
const DATES = ['expectedEndDate', 'stageEnteredAt', 'nextActionDueAt', 'closedAt', 'healthNotifiedAt', 'createdAt', 'updatedAt',
  'dueDate', 'resolvedAt', 'nudgedAt', 'noticeDueAt'];
const IDS = ['accountId', 'sourceLeadId', 'ownerId', 'createdBy', 'dealId', 'assigneeId', 'resolvedBy', 'nudgedBy'];
const JSONS = ['strategicTags', 'milestones', 'attachments', 'aiScoreFactors'];
const MONEY = ['amount', 'weightedAmount', 'contractAmount'];

function fromRow(fields: Record<string, string>, row: Row) {
  const record: Row = { id: String(row.id) };
  for (const [key, column] of Object.entries(fields)) {
    const value = row[column] ?? null;
    record[key] = value === null ? null : DATES.includes(key)
      ? (value instanceof Date ? value : new Date(String(value))).toISOString()
      : IDS.includes(key) ? String(value) : MONEY.includes(key) ? toCents(String(value)) : value;
  }
  return record;
}

export const toDeal = (row: Row) => fromRow(DEAL_FIELDS, row) as unknown as Deal;
export const toBlocker = (row: Row) => fromRow(BLOCKER_FIELDS, row) as unknown as Blocker;

function cell(key: string, value: unknown, binds: Binds) {
  if (JSONS.includes(key)) return binds.add(JSON.stringify(value)) + '::jsonb';
  if (MONEY.includes(key)) return binds.add(value === null ? null : centsText(Number(value))) + '::numeric';
  return binds.add(value) + (DATES.includes(key) ? '::timestamptz' : IDS.includes(key) ? '::bigint' : '');
}

// Region, department, team, owner and product line in one WHERE clause. Every statement on deals carries it,
// totals and related records included.
export const dealScope = (actor: CrmActor, binds: Binds, view: LeadView = hasManagementView(actor) ? 'management' : 'personal') =>
  '(' + scopeFilter(actor, view, binds) + ') AND deleted_at IS NULL';

export interface DealCounts {
  itemCount: number;
  contactCount: number;
}

// The probability, the weighted amount, the level, the steps and the score always come from here.
export function deriveDeal(deal: Omit<Deal, 'id'>, settings: DealSettings, counts: DealCounts) {
  const probability = settings.stageProbabilities[deal.stage];
  const controlLevel = controlLevelOf(deal.amount, settings.gradeThresholds);
  const milestones = ensureMilestones(deal.milestones, deal.amount, settings.playbook);
  const { score, factors } = scoreDeal({ ...deal, ...counts, probability, controlLevel, milestones, amountCents: deal.amount });
  return {
    probability, controlLevel, milestones, weightedAmount: weightedCents(deal.amount, probability),
    aiScore: score, aiScoreFactors: factors,
  };
}

export function createDealStore({ run }: Pick<AccountStore, 'run'>) {
  async function insert(table: string, record: object, tx: Tx, suffix = '') {
    const binds = new Binds();
    const entries = Object.entries(TABLES[table]);
    const values = entries.map(([key]) => cell(key, (record as Row)[key], binds));
    const [row] = await run('INSERT INTO ' + table + ' (' + entries.map(([, name]) => name).join(', ') + ') VALUES (' +
      values.join(', ') + ')' + suffix + ' RETURNING *', binds.values, tx);
    return row;
  }

  async function update(table: string, record: { id: string; version: number }, patch: object, now: Date, tx: Tx) {
    const binds = new Binds();
    const sets = Object.entries({ ...patch, updatedAt: now.toISOString() }).map(([key, value]) =>
      TABLES[table][key] + ' = ' + cell(key, value, binds));
    const [row] = await run('UPDATE ' + table + ' SET ' + sets.join(', ') + ', version = version + 1 WHERE id = ' +
      binds.add(record.id) + '::bigint AND version = ' + binds.add(record.version) + '::integer RETURNING *', binds.values, tx);
    if (!row) throw new LeadError(409, 'VERSION_CONFLICT');
    return row;
  }

  async function countsOf(dealId: string, tx: Tx): Promise<DealCounts> {
    const [row] = await run('SELECT (SELECT count(*)::int FROM crm_deal_line_items WHERE deal_id = $1::bigint) AS items, ' +
      '(SELECT count(*)::int FROM crm_deal_contacts WHERE deal_id = $1::bigint) AS contacts', [dealId], tx);
    return { itemCount: Number(row.items), contactCount: Number(row.contacts) };
  }

  return {
    countsOf,

    // A missing deal answers like a foreign one.
    async deal(actor: CrmActor, id: string, tx?: Tx): Promise<Deal> {
      const binds = new Binds();
      const [row] = await run('SELECT * FROM crm_deals WHERE id = ' + binds.add(id) + '::bigint AND ' + dealScope(actor, binds) +
        (tx ? ' FOR UPDATE' : ''), binds.values, tx);
      if (!row) throw new CrmDenied();
      return toDeal(row);
    },

    async byLead(leadId: string, tx: Tx) {
      const [row] = await run('SELECT * FROM crm_deals WHERE source_lead_id = $1::bigint', [leadId], tx);
      return row && toDeal(row);
    },

    async byCreateKey(creatorId: string, key: string, tx: Tx) {
      const [row] = await run('SELECT * FROM crm_deals WHERE created_by = $1::bigint AND create_key = $2 ORDER BY id LIMIT 1', [creatorId, key], tx);
      return row && toDeal(row);
    },

    // Answers nothing when the lead already has its deal.
    async insertDeal(deal: Omit<Deal, 'id'>, tx: Tx) {
      const row = await insert('crm_deals', deal, tx, ' ON CONFLICT (source_lead_id) DO NOTHING');
      return row && toDeal(row);
    },

    // A closed deal keeps its figures even when the settings have changed since.
    async updateDeal(deal: Deal, patch: Partial<Deal>, settings: DealSettings, now: Date, tx: Tx) {
      const next = { ...deal, ...patch };
      const frozen = isClosed(deal.stage) && next.stage === deal.stage;
      const derived = frozen ? {} : deriveDeal(next, settings, await countsOf(deal.id, tx));
      return toDeal(await update('crm_deals', deal, { ...patch, ...derived }, now, tx));
    },

    async blocker(id: string, tx?: Tx): Promise<Blocker> {
      const [row] = await run('SELECT * FROM crm_deal_blockers WHERE id = $1::bigint' + (tx ? ' FOR UPDATE' : ''), [id], tx);
      if (!row) throw new CrmDenied();
      return toBlocker(row);
    },

    insertBlocker: async (blocker: Omit<Blocker, 'id'>, tx: Tx) => toBlocker(await insert('crm_deal_blockers', blocker, tx)),
    updateBlocker: async (blocker: Blocker, patch: Partial<Blocker>, now: Date, tx: Tx) =>
      toBlocker(await update('crm_deal_blockers', blocker, patch, now, tx)),
  };
}

export type DealStore = ReturnType<typeof createDealStore>;

export function publicDeal({ createKey: _key, healthNotifiedAt: _notified, ...deal }: Deal) {
  return {
    ...deal, amount: amountOf(deal.amount), weightedAmount: amountOf(deal.weightedAmount),
    contractAmount: deal.contractAmount === null ? null : amountOf(deal.contractAmount),
  };
}

// For the search and for tools. A deal is usually named after its customer, so the name is cut, and the amount
// appears as its level only.
export const maskedDeal = (deal: Deal) => ({
  id: deal.id, dealCode: deal.dealCode, name: [...redactContactData(deal.name)].slice(0, 2).join('') + '***', stage: deal.stage,
  controlLevel: deal.controlLevel, priorityGrade: deal.priorityGrade, isKeyDeal: deal.isKeyDeal, expectedEndDate: deal.expectedEndDate,
  version: deal.version,
});

export const publicBlocker = ({ noticeKind: _kind, noticeDueAt: _due, ...blocker }: Blocker) => blocker;

// For a colleague of another department. It says nothing about the deal behind the task.
export function assignedBlocker(blocker: Blocker) {
  const { dealId: _deal, nudgedBy: _nudged, ...rest } = publicBlocker(blocker);
  return rest;
}

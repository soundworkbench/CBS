import type { CommentItem, TimelineItem } from '@soundworkbench/workbench-kit';
import {
  isClosed,
  type BlockerPriority,
  type ControlLevel,
  type DealSettings,
  type DealStage,
  type Milestone,
  type PriorityGrade,
} from '../shared/deal-domain';
import type {
  DealActionKey,
  DealBoardStage,
  DealMetadata,
  DealRecord,
  DealTimelineEntry,
} from './api';
import { formatDateTime, formatShortDate, type PillTone } from './lead-helpers';

export const DEAL_STAGE_TONES: Record<DealStage, PillTone> = {
  discovery: 'neutral',
  solution: 'info',
  quote: 'info',
  negotiation: 'warn',
  won: 'ok',
  lost: 'danger',
};

export const DEAL_STAGE_LABELS: Record<DealStage, string> = {
  discovery: '需求确认',
  solution: '方案技术',
  quote: '报价',
  negotiation: '商务谈判',
  won: '赢单',
  lost: '输单',
};

export const CONTROL_LEVEL_LABELS: Record<ControlLevel, string> = {
  company: '公司级',
  department: '部门级',
  self: '自管',
};

export const PRIORITY_GRADE_TONES: Record<PriorityGrade, PillTone> = {
  A: 'danger',
  B: 'warn',
  C: 'info',
  D: 'neutral',
};

export const BLOCKER_PRIORITY_LABELS: Record<BlockerPriority, string> = {
  high: '高优',
  medium: '中优',
  low: '低优',
};

export const BLOCKER_PRIORITY_TONES: Record<BlockerPriority, PillTone> = {
  high: 'danger',
  medium: 'warn',
  low: 'neutral',
};

const FORWARD_ORDER: readonly DealStage[] = ['discovery', 'solution', 'quote', 'negotiation', 'won'];

export function hasDealAction(metadata: DealMetadata | null, action: DealActionKey): boolean {
  return Boolean(metadata?.actions?.includes(action));
}

export function formatDealMoney(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num) || num <= 0) return '¥0';
  if (num >= 10_000) {
    const wan = num / 10_000;
    const fixed = Number.isInteger(wan) ? String(wan) : wan.toFixed(1).replace(/\.0$/, '');
    return `¥${fixed}万`;
  }
  return `¥${Math.round(num).toLocaleString('zh-CN')}`;
}

export function formatExpectedMonth(iso: string | null | undefined): string {
  if (!iso) return '未定';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '未定';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatDealAccountLabel(deal: Pick<DealRecord, 'account' | 'accountId'>): string {
  if (deal.account?.masked) return '受限客户';
  if (deal.account?.name && deal.account.name.trim()) return deal.account.name.trim();
  return `客户 #${deal.accountId}`;
}

export function formatDealOwnerLabel(deal: Pick<DealRecord, 'ownerName'>): string {
  return deal.ownerName?.trim() || '待指定';
}

export function isExpectedInCurrentQuarter(iso: string | null | undefined, now = new Date()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  if (d.getFullYear() !== now.getFullYear()) return false;
  return Math.floor(d.getMonth() / 3) === Math.floor(now.getMonth() / 3);
}

export function nextForwardStage(stage: DealStage, transitions: readonly DealStage[]): DealStage | null {
  if (isClosed(stage)) return null;
  const idx = FORWARD_ORDER.indexOf(stage);
  if (idx < 0 || idx >= FORWARD_ORDER.length - 1) return null;
  const candidate = FORWARD_ORDER[idx + 1];
  return transitions.includes(candidate) ? candidate : null;
}

export function needsPlaybookMilestones(deal: Pick<DealRecord, 'amount'>, settings: DealSettings): boolean {
  return deal.amount > settings.playbook.aboveAmount;
}

export function isMissingPlaybookNodes(
  deal: Pick<DealRecord, 'amount' | 'milestones' | 'stage'>,
  settings: DealSettings,
): boolean {
  if (isClosed(deal.stage)) return false;
  if (!needsPlaybookMilestones(deal, settings)) return false;
  return deal.milestones.length < settings.playbook.steps.length;
}

export function hasReachedTechnicalStep(deal: Pick<DealRecord, 'milestones' | 'stage'>): boolean {
  if (deal.stage === 'quote' || deal.stage === 'negotiation' || deal.stage === 'won') return true;
  const tech = deal.milestones.find(m => m.key === 'technical');
  return Boolean(tech?.done);
}

export function isStuckAtTechnicalStep(deal: Pick<DealRecord, 'milestones' | 'stage'>): boolean {
  if (isClosed(deal.stage)) return false;
  const tech = deal.milestones.find(m => m.key === 'technical');
  if (!tech) return false;
  const market = deal.milestones.find(m => m.key === 'market');
  return !tech.done && (Boolean(market?.done) || deal.stage === 'solution');
}

export function computePipelineSummary(deals: readonly DealRecord[]): {
  totalAmount: number;
  weightedAmount: number;
} {
  let totalAmount = 0;
  let weightedAmount = 0;
  for (const deal of deals) {
    if (deal.stage === 'lost') continue;
    totalAmount += Number(deal.amount) || 0;
    weightedAmount += Number(deal.weightedAmount) || 0;
  }
  return { totalAmount, weightedAmount };
}

export function computeBoardTotals(stages: readonly DealBoardStage[]): {
  totalAmount: number;
  weightedAmount: number;
} {
  let totalAmount = 0;
  let weightedAmount = 0;
  for (const col of stages) {
    if (col.key === 'lost') continue;
    totalAmount += Number(col.amount) || 0;
    weightedAmount += Number(col.weightedAmount) || 0;
  }
  return { totalAmount, weightedAmount };
}

/**
 * Optimistically moves a deal between two Kanban columns and immediately recalculates
 * count, amount, and weightedAmount for both columns (<200ms).
 */
export function recalculateBoardOnMove(
  stages: readonly DealBoardStage[],
  deal: DealRecord,
  toStage: DealStage,
  settings: DealSettings,
): DealBoardStage[] {
  const fromStage = deal.stage;
  if (fromStage === toStage) return [...stages];
  const nextProb = settings.stageProbabilities[toStage] ?? deal.probability;
  const nextWeighted = Math.round(((Number(deal.amount) || 0) * nextProb) / 100);
  const oldWeighted = Number(deal.weightedAmount) || 0;
  const amount = Number(deal.amount) || 0;
  const movedDeal: DealRecord = {
    ...deal,
    stage: toStage,
    probability: nextProb,
    weightedAmount: nextWeighted,
  };

  return stages.map(col => {
    if (col.key === fromStage) {
      return {
        ...col,
        count: Math.max(0, col.count - 1),
        amount: Math.max(0, col.amount - amount),
        weightedAmount: Math.max(0, col.weightedAmount - oldWeighted),
        items: col.items.filter(item => item.id !== deal.id),
      };
    }
    if (col.key === toStage) {
      return {
        ...col,
        count: col.count + 1,
        amount: col.amount + amount,
        weightedAmount: col.weightedAmount + nextWeighted,
        items: [movedDeal, ...col.items.filter(item => item.id !== deal.id)],
      };
    }
    return col;
  });
}

export interface IndustrialKpiSummary {
  openLargeTotalAmount: number;
  techRatioPercent: number;
  missingNodeCount: number;
  activeBlockerCount: number;
}

export function computeIndustrialKpis(
  deals: readonly DealRecord[],
  settings: DealSettings,
  blockerCountByDeal: Readonly<Record<string, number>> = {},
): IndustrialKpiSummary {
  const openLarge = deals.filter(d => !isClosed(d.stage) && needsPlaybookMilestones(d, settings));
  const openLargeTotalAmount = openLarge.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
  const reachedTech = openLarge.filter(hasReachedTechnicalStep).length;
  const techRatioPercent = openLarge.length > 0 ? Math.round((reachedTech / openLarge.length) * 100) : 0;
  const missingNodeCount = openLarge.filter(d => isMissingPlaybookNodes(d, settings)).length;
  const activeBlockerCount = deals.reduce((sum, d) => {
    const count = blockerCountByDeal[d.id] ?? d.openBlockerCount ?? 0;
    return sum + count;
  }, 0);
  return { openLargeTotalAmount, techRatioPercent, missingNodeCount, activeBlockerCount };
}

export function resolveMilestonesForDisplay(
  deal: Pick<DealRecord, 'milestones' | 'amount'>,
  settings: DealSettings,
): Milestone[] {
  if (deal.milestones.length > 0) return deal.milestones;
  if (needsPlaybookMilestones(deal, settings)) {
    return settings.playbook.steps.map(step => ({
      key: step.key,
      label: step.label,
      done: false,
      doneAt: null,
      note: null,
    }));
  }
  return [];
}

const TIMELINE_KIND_LABELS: Record<string, string> = {
  create: '创建商机',
  update: '更新商机',
  stage: '推进阶段',
  reopen: '特批重启',
  mark: '调整重点标记',
  items: '更新意向产品明细',
  contacts: '更新关联联系人',
  milestone: '更新六步推进节点',
  blocker_create: '发起跨部门卡点',
  blocker_nudge: '催办跨部门卡点',
  blocker_resolve: '解决跨部门卡点',
  note: '跟进与评论',
};

export function toDealTimelineItems(entries: readonly DealTimelineEntry[]): TimelineItem[] {
  return entries.map(entry => {
    const kindLabel = TIMELINE_KIND_LABELS[entry.kind] ?? entry.kind;
    const status: TimelineItem['status'] =
      entry.source === 'note'
        ? 'comment'
        : entry.kind === 'reopen' || entry.kind === 'blocker_create'
          ? 'pending'
          : entry.kind === 'blocker_resolve'
            ? 'approved'
            : 'info';
    return {
      id: entry.eventKey,
      status,
      actor: entry.actorId === '0' ? '系统' : entry.actorName?.trim() || '系统',
      role: entry.source === 'lead' ? '线索阶段' : entry.source === 'note' ? '内部评论' : '商机动态',
      time: formatDateTime(entry.at),
      dateTime: entry.at,
      detail: entry.note ? `${kindLabel}：${entry.note}` : kindLabel,
    };
  });
}

export function toDealComments(entries: readonly DealTimelineEntry[]): CommentItem[] {
  return entries
    .filter(entry => entry.source === 'note' && entry.note)
    .map(entry => ({
      id: entry.eventKey,
      authorId: entry.actorId,
      authorName: entry.actorId === '0' ? '系统' : entry.actorName?.trim() || '系统',
      content: entry.note ?? '',
      createdAt: entry.at,
    }));
}

export function formatShortDue(iso: string | null | undefined): string {
  if (!iso) return '未定日期';
  return formatShortDate(iso);
}

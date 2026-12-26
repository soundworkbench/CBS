import type { StatusPillTone } from '@soundworkbench/workbench-kit';

const TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'done', 'cancelled'] as const;
const TASK_STATUS_LABELS: Record<string, string> = {
  todo: '待开始',
  in_progress: '进行中',
  blocked: '已阻塞',
  done: '已完成',
  cancelled: '已取消',
};

const ISSUE_STATUSES = ['open', 'triaged', 'fixing', 'verifying', 'closed'] as const;
const ISSUE_STATUS_LABELS: Record<string, string> = {
  open: '待分诊',
  triaged: '已定级',
  fixing: '整改中',
  verifying: '验证中',
  closed: '已闭环',
};
const ISSUE_ALLOWED_TRANSITIONS: Record<string, readonly string[]> = {
  open: ['triaged', 'fixing', 'closed'],
  triaged: ['fixing', 'open', 'closed'],
  fixing: ['verifying', 'triaged', 'open'],
  verifying: ['closed', 'fixing'],
  closed: ['open'],
};

const RISK_STATUSES = ['monitoring', 'mitigating', 'triggered', 'closed'] as const;
const RISK_STATUS_LABELS: Record<string, string> = {
  monitoring: '监控中',
  mitigating: '缓解中',
  triggered: '已触发',
  closed: '已关闭',
};

const REQ_STATUSES = ['待评审', '已规划', '开发中', '已验证', 'pending_requester_acceptance', '已发布'] as const;
function reqStatusLabel(value: string): string {
  return value === 'pending_requester_acceptance' ? '待提出人验收' : value;
}

export const STANDUP_TASK_PRIORITIES = ['P0', 'P1', 'P2'] as const;
export type StandupTaskPriority = (typeof STANDUP_TASK_PRIORITIES)[number];
export const STANDUP_TASK_PRIORITY_LABELS: Record<StandupTaskPriority, string> = {
  P0: 'P0 紧急',
  P1: 'P1 高优',
  P2: 'P2 常规',
};

export type StandupKind = 'task' | 'issue' | 'risk' | 'requirement' | 'review';
export type StandupManagedStatus = 'default' | 'pinned' | 'excluded' | 'unmanaged';
export type StandupHealth = 'green' | 'yellow' | 'red';
export type StandupMode = 'focus' | 'all' | 'must_talk';
export type StandupLayout = 'single' | 'double';
export type StandupKpiFilter = 'all' | 'pending' | 'passed' | 'must_talk' | 'blocked_high' | 'recent_24h' | 'focused';

export interface StandupProductLine {
  code: string;
  label: string;
  projectCount: number;
}

export interface StandupSettings {
  weekStart: string;
  focusItems: string[];
  pinnedProjectIds: string[];
  excludedProjectIds: string[];
  lockVersion: number;
}

export interface StandupCandidate {
  projectId: string;
  projectName: string;
  managedStatus: StandupManagedStatus;
}

export interface StandupStageItem {
  key: string;
  stage: string;
  status: string;
  total: number;
  done: number;
}

export interface StandupItem {
  entityType: StandupKind;
  entityId: string;
  projectId: string;
  lockVersion: number;
  title: string;
  status: string;
  ownerName: string;
  dueDate: string | null;
  overdue: boolean;
  priority: string;
  severity: string;
  riskLevel: string;
  isMustTalk: boolean;
  passedToday: boolean;
  isClosed: boolean;
  focusReasons: string[];
  nodeKey?: string;
  note?: string;
}

export interface StandupProjectCardData {
  projectId: string;
  projectName: string;
  managedStatus: StandupManagedStatus;
  stages: StandupStageItem[];
  items: StandupItem[];
  health: StandupHealth;
  planCompletionRate: number | null;
  warningLevel: string;
  focusReasons: string[];
  collapsed: boolean;
}

export interface StandupPersonSummary {
  ownerName: string;
  total: number;
  mustTalk: number;
  overdue: number;
  pending: number;
}

export interface StandupBoardData {
  today: string;
  lineCode: string;
  productLines: StandupProductLine[];
  settings: StandupSettings;
  candidates: StandupCandidate[];
  projects: StandupProjectCardData[];
  kpis: {
    projects: number;
    red: number;
    overdue: number;
    mustTalk: number;
    passed: number;
    pending: number;
  };
  people: StandupPersonSummary[];
  capabilities: {
    canWrite: boolean;
    canManageStandup: boolean;
  };
}

export interface StandupComment {
  id: number;
  authorName: string;
  body: string;
  createdAt: string;
}

export const STANDUP_KIND_LABELS: Record<StandupKind, string> = {
  issue: '问题',
  requirement: '需求',
  risk: '风险',
  task: '任务',
  review: '评审',
};

export const STANDUP_HEALTH_META: Record<StandupHealth, { label: string; tone: StatusPillTone }> = {
  green: { label: '正常', tone: 'ok' },
  yellow: { label: '关注', tone: 'warn' },
  red: { label: '预警', tone: 'danger' },
};

export const STANDUP_LINE_STORAGE_KEY = 'rd.standup.line.v1';

export function standupItemKey(item: Pick<StandupItem, 'entityType' | 'entityId'>): string {
  return `${item.entityType}:${item.entityId}`;
}

export function statusLabelForItem(kind: StandupKind, status: string): string {
  if (kind === 'task') return TASK_STATUS_LABELS[status] ?? status;
  if (kind === 'issue') return ISSUE_STATUS_LABELS[status] ?? status;
  if (kind === 'risk') return RISK_STATUS_LABELS[status] ?? status;
  if (kind === 'requirement') return reqStatusLabel(status);
  const reviewMap: Record<string, string> = {
    pending: '待启动',
    pre_review: '待评审',
    in_progress: '评审中',
    reviewing: '评审中',
    blocked: '已阻塞',
    finished: '已通过',
    done: '已通过',
    completed: '已通过',
    skipped: '已裁剪',
  };
  return reviewMap[status] ?? status;
}

export function statusToneForItem(item: StandupItem): StatusPillTone {
  if (item.passedToday) return 'quiet';
  if (item.status === 'blocked' || item.status === 'triggered' || item.overdue) return 'danger';
  if (item.status === 'in_progress' || item.status === 'fixing' || item.status === 'mitigating' || item.status === '开发中') {
    return 'info';
  }
  if (item.status === 'verifying' || item.status === 'pre_review' || item.status === 'pending_requester_acceptance') {
    return 'warn';
  }
  if (item.status === 'done' || item.status === 'closed' || item.status === 'finished' || item.status === '已发布') {
    return 'ok';
  }
  return 'neutral';
}

export function statusOptionsForItem(kind: StandupKind, currentStatus: string): Array<{ value: string; label: string }> {
  if (kind === 'task') {
    return TASK_STATUSES.map(value => ({ value, label: TASK_STATUS_LABELS[value] }));
  }
  if (kind === 'issue') {
    const allowed = ISSUE_ALLOWED_TRANSITIONS[currentStatus] ?? ISSUE_STATUSES;
    const set = new Set<string>([currentStatus, ...allowed]);
    return ISSUE_STATUSES.filter(v => set.has(v)).map(value => ({
      value,
      label: ISSUE_STATUS_LABELS[value],
    }));
  }
  if (kind === 'risk') {
    return RISK_STATUSES.map(value => ({ value, label: RISK_STATUS_LABELS[value] }));
  }
  if (kind === 'requirement') {
    return REQ_STATUSES.map(value => ({ value, label: reqStatusLabel(value) }));
  }
  return [];
}

export function isBlockedOrHighPriority(item: StandupItem): boolean {
  return (
    item.status === 'blocked' ||
    item.overdue ||
    item.priority === 'P0' ||
    item.severity === 'S0' ||
    item.severity === 'S1' ||
    item.riskLevel === 'high'
  );
}

export function isRecentOrDueToday(item: StandupItem, today: string): boolean {
  return item.dueDate === today || item.passedToday || item.focusReasons.includes('今日到期');
}

export function sortStandupItems(items: readonly StandupItem[]): StandupItem[] {
  return [...items].sort((a, b) => {
    if (a.passedToday !== b.passedToday) return Number(a.passedToday) - Number(b.passedToday);
    if (a.isMustTalk !== b.isMustTalk) return Number(b.isMustTalk) - Number(a.isMustTalk);
    if (a.overdue !== b.overdue) return Number(b.overdue) - Number(a.overdue);
    const aBlocked = Number(isBlockedOrHighPriority(a));
    const bBlocked = Number(isBlockedOrHighPriority(b));
    if (aBlocked !== bBlocked) return bBlocked - aBlocked;
    if (a.focusReasons.length !== b.focusReasons.length) return b.focusReasons.length - a.focusReasons.length;
    return a.entityId.localeCompare(b.entityId, 'zh-CN', { numeric: true });
  });
}

export function isDeliveryProject(projectName: string, templateName?: string): boolean {
  const text = `${projectName} ${templateName ?? ''}`;
  return /交付|定制|客制|实施|订单/.test(text);
}

export function readStoredStandupLine(): string | undefined {
  try {
    const val = localStorage.getItem(STANDUP_LINE_STORAGE_KEY)?.trim();
    return val || undefined;
  } catch {
    return undefined;
  }
}

export function writeStoredStandupLine(lineCode: string): void {
  try {
    localStorage.setItem(STANDUP_LINE_STORAGE_KEY, lineCode);
  } catch {
    // ignore storage errors
  }
}

export function recomputeBoardMetrics(board: StandupBoardData): StandupBoardData {
  let mustTalk = 0;
  let passed = 0;
  let pending = 0;
  let overdue = 0;
  const peopleMap = new Map<string, StandupPersonSummary>();

  const projects = board.projects.map(project => {
    const itemReasons = new Set<string>();
    for (const item of project.items) {
      const person = peopleMap.get(item.ownerName) ?? {
        ownerName: item.ownerName,
        total: 0,
        mustTalk: 0,
        overdue: 0,
        pending: 0,
      };
      person.total++;
      if (item.isMustTalk) {
        person.mustTalk++;
        mustTalk++;
      }
      if (item.overdue) {
        person.overdue++;
        overdue++;
      }
      if (item.passedToday) {
        passed++;
      } else if (item.focusReasons.length > 0) {
        person.pending++;
        pending++;
        item.focusReasons.forEach(r => itemReasons.add(r));
      }
      peopleMap.set(item.ownerName, person);
    }
    const collapsed =
      project.health === 'green' &&
      project.managedStatus !== 'pinned' &&
      itemReasons.size === 0 &&
      !project.items.some(i => i.isMustTalk);
    return { ...project, collapsed };
  });

  return {
    ...board,
    projects,
    kpis: { ...board.kpis, mustTalk, passed, pending, overdue },
    people: [...peopleMap.values()].sort((a, b) => b.pending - a.pending),
  };
}

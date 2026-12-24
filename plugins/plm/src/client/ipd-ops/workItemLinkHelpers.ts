import {
  IPD_ISSUE_STATUS_LABELS,
  IPD_RISK_STATUS_LABELS,
  IPD_TASK_STATUS_LABELS,
  type IpdIssueStatus,
  type IpdLinkEntityType,
  type IpdRiskStatus,
  type IpdTaskStatus,
  type IpdWorkItemLink,
} from '../../shared/ipd-ops/index';
import type { SemanticTone } from './sharedStyles';

export const LINK_ENTITY_LABELS: Record<IpdLinkEntityType, string> = {
  task: '研发任务',
  risk: '项目风险',
  issue: '问题缺陷',
};

export const LINK_ENTITY_SHORT_LABELS: Record<IpdLinkEntityType, string> = {
  task: '任务',
  risk: '风险',
  issue: '问题',
};

export const LINK_ENTITY_TONES: Record<IpdLinkEntityType, SemanticTone> = {
  task: 'info',
  risk: 'warning',
  issue: 'danger',
};

export function linkStatusLabel(entityType: IpdLinkEntityType, status: string): string {
  if (entityType === 'task') {
    return IPD_TASK_STATUS_LABELS[status as IpdTaskStatus] ?? status;
  }
  if (entityType === 'risk') {
    return IPD_RISK_STATUS_LABELS[status as IpdRiskStatus] ?? status;
  }
  return IPD_ISSUE_STATUS_LABELS[status as IpdIssueStatus] ?? status;
}

export function linkStatusTone(entityType: IpdLinkEntityType, status: string): SemanticTone {
  if (entityType === 'task') {
    if (status === 'done') return 'success';
    if (status === 'blocked') return 'danger';
    if (status === 'in_progress') return 'info';
    return 'neutral';
  }
  if (entityType === 'risk') {
    if (status === 'closed') return 'success';
    if (status === 'triggered') return 'danger';
    if (status === 'mitigating') return 'info';
    return 'warning';
  }
  if (status === 'closed' || status === '已关闭') return 'success';
  if (status === 'open') return 'danger';
  if (status === 'triaged') return 'warning';
  return 'info';
}

export function isWorkItemClosed(entityType: IpdLinkEntityType, status: unknown): boolean {
  if (entityType === 'task') return status === 'done' || status === 'cancelled';
  return status === 'closed' || (entityType === 'issue' && status === '已关闭');
}

export function currentReturnPath(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const pathname = window.location.pathname;
  if (!pathname.startsWith('/plm/') && pathname !== '/plm') return undefined;
  const params = new URLSearchParams(window.location.search);
  params.delete('from');
  const qs = params.toString();
  return `${pathname}${qs ? `?${qs}` : ''}`;
}

export function readSafeFromPath(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('from')?.trim();
  if (!raw || !raw.startsWith('/plm/') || raw.startsWith('//')) return null;
  return raw;
}

export function buildWorkItemHref(
  link: Pick<IpdWorkItemLink, 'entityType' | 'entityId' | 'code'>,
  fromPath?: string,
): string {
  const params = new URLSearchParams();
  let basePath = '/plm/ipd/tasks';
  if (link.entityType === 'task') {
    basePath = '/plm/ipd/tasks';
    if (link.code) params.set('taskCode', link.code);
  } else if (link.entityType === 'risk') {
    basePath = '/plm/ipd/risks';
    params.set('riskId', String(link.entityId));
  } else {
    basePath = '/plm/ipd/issues';
    params.set('issueId', String(link.entityId));
  }
  if (fromPath && fromPath.startsWith('/plm/') && !fromPath.startsWith('//')) {
    params.set('from', fromPath);
  }
  return `${basePath}?${params.toString()}`;
}

export function extractUnclosedLinksError(err: unknown): IpdWorkItemLink[] | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as Record<string, any>;
  const details = e.details && typeof e.details === 'object' ? e.details : e;
  const hasUnclosed = details?.hasUnclosedLinks === true || e.code === 'UNCLOSED_LINKS';
  const list = Array.isArray(details?.unclosedLinks)
    ? (details.unclosedLinks as IpdWorkItemLink[])
    : Array.isArray(e.unclosedLinks)
      ? (e.unclosedLinks as IpdWorkItemLink[])
      : null;
  if (hasUnclosed && list && list.length > 0) return list;
  return null;
}

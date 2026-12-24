import type React from 'react';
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

export type PillTone = 'danger' | 'warn' | 'info' | 'ok' | 'quiet';

export const LINK_ENTITY_TYPE_LABELS: Record<IpdLinkEntityType, string> = {
  task: '研发任务',
  risk: '项目风险',
  issue: '问题缺陷',
};

export const LINK_ENTITY_TYPE_TONES: Record<IpdLinkEntityType, PillTone> = {
  task: 'info',
  risk: 'warn',
  issue: 'danger',
};

export function linkStatusDisplay(
  entityType: IpdLinkEntityType,
  status: string,
): { label: string; tone: PillTone } {
  if (entityType === 'task') {
    const label = IPD_TASK_STATUS_LABELS[status as IpdTaskStatus] ?? status;
    const tone: PillTone =
      status === 'done' ? 'ok'
        : status === 'blocked' ? 'danger'
          : status === 'in_progress' ? 'info'
            : 'quiet';
    return { label, tone };
  }
  if (entityType === 'risk') {
    const label = IPD_RISK_STATUS_LABELS[status as IpdRiskStatus] ?? status;
    const tone: PillTone =
      status === 'closed' ? 'ok'
        : status === 'triggered' ? 'danger'
          : status === 'mitigating' ? 'info'
            : 'warn';
    return { label, tone };
  }
  const label = IPD_ISSUE_STATUS_LABELS[status as IpdIssueStatus] ?? status;
  const tone: PillTone =
    status === 'closed' || status === '已关闭' ? 'ok'
      : status === 'open' ? 'danger'
        : status === 'triaged' ? 'warn'
          : 'info';
  return { label, tone };
}

export function safeInternalReturnPath(from?: string | null): string | null {
  if (!from) return null;
  const trimmed = from.trim();
  if (!/^\/(?:plm|rd)\/ipd\/[a-z0-9/?=&%._-]+$/i.test(trimmed)) return null;
  if (trimmed.includes('//')) return null;
  return trimmed;
}

export function buildWorkItemSelfPath(
  entityType: IpdLinkEntityType,
  entityId: number,
  code?: string,
): string {
  if (entityType === 'task') {
    return code
      ? `/plm/ipd/tasks?taskCode=${encodeURIComponent(code)}`
      : `/plm/ipd/tasks?taskId=${encodeURIComponent(String(entityId))}`;
  }
  if (entityType === 'risk') {
    return `/plm/ipd/risks?riskId=${encodeURIComponent(String(entityId))}`;
  }
  return `/plm/ipd/issues?issueId=${encodeURIComponent(String(entityId))}`;
}

export function buildWorkItemHref(
  link: Pick<IpdWorkItemLink, 'entityType' | 'entityId' | 'code'>,
  fromPath?: string | null,
): string {
  const base = buildWorkItemSelfPath(link.entityType, link.entityId, link.code);
  const safeFrom = safeInternalReturnPath(fromPath);
  if (!safeFrom) return base;
  return `${base}&from=${encodeURIComponent(safeFrom)}`;
}

export function handleWorkItemLinkClick(
  event: React.MouseEvent<HTMLAnchorElement>,
  href: string,
  onNavigatePath?: (path: string) => void,
): void {
  if (!onNavigatePath) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  onNavigatePath(href);
}

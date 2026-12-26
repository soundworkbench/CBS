import { reviewNodeCommentId } from '../../../shared/collab-ops/reviewNode';
import { requestIpdAction } from '../../ipd/ipdEngineApi';
import type { StandupBoardData, StandupComment, StandupItem, StandupKind, StandupSettings } from './standupTypes';

export async function fetchStandupBoard(lineCode?: string, signal?: AbortSignal): Promise<StandupBoardData> {
  return requestIpdAction<StandupBoardData>({
    action: 'ipdStandupBoardGet',
    method: 'GET',
    params: lineCode ? { lineCode } : undefined,
    signal,
  });
}

export async function saveStandupFocusApi(input: {
  lineCode: string;
  lockVersion: number;
  weekStart?: string;
  focusItems: string[];
}): Promise<{ lineCode: string } & StandupSettings> {
  return requestIpdAction({
    action: 'ipdStandupFocusSave',
    method: 'POST',
    data: input,
  });
}

export async function saveStandupScopeApi(input: {
  lineCode: string;
  lockVersion: number;
  pinnedProjectIds: string[];
  excludedProjectIds: string[];
}): Promise<{ lineCode: string } & StandupSettings> {
  return requestIpdAction({
    action: 'ipdStandupScopeSave',
    method: 'POST',
    data: input,
  });
}

export async function markStandupItemApi(input: {
  entityType: StandupKind;
  entityId: string;
  projectId: string;
  isMustTalk?: boolean;
  passedToday?: boolean;
}): Promise<{
  entityType: StandupKind;
  entityId: string;
  projectId: string;
  isMustTalk: boolean;
  passedToday: boolean;
}> {
  return requestIpdAction({
    action: 'ipdStandupItemMark',
    method: 'POST',
    data: input,
  });
}

export async function batchMarkStandupApi(input: {
  action: 'clean_closed_must_talk' | 'reset_today_passed';
  lineCode: string;
}): Promise<{ lineCode: string; changed: number }> {
  return requestIpdAction({
    action: 'ipdStandupItemMark',
    method: 'POST',
    data: input,
  });
}

export async function quickUpdateStandupItemApi(input: {
  entityType: StandupKind;
  entityId: string;
  projectId: string;
  lockVersion: number;
  patch?: Record<string, unknown>;
  comment?: string;
}): Promise<{
  projectId: string;
  entityType: StandupKind;
  entityId: string;
  lockVersion: number;
  commentId?: number;
}> {
  return requestIpdAction({
    action: 'ipdStandupItemQuickUpdate',
    method: 'POST',
    data: input,
  });
}

export async function createStandupActionApi(input: {
  projectId: string;
  title: string;
  phase?: string;
  description?: string | null;
  priority?: 'P0' | 'P1' | 'P2';
  taskType?: 'dev' | 'test_submit' | 'review_action' | 'milestone_sub';
  assigneeName?: string;
  plannedEnd?: string | null;
  isMustTalk?: boolean;
}): Promise<{
  projectId: string;
  entityType: 'task';
  entityId: string;
  isMustTalk: boolean;
  lockVersion: number;
  title: string;
}> {
  return requestIpdAction({
    action: 'ipdStandupActionCreate',
    method: 'POST',
    data: input,
  });
}

export async function fetchStandupItemComments(item: StandupItem, signal?: AbortSignal): Promise<StandupComment[]> {
  let entityType: string;
  let entityId: string;
  let prefix: string | null = null;
  if (item.entityType === 'review') {
    if (!item.nodeKey) return [];
    entityType = 'review_node';
    entityId = reviewNodeCommentId(item.projectId, item.nodeKey);
  } else if (item.entityType === 'task' || item.entityType === 'issue') {
    entityType = item.entityType;
    entityId = item.entityId;
  } else {
    entityType = 'project';
    entityId = item.projectId;
    prefix = `【${item.entityType === 'risk' ? '风险' : '需求'}#${item.entityId}】`;
  }

  const res = await requestIpdAction<{ items?: StandupComment[] }>({
    action: 'commentsList',
    method: 'GET',
    params: { entityType, entityId, page: 1, pageSize: 30 },
    signal,
  });
  const list = Array.isArray(res?.items) ? res.items : [];
  return prefix ? list.filter(c => typeof c.body === 'string' && c.body.includes(prefix)) : list;
}

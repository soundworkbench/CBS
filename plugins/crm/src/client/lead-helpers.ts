import type { TimelineItem } from '@soundworkbench/workbench-kit';
import type { StatusPillProps } from '@soundworkbench/workbench-kit/patterns';
import { LEAD_STAGES, type LeadIntent, type LeadStatus } from '../shared/lead-domain';
import type { CrmRole } from '../shared/roles';
import type { LeadEventRecord } from './api';

export type PillTone = NonNullable<StatusPillProps['tone']>;

type ScopeLabelEntry = string | { zh?: string; en?: string };

interface WorkbenchOrgGlobal {
  __WORKBENCH_ORG__?: {
    ownerLineLabels?: Record<string, ScopeLabelEntry>;
  };
}

export function resolveScopeLabel(code: string | null | undefined): string {
  const raw = typeof code === 'string' ? code.trim() : '';
  if (!raw) return '';
  const labels = (globalThis as WorkbenchOrgGlobal).__WORKBENCH_ORG__?.ownerLineLabels;
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) {
    return raw;
  }
  let entry: ScopeLabelEntry | undefined = Object.prototype.hasOwnProperty.call(labels, raw)
    ? labels[raw]
    : undefined;
  if (entry === undefined) {
    const lowered = raw.toLowerCase();
    for (const [key, value] of Object.entries(labels)) {
      if (key.trim().toLowerCase() === lowered) {
        entry = value;
        break;
      }
    }
  }
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    if (trimmed) return trimmed;
  } else if (entry && typeof entry === 'object') {
    const preferred =
      typeof entry.zh === 'string' && entry.zh.trim()
        ? entry.zh.trim()
        : typeof entry.en === 'string' && entry.en.trim()
          ? entry.en.trim()
          : '';
    if (preferred) return preferred;
  }
  return raw;
}

export const STAGE_LABELS: Record<LeadStatus, string> = Object.fromEntries(
  LEAD_STAGES.map(stage => [stage.status, stage.label]),
) as Record<LeadStatus, string>;

export const STAGE_TONES: Record<LeadStatus, PillTone> = {
  pending_triage: 'warn',
  pending_dispatch: 'info',
  assigned: 'info',
  following: 'ok',
  qualified: 'ok',
  converted: 'ok',
  closed: 'quiet',
};

export const INTENT_LABELS: Record<LeadIntent, string> = {
  high: '高意向',
  medium: '中意向',
  low: '低意向',
};

export const REGISTRY_LABELS: Record<string, { label: string; tone: PillTone }> = {
  unverified: { label: '未核验', tone: 'neutral' },
  verified: { label: '已核验一致', tone: 'ok' },
  mismatch: { label: '主体信息不一致', tone: 'warn' },
  not_found: { label: '未查到登记主体', tone: 'danger' },
};

const APPROVER_ROLES: readonly CrmRole[] = ['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead'];
const CONFIRMER_ROLES: readonly CrmRole[] = ['crm_admin', 'crm_mgmt', 'crm_marketing'];
const ROUTER_ROLES: readonly CrmRole[] = [...APPROVER_ROLES, 'crm_marketing'];
const STAGE_ROLES: readonly CrmRole[] = [...APPROVER_ROLES, 'crm_sales'];
const EDITOR_ROLES: readonly CrmRole[] = [...ROUTER_ROLES, 'crm_sales', 'crm_ops_channel'];

export function canMarketConfirm(roles: readonly CrmRole[]): boolean {
  return roles.some(role => CONFIRMER_ROLES.includes(role));
}

export function canLeaderReassign(roles: readonly CrmRole[]): boolean {
  return roles.some(role => APPROVER_ROLES.includes(role));
}

export function canEditLead(roles: readonly CrmRole[]): boolean {
  return roles.some(role => EDITOR_ROLES.includes(role));
}

export function canAdvanceLead(roles: readonly CrmRole[], status: LeadStatus): boolean {
  if (status === 'pending_triage' || status === 'pending_dispatch') {
    return roles.some(role => ROUTER_ROLES.includes(role));
  }
  return roles.some(role => STAGE_ROLES.includes(role));
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatShortDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const EVENT_LABELS: Record<string, { title: string; status: TimelineItem['status'] }> = {
  create: { title: '新建线索', status: 'info' },
  asr_extract: { title: '语音转写预填', status: 'info' },
  multimodal_capture: { title: '图文多模态预填', status: 'info' },
  callback: { title: '24h 回访合并', status: 'comment' },
  callback_review_required: { title: '超 24h 回访待复核', status: 'pending' },
  duplicate_review_required: { title: '重复手机号待复核', status: 'pending' },
  market_confirm: { title: '市场初审确认', status: 'approved' },
  leader_reassign: { title: '组长改派', status: 'comment' },
  stage: { title: '阶段流转', status: 'comment' },
  score: { title: '重新评分', status: 'info' },
  route: { title: '线索路由', status: 'info' },
  registry_verify: { title: '主体工商核验', status: 'approved' },
  convert: { title: '原地转化为商机', status: 'approved' },
};

function summarizeEventPayload(kind: string, payload: Record<string, unknown>): string {
  if (kind === 'stage') {
    const from = typeof payload.from === 'string' ? (STAGE_LABELS[payload.from as LeadStatus] ?? payload.from) : '';
    const to = typeof payload.to === 'string' ? (STAGE_LABELS[payload.to as LeadStatus] ?? payload.to) : '';
    const reason = typeof payload.reason === 'string' && payload.reason ? `（原因：${payload.reason}）` : '';
    return from && to ? `${from} → ${to}${reason}` : `阶段变更${reason}`;
  }
  if (kind === 'leader_reassign') {
    const reason = typeof payload.reason === 'string' ? payload.reason : '';
    const toObj = payload.to as { ownerId?: string } | undefined;
    return `改派至成员 ${toObj?.ownerId ?? '—'}${reason ? ` · 原因：${reason}` : ''}`;
  }
  if (kind === 'market_confirm') {
    const source = typeof payload.source === 'string' ? payload.source : '';
    return `确认来源：${source || '沿用原来源'}，已进入待分派`;
  }
  if (kind === 'registry_verify') {
    const status = typeof payload.registryStatus === 'string' ? payload.registryStatus : 'unverified';
    return `核验结果：${REGISTRY_LABELS[status]?.label ?? status}`;
  }
  if (kind === 'convert') {
    return `已生成商机 ${String(payload.dealId ?? '')}`;
  }
  if (kind === 'score') {
    return `评分更新为 ${String(payload.score ?? '—')} 分（${String(payload.grade ?? '—')} 级）`;
  }
  if (typeof payload.company === 'string' && payload.company) {
    return `主体：${payload.company}`;
  }
  return EVENT_LABELS[kind]?.title ?? kind;
}

export function mapLeadEventsToTimeline(events: readonly LeadEventRecord[]): TimelineItem[] {
  return events.map(event => {
    const meta = EVENT_LABELS[event.kind] ?? { title: event.kind, status: 'info' as const };
    return {
      id: event.id,
      status: meta.status,
      actor: `成员 #${event.actorId}`,
      role: meta.title,
      time: formatDateTime(event.createdAt),
      dateTime: event.createdAt,
      detail: summarizeEventPayload(event.kind, event.payload ?? {}),
    };
  });
}

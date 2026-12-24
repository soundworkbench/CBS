import type { TimelineItem } from '@soundworkbench/workbench-kit';
import type { StatusPillProps } from '@soundworkbench/workbench-kit/patterns';
import {
  DISPOSITIONS, isReferralSource, LEAD_STAGES, type LeadGrade, type LeadIntent, type LeadStatus,
} from '../shared/lead-domain';
import { channelItems, defaultChannels, type LeadChannels } from '../shared/lead-channels';
import type { CrmRole } from '../shared/roles';
import type { LeadEventRecord, LeadRecord } from './api';
import type { LeadDispositionKind } from './components/LeadDisposition';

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

const RAW_UNDERSCORE_CODE_RE = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+$/;

export function formatProductLineLabel(code: string | null | undefined): string {
  const resolved = resolveScopeLabel(code);
  if (!resolved) return '未指定产线';
  if (RAW_UNDERSCORE_CODE_RE.test(resolved)) return '默认产线';
  return resolved;
}

export function channelOptions(channels?: LeadChannels, includeDisabled = false) {
  return channelItems(channels, includeDisabled).map(item => ({
    value: item.code, label: item.groupLabel + ' / ' + item.label,
  }));
}

const ENTRY_ONLY_SOURCES = new Set([
  '电话录音',
  '语音录入',
  '语音预填',
  '多渠道录入',
  '图文预填',
  'asr_extract',
  'multimodal_capture',
]);

// Only used for records stored before channel codes were introduced.
const CHANNEL_CATEGORY_MAP: Record<string, string> = {
  官网咨询: '线上获客', 行业媒体: '线上获客', 展会: '线下活动', 客户介绍: '老客转介',
  员工推荐: '老客转介', 合作伙伴推荐: '生态合作', 主动录入: '主动开发',
};

const FALLBACK_CHANNEL_LABELS: Record<string, string> = {
  customer_referral: '客户介绍',
  partner_referral: '合作伙伴推荐',
  employee_referral: '员工推荐',
  referral: '客户介绍',
};

export function formatTwoLevelChannel(
  source: string | null | undefined,
  channelCategory?: string | null,
  channels: LeadChannels = defaultChannels,
): string {
  const raw = typeof source === 'string' ? source.trim() : '';
  if (!raw || ENTRY_ONLY_SOURCES.has(raw)) {
    return '待确认渠道 / 主动开发';
  }
  const group = channels.groups.find(group => group.items.some(item => item.code === raw));
  if (group) {
    const item = group.items.find(entry => entry.code === raw);
    return group.groupLabel + ' / ' + (channels.labelByCode[raw] ?? item?.label ?? raw);
  }
  const fallbackLabel = FALLBACK_CHANNEL_LABELS[raw.toLowerCase()] ?? (isReferralSource(raw) ? '客户介绍' : undefined);
  const resolved = fallbackLabel ?? resolveScopeLabel(raw);
  const label = RAW_UNDERSCORE_CODE_RE.test(resolved) ? '主动录入' : resolved;
  if (label.includes('/') || label.includes('·')) return label;
  const category = (channelCategory && channelCategory.trim()) || CHANNEL_CATEGORY_MAP[label] || '综合渠道';
  return `${category} / ${label}`;
}

export function inferEntryMethodLabel(
  lead: Pick<LeadRecord, 'entryMethod' | 'source'>,
  events?: readonly LeadEventRecord[],
): string {
  if (lead.entryMethod && lead.entryMethod.trim()) return lead.entryMethod.trim();
  if (events?.some(ev => ev.kind === 'asr_extract')) return '语音预填';
  if (events?.some(ev => ev.kind === 'multimodal_capture')) return '图文预填';
  if (events?.some(ev => ev.kind === 'callback')) return '客户回访';
  if (lead.source === '语音录入' || lead.source === '电话录音') return '语音预填';
  if (lead.source === '多渠道录入') return '图文预填';
  return '标准输入';
}

// A database ID never stands in for a name.
export function formatOwnerLabel(lead: Pick<LeadRecord, 'ownerName'>): string {
  return lead.ownerName?.trim() || '待指定';
}

/** Original recordings and pictures behind a lead. A plain typed lead has none. */
export function leadAttachments(lead: Pick<LeadRecord, 'audioUrl' | 'source'>, events: readonly LeadEventRecord[]) {
  const types = events.flatMap(event => Array.isArray(event.payload?.fragments)
    ? (event.payload.fragments as Array<{ type?: string; reference?: string | null }>)
      .filter(part => part.reference || event.kind === 'asr_extract').map(part => part.type) : []);
  return {
    voice: Boolean(lead.audioUrl) || events.some(event => event.kind === 'asr_extract') || types.includes('voice'),
    image: types.includes('image'),
  };
}

export type DateRangePreset = '' | 'today' | '7d' | '30d' | 'quarter' | 'custom';

export const DATE_RANGE_OPTIONS: ReadonlyArray<{ value: DateRangePreset; label: string }> = [
  { value: '', label: '全部时间' },
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'quarter', label: '本季度' },
  { value: 'custom', label: '自定义日期范围' },
];

export function matchesDateRange(
  isoTimestamp: string | null | undefined,
  preset: DateRangePreset,
  dateFrom?: string,
  dateTo?: string,
  now: Date = new Date(),
): boolean {
  if (!preset) return true;
  if (!isoTimestamp) return false;
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return false;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const endOfToday = startOfToday + 86_400_000 - 1;

  if (preset === 'today') {
    return ts >= startOfToday && ts <= endOfToday;
  }
  if (preset === '7d') {
    return ts >= startOfToday - 6 * 86_400_000 && ts <= endOfToday;
  }
  if (preset === '30d') {
    return ts >= startOfToday - 29 * 86_400_000 && ts <= endOfToday;
  }
  if (preset === 'quarter') {
    const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
    const qStart = new Date(now.getFullYear(), qStartMonth, 1).getTime();
    return ts >= qStart && ts <= endOfToday;
  }
  if (preset === 'custom') {
    if (dateFrom) {
      const fromTs = Date.parse(`${dateFrom}T00:00:00`);
      if (!Number.isNaN(fromTs) && ts < fromTs) return false;
    }
    if (dateTo) {
      const toTs = Date.parse(`${dateTo}T23:59:59.999`);
      if (!Number.isNaN(toTs) && ts > toTs) return false;
    }
    return true;
  }
  return true;
}

export const GRADE_TONES: Record<LeadGrade, PillTone> = {
  S: 'danger',
  A: 'warn',
  B: 'info',
  C: 'neutral',
};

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
  nurturing: 'neutral',
  invalid: 'quiet',
  voided: 'quiet',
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

/** What the drawer menu and the bulk bar may offer. The server decides again on every write. */
export function dispositionsFor(
  roles: readonly CrmRole[],
  leads: ReadonlyArray<Pick<LeadRecord, 'status'>>,
  transitions: Partial<Record<LeadStatus, LeadStatus[]>>,
): LeadDispositionKind[] {
  const kinds: LeadDispositionKind[] = DISPOSITIONS.filter(target =>
    leads.some(lead => canAdvanceLead(roles, lead.status) && (transitions[lead.status]?.includes(target) ?? false)));
  if (leads.length && roles.includes('crm_admin')) kinds.push('delete');
  return kinds;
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
  lead_update: { title: '更新首通纪要与建议', status: 'comment' },
  convert: { title: '原地转化为商机', status: 'approved' },
  soft_delete: { title: '软删除线索', status: 'comment' },
  sla_owner_reminder: { title: '首通超时提醒', status: 'pending' },
  sla_leader_reminder: { title: '超时升级提醒', status: 'pending' },
};

function summarizeEventPayload(kind: string, payload: Record<string, unknown>, receiverName?: string | null): string {
  if (kind === 'lead_update' && Array.isArray(payload.contactFields)) return '已补充联系方式';
  if (kind === 'stage') {
    const from = typeof payload.from === 'string' ? (STAGE_LABELS[payload.from as LeadStatus] ?? payload.from) : '';
    const to = typeof payload.to === 'string' ? (STAGE_LABELS[payload.to as LeadStatus] ?? payload.to) : '';
    const reason = typeof payload.reason === 'string' && payload.reason ? `（原因：${payload.reason}）` : '';
    return from && to ? `${from} → ${to}${reason}` : `阶段变更${reason}`;
  }
  if (kind === 'leader_reassign') {
    const reason = typeof payload.reason === 'string' ? payload.reason : '';
    return `${receiverName ? `改派至 ${receiverName}` : '已改派负责人'}${reason ? ` · 原因：${reason}` : ''}`;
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
  if (kind === 'sla_owner_reminder' || kind === 'sla_leader_reminder') {
    return `已满 ${String(payload.workHours ?? '—')} 工作小时未首通，已私信提醒${kind === 'sla_owner_reminder' ? '负责人' : '组长'}`;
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
      actor: event.actorId === '0' ? '系统' : event.actorName?.trim() || '团队成员',
      role: meta.title,
      time: formatDateTime(event.createdAt),
      dateTime: event.createdAt,
      detail: summarizeEventPayload(event.kind, event.payload ?? {}, event.receiverName),
    };
  });
}

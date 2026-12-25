import type { HierarchyTreeNode, TimelineItem } from '@soundworkbench/workbench-kit';
import type {
  AccountGrade,
  AccountStatus,
  CollaborationLevel,
  ContactDecision,
  OwnershipType,
  PartnerKind,
} from '../shared/account-domain';
import { CONTACT_DECISIONS, STALE_DAYS } from '../shared/account-domain';
import type {
  AccountDetailResponse,
  AccountIsolationKind,
  AccountPoolLock,
  AccountRecord,
  AccountTreeLeaf,
  AccountTreeNode,
  AccountTreeRoot,
  ContactRecord,
  DealTimelineEntry,
} from './api';
import { formatDateTime, formatProductLineLabel, formatShortDate, type PillTone } from './lead-helpers';

export const ACCOUNT_GRADE_TONES: Record<AccountGrade, PillTone> = {
  A: 'danger',
  B: 'warn',
  C: 'info',
  D: 'neutral',
};

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  active: '合作中',
  inactive: '已停用',
  merged: '已合并',
};

export const ACCOUNT_STATUS_TONES: Record<AccountStatus, PillTone> = {
  active: 'ok',
  inactive: 'quiet',
  merged: 'neutral',
};

export const OWNERSHIP_LABELS: Record<OwnershipType, string> = {
  wholly_owned: '全资子公司',
  joint_venture: '合资主体',
  independent: '独立法人',
  university_research: '高校科研',
};

export const ISOLATION_LABELS: Record<Exclude<AccountIsolationKind, null>, string> = {
  joint_venture: '合资隔离',
  university_research: '高校隔离',
  manual: '独立实体隔离',
};

export const COLLABORATION_LABELS: Record<CollaborationLevel, string> = {
  readonly: '只读协作',
  collaborate: '共同跟进',
};

export const PARTNER_KIND_LABELS: Record<PartnerKind, string> = {
  integrator: '系统集成商',
  distributor: '渠道代理商',
};

export const POOL_LOCK_LABELS: Record<AccountPoolLock, string> = {
  RECENT_DEAL: '近2年成交保护',
  OVERSEAS_DEAL: '海外成交保护',
};

export const MERGE_BLOCKER_LABELS: Record<string, string> = {
  ERP_CODE_MISMATCH: 'ERP 伙伴编码不一致',
  CREDIT_CODE_MISMATCH: '统一信用代码不一致',
  ENTITY_ISOLATED: '存在实体隔离限制',
  LEGAL_ENTITY_MISMATCH: '法人主体名称不一致',
  NO_EQUITY_RELATION: '非同集团全资主体',
  SCOPE_MISMATCH: '区域或产线范围不一致',
  SOURCE_IS_GROUP: '源客户为集团节点，不可合并',
  CONTACT_PHONE_CONFLICT: '存在相同手机号联系人冲突',
};

export const DEDUP_FIELD_LABELS: Record<string, string> = {
  name: '客户名称',
  creditCode: '统一信用代码',
  erpBpCode: 'ERP 编码',
  phone: '联系人手机号',
};

export function formatCurrencyAmount(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num) || num <= 0) return '¥0';
  if (num >= 10_000) {
    const wan = num / 10_000;
    const text = Number.isInteger(wan) ? String(wan) : wan.toFixed(1).replace(/\.0$/, '');
    return `¥${text} 万`;
  }
  return `¥${Math.round(num).toLocaleString('zh-CN')}`;
}

/** The one place that names a member. A database ID never stands in for a name. */
export function formatMemberName(name: string | null | undefined): string {
  return name?.trim() || '待指定';
}

export function formatAccountOwner(account: { ownerName?: string | null }): string {
  return formatMemberName(account.ownerName);
}

const PARTNER_IDENTITY: Record<PartnerKind, string> = {
  integrator: '挂代采集成商',
  distributor: '挂渠道代理商',
};

/** Says in plain words what kind of customer this is, e.g. "A 级 · 集团母档 · 不可直接签约". */
export function formatAccountIdentity(
  account: Pick<
    AccountRecord,
    'grade' | 'status' | 'isGroup' | 'parentGroupId' | 'bgName' | 'buName' | 'ownershipType' | 'isolation' | 'partnerKinds'
  >,
): string {
  const parts = [`${account.grade} 级`];
  if (account.isGroup) parts.push('集团母档', '不可直接签约');
  else if (account.parentGroupId) {
    parts.push(account.buName ? '所属集团 BU' : account.bgName ? '所属集团 BG' : '集团子公司');
  }
  if (account.isolation) parts.push(ISOLATION_LABELS[account.isolation]);
  else if (!account.isGroup && !account.parentGroupId) parts.push(OWNERSHIP_LABELS[account.ownershipType]);
  parts.push(...(account.partnerKinds ?? []).map(kind => PARTNER_IDENTITY[kind]));
  return parts.join(' · ');
}

const DAY = 86_400_000;

export interface AccountHealth {
  tone: 'ok' | 'warn' | 'info' | 'quiet';
  label: string;
}

/** A customer nobody has followed up yet counts from the day it was filed, as the quick filter does. */
export function accountHealth(
  account: Pick<AccountRecord, 'status' | 'lastFollowAt' | 'createdAt' | 'erpSummary'>,
  now: Date = new Date(),
): AccountHealth {
  if (account.status !== 'active') return { tone: 'quiet', label: ACCOUNT_STATUS_LABELS[account.status] };
  const { poolLocks } = account.erpSummary;
  const protection = poolLocks.includes('RECENT_DEAL')
    ? '730 天成交保护'
    : poolLocks.includes('OVERSEAS_DEAL')
      ? '海外成交保护'
      : '';
  const days = Math.floor((now.getTime() - Date.parse(account.lastFollowAt ?? account.createdAt)) / DAY);
  if (days >= STALE_DAYS) {
    return { tone: 'warn', label: [`${days} 天未跟进`, protection].filter(Boolean).join(' · ') };
  }
  return protection ? { tone: 'info', label: protection } : { tone: 'ok', label: '正常跟进' };
}

export function formatRelativeTime(value: string, now: Date = new Date()): string {
  const elapsed = now.getTime() - Date.parse(value);
  if (Number.isNaN(elapsed)) return '';
  if (elapsed < 3_600_000) return elapsed < 60_000 ? '刚刚' : `${Math.floor(elapsed / 60_000)} 分钟前`;
  if (elapsed < DAY) return `${Math.floor(elapsed / 3_600_000)} 小时前`;
  return elapsed < 30 * DAY ? `${Math.floor(elapsed / DAY)} 天前` : formatShortDate(value);
}

/** Null when the customer has never been followed up. */
export function formatLatestFollow(
  account: Pick<AccountRecord, 'lastFollowAt' | 'lastNote'>,
  now: Date = new Date(),
): string | null {
  if (!account.lastFollowAt) return null;
  return [formatRelativeTime(account.lastFollowAt, now), account.lastNote?.trim()].filter(Boolean).join(' · ');
}

export function formatClosedDeals(account: Pick<AccountRecord, 'erpSummary'>): string {
  const { historicalDealAmount } = account.erpSummary;
  return historicalDealAmount > 0 ? formatCurrencyAmount(historicalDealAmount) : '暂无成交';
}

/** Open deals of this workbench come first. The ledger only knows how many there are, not what they are worth. */
export function formatOpenDeals(account: Pick<AccountRecord, 'erpSummary' | 'openDeals'>): string {
  const { openDeals, erpSummary } = account;
  if (openDeals?.count) {
    const amount = openDeals.amount > 0 ? ` · ${formatCurrencyAmount(openDeals.amount)}` : '';
    return `在途 ${openDeals.count} 笔${amount}`;
  }
  return erpSummary.activeDealCount > 0 ? `在途 ${erpSummary.activeDealCount} 笔` : '暂无在途商机';
}

export const hasOpenDeals = (account: Pick<AccountRecord, 'erpSummary' | 'openDeals'>) =>
  Boolean(account.openDeals?.count) || account.erpSummary.activeDealCount > 0;

export function formatPoolProtection(account: Pick<AccountRecord, 'erpSummary'>): string {
  if (!account.erpSummary.poolLocks.length) return '可回流公海';
  return account.erpSummary.poolLocks.map(lock => POOL_LOCK_LABELS[lock] ?? lock).join(' · ');
}

export function buildAccountAiSummary(account: AccountRecord, contactCount?: number): string {
  const dealText =
    account.erpSummary.historicalDealAmount > 0
      ? `历史累计成交 ${formatCurrencyAmount(account.erpSummary.historicalDealAmount)}`
      : '尚无历史实账成交';
  const activeText = formatOpenDeals(account);
  const followText = account.lastFollowAt
    ? `末次跟进 ${formatShortDate(account.lastFollowAt)}`
    : '近期尚未记录跟进';
  const contactText = typeof contactCount === 'number' ? `，已登记联系人 ${contactCount} 位` : '';
  const protectionText = account.erpSummary.poolLocks.length
    ? `；${formatPoolProtection(account)}。`
    : '；建议保持定期拜访与关键人维护，避免超期流入公海。';
  return `${account.grade} 级${OWNERSHIP_LABELS[account.ownershipType]}（${formatProductLineLabel(account.productLine)}），${dealText}，${activeText}，${followText}${contactText}${protectionText}`;
}

export interface ParsedContactCard {
  name: string;
  title: string;
  decisionRole: ContactDecision;
  phone: string;
  email: string;
  imHandle: string;
}

const ROLE_HINTS: Array<{ keyword: RegExp; role: ContactDecision }> = [
  { keyword: /总裁|总经理|副总|总监|CEO|VP|董事长|院长|主任/, role: '决策人' },
  { keyword: /技术|研发|工程|架构|测试|工艺|声学/, role: '技术评估' },
  { keyword: /采购|商务|供应|招标|买手/, role: '商务采购' },
  { keyword: /财务|会计|出纳|结算|付款/, role: '财务付款' },
];

export function parseContactCardText(raw: string): ParsedContactCard {
  const text = raw.normalize('NFKC').trim();
  const phoneMatch = text.match(/(?:\+?86[-\s]?)?(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})/);
  const phone = phoneMatch ? phoneMatch[1].replace(/[\s-]/g, '') : '';
  const emailMatch = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const email = emailMatch ? emailMatch[0].toLowerCase() : '';
  const wxMatch = text.match(/(?:微信|WeChat|WX|wx)[:：\s]*([A-Za-z0-9_.@-]{2,64})/);
  const imHandle = wxMatch ? wxMatch[1] : '';

  const lines = text
    .split(/[\r\n,，;；|]+/)
    .map(part => part.trim())
    .filter(Boolean);

  let name = '';
  let title = '';
  for (const line of lines) {
    const cleaned = line
      .replace(/^(?:姓名|联系人|Name)[:：\s]*/i, '')
      .replace(/^(?:职位|头衔|Title)[:：\s]*/i, '')
      .trim();
    if (!cleaned) continue;
    if (/^(?:手机|电话|Tel|Phone|邮箱|Email|微信|WeChat|WX)/i.test(line)) continue;
    if (email && cleaned.includes(email)) continue;
    if (phone && cleaned.replace(/[\s-]/g, '').includes(phone)) continue;
    if (/^(?:职位|头衔|Title)[:：\s]/i.test(line)) {
      if (!title) title = cleaned;
      continue;
    }
    if (!name && cleaned.length <= 20) {
      const pair = cleaned.split(/\s+/);
      if (pair.length >= 2 && pair[0].length <= 6) {
        name = pair[0];
        if (!title) title = pair.slice(1).join(' ');
      } else {
        name = cleaned;
      }
    } else if (!title && cleaned.length <= 40) {
      title = cleaned;
    }
  }

  let decisionRole: ContactDecision = '日常对接';
  for (const hint of ROLE_HINTS) {
    if (hint.keyword.test(title || text)) {
      decisionRole = hint.role;
      break;
    }
  }
  if (!CONTACT_DECISIONS.includes(decisionRole)) {
    decisionRole = '日常对接';
  }

  return { name, title, decisionRole, phone, email, imHandle };
}

export interface AccountTreeRowData {
  level: 'group' | 'bg' | 'bu' | 'legal_entity';
  levelLabel: string;
  accountId: string | null;
  name: string;
  grade: AccountGrade | null;
  status: AccountStatus | null;
  ownershipType: OwnershipType | null;
  isolation: AccountIsolationKind;
  signable: boolean;
  isGroup: boolean;
  masked: boolean;
  ownerId: string | null;
  ownerName: string | null;
}

const TREE_LEVEL_LABELS: Record<AccountTreeRowData['level'], string> = {
  group: '集团',
  bg: 'BG 事业群',
  bu: 'BU 业务单元',
  legal_entity: '签约法人',
};

function makeLeafTreeNode(leaf: AccountTreeLeaf, keyPrefix: string): HierarchyTreeNode<AccountTreeRowData> {
  return {
    id: `${keyPrefix}:account:${leaf.id}`,
    title: leaf.name,
    data: {
      level: 'legal_entity',
      levelLabel: TREE_LEVEL_LABELS.legal_entity,
      accountId: leaf.id,
      name: leaf.name,
      grade: leaf.grade,
      status: leaf.status,
      ownershipType: leaf.ownershipType,
      isolation: leaf.isolation,
      signable: leaf.signable,
      isGroup: false,
      masked: false,
      ownerId: leaf.ownerId,
      ownerName: leaf.ownerName ?? null,
    },
  };
}

function collectLeaves(node: AccountTreeNode): AccountTreeLeaf[] {
  return [...node.accounts, ...node.children.flatMap(collectLeaves)];
}

/**
 * Normalizes backend tree roots into a 4-tier visual hierarchy:
 * 集团 → BG → BU → 签约法人 (preserving standalone legal entities cleanly).
 */
export function buildHierarchyTreeNodes(roots: readonly AccountTreeRoot[]): HierarchyTreeNode<AccountTreeRowData>[] {
  return roots.map((root, rootIdx) => {
    const rootKey = root.id ? `root:${root.id}` : `masked:${rootIdx}`;
    const primaryLeaf = root.accounts[0] ?? null;
    const isGroup = root.level === 'group' || root.children.length > 0;

    // Collect descendant legal entities and organize under BG -> BU -> 签约法人
    const bgMap = new Map<string, Map<string, AccountTreeLeaf[]>>();
    const directLeaves: AccountTreeLeaf[] = [];

    for (const child of root.children) {
      if (child.level === 'legal_entity') {
        const bgNodes = child.children.filter(item => item.level === 'bg');
        if (!bgNodes.length) {
          directLeaves.push(...child.accounts);
        } else {
          for (const bg of bgNodes) {
            const bgName = bg.name || '未分 BG';
            let buMap = bgMap.get(bgName);
            if (!buMap) {
              buMap = new Map();
              bgMap.set(bgName, buMap);
            }
            const buNodes = bg.children.filter(item => item.level === 'bu');
            if (!buNodes.length) {
              const bucket = buMap.get('') ?? [];
              bucket.push(...bg.accounts);
              buMap.set('', bucket);
            } else {
              for (const bu of buNodes) {
                const buName = bu.name || '未分 BU';
                const bucket = buMap.get(buName) ?? [];
                bucket.push(...bu.accounts);
                buMap.set(buName, bucket);
              }
            }
          }
          if (child.accounts.length) directLeaves.push(...child.accounts);
        }
      } else {
        directLeaves.push(...collectLeaves(child));
      }
    }

    const childNodes: HierarchyTreeNode<AccountTreeRowData>[] = [];

    for (const [bgName, buMap] of bgMap.entries()) {
      const bgChildren: HierarchyTreeNode<AccountTreeRowData>[] = [];
      for (const [buName, leaves] of buMap.entries()) {
        if (buName) {
          bgChildren.push({
            id: `${rootKey}:bg:${bgName}:bu:${buName}`,
            title: buName,
            data: {
              level: 'bu',
              levelLabel: TREE_LEVEL_LABELS.bu,
              accountId: null,
              name: buName,
              grade: null,
              status: null,
              ownershipType: null,
              isolation: null,
              signable: false,
              isGroup: false,
              masked: false,
              ownerId: null,
              ownerName: null,
            },
            children: leaves.map(leaf => makeLeafTreeNode(leaf, `${rootKey}:bg:${bgName}:bu:${buName}`)),
          });
        } else {
          bgChildren.push(...leaves.map(leaf => makeLeafTreeNode(leaf, `${rootKey}:bg:${bgName}`)));
        }
      }

      childNodes.push({
        id: `${rootKey}:bg:${bgName}`,
        title: bgName,
        data: {
          level: 'bg',
          levelLabel: TREE_LEVEL_LABELS.bg,
          accountId: null,
          name: bgName,
          grade: null,
          status: null,
          ownershipType: null,
          isolation: null,
          signable: false,
          isGroup: false,
          masked: false,
          ownerId: null,
          ownerName: null,
        },
        children: bgChildren,
      });
    }

    for (const leaf of directLeaves) {
      childNodes.push(makeLeafTreeNode(leaf, rootKey));
    }

    const rootTitle = root.masked ? '跨区集团（已脱敏）' : (root.name ?? primaryLeaf?.name ?? '未命名主体');
    return {
      id: rootKey,
      title: rootTitle,
      data: {
        level: isGroup ? 'group' : 'legal_entity',
        levelLabel: isGroup ? TREE_LEVEL_LABELS.group : TREE_LEVEL_LABELS.legal_entity,
        accountId: root.masked ? null : (root.id ?? primaryLeaf?.id ?? null),
        name: rootTitle,
        grade: primaryLeaf?.grade ?? null,
        status: primaryLeaf?.status ?? null,
        ownershipType: primaryLeaf?.ownershipType ?? null,
        isolation: primaryLeaf?.isolation ?? null,
        signable: root.signable,
        isGroup,
        masked: root.masked,
        ownerId: primaryLeaf?.ownerId ?? null,
        ownerName: primaryLeaf?.ownerName ?? null,
      },
      ...(childNodes.length ? { children: childNodes } : {}),
    };
  });
}

export interface AccountTimelineEntry extends TimelineItem {
  category: 'follow' | 'partner' | 'deal' | 'erp' | 'relation';
  fullText: string;
  followupId?: string | null;
  canUndo?: boolean;
}

const DEAL_EVENT_LABELS: Record<string, string> = {
  create: '创建商机',
  update: '更新商机',
  stage: '推进商机阶段',
  reopen: '特批重启商机',
  mark: '调整重点标记',
  items: '更新产品明细',
  contacts: '关联联系人',
  milestone: '更新推进节点',
  blocker_create: '挂起跨部门卡点',
  blocker_nudge: '催办跨部门卡点',
  blocker_resolve: '解决跨部门卡点',
};

export function buildAccountTimeline(
  account: AccountRecord,
  detail: AccountDetailResponse | null,
  contacts: readonly ContactRecord[],
  serverEntries: readonly DealTimelineEntry[] = [],
): AccountTimelineEntry[] {
  const entries: AccountTimelineEntry[] = [];
  const seenEventKeys = new Set<string>();
  const seenNoteTexts = new Set<string>();

  for (const item of serverEntries) {
    const dedupKey = item.eventKey?.trim();
    if (dedupKey) {
      if (seenEventKeys.has(dedupKey)) continue;
      seenEventKeys.add(dedupKey);
    }
    const actor = item.actorId === '0' ? '系统' : item.actorName?.trim() || '团队成员';
    if (item.source === 'note') {
      const isPartner = Boolean(item.followupId) || item.eventKey.startsWith('wp:') || item.kind === 'wp_followup';
      const text = item.note?.trim() || (isPartner ? '工作伙伴留痕' : '登记了一次客户跟进。');
      seenNoteTexts.add(text);
      entries.push({
        id: `srv-${item.eventKey}`,
        category: isPartner ? 'partner' : 'follow',
        status: 'comment',
        actor,
        role: isPartner ? '工作伙伴留痕' : '客户跟进',
        time: formatDateTime(item.at),
        dateTime: item.at,
        detail: text,
        fullText: text,
        followupId: item.followupId ?? null,
        canUndo: Boolean(item.canUndo && item.followupId),
      });
    } else if (item.source === 'deal') {
      const label = DEAL_EVENT_LABELS[item.kind] ?? '商机推进';
      const text = item.note ? `${label}：${item.note}` : label;
      entries.push({
        id: `srv-${item.eventKey}`,
        category: 'deal',
        status: item.kind === 'blocker_create' ? 'pending' : item.kind === 'blocker_resolve' ? 'approved' : 'info',
        actor,
        role: '商机推进',
        time: formatDateTime(item.at),
        dateTime: item.at,
        detail: text,
        fullText: text,
      });
    } else if (item.source === 'lead') {
      const text = item.note?.trim() || '线索转化与跟进流转';
      entries.push({
        id: `srv-${item.eventKey}`,
        category: 'follow',
        status: 'info',
        actor,
        role: '客户跟进',
        time: formatDateTime(item.at),
        dateTime: item.at,
        detail: text,
        fullText: text,
      });
    }
  }

  if (account.lastFollowAt) {
    const text = account.lastNote?.trim() || '登记了一次客户跟进。';
    const hasServerNote = serverEntries.some(e => e.source === 'note');
    if (!hasServerNote && !seenNoteTexts.has(text)) {
      entries.push({
        id: `follow-${account.id}`,
        category: 'follow',
        status: 'comment',
        actor: account.lastNote ? account.lastNoteBy?.trim() || '团队成员' : formatAccountOwner(account),
        role: '客户跟进',
        time: formatDateTime(account.lastFollowAt),
        dateTime: account.lastFollowAt,
        detail: text,
        fullText: text,
      });
    }
  }

  if (account.erpSummary.lastDealAt || account.erpSummary.historicalDealAmount > 0) {
    const dealTime = account.erpSummary.lastDealAt ?? account.updatedAt;
    const text = `外部 ERP 实账同步：累计历史成交 ${formatCurrencyAmount(account.erpSummary.historicalDealAmount)}，${formatOpenDeals(account)}${account.erpSummary.hasOverseasDeal ? '（含海外成交保护）' : ''}。`;
    entries.push({
      id: `erp-${account.id}`,
      category: 'erp',
      status: 'approved',
      actor: 'ERP 实账引擎',
      role: '外部订单',
      time: formatDateTime(dealTime),
      dateTime: dealTime,
      detail: text,
      fullText: text,
    });
  }

  for (const contact of contacts.slice(0, 5)) {
    const text = `${contact.isDeparted ? '标记离职联系人' : '维护联系人'} ${contact.name}（${contact.decisionRole}${contact.title ? ` · ${contact.title}` : ''}）`;
    entries.push({
      id: `contact-${contact.id}`,
      category: 'relation',
      status: contact.isDeparted ? 'pending' : 'info',
      actor: contact.createdBy === '0' ? '系统' : contact.createdByName?.trim() || '系统',
      role: '联系人变更',
      time: formatDateTime(contact.updatedAt),
      dateTime: contact.updatedAt,
      detail: text,
      fullText: text,
    });
  }

  if (detail?.collaborators.length) {
    const text = `当前协作团队共 ${detail.collaborators.length} 位成员参与联合跟进。`;
    entries.push({
      id: `collab-${account.id}`,
      category: 'relation',
      status: 'info',
      actor: formatAccountOwner(account),
      role: '协作授权',
      time: formatDateTime(account.updatedAt),
      dateTime: account.updatedAt,
      detail: text,
      fullText: text,
    });
  }

  const createdText = `建档客户主体「${account.legalEntityName}」（${OWNERSHIP_LABELS[account.ownershipType]}）。`;
  entries.push({
    id: `created-${account.id}`,
    category: 'relation',
    status: 'info',
    actor: account.createdBy === '0' ? '系统' : account.createdByName?.trim() || '系统',
    role: '客户建档',
    time: formatDateTime(account.createdAt),
    dateTime: account.createdAt,
    detail: createdText,
    fullText: createdText,
  });

  return entries.sort((a, b) => Date.parse(b.dateTime ?? '') - Date.parse(a.dateTime ?? ''));
}

export interface EntityTreePathItem {
  id: string;
  accountId: string | null;
  name: string;
  depth: 0 | 1 | 2;
  tag: string;
  tone: PillTone;
  secondaryTag?: string;
  secondaryTone?: PillTone;
  isCurrent: boolean;
  masked: boolean;
  isReference?: boolean;
  refTargetAccountId?: string | null;
  relationLabel?: string;
  children: EntityTreePathItem[];
}

export interface BuildAccountEntityTreeOptions {
  /** Optional permission filter applied before account.id deduplication. */
  canViewAccount?: (accountId: string) => boolean;
}

function clampTreeDepth(depth: number): 0 | 1 | 2 {
  if (depth <= 0) return 0;
  if (depth === 1) return 1;
  return 2;
}

function leafTags(leaf: AccountTreeLeaf, isCurrent: boolean): {
  tag: string;
  tone: PillTone;
  secondaryTag?: string;
  secondaryTone?: PillTone;
} {
  if (leaf.isolation) {
    return {
      tag: ISOLATION_LABELS[leaf.isolation],
      tone: 'warn',
      ...(leaf.signable ? {} : { secondaryTag: '不可签约', secondaryTone: 'quiet' as PillTone }),
    };
  }
  if (!leaf.signable) {
    return { tag: '不可签约', tone: 'quiet' };
  }
  return { tag: '签约法人', tone: isCurrent ? 'info' : 'neutral' };
}

/**
 * Builds the right-rail 3-tier entity & proxy-purchase tree:
 * 1. Prunes unauthorized accounts first.
 * 2. Shares a single primary node index keyed strictly by `account.id` across
 *    all roots, branches, pagination merges, and partner paths (never merges by
 *    name, level, or array index — same-name distinct-ID accounts stay separate).
 * 3. Stops immediately on ancestor back-edges to prevent cycles.
 * 4. When the same `account.id` appears on another path, merges any new visible
 *    children into the primary node and emits a reference jump node preserving
 *    the relation label when appropriate.
 * 5. Marks groups as「不可签约」and preserves isolation badges (e.g.「合资隔离」).
 */
export function buildAccountEntityTree(
  account: AccountRecord,
  detail: AccountDetailResponse | null,
  roots: readonly AccountTreeRoot[],
  options?: BuildAccountEntityTreeOptions,
): EntityTreePathItem[] {
  const canView = options?.canViewAccount ?? (() => true);
  const rootNodes: EntityTreePathItem[] = [];
  const primaryByAccountId = new Map<string, EntityTreePathItem>();
  const childIdsByParent = new Map<string, Set<string>>();
  let refCounter = 0;

  function registerChild(parent: EntityTreePathItem | null, child: EntityTreePathItem) {
    const list = parent ? parent.children : rootNodes;
    const parentKey = parent ? parent.id : '__root__';
    let seen = childIdsByParent.get(parentKey);
    if (!seen) {
      seen = new Set();
      childIdsByParent.set(parentKey, seen);
    }
    if (seen.has(child.id)) return;
    seen.add(child.id);
    list.push(child);
  }

  function appendChildToPrimary(primary: EntityTreePathItem, child: EntityTreePathItem) {
    registerChild(primary, child);
  }

  function makeReferenceNode(
    targetAccountId: string,
    fallbackName: string,
    depth: number,
    relationLabel: string,
    tone: PillTone = 'info',
  ): EntityTreePathItem {
    const primary = primaryByAccountId.get(targetAccountId);
    refCounter += 1;
    return {
      id: `ref:${targetAccountId}:${relationLabel}:${refCounter}`,
      accountId: targetAccountId,
      name: primary?.name ?? fallbackName,
      depth: clampTreeDepth(depth),
      tag: relationLabel,
      tone,
      secondaryTag: '引用跳转',
      secondaryTone: 'neutral',
      isCurrent: targetAccountId === account.id,
      masked: false,
      isReference: true,
      refTargetAccountId: targetAccountId,
      relationLabel,
      children: [],
    };
  }

  function upsertAccountNode(
    parent: EntityTreePathItem | null,
    accountId: string,
    spec: Omit<EntityTreePathItem, 'id' | 'children'>,
    ancestorIds: ReadonlySet<string>,
    relationLabel?: string,
  ): { node: EntityTreePathItem; isPrimary: boolean; stoppedByCycle: boolean } | null {
    // 1. Permission pruning first
    if (!canView(accountId)) return null;

    // 2. Ancestor back-edge protection: stop immediately to prevent infinite loops
    if (ancestorIds.has(accountId)) {
      return {
        node: primaryByAccountId.get(accountId) ?? { id: `acct:${accountId}`, ...spec, children: [] },
        isPrimary: false,
        stoppedByCycle: true,
      };
    }

    const existing = primaryByAccountId.get(accountId);
    if (existing) {
      const parentKey = parent ? parent.id : '__root__';
      const alreadyInParent = childIdsByParent.get(parentKey)?.has(existing.id) ?? false;
      if (relationLabel && !alreadyInParent) {
        const refNode = makeReferenceNode(accountId, spec.name, spec.depth, relationLabel, spec.tone);
        registerChild(parent, refNode);
      }
      return { node: existing, isPrimary: false, stoppedByCycle: false };
    }

    const primary: EntityTreePathItem = {
      id: `acct:${accountId}`,
      ...spec,
      children: [],
    };
    primaryByAccountId.set(accountId, primary);
    registerChild(parent, primary);
    return { node: primary, isPrimary: true, stoppedByCycle: false };
  }

  // Scoped BG/BU org container lookup per parent node ID to prevent duplicate BG/BU wrappers
  const orgContainerByKey = new Map<string, EntityTreePathItem>();

  function getOrCreateOrgContainer(
    parent: EntityTreePathItem | null,
    level: 'bg' | 'bu',
    name: string,
    depth: number,
  ): EntityTreePathItem {
    const parentKey = parent ? parent.id : '__root__';
    const key = `${parentKey}:${level}:${name}`;
    const existing = orgContainerByKey.get(key);
    if (existing) return existing;
    const node: EntityTreePathItem = {
      id: `org:${key}`,
      accountId: null,
      name,
      depth: clampTreeDepth(depth),
      tag: level === 'bg' ? 'BG 事业群' : 'BU 业务单元',
      tone: 'neutral',
      isCurrent: false,
      masked: false,
      children: [],
    };
    orgContainerByKey.set(key, node);
    return node;
  }

  function visitNode(
    node: AccountTreeNode,
    parent: EntityTreePathItem | null,
    depth: number,
    ancestorIds: ReadonlySet<string>,
  ) {
    if (node.level === 'bg' || node.level === 'bu') {
      const containerName = node.name?.trim();
      const orgNode = containerName
        ? getOrCreateOrgContainer(parent, node.level, containerName, depth)
        : null;
      const targetParent = orgNode ?? parent;
      const nextDepth = orgNode ? depth + 1 : depth;

      for (const leaf of node.accounts) {
        if (!canView(leaf.id)) continue;
        if (ancestorIds.has(leaf.id)) continue;
        const tags = leafTags(leaf, leaf.id === account.id);
        const res = upsertAccountNode(
          targetParent,
          leaf.id,
          {
            accountId: leaf.id,
            name: leaf.name,
            depth: clampTreeDepth(nextDepth),
            tag: tags.tag,
            tone: tags.tone,
            secondaryTag: tags.secondaryTag,
            secondaryTone: tags.secondaryTone,
            isCurrent: leaf.id === account.id,
            masked: false,
          },
          ancestorIds,
          orgNode ? `${containerName} · 关联引用` : undefined,
        );
        if (res && !res.stoppedByCycle) {
          const nextAncestors = new Set(ancestorIds);
          nextAncestors.add(leaf.id);
          // No children directly on AccountTreeLeaf
          void nextAncestors;
        }
      }

      for (const child of node.children) {
        visitNode(child, targetParent, nextDepth, ancestorIds);
      }

      if (orgNode && orgNode.children.length > 0) {
        registerChild(parent, orgNode);
      }
      return;
    }

    // legal_entity or group intermediate node
    const visibleLeaves = node.accounts.filter(leaf => canView(leaf.id));
    let branchParent = parent;
    let branchAncestors = ancestorIds;
    let branchDepth = depth;

    if (visibleLeaves.length > 0) {
      for (const leaf of visibleLeaves) {
        if (ancestorIds.has(leaf.id)) continue;
        const tags = leafTags(leaf, leaf.id === account.id);
        const res = upsertAccountNode(
          parent,
          leaf.id,
          {
            accountId: leaf.id,
            name: leaf.name,
            depth: clampTreeDepth(depth),
            tag: tags.tag,
            tone: tags.tone,
            secondaryTag: tags.secondaryTag,
            secondaryTone: tags.secondaryTone,
            isCurrent: leaf.id === account.id,
            masked: false,
          },
          ancestorIds,
          node.children.length === 0 ? '关联引用' : undefined,
        );
        if (res && !res.stoppedByCycle) {
          branchParent = res.node;
          const nextAnc = new Set(ancestorIds);
          nextAnc.add(leaf.id);
          branchAncestors = nextAnc;
          branchDepth = depth + 1;
        }
      }
    }

    for (const child of node.children) {
      visitNode(child, branchParent, branchDepth, branchAncestors);
    }
  }

  if (roots.length > 0) {
    for (let rootIdx = 0; rootIdx < roots.length; rootIdx += 1) {
      const root = roots[rootIdx];
      const rootLeaf = root.accounts.find(leaf => canView(leaf.id)) ?? null;
      const isGroup = root.level === 'group' || root.children.length > 0;
      const rootAccountId = root.masked ? null : (root.id ?? rootLeaf?.id ?? null);

      if (rootAccountId && !canView(rootAccountId)) {
        // Parent itself is unauthorized; still traverse visible children at root level
        for (const child of root.children) {
          visitNode(child, null, 0, new Set());
        }
        continue;
      }

      let rootNode: EntityTreePathItem;
      let nextAncestors = new Set<string>();

      if (rootAccountId) {
        const isGroupEntity = isGroup || !root.signable;
        const tag = isGroupEntity
          ? '集团·不可签约'
          : rootLeaf?.isolation
            ? ISOLATION_LABELS[rootLeaf.isolation]
            : '签约法人';
        const tone: PillTone = isGroupEntity
          ? 'info'
          : rootLeaf?.isolation
            ? 'warn'
            : rootAccountId === account.id
              ? 'info'
              : 'neutral';
        const secondaryTag =
          isGroupEntity && rootLeaf?.isolation ? ISOLATION_LABELS[rootLeaf.isolation] : undefined;

        const res = upsertAccountNode(
          null,
          rootAccountId,
          {
            accountId: rootAccountId,
            name: root.name ?? rootLeaf?.name ?? '未命名集团',
            depth: 0,
            tag,
            tone,
            secondaryTag,
            secondaryTone: secondaryTag ? 'warn' : undefined,
            isCurrent: rootAccountId === account.id,
            masked: false,
          },
          new Set(),
        );
        if (!res || res.stoppedByCycle) continue;
        rootNode = res.node;
        nextAncestors.add(rootAccountId);
      } else {
        rootNode = {
          id: `masked-root:${rootIdx}`,
          accountId: null,
          name: '跨区集团（已脱敏）',
          depth: 0,
          tag: isGroup ? '集团·不可签约' : '跨区主体',
          tone: 'info',
          isCurrent: false,
          masked: true,
          children: [],
        };
        registerChild(null, rootNode);
      }

      // Also attach any additional distinct leaves on root.accounts (other than rootAccountId)
      for (const leaf of root.accounts) {
        if (leaf.id === rootAccountId || !canView(leaf.id) || nextAncestors.has(leaf.id)) continue;
        const tags = leafTags(leaf, leaf.id === account.id);
        upsertAccountNode(
          rootNode,
          leaf.id,
          {
            accountId: leaf.id,
            name: leaf.name,
            depth: 1,
            tag: tags.tag,
            tone: tags.tone,
            secondaryTag: tags.secondaryTag,
            secondaryTone: tags.secondaryTone,
            isCurrent: leaf.id === account.id,
            masked: false,
          },
          nextAncestors,
          '关联引用',
        );
      }

      for (const child of root.children) {
        visitNode(child, rootNode, 1, nextAncestors);
      }
    }
  } else {
    let parentNode: EntityTreePathItem | null = null;
    if (detail?.parent) {
      if (detail.parent.masked) {
        parentNode = {
          id: `fallback-parent-masked:${detail.parent.id}`,
          accountId: null,
          name: '跨区集团（已脱敏）',
          depth: 0,
          tag: '集团·不可签约',
          tone: 'info',
          isCurrent: false,
          masked: true,
          children: [],
        };
        registerChild(null, parentNode);
      } else if (canView(detail.parent.id)) {
        const res = upsertAccountNode(
          null,
          detail.parent.id,
          {
            accountId: detail.parent.id,
            name: detail.parent.name?.trim() || '母集团',
            depth: 0,
            tag: '集团·不可签约',
            tone: 'info',
            isCurrent: detail.parent.id === account.id,
            masked: false,
          },
          new Set(),
        );
        parentNode = res?.node ?? null;
      }
    }

    if (canView(account.id)) {
      const selfAncestors = new Set<string>(parentNode?.accountId ? [parentNode.accountId] : []);
      const selfTag = account.isGroup
        ? '集团·不可签约'
        : account.isolation
          ? ISOLATION_LABELS[account.isolation]
          : account.signable
            ? '签约法人'
            : '不可签约';
      const selfTone: PillTone = account.isolation ? 'warn' : 'info';
      const res = upsertAccountNode(
        parentNode,
        account.id,
        {
          accountId: account.id,
          name: account.name,
          depth: parentNode ? 1 : 0,
          tag: selfTag,
          tone: selfTone,
          isCurrent: true,
          masked: false,
        },
        selfAncestors,
      );
      if (res && (account.bgName || account.buName)) {
        const orgLabel = [account.bgName, account.buName].filter(Boolean).join(' / ');
        appendChildToPrimary(res.node, {
          id: `fallback-org:${account.id}`,
          accountId: null,
          name: orgLabel,
          depth: parentNode ? 2 : 1,
          tag: account.buName ? 'BU 业务单元' : 'BG 事业群',
          tone: 'neutral',
          isCurrent: false,
          masked: false,
          children: [],
        });
      }
    }
  }

  // Attach proxy-purchase / partner links (preserving relation label; reference jump if already in tree)
  const partnerAnchor = primaryByAccountId.get(account.id) ?? rootNodes[0] ?? null;
  for (const link of detail?.partners ?? []) {
    const relationLabel = link.kind === 'integrator' ? '集成商' : '代理商';
    if (link.partner.masked) {
      registerChild(partnerAnchor, {
        id: `partner-masked:${link.partnerId}:${link.kind}`,
        accountId: null,
        name: '受限合作方（已脱敏）',
        depth: 2,
        tag: relationLabel,
        tone: 'info',
        isCurrent: false,
        masked: true,
        relationLabel,
        children: [],
      });
      continue;
    }
    if (!canView(link.partnerId)) continue;
    if (primaryByAccountId.has(link.partnerId)) {
      const refNode = makeReferenceNode(
        link.partnerId,
        link.partner.name?.trim() || '未命名合作方',
        2,
        relationLabel,
        'info',
      );
      registerChild(partnerAnchor, refNode);
    } else {
      upsertAccountNode(
        partnerAnchor,
        link.partnerId,
        {
          accountId: link.partnerId,
          name: link.partner.name?.trim() || '未命名合作方',
          depth: 2,
          tag: relationLabel,
          tone: 'info',
          isCurrent: link.partnerId === account.id,
          masked: false,
          relationLabel,
        },
        new Set(),
      );
    }
  }

  return rootNodes;
}

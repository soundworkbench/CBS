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
    if (item.eventKey) {
      if (seenEventKeys.has(item.eventKey)) continue;
      seenEventKeys.add(item.eventKey);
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
  isCurrent: boolean;
  masked: boolean;
  isReference?: boolean;
  relationLabel?: string;
}

export interface BuildEntityTreeOptions {
  visibleAccountIds?: ReadonlySet<string>;
}

interface IndexedEntityNode {
  item: EntityTreePathItem;
  children: IndexedEntityNode[];
  childAccountIds: Set<string>;
  childOrgKeys: Set<string>;
}

function clampTreeDepth(depth: number): 0 | 1 | 2 {
  if (depth <= 0) return 0;
  if (depth === 1) return 1;
  return 2;
}

function pruneTreeNode(
  node: AccountTreeNode,
  visibleAccountIds?: ReadonlySet<string>,
): AccountTreeNode | null {
  const accounts = node.accounts.filter(leaf =>
    Boolean(leaf.id) && (!visibleAccountIds || visibleAccountIds.has(leaf.id)),
  );
  const children = node.children
    .map(child => pruneTreeNode(child, visibleAccountIds))
    .filter((child): child is AccountTreeNode => child !== null);
  if (accounts.length === 0 && children.length === 0) return null;
  return { ...node, accounts, children };
}

function pruneTreeRoot(
  root: AccountTreeRoot,
  visibleAccountIds?: ReadonlySet<string>,
): AccountTreeRoot | null {
  const accounts = root.accounts.filter(leaf =>
    Boolean(leaf.id) && (!visibleAccountIds || visibleAccountIds.has(leaf.id)),
  );
  const children = root.children
    .map(child => pruneTreeNode(child, visibleAccountIds))
    .filter((child): child is AccountTreeNode => child !== null);
  const rootSelfVisible = Boolean(
    root.masked ||
    (root.id && (!visibleAccountIds || visibleAccountIds.has(root.id))),
  );
  if (!rootSelfVisible && accounts.length === 0 && children.length === 0) return null;
  return { ...root, accounts, children };
}

export function buildAccountEntityTree(
  account: AccountRecord,
  detail: AccountDetailResponse | null,
  roots: readonly AccountTreeRoot[],
  options?: BuildEntityTreeOptions,
): EntityTreePathItem[] {
  const visibleAccountIds = options?.visibleAccountIds;
  const prunedRoots = roots
    .map(root => pruneTreeRoot(root, visibleAccountIds))
    .filter((root): root is AccountTreeRoot => root !== null);

  const topNodes: IndexedEntityNode[] = [];
  const primaryById = new Map<string, IndexedEntityNode>();
  const refCounter = { value: 0 };

  const createNode = (item: EntityTreePathItem): IndexedEntityNode => ({
    item,
    children: [],
    childAccountIds: new Set<string>(),
    childOrgKeys: new Set<string>(),
  });

  const attachChild = (parent: IndexedEntityNode | null, child: IndexedEntityNode) => {
    if (parent) {
      if (child.item.accountId && !child.item.isReference) {
        if (parent.childAccountIds.has(child.item.accountId)) return;
        parent.childAccountIds.add(child.item.accountId);
      }
      parent.children.push(child);
    } else {
      topNodes.push(child);
    }
  };

  const formatLeafTag = (leaf: AccountTreeLeaf, isGroup: boolean): { tag: string; tone: PillTone } => {
    if (isGroup || !leaf.signable) {
      return { tag: isGroup ? '集团·不可签约' : '不可签约', tone: 'info' };
    }
    if (leaf.isolation) {
      return { tag: ISOLATION_LABELS[leaf.isolation], tone: 'warn' };
    }
    return { tag: '签约法人', tone: leaf.id === account.id ? 'info' : 'neutral' };
  };

  const registerLeaf = (
    leaf: AccountTreeLeaf,
    parent: IndexedEntityNode | null,
    depth: number,
    ancestors: ReadonlySet<string>,
    relationLabel: string,
    isGroup = false,
  ): IndexedEntityNode | null => {
    // Stop immediately on ancestor back-edge to prevent cycles.
    if (ancestors.has(leaf.id)) return null;

    const existing = primaryById.get(leaf.id);
    if (existing) {
      // Same account.id on another path: emit a reference jump without duplicating the primary entity.
      refCounter.value += 1;
      const refNode = createNode({
        id: `tree-ref-${leaf.id}-${refCounter.value}`,
        accountId: leaf.id,
        name: leaf.name,
        depth: clampTreeDepth(depth),
        tag: relationLabel,
        tone: leaf.isolation ? 'warn' : 'info',
        isCurrent: leaf.id === account.id,
        masked: false,
        isReference: true,
        relationLabel,
      });
      attachChild(parent, refNode);
      return existing;
    }

    const { tag, tone } = formatLeafTag(leaf, isGroup);
    const node = createNode({
      id: `tree-leaf-${leaf.id}`,
      accountId: leaf.id,
      name: leaf.name,
      depth: clampTreeDepth(depth),
      tag,
      tone,
      isCurrent: leaf.id === account.id,
      masked: false,
    });
    primaryById.set(leaf.id, node);
    attachChild(parent, node);
    return node;
  };

  const visitTreeNode = (
    treeNode: AccountTreeNode,
    parent: IndexedEntityNode | null,
    depth: number,
    ancestors: ReadonlySet<string>,
  ) => {
    let currentParent = parent;
    let currentDepth = depth;
    const relationLabel =
      treeNode.level === 'bg'
        ? '事业群引用'
        : treeNode.level === 'bu'
          ? '业务单元引用'
          : '同主体引用';

    // Virtual BG/BU org node without its own accountId: deduplicate only by (parent, level, name)
    // and only keep when it actually wraps visible descendants.
    if ((treeNode.level === 'bg' || treeNode.level === 'bu') && treeNode.name) {
      const orgKey = `${treeNode.level}:${treeNode.name}`;
      if (parent && parent.childOrgKeys.has(orgKey)) {
        const existingOrg = parent.children.find(
          c => c.item.accountId === null && c.item.name === treeNode.name && c.item.id.includes(`:${treeNode.level}:`),
        );
        if (existingOrg) {
          currentParent = existingOrg;
          currentDepth = existingOrg.item.depth + 1;
        }
      } else {
        const orgNode = createNode({
          id: `tree-org-${parent?.item.accountId ?? 'root'}:${treeNode.level}:${treeNode.name}`,
          accountId: null,
          name: treeNode.name,
          depth: clampTreeDepth(depth),
          tag: treeNode.level === 'bg' ? '事业群 BG' : '业务单元 BU',
          tone: 'neutral',
          isCurrent: false,
          masked: false,
        });
        parent?.childOrgKeys.add(orgKey);
        attachChild(parent, orgNode);
        currentParent = orgNode;
        currentDepth = depth + 1;
      }
    }

    let lastPrimaryLeaf: IndexedEntityNode | null = null;
    for (const leaf of treeNode.accounts) {
      const primary = registerLeaf(leaf, currentParent, currentDepth, ancestors, relationLabel, false);
      if (primary) lastPrimaryLeaf = primary;
    }

    const nextParent =
      treeNode.accounts.length === 1 && lastPrimaryLeaf ? lastPrimaryLeaf : currentParent;
    const nextAncestors = new Set(ancestors);
    if (treeNode.accounts.length === 1 && treeNode.accounts[0]?.id) {
      nextAncestors.add(treeNode.accounts[0].id);
    }

    for (const child of treeNode.children) {
      visitTreeNode(child, nextParent, currentDepth + (nextParent !== currentParent ? 1 : 0), nextAncestors);
    }
  };

  if (prunedRoots.length > 0) {
    for (const root of prunedRoots) {
      const rootLeaf = root.accounts[0] ?? null;
      const rootId = root.masked ? null : (root.id ?? rootLeaf?.id ?? null);
      const isGroup = root.level === 'group' || root.children.length > 0 || !root.signable;
      const rootName = root.masked ? '跨区集团（已脱敏）' : (root.name ?? rootLeaf?.name ?? '未命名集团');
      const rootTag = isGroup
        ? '集团·不可签约'
        : rootLeaf?.isolation
          ? ISOLATION_LABELS[rootLeaf.isolation]
          : '签约法人';
      const rootTone: PillTone = isGroup ? 'info' : rootLeaf?.isolation ? 'warn' : 'neutral';

      let rootNode: IndexedEntityNode;
      const rootAncestors = new Set<string>();
      if (rootId) {
        const existing = primaryById.get(rootId);
        if (existing) {
          rootNode = existing;
        } else {
          rootNode = createNode({
            id: `tree-root-${rootId}`,
            accountId: rootId,
            name: rootName,
            depth: 0,
            tag: rootTag,
            tone: rootTone,
            isCurrent: rootId === account.id,
            masked: false,
          });
          primaryById.set(rootId, rootNode);
          topNodes.push(rootNode);
        }
        rootAncestors.add(rootId);
      } else {
        rootNode = createNode({
          id: `tree-root-masked-${topNodes.length}`,
          accountId: null,
          name: rootName,
          depth: 0,
          tag: rootTag,
          tone: rootTone,
          isCurrent: false,
          masked: root.masked,
        });
        topNodes.push(rootNode);
      }

      // Register any additional root-level accounts distinct from rootId
      for (const extraLeaf of root.accounts) {
        if (extraLeaf.id === rootId) continue;
        registerLeaf(extraLeaf, rootNode, 1, rootAncestors, '同主体引用', false);
      }

      for (const child of root.children) {
        visitTreeNode(child, rootNode, 1, rootAncestors);
      }
    }
  } else {
    let parentNode: IndexedEntityNode | null = null;
    if (detail?.parent) {
      const pid = detail.parent.masked ? null : detail.parent.id;
      parentNode = createNode({
        id: `fallback-parent-${detail.parent.id}`,
        accountId: pid,
        name: detail.parent.masked ? '跨区集团（已脱敏）' : (detail.parent.name?.trim() || '母集团'),
        depth: 0,
        tag: '集团·不可签约',
        tone: 'info',
        isCurrent: false,
        masked: detail.parent.masked,
      });
      if (pid) primaryById.set(pid, parentNode);
      topNodes.push(parentNode);
    }

    const selfNode = createNode({
      id: `fallback-self-${account.id}`,
      accountId: account.id,
      name: account.name,
      depth: parentNode ? 1 : 0,
      tag: account.isGroup ? '集团·不可签约' : account.isolation ? ISOLATION_LABELS[account.isolation] : '签约法人',
      tone: account.isolation ? 'warn' : 'info',
      isCurrent: true,
      masked: false,
    });
    primaryById.set(account.id, selfNode);
    attachChild(parentNode, selfNode);

    if (account.buName || account.bgName) {
      const orgNode = createNode({
        id: `fallback-org-${account.id}`,
        accountId: null,
        name: [account.bgName, account.buName].filter(Boolean).join(' / '),
        depth: parentNode ? 2 : 1,
        tag: '终端事业部',
        tone: 'neutral',
        isCurrent: false,
        masked: false,
      });
      attachChild(selfNode, orgNode);
    }
  }

  for (const link of detail?.partners ?? []) {
    const kindLabel = link.kind === 'integrator' ? '集成商' : '代理商';
    if (link.partner.masked) {
      topNodes.push(createNode({
        id: `partner-${link.partnerId}-${link.kind}`,
        accountId: null,
        name: '受限合作方（已脱敏）',
        depth: 2,
        tag: kindLabel,
        tone: 'info',
        isCurrent: false,
        masked: true,
      }));
      continue;
    }
    if (visibleAccountIds && !visibleAccountIds.has(link.partnerId)) continue;
    const isDuplicate = primaryById.has(link.partnerId);
    const partnerNode = createNode({
      id: isDuplicate
        ? `partner-ref-${link.partnerId}-${link.kind}`
        : `partner-${link.partnerId}-${link.kind}`,
      accountId: link.partnerId,
      name: link.partner.name?.trim() || '未命名合作方',
      depth: 2,
      tag: kindLabel,
      tone: 'info',
      isCurrent: link.partnerId === account.id,
      masked: false,
      ...(isDuplicate ? { isReference: true, relationLabel: kindLabel } : {}),
    });
    if (!isDuplicate) primaryById.set(link.partnerId, partnerNode);
    topNodes.push(partnerNode);
  }

  // Flatten consolidated tree in DFS order.
  const flat: EntityTreePathItem[] = [];
  const flatten = (nodes: readonly IndexedEntityNode[]) => {
    for (const node of nodes) {
      flat.push(node.item);
      if (node.children.length > 0) flatten(node.children);
    }
  };
  flatten(topNodes);
  return flat;
}

import { CLOSED_STAGES } from '../shared/deal-domain';
import { STALE_DAYS } from '../shared/account-domain';
import { CrmDenied, type CrmActor } from './access';
import { PARTNER_EVENTS, TIMELINE_NOTE } from './account-digest';
import type { AccountStore } from './account-store';
import type { DealSettingsReader } from './deal-settings';
import { dealScope } from './deal-store';
import { LeadError, requiredId, requiredText, strictInput } from './lead-input';
import { Binds } from './lead-store';

const DAY_MS = 86_400_000;
const AI_TIMEOUT_MS = 8_000;

const STAGE_LABELS: Record<string, string> = {
  discovery: '需求确认',
  solution: '方案技术',
  quote: '报价',
  negotiation: '商务谈判',
  won: '赢单',
  lost: '输单',
};

export interface AccountAiAskResult {
  accountId: string;
  answer: string;
  source: 'ai' | 'local';
  sourcesCount: number;
  generatedAt: string;
  notice?: string;
}

interface StructuredContext {
  accountName: string;
  grade: string;
  status: string;
  historicalDealAmount: number;
  lastDealAt: string | null;
  hasRecentDealLock: boolean;
  hasOverseasDeal: boolean;
  lastFollowAt: string | null;
  staleDays: number;
  recentFollowCount: number;
  openDeals: Array<{ name: string; stage: string; amount: number; openBlockers: number }>;
  openBlockers: Array<{ title: string; department: string; dueDate: string }>;
  activeContactCount: number;
  departedContactCount: number;
}

function formatMoney(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '¥0';
  if (amount >= 10_000) {
    const wan = amount / 10_000;
    return `¥${Number.isInteger(wan) ? String(wan) : wan.toFixed(1).replace(/\.0$/, '')} 万`;
  }
  return `¥${Math.round(amount).toLocaleString('zh-CN')}`;
}

function buildLocalAnswer(question: string, ctx: StructuredContext): string {
  const q = question.normalize('NFKC').toLowerCase();

  if (/卡点|阻塞|阻断|协作|风险|问题/.test(q)) {
    if (ctx.openBlockers.length === 0) {
      return `该客户当前在您权限范围内暂无未决跨部门卡点。在途商机 ${ctx.openDeals.length} 笔，最近 14 天留痕 ${ctx.recentFollowCount} 条。`;
    }
    const summary = ctx.openBlockers
      .slice(0, 3)
      .map(b => `「${b.title}」（${b.department}，约定 ${b.dueDate.slice(0, 10)}）`)
      .join('；');
    return `该客户当前有 ${ctx.openBlockers.length} 项未决卡点：${summary}。建议优先推动关键卡点闭环。`;
  }

  if (/账期|应收|回款|付款|财务/.test(q)) {
    const dealSummary = ctx.historicalDealAmount > 0
      ? `外部 ERP 历史累计成交 ${formatMoney(ctx.historicalDealAmount)}${ctx.lastDealAt ? `（最近成交 ${ctx.lastDealAt.slice(0, 10)}）` : ''}`
      : '暂无外部 ERP 历史实账成交';
    return `系统主档暂未单独登记合同账期条款；当前 ${dealSummary}，${ctx.hasRecentDealLock ? '处于近 730 天成交免掉海保护态' : '暂无 730 天成交保护'}。`;
  }

  if (/成交|订单|历史|erp|保护|公海|金额/.test(q)) {
    const dealText = ctx.historicalDealAmount > 0
      ? `历史累计成交 ${formatMoney(ctx.historicalDealAmount)}${ctx.lastDealAt ? `，最近成交日期 ${ctx.lastDealAt.slice(0, 10)}` : ''}`
      : '尚无外部 ERP 历史实账成交';
    const lockText = ctx.hasRecentDealLock || ctx.hasOverseasDeal
      ? '当前处于成交保护期内，免于回流公海'
      : ctx.staleDays >= STALE_DAYS
        ? `已 ${ctx.staleDays} 天未跟进且无成交保护，存在回流公海风险`
        : '当前暂无成交保护，建议保持定期跟进';
    return `${dealText}；${lockText}。`;
  }

  if (/商机|阶段|报价|推进|在途/.test(q)) {
    if (ctx.openDeals.length === 0) {
      return '该客户当前在您权限范围内暂无在途商机，可点击「建商机」发起新项目跟进。';
    }
    const total = ctx.openDeals.reduce((sum, item) => sum + item.amount, 0);
    const top = ctx.openDeals
      .slice(0, 3)
      .map(d => `「${d.name}」（${STAGE_LABELS[d.stage] ?? d.stage}，${formatMoney(d.amount)}）`)
      .join('；');
    return `当前共有 ${ctx.openDeals.length} 笔在途商机，合计 ${formatMoney(total)}：${top}。`;
  }

  if (/联系人|关键人|决策人|对接/.test(q)) {
    if (ctx.activeContactCount === 0 && ctx.departedContactCount === 0) {
      return '该客户尚未登记关联联系人，建议在右侧「关联联系人」卡片尽快补录关键对接人。';
    }
    return `该客户已登记在职联系人 ${ctx.activeContactCount} 位${ctx.departedContactCount > 0 ? `（另有 ${ctx.departedContactCount} 位已标记离职）` : ''}；出于脱敏规范，明文联系方式请在右侧卡片按需点击眼睛图标核验查看。`;
  }

  const followPart = ctx.recentFollowCount > 0
    ? `近 14 天留痕 ${ctx.recentFollowCount} 条`
    : ctx.lastFollowAt
      ? `已 ${ctx.staleDays} 天未新增跟进`
      : '尚未登记跟进记录';
  const dealsPart = ctx.openDeals.length > 0
    ? `在途商机 ${ctx.openDeals.length} 笔（${formatMoney(ctx.openDeals.reduce((s, d) => s + d.amount, 0))}），未决卡点 ${ctx.openBlockers.length} 项`
    : '暂无在途商机';
  const erpPart = ctx.historicalDealAmount > 0
    ? `历史 ERP 成交 ${formatMoney(ctx.historicalDealAmount)}（${ctx.hasRecentDealLock ? '730 天保护中' : '保护期外'}）`
    : '暂无历史实账成交';

  return `${ctx.grade} 级客户「${ctx.accountName}」：${followPart}；${dealsPart}；${erpPart}；在职联系人 ${ctx.activeContactCount} 位。`;
}

async function queryGateway(
  question: string,
  ctx: StructuredContext,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const base = env.CBS_AI_GATEWAY_BASE_URL?.trim().replace(/\/+$/, '');
  const key = env.CBS_AI_GATEWAY_API_KEY?.trim();
  const model = (env.CBS_AI_TEXT_MODEL || env.CBS_AI_CHAT_MODEL || env.CBS_AI_MODEL)?.trim();
  if (!base || !key || !model) return null;

  const timeoutRaw = Number(env.CBS_AI_TIMEOUT_MS);
  const timeoutMs = Number.isSafeInteger(timeoutRaw) && timeoutRaw > 0 && timeoutRaw <= 30_000
    ? timeoutRaw
    : AI_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 320,
        messages: [
          {
            role: 'system',
            content: '你是销售工作台客户助手。请仅基于提供的权限内结构化业务事实，用简洁中文回答（不超过 180 字），不编造数据、不输出任何个人敏感联系方式。',
          },
          {
            role: 'user',
            content: `客户结构化事实：\n${JSON.stringify(ctx)}\n\n用户提问：${question}`,
          },
        ],
      }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const text = typeof data?.choices?.[0]?.message?.content === 'string'
      ? data.choices[0].message.content.replace(/\s+/g, ' ').trim()
      : '';
    if (!text || text.includes(key)) return null;
    return text.slice(0, 600);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function createAccountAiAction(
  store: AccountStore,
  dealSettings: Pick<DealSettingsReader, 'authorize'>,
  clock: () => Date,
  env: NodeJS.ProcessEnv = process.env,
) {
  const { run } = store;

  async function readableDealsActor(actor: CrmActor): Promise<CrmActor | null> {
    try {
      return await dealSettings.authorize(actor, 'deal.read');
    } catch (error) {
      if (error instanceof CrmDenied) return null;
      throw error;
    }
  }

  return async function askAccountAi(actor: CrmActor, raw: unknown): Promise<AccountAiAskResult> {
    const input = strictInput(raw, ['accountId', 'question']);
    const accountId = requiredId(input, 'accountId');
    const question = requiredText(input, 'question', 300);
    const account = await store.account(actor, accountId, 'read');
    const now = clock();
    const since14d = new Date(now.getTime() - STALE_DAYS * DAY_MS).toISOString();

    const dealActor = await readableDealsActor(actor);

    const contactsRows = await run(
      'SELECT is_departed FROM crm_contacts WHERE account_id = $1::bigint',
      [account.id],
    );
    const activeContactCount = contactsRows.filter(r => r.is_departed !== true).length;
    const departedContactCount = contactsRows.length - activeContactCount;

    let openDeals: StructuredContext['openDeals'] = [];
    let openBlockers: StructuredContext['openBlockers'] = [];
    let recentFollowCount = 0;

    if (dealActor) {
      const binds = new Binds();
      const dealRows = await run(
        'SELECT id, name, stage, amount FROM crm_deals WHERE account_id = ' +
          binds.add(account.id) + '::bigint AND ' + dealScope(dealActor, binds) +
          ' AND stage <> ALL(' + binds.add(CLOSED_STAGES) + '::text[]) ORDER BY updated_at DESC LIMIT 20',
        binds.values,
      );
      const dealIds = dealRows.map(r => String(r.id));
      let blockerRows: Array<Record<string, unknown>> = [];
      if (dealIds.length > 0) {
        blockerRows = await run(
          "SELECT deal_id, title, target_department, due_date FROM crm_deal_blockers WHERE deal_id = ANY($1::bigint[]) AND status = 'open' ORDER BY due_date ASC LIMIT 20",
          [dealIds],
        );
      }
      const blockersByDeal = new Map<string, number>();
      for (const b of blockerRows) {
        const id = String(b.deal_id);
        blockersByDeal.set(id, (blockersByDeal.get(id) ?? 0) + 1);
      }
      openDeals = dealRows.map(r => ({
        name: String(r.name),
        stage: String(r.stage),
        amount: Number(r.amount ?? 0),
        openBlockers: blockersByDeal.get(String(r.id)) ?? 0,
      }));
      openBlockers = blockerRows.map(b => ({
        title: String(b.title),
        department: String(b.target_department),
        dueDate: b.due_date instanceof Date ? b.due_date.toISOString() : String(b.due_date ?? ''),
      }));

      try {
        const [auditCount] = await run(
          "SELECT count(*)::int AS total FROM sw_governance_audit_logs WHERE action = $1 AND target_type = 'crm_account' AND target_id = $2 AND created_at >= $3::timestamptz",
          [TIMELINE_NOTE, account.id, since14d],
        );
        const [wpCount] = await run(
          'SELECT count(*)::int AS total' + PARTNER_EVENTS + 'AND d.account_id = $1::bigint AND e.created_at >= $2::timestamptz',
          [account.id, since14d],
        );
        recentFollowCount = Number(auditCount?.total ?? 0) + Number(wpCount?.total ?? 0);
      } catch {
        recentFollowCount = 0;
      }
    }

    const baseDate = account.lastFollowAt ?? account.createdAt;
    const staleDays = Math.max(0, Math.floor((now.getTime() - Date.parse(baseDate)) / DAY_MS));
    const hasRecentDealLock = Boolean(
      account.lastDealAt && now.getTime() - Date.parse(account.lastDealAt) <= 730 * DAY_MS,
    );

    const ctx: StructuredContext = {
      accountName: account.name,
      grade: account.grade,
      status: account.status,
      historicalDealAmount: account.historicalDealAmount,
      lastDealAt: account.lastDealAt,
      hasRecentDealLock,
      hasOverseasDeal: account.hasOverseasDeal,
      lastFollowAt: account.lastFollowAt,
      staleDays,
      recentFollowCount,
      openDeals,
      openBlockers,
      activeContactCount,
      departedContactCount,
    };

    const sourcesCount = [
      true,
      openDeals.length > 0 || openBlockers.length > 0,
      account.historicalDealAmount > 0 || Boolean(account.lastDealAt),
      recentFollowCount > 0 || Boolean(account.lastFollowAt),
      contactsRows.length > 0,
    ].filter(Boolean).length;

    const gatewayAnswer = await queryGateway(question, ctx, env);
    if (gatewayAnswer) {
      return {
        accountId: account.id,
        answer: gatewayAnswer,
        source: 'ai',
        sourcesCount,
        generatedAt: now.toISOString(),
      };
    }

    return {
      accountId: account.id,
      answer: buildLocalAnswer(question, ctx),
      source: 'local',
      sourcesCount,
      generatedAt: now.toISOString(),
      notice: '已基于当前权限内真实业务数据生成结构化答复。',
    };
  };
}

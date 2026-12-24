import { channelItems, defaultChannels, type LeadChannels } from '../shared/lead-channels';
import {
  addWorkdays, effectiveSource, hasContactData, PLACEHOLDER_COMPANY, REFERRAL_SOURCE, scoreLead,
  type LeadIntent, type WorkCalendar,
} from '../shared/lead-domain';
import { DECLINED, intentOf } from './lead-input';

// Everything an external advisor gets to see. Company, contact name and phone stay on the server.
export interface LeadAdvisorRequest {
  requirementSummary: string;
  productLines: string[];
  productLine: string | null;
  source: string | null;
  proxyPurchase: boolean;
  designatedBrand: string | null;
}

export interface LeadAdvisorReply {
  recommendedSolution: string;
  firstCallAdvice: string;
  productLine?: string;
  source?: string;
  intent?: LeadIntent;
}

export type LeadAdvisor = (request: LeadAdvisorRequest, options: { signal: AbortSignal }) => Promise<LeadAdvisorReply | null>;

// Values stated by the member always win over a suggestion.
export interface LeadFacts {
  requirementSummary: string;
  productLine: string | null;
  source: string | null;
  intent: LeadIntent | null;
  company: string | null;
  phone: string | null;
  proxyPurchase: boolean;
  designatedBrand: string | null;
}

export const ADVISOR_TIMEOUT_MS = 5_000;
export const SOLUTION_MAX = 2_000;
export const ADVICE_MAX = 300;

const plain = (text: string) => text.normalize('NFKC').toLowerCase();

// Only authorized lines are candidates, so a line outside the scope can never be suggested.
export function matchProductLine(text: string, lines: readonly string[]): string {
  const haystack = plain(text);
  const mentioned = (line: string) => {
    const name = plain(line).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    return new RegExp('(?<![a-z0-9_])' + name + '(?![a-z0-9_])', 'u').test(haystack) ||
      /\p{Script=Han}/u.test(name) && haystack.includes(plain(line));
  };
  return [...lines].sort((a, b) => b.length - a.length).find(mentioned) ?? lines[0];
}

// Words that say nothing about a channel on their own.
const VAGUE = new Set(['其他', '其它', '未知', '渠道', '来源', '线上', '线下', '在线', '平台', '客户', '咨询', '推荐', '介绍', '主动',
  '电话', '活动', '公司', '产品', '设备', '服务', 'other', 'others', 'misc', 'general', 'unknown', 'online', 'offline',
  'phone', 'service', 'direct']);

// Latin words need a boundary on both sides, Han text has none.
const LATIN = (words: string) => '(?<![a-z0-9_])(?:' + words + ')(?![a-z0-9_])';

function termsOf(label: string) {
  const whole = plain(label).trim();
  return [...new Set([whole, ...whole.split(/[/、\s]+/)])]
    .filter(term => term.length >= (/^[\x00-\x7f]+$/.test(term) ? 3 : 2) && !VAGUE.has(term));
}

function mentions(haystack: string, term: string) {
  const pattern = term.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp((/^[a-z0-9_]/.test(term) ? '(?<![a-z0-9_])' : '') + pattern +
    (/[a-z0-9_]$/.test(term) ? '(?![a-z0-9_])' : ''), 'u').test(haystack);
}

// The catalog belongs to the organization, so a kind of channel is recognized by its wording and not by one fixed code.
const inCode = (words: string) => new RegExp('(?:^|_)(?:' + words + ')(?:_|$)', 'i');
const KINDS = {
  referral: [inCode('referral'), /转介|(?:客户|朋友|同行|熟人)的?(?:介绍|推荐)/],
  event: [inCode('expo|event|exhibition|fair'), /展会|展台|会展|展览|参展/],
  website: [inCode('website|web|official|online_inquiry'), /官网|网站|在线咨询/],
  ai: [inCode('ai'), /人工智能|智能(?:问答|搜索|检索)/],
  search: [inCode('search_engine|seo|sem'), /(?<!智能)搜索/],
  social: [inCode('social'), /社交|社媒|短视频/],
  shop: [inCode('ecommerce|mall|shop'), /电商|商城|网店/],
  outbound: [inCode('outbound'), /主动(?:开发|录入|拓展)|外呼/],
  other: [inCode('others?'), /其他|其它/],
} satisfies Record<string, [RegExp, RegExp]>;
type Kind = keyof typeof KINDS;

const HINTS: [RegExp, Kind][] = [
  [new RegExp('展会|展台|会展|' + LATIN('expo')), 'event'], [new RegExp('官网|网站|在线咨询|' + LATIN('website')), 'website'],
  [/人工智能|智能搜索/, 'ai'], [/搜索|检索/, 'search'], [/社交|短视频/, 'social'], [/电商|商城/, 'shop'],
];

export function suggestChannel(channels: LeadChannels, text: string, source?: string | null) {
  const items = channelItems(channels);
  const explicit = items.find(item => item.code === source) ?? items.find(item => item.label === source);
  if (explicit) return explicit;
  type Item = typeof items[number];
  const isKind = (kind: Kind, code: string, label: string) => KINDS[kind][0].test(code) || KINDS[kind][1].test(label);
  const locate = (kind: Kind) => items.find(item => isKind(kind, item.code, item.label)) ??
    items.find(item => isKind(kind, item.groupCode, item.groupLabel));
  if (source === REFERRAL_SOURCE) return locate('referral');
  const haystack = plain(text);
  const longest = (terms: (item: Item) => string[]) => {
    let best: { item: Item; length: number } | undefined;
    for (const item of items) {
      for (const term of terms(item)) {
        if (term.length > (best?.length ?? 0) && mentions(haystack, term)) best = { item, length: term.length };
      }
    }
    return best?.item;
  };
  const mentioned = longest(item => [...termsOf(item.code), ...termsOf(item.label)]) ?? longest(item => termsOf(item.groupLabel));
  if (mentioned) return mentioned;
  const proxy = /代采|代购|代为采购/.test(text) && /(?<!不|未|没|没有|无)指定.{0,6}(?:品牌|型号|厂家)/u.test(text);
  if (proxy || /(?:客户|朋友|同行|熟人)的?介绍|转介绍/.test(text)) return locate('referral');
  for (const [pattern, kind] of HINTS) {
    if (pattern.test(haystack)) return locate(kind);
  }
  // Nothing was said about the channel. A combined group answers with its own catch-all entry.
  const fallback = locate('outbound') ?? locate('other');
  return fallback && isKind('other', fallback.groupCode, fallback.groupLabel)
    ? items.find(item => item.groupCode === fallback.groupCode && isKind('other', item.code, item.label)) ?? fallback : fallback;
}

function ruleIntent(text: string): LeadIntent {
  const intent = intentOf(text);
  return intent === 'low' && !DECLINED.test(text) && /需要|想要|希望|求购|选型|用于/.test(text) ? 'medium' : intent;
}

function ruleTexts(text: string, intent: LeadIntent, branded: boolean) {
  if (DECLINED.test(text)) {
    return {
      recommendedSolution: '暂不推荐具体方案，先发送一份通用资料，待客户需求明确后再匹配。',
      firstCallAdvice: '您好，知道您这边暂时不着急，我先发份资料给您参考，后面有需要随时找我，可以吗？',
    };
  }
  if (branded) {
    return {
      recommendedSolution: '按客户指定的品牌与规格准备报价，同时备一套同等规格的可替代方案。',
      firstCallAdvice: '您好，您指定的品牌我记下了，方便说一下具体规格、数量和希望什么时候到货吗？',
    };
  }
  if (intent === 'high') {
    return {
      recommendedSolution: '标准产品方案，搭配必要配件、安装培训与售后服务，并附正式报价。',
      firstCallAdvice: '您好，您的采购需求我看到了，方便确认一下数量、预算和希望什么时候用上吗？',
    };
  }
  if (/演示|试用|样品/.test(text)) {
    return {
      recommendedSolution: '标准产品方案，先安排一次现场演示或试用，确认效果后再定配置。',
      firstCallAdvice: '您好，您想先看看实际效果对吧，这周哪天方便，我给您安排一次演示？',
    };
  }
  return {
    recommendedSolution: '基础产品方案，搭配应用场景评估，确认使用条件后再选配件与服务。',
    firstCallAdvice: '您好，您的需求我看到了，方便先说说主要用在什么场景、现在最头疼的是什么吗？',
  };
}

function usableText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text && text.length <= max && !/[\u0000-\u001f\u007f]/.test(text) && !hasContactData(text) ? text : null;
}

// A late, failing or malformed advisor yields null. It can never fail the request.
async function askAdvisor(advisor: LeadAdvisor, request: LeadAdvisorRequest, timeoutMs: number) {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply: unknown = await Promise.race([
      (async () => advisor(request, { signal: abort.signal }))(),
      new Promise<null>(resolve => {
        timer = setTimeout(() => { resolve(null); abort.abort(); }, timeoutMs);
      }),
    ]);
    if (!reply || typeof reply !== 'object') return null;
    const { recommendedSolution, firstCallAdvice, productLine, source, intent } = reply as Record<string, unknown>;
    const solution = usableText(recommendedSolution, SOLUTION_MAX);
    const advice = usableText(firstCallAdvice, ADVICE_MAX);
    if (!solution || !advice) return null;
    return {
      recommendedSolution: solution, firstCallAdvice: advice,
      productLine: request.productLines.find(line => line === productLine) ?? null,
      source: usableText(source, 60),
      intent: (['high', 'medium', 'low'] as const).find(value => value === intent) ?? null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function adviseLead(facts: LeadFacts, options: {
  productLines: string[]; channels?: LeadChannels; calendar: WorkCalendar; now: Date; advisor?: LeadAdvisor; timeoutMs?: number;
}) {
  const { requirementSummary, proxyPurchase, designatedBrand } = facts;
  const text = requirementSummary.normalize('NFKC');
  const reply = options.advisor ? await askAdvisor(options.advisor, {
    requirementSummary, productLines: [...options.productLines], productLine: facts.productLine, source: facts.source,
    proxyPurchase, designatedBrand,
  }, options.timeoutMs ?? ADVISOR_TIMEOUT_MS) : null;

  const productLine = facts.productLine ?? reply?.productLine ?? matchProductLine(text, options.productLines);
  const intent = facts.intent ?? reply?.intent ?? ruleIntent(text);
  const channels = options.channels ?? defaultChannels;
  const requested = effectiveSource({ source: facts.source ?? reply?.source ?? '', proxyPurchase, designatedBrand });
  const channel = suggestChannel(channels, text, requested);
  // Preserve the original text contract until a catalog has been published.
  const source = channels === defaultChannels ? requested || channel?.label || '主动录入' : channel?.code ?? '待确认渠道';
  // The follow-up date is always planned below, so the score already counts it.
  const { score, grade, factors } = scoreLead({
    company: facts.company ?? PLACEHOLDER_COMPANY, phone: facts.phone, source: channel?.groupCode === 'referral' ? REFERRAL_SOURCE : source, intent,
    nextFollowAt: options.now.toISOString(), registryStatus: 'unverified',
  });
  const nextFollowAt = addWorkdays(options.now, grade === 'S' || grade === 'A' ? 1 : 3, options.calendar).toISOString();
  const { recommendedSolution, firstCallAdvice } = reply ?? ruleTexts(text, intent, proxyPurchase && !!designatedBrand);
  return {
    productLine, source, channelCode: channel?.code ?? null, intent, score, grade, factors, nextFollowAt, requirementSummary,
    recommendedSolution, firstCallAdvice, fallbackUsed: !reply,
  };
}

export type LeadSuggestion = Awaited<ReturnType<typeof adviseLead>>;

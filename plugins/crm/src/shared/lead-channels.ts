interface Ordered {
  sortOrder: number;
  enabled: boolean;
}

export interface LeadChannel extends Ordered {
  code: string;
  label: string;
}

export interface ChannelGroup extends Ordered {
  groupCode: string;
  groupLabel: string;
  items: LeadChannel[];
}

export interface LeadChannels {
  groups: ChannelGroup[];
  labelByCode: Record<string, string>;
}

const byOrder = (a: Ordered, b: Ordered) => a.sortOrder - b.sortOrder;

export function channelCatalog(groups: ChannelGroup[]): LeadChannels {
  return {
    groups: groups.map(group => ({ ...group, items: [...group.items].sort(byOrder) })).sort(byOrder),
    labelByCode: Object.fromEntries(groups.flatMap(group => group.items.map(item => [item.code, item.label]))),
  };
}

export const defaultChannels = channelCatalog([
  ['online_inquiry', '在线咨询', '官网咨询'],
  ['search_engine', '搜索引擎', '自然搜索'],
  ['ai_search', '人工智能检索', '智能问答'],
  ['social_media', '社交媒体', '社交平台咨询'],
  ['ecommerce', '线上商城', '商城咨询'],
  ['offline_event', '线下会展', '展会'],
  ['referral', '客户推荐', '客户介绍'],
  ['outbound', '主动开发', '主动录入'],
  ['other', '其他', '其他渠道'],
].map(([groupCode, groupLabel, label], sortOrder) => ({
  groupCode, groupLabel, sortOrder, enabled: true,
  items: [{ code: groupCode + '_general', label, sortOrder: 0, enabled: true }],
})));

export function channelItems(channels = defaultChannels, includeDisabled = false) {
  return channels.groups.flatMap(({ groupCode, groupLabel, enabled, items }) =>
    items.filter(item => includeDisabled || enabled && item.enabled).map(item => ({ ...item, groupCode, groupLabel })));
}

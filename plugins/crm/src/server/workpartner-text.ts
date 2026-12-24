import { redactLeadNote } from '../shared/lead-domain';

const FOLLOWUP = /客户|拜访|沟通|电话|致电|回访|会议|开会|交流|洽谈|报价|方案|演示|需求|合同|跟进|商机|推进|签约|招标|投标|测试|试用|样机|交付|采购|预算|付款|回款|对接|邀约|反馈|选型|验收/;
const EXPENSE = /报销|差旅费|打车费|车费|餐费|油费|住宿费|招待费|垫付|贴票|发票抬头|费用单/;
const NEXT = /(?:下一步|接下来|后续|下周|下个月|明天|后天|计划|约定|待办).*/su;

// What a person still has to decide on the page of the deal. The text only mentions it.
const CHANGES = {
  new_deal: /(?:新建|新增|创建|建立|建)(?:一?个|一条)?商机/,
  stage: /(?:阶段|推进到|推进至|进入|转到|转为).{0,8}(?:发现|方案|报价|谈判|赢单|输单|成交)|赢单|输单|已成交|已签约/,
  amount: /(?:金额|总价|报价|合同额|预算)[^。；\n]{0,12}\d|\d[\d,.]*\s*(?:万|亿|元)/,
  sign_entity: /签约主体|签约公司|合同主体|名义签/,
} as const;
export type BusinessChange = keyof typeof CHANGES;
export const CHANGE_LABELS: Record<BusinessChange, string> = {
  new_deal: '新建商机', stage: '商机阶段', amount: '金额', sign_entity: '签约主体',
};

export interface FollowupText {
  text: string;
  // False when nothing in the text itself points to sales work. A named customer still makes it relevant.
  relevant: boolean;
  expense: boolean;
  nextAction: string | null;
  changes: BusinessChange[];
}

// Sentences about expenses never reach a customer file, whatever else the message says. Contact data is masked first.
export function readFollowup(raw: string): FollowupText {
  const sentences = redactLeadNote(raw).split(/(?<=[。！？!?；;\n])/u);
  const kept = sentences.filter(sentence => !EXPENSE.test(sentence));
  const text = kept.join('').trim();
  const next = text.split(/[。！？!?；;\n]/u).map(sentence => NEXT.exec(sentence)?.[0].trim()).find(Boolean);
  return {
    text, relevant: FOLLOWUP.test(text), expense: kept.length < sentences.length,
    nextAction: next?.replace(/^(?:下一步|接下来|待办)(?:计划|行动)?\s*[:：是]?\s*/u, '').slice(0, 200) || null,
    changes: (Object.keys(CHANGES) as BusinessChange[]).filter(key => CHANGES[key].test(text)),
  };
}

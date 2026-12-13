import organization from '../../../../org/default/organization.json';

const email = /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~\-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,10}/giu;
const internationalPhone = /(?<![A-Za-z0-9_])(?:\+[\p{Zs}\t\r\n]?|00)[1-9](?:[\p{Zs}\t\r\n\/.()\p{Pd}]{0,3}\d){7,14}(?![A-Za-z0-9_])/gu;
const groupedMobile = /(?<![A-Za-z0-9_])(?:(?:\+|00)[1-9]\d{0,2}[\p{Zs}\t\r\n\/.(\p{Pd}]{0,3})?\d{3}[\p{Zs}\t\r\n\/.)\p{Pd}]{1,3}\d{4}[\p{Zs}\t\r\n\/.\p{Pd}]{1,3}\d{4}(?![A-Za-z0-9_])/gu;
const chineseMobile = /(?<![A-Za-z0-9_])(?:(?:\+|00)86[\p{Zs}\t\r\n\/.·()\p{Pd}]{0,3})?1[\p{Zs}\t\r\n\/.·()\p{Pd}]{0,3}[3-9](?:[\p{Zs}\t\r\n\/.·()\p{Pd}]{0,3}\d){9}(?![A-Za-z0-9_])/gu;
const northAmericanPhone = /(?<![A-Za-z0-9_])(?:\(\d{3}\)[ \t\r\n\/.-]{0,2}\d{3}[ \t\r\n\/.-]{0,2}|\d{3}[ \t\r\n\/.-]{1,2}\d{3}[ \t\r\n\/.-]{1,2})\d{4}(?![A-Za-z0-9_])/gu;
const localMobile = /(?<![A-Za-z0-9_])0(?:[ .\-]?[1-9])(?:[ .\-]?\d){8,9}(?![A-Za-z0-9_])/gu;
const landline = /(?<![\p{L}\d-])(?:\(?0(?:10|2\d|[3-9]\d{2})\)?[ .-]?\d{7,8})(?![\d-])/gu;
const feishuPersonal = /\b(?:ou|on)_[A-Za-z0-9]{10,}\b/g;
const personalLabel = /(?:联\s*系\s*人(?:姓名)?|经\s*办\s*人|负\s*责\s*人|对\s*接\s*人|签\s*字\s*人|个人姓名|姓\s*名|(?:contact(?:\s+(?:person|name))?|representative|full\s*name|personal\s*name))\s*[:：=]\s*[^\n\r,，;；。|]+/giu;
const labeledName = /(?:联\s*系\s*人(?:姓名)?|负\s*责\s*人|对\s*接\s*人|经\s*办\s*人|签\s*字\s*人)\s*(?!为主|机制|制度|列表|管理|培训|要求|权限|信息|可以|需要|应当|负责|进行|提交|确认|参加|审核|审批|登记|安排|设置|变更)(?:为|是)?\s*[\p{Script=Han}]{2,4}(?=$|[^\p{Script=Han}]|负责|说|表示|确认|回复|介绍|签收|致电)|(?:请找|可找|联系|找)\s*[「“]?(?:[小老][赵钱孙李周吴郑王冯陈杨何吕张罗刘徐胡黄林高]|[赵钱孙李周吴郑王冯陈杨何吕张罗刘徐胡黄林高某][\p{Script=Han}]{1,2})(?:[」”]|(?![\p{Script=Han}]))/gu;
const englishContactName = /\b((?:a|an|the)[ \t]+)?contact[ \t]+(?!(?:us|our|support|microphones?|sensors?|probes?|transducers?|measurements?|angles?|surfaces?|forces?|points?|resistance|pressure|switch(?:es)?|mechanics|area|stiffness|friction|stress|information|details?|form|page)\b)((?:person|name)[ \t]+|(?:dr|mrs?|ms|prof)\.?[ \t]+)?\p{L}[\p{L}'’-]*(?:[ \t]+\p{L}[\p{L}'’-]*){0,3}(?![\p{L}\p{N}_])/giu;
// Preserve approved service desk labels without accepting arbitrary personal names.
const { insights } = organization as { insights?: { supportLabels?: string[] } };
const supportLabels = insights?.supportLabels ?? ['ExampleLab ModelSuite', 'ExampleLab', 'DemoTools'];
if (!supportLabels.length || !supportLabels.every(label => /^[a-z]+(?: [a-z]+)*$/i.test(label))) {
  throw new Error('Invalid service desk label');
}
const publicSupport = new RegExp(
  String.raw`^contact(?:[ \t]*[:：=][ \t]*|[ \t]+)(?:${supportLabels.join('|')})\s+(?:customer\s+|technical\s+)?support\b`, 'i',
);
const engineeringWords = /石油化工|化工|重工|电工|军工|精工|科工|建工|施工|加工|人工|工艺|工程|工控|工业|工具|工信部|理工|轻工|核工|航工|职工|技工|焊工|返工|完工|分工|开工|竣工|停工|复工|用工|做工|务工/u;
const namedDuty = /(?:^|(?<=[\s，。；、：:（(「“由]))(?:[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦许何吕张孔曹严华魏陶姜谢邹苏潘葛彭鲁韦马苗方俞任袁柳史唐高罗林田黄宋梁郭刘徐胡曾肖钟戴叶邓傅程余杜夏江卢石廖贺][\p{Script=Han}]{1,2}|(?:欧阳|司马)[\p{Script=Han}]{1,2})(?=\s*(?:负责(?!人)|担任|任职|对接|签收|致电))/gu;
const namedRole = /(?:小|老)?(?:[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦许何吕张孔曹严华魏陶姜谢邹苏潘葛彭鲁韦马苗方俞任袁柳史唐高罗林田黄宋梁郭刘徐胡曾肖钟戴叶邓傅程余杜夏江卢石廖贺某]|欧阳|司马)(?:[ \t·]*\p{Script=Han}){0,2}[ \t]*(?:总工程师|总经理|经理|主管|主任|总监|(?:(?:高级|中级|初级|首席|资深|主任|助理)工程师|工程师)|教授|总(?=$|[^\p{Script=Han}]|负责|说|表示|确认|回复|介绍|建议|指出|来电|致电|签收)|工(?=$|[^\p{Script=Han}]|负责|说|表示|确认|回复|介绍|建议|指出|来电|致电|签收))/gu;
const anonymizedPersonalDuty = /^某[甲乙丙丁]\s*(?:负责|对接|签收|致电)/u;
const labeledPhone = /(?:联系电话|联系手机|个人电话|固话|电话|手机|\b(?:phone|mobile|tel)\b)\s*[:：=]\s*(?:\+?[\d(][\d\p{Zs}\t\r\n\/.·()\p{Pd}]{5,24}\d)(?!\d)/giu;
const cjkHonorific = /[\p{Script=Han}]{1,4}(?:先生|女士|小姐|老师)(?![\p{Script=Han}])/gu;

const credential = /\b(?:Bearer[ \t]+[A-Za-z0-9_+/.=-]{8,}|cih_[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{25,}|xox[baprs]-[A-Za-z0-9-]{15,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/gi;
const basicCredential = /\b((?:proxy-)?authorization["']?[ \t]*[:=][ \t]*["']?)?basic[ \t]+([A-Za-z0-9+/]{4,}={0,2})(?![A-Za-z0-9+/=_-])/gi;
const credentialAssignment = /\b(?:(?:access|refresh|auth|client|api|private)[ _-]?)?(?:token|secret|password|api[ _-]?key|authorization)["']?[ \t]*[:=][ \t]*["']?[^\s"'<>，。；,;]{8,}/gi;
const personalKey = /^(?:contacts?|person(?:al)?name|contact(?:person|name)|firstname|lastname|fullname|name(?:ofcontact|ofperson)|employee(?:name|id)|(?:open|union)id|(?:(?:contact|personal|cell)?(?:mobile(?:phone)?|phone|telephone|tel)(?:number|no)?|cellphone(?:number|no)?)|(?:contact|personal)?email(?:address)?|wechat|联系人(?:姓名|电话|手机)?|经办人|负责人|对接人|姓名|手机(?:号|号码)?|(?:联系|个人)?电话(?:号|号码)?|联系号码|个人邮箱|联系方式)$/iu;
const credentialKey = /^(?:authorization|bearer|password|passwd|(?:access|refresh|auth|api|session)?token|(?:client|api)?secret|apikey|privatekey|credential)s?$/i;

export function isPrivateField(key: string) {
  const normalized = key.normalize('NFKC').replace(/[\s_-]/g, '');
  return personalKey.test(normalized) || credentialKey.test(normalized) || redactPersonalText(key) !== key;
}

export function redactCredentialText(value: string) {
  return value.replace(basicCredential, (match, header: string | undefined, encoded: string) => {
    if (header) return '[已清洗]';
    // Bare “Basic” also occurs in prose. Only redact a decodable user/password pair.
    try { return atob(encoded).includes(':') ? '[已清洗]' : match; } catch { return match; }
  }).replace(credentialAssignment, '[已清洗]').replace(credential, '[已清洗]');
}

function redactLiteral(value: string): string {
  const normalized = value.normalize('NFKC');
  let redacted = redactCredentialText(normalized)
    .replace(personalLabel, (match) => publicSupport.test(match) ? match.match(publicSupport)![0] : '[已清洗]')
    .replace(englishContactName, (match, article: string | undefined, label: string | undefined, offset: number, source: string) => {
      if (article && !label) return match;
      const support = source.slice(offset).match(publicSupport)?.[0];
      if (!support) return '[已清洗]';
      return match.length > support.length ? support + ' [已清洗]' : match;
    })
    .replace(labeledName, '[已清洗]')
    .replace(namedRole, (match) => match.endsWith('工') && engineeringWords.test(match) ? match : '[已清洗]')
    .replace(namedDuty, '[已清洗]')
    .replace(labeledPhone, '[已清洗]')
    .replace(cjkHonorific, '[已清洗]')
    .replace(chineseMobile, '[已清洗]')
    .replace(groupedMobile, '[已清洗]')
    .replace(internationalPhone, '[已清洗]')
    .replace(northAmericanPhone, '[已清洗]')
    .replace(localMobile, '[已清洗]')
    .replace(landline, '[已清洗]')
    .replace(feishuPersonal, '[已清洗]');
  if (redacted.includes('@')) redacted = redacted.replace(email, '[已清洗]');
  if (anonymizedPersonalDuty.test(redacted.replaceAll('[已清洗]', ' ').trim())) return '[已清洗]';
  return redacted === normalized ? value : redacted;
}

export function redactPersonalText(value: string): string {
  const visible = value.replace(/[\p{Cf}\p{Cs}]/gu, '');
  const decoded = visible.replace(/(?:%[\da-f]{2})+/gi, (octets) => {
    try { return decodeURIComponent(octets); } catch { return octets; }
  }).replace(/[\p{Cf}\p{Cs}]/gu, '');
  if (decoded !== visible && redactLiteral(decoded) !== decoded) return '[已清洗]';
  return redactLiteral(visible);
}

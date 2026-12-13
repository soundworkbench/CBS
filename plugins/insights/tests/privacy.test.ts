import { describe, expect, it } from 'vitest';
import { mirrorPayload } from '../src/server/workbench-data';
import { assertSyncSection, DENIED_SYNC_SECTIONS, INSIGHTS_SYNC_SECTIONS, SourceIdSchema } from '../src/server/sync/contracts';
import { redactPersonalText, sanitizeProjectedValue, sanitizeSourceUrl, sanitizeTenderContacts } from '../src/server/sync/pii-sanitizer';

const personalName = ['甲', '某'].join('');
const domesticMobile = ['13', '9', '0000', '0000'].join(' ');
const internationalMobile = ['+', '44', '7700', '900-000'].join(' ');
const personalEmail = ['fixture.person', 'example.org'].join('@');
const officeEmail = ['procurement', 'example.org'].join('@');
const publicLine = ['010', '00000000'].join('-');

describe('sync privacy boundary', () => {
  it('defends the exact section allowlist and explicit denylist', () => {
    expect(INSIGHTS_SYNC_SECTIONS).toHaveLength(8);
    expect(DENIED_SYNC_SECTIONS.has('people')).toBe(true);
    for (const section of INSIGHTS_SYNC_SECTIONS) expect(() => assertSyncSection(section)).not.toThrow();
    for (const section of ['people', 'PEOPLE', 'unknown', 'news/', 123]) expect(() => assertSyncSection(section)).toThrow();
  });

  it('cleans labeled contacts and preserves only organizational office channels', () => {
    const organization = '示例采购中心';
    expect(sanitizeTenderContacts([
      { contactName: personalName, mobile: domesticMobile, email: personalEmail },
      { organization, officePhone: publicLine, officeEmail },
    ])).toEqual({ organization, officePhone: publicLine, officeEmail });
    expect(sanitizeTenderContacts({
      organization: personalName, officePhone: internationalMobile, officeEmail: personalEmail,
    })).toEqual({});
  });

  it('accepts explicitly labeled organizational fields in text and discards unclassified content', () => {
    expect(sanitizeTenderContacts([
      `代理机构：示例招标代理；办公电话：${publicLine}`,
      `联系人：${personalName}\n${internationalMobile}; ${personalEmail}`,
    ])).toEqual({ agency: '示例招标代理', officePhone: publicLine });
    expect(sanitizeTenderContacts(`contact: ${personalName} ${domesticMobile} ${personalEmail}`)).toEqual({});
    expect(sanitizeTenderContacts({ officeEmail: ['contact', 'gmail.com'].join('@') })).toEqual({});
  });

  it('supports projected object arrays, string arrays and empty arrays', () => {
    const organization = '示例采购中心';
    const agency = '示例招标代理';
    const projectNo = '123456-2026';
    const expected = { organization, agency, projectNo, officePhone: publicLine, officeEmail };
    expect(sanitizeTenderContacts([
      { buyer: organization, name: personalName, email: personalEmail, phone: domesticMobile },
      { agency, projectNumber: projectNo, officePhone: publicLine, officeEmail },
    ])).toEqual(expected);
    expect(sanitizeTenderContacts([
      `采购单位：${organization}`, `项目编号：${projectNo}`,
      `招标代理机构：${agency}；办公电话：${publicLine}；机构邮箱：${officeEmail}`,
      `联系人：${personalName}；联系电话：${domesticMobile}；电子邮箱：${personalEmail}`,
    ])).toEqual(expected);
    expect(sanitizeTenderContacts([])).toEqual({});
  });

  it('drops personal landlines and never inherits institutional attribution from another contact entry', () => {
    const organization = '示例采购中心';
    const unsafe = [
      { role: '项目联系人', name: personalName, phone: publicLine },
      { role: '联系人', organization, officePhone: publicLine, officeEmail },
      { organization, name: personalName, officePhone: publicLine, officeEmail },
      { organization, phone: publicLine, email: officeEmail },
      { officePhone: publicLine, officeEmail },
      `机构：${organization}；联系人：${personalName}；总机：${publicLine}`,
    ];
    expect(sanitizeTenderContacts([{ organization }, ...unsafe])).toEqual({ organization });
    expect(sanitizeTenderContacts(unsafe[0])).toEqual({});
    expect(sanitizeTenderContacts([`采购单位：${organization}`, `办公电话：${publicLine}`])).toEqual({ organization });
  });

  it('rejects high-confidence personal identifiers as source IDs and as project numbers', () => {
    const mobile = domesticMobile.replaceAll(' ', '');
    const externalIds = ['ou', 'on'].map((prefix) => [prefix, 'fixture'.repeat(2)].join('_'));
    for (const value of [mobile, ...externalIds, personalEmail, encodeURIComponent(personalEmail)]) {
      expect(SourceIdSchema.safeParse(value).success).toBe(false);
      expect(sanitizeTenderContacts({ projectNo: value })).toEqual({});
      expect(sanitizeProjectedValue({ projectNo: value })).toEqual({ projectNo: null });
    }
    const projectNo = 'overseas:ted:notice:123456-2026';
    expect(SourceIdSchema.parse(projectNo)).toBe(projectNo);
    expect(sanitizeTenderContacts({ projectNo })).toEqual({ projectNo });
    expect(sanitizeProjectedValue({ projectNo: '123456-2026' })).toEqual({ projectNo: '123456-2026' });
  });

  it('rejects formatted mobile numbers in source IDs and both project-number fields', () => {
    const digits = domesticMobile.replaceAll(' ', '');
    const groups = [digits.slice(0, 3), digits.slice(3, 7), digits.slice(7)];
    for (const separator of ['-', ' ', '.']) {
      for (const prefix of ['', '+86', `+86${separator}`]) {
        const value = prefix + groups.join(separator);
        expect(SourceIdSchema.safeParse(value).success).toBe(false);
        expect(sanitizeTenderContacts({ projectNo: value })).toEqual({});
        expect(sanitizeProjectedValue({ projectNo: value })).toEqual({ projectNo: null });
      }
    }

    for (const projectNo of ['overseas:ted:notice:123456-2026', 'ZB-2026-014', '123456-2026']) {
      expect(SourceIdSchema.parse(projectNo)).toBe(projectNo);
      expect(sanitizeTenderContacts({ projectNo })).toEqual({ projectNo });
      expect(sanitizeProjectedValue({ projectNo })).toEqual({ projectNo });
    }
  });

  it('preserves procurement identifiers, model numbers and dates while redacting international phones', () => {
    const preserved = ['overseas:ted:notice:123456-2026', 'TEST-123456-2026', '2026-12-10', '123456-2026'];
    for (const value of preserved) expect(redactPersonalText(value)).toBe(value);
    expect(redactPersonalText(internationalMobile)).toBe('[已清洗]');
    const malformed = '+1' + ' '.repeat(20000) + '2';
    expect(redactPersonalText(malformed)).toBe(malformed);
  });

  it('redacts explicitly named contacts and telephone numbers in public excerpts without classifying brands as names', () => {
    for (const phrase of [
      'ExampleLab ModelSuite 博客', 'EXAMPLE Multiphysics', 'DemoTools', '示例品牌',
      '麦克风阵列采用 ISO 3744:2010 和 IEC 61672-1 标准',
    ]) expect(redactPersonalText(phrase)).toBe(phrase);
    for (const phrase of [
      '请找' + ['某', '甲'].join(''), '对接人' + personalName, '联系电话：' + publicLine,
      '个人联系方式 ' + encodeURIComponent(personalEmail), domesticMobile, internationalMobile,
    ]) expect(redactPersonalText(phrase)).toContain('[已清洗]');
  });

  it('redacts contact labels without punctuation, named roles and irregular mobile number groups', () => {
    const sample = ['John', 'Smith'].join(' ');
    const mobileParts = ['138', '0000', '0000'];
    const contacts = [
      'Contact ' + sample, 'CONTACT PERSON ' + sample.toLowerCase(), '联系人 ' + ['张', '三'].join(''),
      '负责人 ' + ['李', '四'].join(''), '王' + '经理', '李' + '总', '张' + '工',
      mobileParts.join(' '), mobileParts.join('.'), mobileParts.join('·'), ['138', '000', '00000'].join('-'),
      ['1', '38', '00', '000000'].join(' '), ['+86', ...mobileParts].join(' '),
      ['+86', ...mobileParts].join('‑'),
    ];
    const publicTerms = 'ExampleLab ModelSuite · Simulation Module · EXAMPLE Multiphysics · DemoTools · ISO 3744:2010 · DIN EN 61672-1 · GB/T 13812-2019';
    for (const contact of contacts) {
      expect(redactPersonalText(publicTerms + ';' + contact)).toBe(publicTerms + ';[已清洗]');
    }
    expect(redactPersonalText('Contact Pressure 与 Contact Mechanics 在 EXAMPLE Multiphysics 中的应用'))
      .toBe('Contact Pressure 与 Contact Mechanics 在 EXAMPLE Multiphysics 中的应用');
  });

  it('preserves industry taxonomy and known support channels while clearing named contacts', () => {
    for (const value of ['石油化工、燃气与矿业', '化工与流程工业', '核电与核工', '轻工与纺织', 'Contact ExampleLab ModelSuite Support']) {
      expect(redactPersonalText(value)).toBe(value);
      expect(sanitizeProjectedValue({ name: value })).toEqual({ name: value });
    }
    const name = ['Alice', 'Wang'].join(' ');
    expect(redactPersonalText('Contact name ' + name)).toBe('[已清洗]');
    expect(redactPersonalText('Contact Dr. ' + 'Miller')).toBe('[已清洗]');
    expect(redactPersonalText(['李', '明', '负责技术对接'].join(''))).toBe('[已清洗]负责技术对接');
    expect(redactPersonalText('Contact ExampleLab ModelSuite Support; Contact name ' + name))
      .toBe('Contact ExampleLab ModelSuite Support; [已清洗]');
  });

  it('validates opaque source IDs independently of personal text scrubbing', () => {
    for (const value of ['overseas:ted:notice:123456-2026/domestic', '123456-2026', '01/试验-A']) {
      expect(SourceIdSchema.parse(value)).toBe(value);
    }
    for (const value of [' ', 'example\u0000ref', personalEmail, encodeURIComponent(personalEmail), 'People:1']) {
      expect(SourceIdSchema.safeParse(value).success).toBe(false);
    }
  });

  it('rejects evidence URLs that contain credentials or encoded personal data', () => {
    const base = 'https://example.org';
    const emailLink = base + '/items/' + encodeURIComponent(personalEmail);
    expect(sanitizeSourceUrl(emailLink)).toBeNull();
    expect(sanitizeSourceUrl(base + '/read?access_token=' + ['example', 'value'].join('-'))).toBeNull();
    expect(sanitizeSourceUrl(base + '/read?year=2026')).toBe(base + '/read?year=2026');
    expect(sanitizeSourceUrl('/items/demo', true)).toBe('/items/demo');
    expect(sanitizeSourceUrl('//example.org/item', true)).toBeNull();
  });

  it('scrubs personal labels and phone and email patterns in nested projection text', () => {
    const value = {
      winner: '示例仪器公司',
      contact_name: personalName,
      details: [
        { representative: `联系人: ${personalName}`, contactMobile: domesticMobile },
        `联系渠道 ${internationalMobile}，以及 ${personalEmail}`,
        ['ou', 'A'.repeat(12)].join('_'),
      ],
    };
    const cleaned = sanitizeProjectedValue(value);
    const serialized = JSON.stringify(cleaned);
    expect(serialized).toContain(value.winner);
    for (const pii of [personalName, domesticMobile, internationalMobile, personalEmail, value.details[2]]) {
      expect(serialized).not.toContain(pii);
    }
    expect(redactPersonalText('公开来源')).toBe('公开来源');
  });
});

it('removes lower-case names in contact contexts and entire Chinese names around roles', () => {
  const alice = ['alice', 'wang'].join(' ');
  const named = ['李', '明'].join('');
  for (const contact of [alice, alice.split(' ')[0], 'dr. ' + ['mil', 'ler'].join('')]) {
    expect(redactPersonalText('contact ' + contact)).toBe('[已清洗]');
  }
  expect(redactPersonalText('洽谈由' + named + '负责')).toBe('洽谈由[已清洗]负责');
  expect(redactPersonalText(named + '高级工程师')).toBe('[已清洗]');
});

it('distinguishes people from ordinary English engineering uses of contact', () => {
  const publicTerms = [
    'A contact microphone records vibration.',
    'A contact fixture reduces resonance.',
    'The contact impedance affects accuracy.',
    'Contact sensors and contact transducers measure vibration.',
    'Contact probe, Contact measurement, Contact angle, Contact surface',
    'Contact point, Contact force, Contact resistance, Contact pressure, Contact switch',
    'Basic acoustics and Contact ExampleLab ModelSuite Support',
  ];
  for (const term of publicTerms) expect(redactPersonalText(term)).toBe(term);
  const name = ['alice', 'wang'].join(' ');
  expect(redactPersonalText('A contact microphone records vibration. contact ' + name))
    .toBe('A contact microphone records vibration. [已清洗]');
});

it('redacts explicitly labeled contacts after an article and preserves nearby acoustics text', () => {
  const sentence = 'A contact microphone records vibration.';
  const contacts = [
    'the contact person ' + ['alice', 'wang'].join(' '),
    'the contact name ' + ['b', 'ob'].join(''),
    'the contact dr. ' + ['mil', 'ler'].join(''),
    'a contact person ' + ['alic', 'e'].join(''),
  ];
  for (const contact of contacts) {
    expect(redactPersonalText(contact)).toBe('[已清洗]');
    expect(redactPersonalText(sentence + ' ' + contact)).toBe(sentence + ' [已清洗]');
  }
});

it('omits structured contact facts when projecting a historical company mirror', () => {
  const number = Number(['139', '0000', '0000'].join(''));
  const technical = { code: 'frequency', name: '采样频率', value: number };
  const privateFacts = ['telephone', 'phone', 'mobile', 'email', 'wechat', 'contact'].map((code) =>
    ({ code, name: '附注', value: number }));
  const payload = { facts: [...privateFacts, { code: 'misc', name: '联系电话', value: number }, technical] };
  expect(mirrorPayload({ payload_json: payload })).toEqual({ facts: [technical] });
});

it('redacts all fifty mobile representations while preserving public terms verbatim', () => {
  const groups = ['139', '0000', '0000'];
  const separators = ['', ' ', '-', '.', '·', '\t', '\n', '\r\n', '/', '‑'];
  const variants = separators.flatMap((separator) => ['', '+86', '0086', '+86 ', '+86-']
    .map((prefix) => prefix + groups.join(separator)));
  expect(new Set(variants).size).toBe(50);
  for (const variant of variants) expect(redactPersonalText('电话 ' + variant)).toBe('电话 [已清洗]');
  for (const separator of ['/', '\n', '\r\n']) {
    const split = ['202', '555', '0104'].join(separator);
    expect(redactPersonalText(split)).toBe('[已清洗]');
    expect(redactPersonalText('Telephone: ' + split)).toBe('Telephone: [已清洗]');
    expect(redactPersonalText('手机：' + groups.join(separator))).toBe('[已清洗]');
  }
  for (const publicText of ['石油化工、燃气与矿业', '化工与流程工业', 'Contact ExampleLab ModelSuite Support']) {
    expect(redactPersonalText(publicText)).toBe(publicText);
  }
});

it('applies the same credential and numeric contact rules to fresh and historical news mirrors', () => {
  const mockCredential = ['fixture', 'credential', 'marker'].join('-');
  const privateNumber = Number(domesticMobile.replaceAll(' ', ''));
  const payload = {
    summary: ['公开摘要', 'contact ' + ['alice', 'wang'].join(' '), 'Bearer ' + mockCredential,
      'cih_' + mockCredential, 'client_secret=' + mockCredential].join('。'),
    detail: { telephone: privateNumber, contact: { value: privateNumber }, '手机号': privateNumber,
      frequencyHz: privateNumber, projectNo: 4200, secret: mockCredential },
  };
  const expected = {
    summary: '公开摘要。[已清洗]。[已清洗]。[已清洗]。[已清洗]',
    detail: { frequencyHz: privateNumber, projectNo: 4200 },
  };
  expect(sanitizeProjectedValue(payload)).toEqual(expected);
  expect(mirrorPayload({ payload_json: payload })).toEqual(expected);
});

import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const json = resolve(root, 'quality/matrix.json');
const markdown = resolve(root, 'quality/matrix.md');

const domains = { INS: '洞察', PLN: '规划', IPD: 'IPD', GTM: 'GTM', PLM: 'PLM', GOV: '治理与跨插件集成' };
const roles = ['rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer', 'anonymous'];
const line = z.string().min(1).refine((value) => value.trim() === value && !/[\r\n]/u.test(value));
const lines = z.array(line).nonempty();
const automation = z.object({ type: z.literal('vitest'), file: z.string().regex(/\.test\.tsx?$/u) }).strict();

const matrix = z.object({
  version: z.literal(1),
  cases: z.array(z.object({
    id: z.string().regex(/^UAT-(INS|PLN|IPD|GTM|PLM|GOV)-\d{3}$/u),
    domain: z.enum(Object.values(domains)),
    menu: line,
    role: z.enum(roles),
    priority: z.enum(['P0', 'P1', 'P2']),
    title: line,
    preconditions: lines,
    steps: lines,
    expected: lines,
    redlines: lines,
    automation: z.array(automation).nonempty(),
  }).strict()).min(68).max(76),
}).strict();

export function validateMatrix(value) {
  const parsed = matrix.parse(value);
  const ids = new Set();
  const titles = new Set();
  const coverage = new Set();
  for (const scenario of parsed.cases) {
    const { id, title, domain, role } = scenario;
    if (ids.has(id) || titles.has(title)) throw new Error(`重复用例：${id} ${title}`);
    if (domains[id.split('-')[1]] !== domain) throw new Error(`${id} 的编号与业务域不一致`);
    ids.add(id);
    titles.add(title);
    coverage.add(`${domain}/${role}`);

    for (const { file } of scenario.automation) {
      if (relative(root, resolve(root, file)) !== file || file.startsWith('../')) {
        throw new Error(`${id} 的自动化路径必须位于仓内：${file}`);
      }
      const path = resolve(root, file);
      if (realpathSync(path) !== path || !statSync(path).isFile()) {
        throw new Error(`${id} 的自动化路径必须是仓内文件：${file}`);
      }
    }
  }
  for (const domain of Object.values(domains)) {
    for (const role of roles) {
      if (!coverage.has(`${domain}/${role}`)) throw new Error(`缺少覆盖：${domain}/${role}`);
    }
  }
  return parsed;
}

export function renderMatrix({ cases }) {
  const output = [
    '# 示例验收测试清单（UAT Matrix）', '',
    '<!-- 由 scripts/qa/render-uat-matrix.mjs 从 matrix.json 生成。 -->', '',
    `共 ${cases.length} 条用例，覆盖六个业务域、六个标准角色和匿名访问。`, '',
    '使用隔离环境和单角色账号执行验收。匿名用例使用新的浏览器会话。执行写操作后，重新读取记录确认结果，再清理夹具。',
    '自动化链接指向覆盖相关行为的回归测试。其余步骤按用例手工核验。', '',
    '修改 `matrix.json` 后运行 `node quality/matrix.mjs` 生成本页。使用 --check 核验同步。', '',
  ];
  for (const domain of Object.values(domains)) {
    output.push(`## ${domain}`, '');
    for (const { id, title, menu, role, priority, preconditions, steps, expected, redlines, automation } of cases.filter((entry) => entry.domain === domain)) {
      output.push(`### ${id} ${title}`, '', `**入口** ${menu} · **角色** \`${role}\` · **优先级** ${priority}`, '',
        ...preconditions.map((item) => `- **前置条件** ${item}`), '', ...steps.map((item, index) => `${index + 1}. ${item}`), '',
        ...expected.map((item) => `- **预期** ${item}`),
        ...redlines.map((item) => `- **红线** ${item}`),
        ...automation.map(({ type, file, check }) => `- **自动化** [${type}${check ? ` · ${check}` : ''}](../${file})`), '');
    }
  }
  return output.join('\n');
}

export function readMatrix() {
  return validateMatrix(JSON.parse(readFileSync(json, 'utf8')));
}

export function checkMatrix() {
  if (readFileSync(markdown, 'utf8') !== renderMatrix(readMatrix())) {
    throw new Error('uat-matrix.md 已偏离 JSON。运行 node quality/matrix.mjs 重新生成。');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length === 0) writeFileSync(markdown, renderMatrix(readMatrix()));
  else if (args.length === 1 && args[0] === '--check') checkMatrix();
  else throw new Error('用法：node quality/matrix.mjs [--check]');
}

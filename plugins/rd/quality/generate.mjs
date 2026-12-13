// Synthetic coverage inputs only. These are not results from a running host.
import { writeFileSync } from 'node:fs';
import { validateMatrix, renderMatrix } from './matrix.mjs';
const cases = [];
const domains = [
  ['INS', '洞察'], ['PLN', '规划'], ['IPD', 'IPD'], ['GTM', 'GTM'], ['PLM', 'PLM'], ['GOV', '治理与跨插件集成'],
];
for (const [code, domain] of domains) {
  const roles = ['rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer', 'anonymous'];
  for (const [i, role] of [...roles, ...roles.slice(0, 5)].entries()) {
    const action = i < 7 ? '读取' : '编辑';
    cases.push({
      id: 'UAT-' + code + '-' + String(i + 1).padStart(3, '0'), domain, menu: domain,
      role, priority: 'P1', title: [domain, role, action].join(' · '),
      preconditions: ['创建隔离的示例记录'], steps: [action + '示例记录'],
      expected: [role === 'anonymous' ? '拒绝匿名访问' : '访问结果符合配置的角色范围'],
      redlines: ['禁止越权修改'], automation: [{type: 'vitest', file: 'tests/server-access-control.test.ts'}],
    });
  }
}
const data = validateMatrix({version: 1, cases});
writeFileSync(new URL('./matrix.json', import.meta.url), JSON.stringify(data) + '\n');
writeFileSync(new URL('./matrix.md', import.meta.url), renderMatrix(data));

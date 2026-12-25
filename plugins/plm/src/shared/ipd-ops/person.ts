const ROLE_PLACEHOLDER_PATTERN =
  /(?:经理|工程师|负责人|主管|总监|架构师|专员|团队|部门|岗位|人员|代表|组长|设计师|管理员|处理人|提交人|创建人|报告人|待分配|未分配|待指派|未指派)$|^(?:PMO?|PDT|LPDT|QA|QC|RD|SE|EE|ME|SW|HW|FAE|PQA|DQA|SQE|CQE|DQE|NPI|PE|TE|IE)$/i;

// A legacy position label is not a person and must not drive assignment.
export function singlePersonName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 64 || ROLE_PLACEHOLDER_PATTERN.test(name)) return '';
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .·'’\d-]*$/u.test(name) || /(?:\d[ -]?){7}/.test(name)) return '';
  return name;
}

export function personName(value: unknown): string {
  const single = singlePersonName(value);
  if (single) return single;
  if (typeof value !== 'string' || !value.includes('、')) return '';
  const parts = value.split('、').map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return '';
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const part of parts) {
    const clean = singlePersonName(part);
    if (!clean) return '';
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      valid.push(clean);
    }
  }
  const joined = valid.join('、');
  return joined.length <= 240 ? joined : '';
}

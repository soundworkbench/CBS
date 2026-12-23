// A legacy position label is not a person and must not drive assignment.
export function personName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 64 || /(?:经理|工程师|负责人|主管|总监|架构师|专员|团队|部门|岗位|待分配|未分配)$|^(?:PMO?|PDT|LPDT)$/i.test(name)) return '';
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .·'’\d-]*$/u.test(name) || /(?:\d[ -]?){7}/.test(name)) return '';
  return name;
}

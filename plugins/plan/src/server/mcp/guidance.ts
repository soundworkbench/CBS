import { planningHeader, planningTableName, planningTemplateLayout } from '../../shared/legacy/planning-template-display';
import { PLANNING_SCOPES, type PlanningScope } from '../../shared/legacy/planning-units';
import type { Query } from '../database';
import { readSections } from '../workbench/annual';
import { McpFault } from './errors';

export async function template(query: Query, { scope, template_id, section_id }: {
  scope?: PlanningScope; template_id?: string; section_id?: string;
}) {
  const templateScope = PLANNING_SCOPES.find(item => item === template_id);
  if (scope && templateScope && scope !== templateScope) throw new McpFault('INVALID_ARGUMENTS', '模板与范围不一致');
  const definitions = await readSections(query, { scope: scope ?? templateScope ?? null }, section_id ? [section_id] : null);
  const sections = definitions.flatMap(({ scope, number, title, group, guidance, templates }) => {
    const tables = templates.flatMap((table, index) => {
      if (template_id && !templateScope && template_id !== table.key) return [];
      return [{
        index, key: table.key, name: planningTableName(scope, number, index) || `表 ${index + 1}`,
        columns: (table.columns ?? []).map(planningHeader), ...planningTemplateLayout(scope, number, table),
      }];
    });
    if (template_id && !templateScope && !tables.length) return [];
    return [{ scope, template_id: scope, section_id: number, title, group, guidance, tables }];
  });
  if ((template_id || section_id) && !sections.length) throw new McpFault('NOT_FOUND', '模板或板块不存在', 404);
  return { sections };
}

type Method = { scope: PlanningScope; section: string; title: string } & (
  | { topic_ids: string[]; questions: string; thinking: string; criteria: string; mistakes: string; related: string }
  | { topic_ids: null }
);
type Topic = { topic_id: string; name: string; description: string };
const generalTopics: Topic[] = [
  { topic_id: 'baseline', name: '现状与差距', description: '选定基期和统一口径，列出实绩与目标的差距，并注明数据来源。' },
  { topic_id: 'targets', name: '目标与路径', description: '将差距分解为可量化的增量，逐项说明关键假设、负责人和时间节点。' },
  { topic_id: 'risks', name: '风险与验证', description: '列出可能推翻假设的证据、预警阈值和触发后的调整措施。' },
];
const generalMethod = {
  questions: '本板块要支持什么决策？哪些事实能验证判断？',
  thinking: '先核对基线，再比较可选路径，最后说明取舍和资源约束。',
  criteria: '目标可度量，数据可追溯，行动有责任角色和验收时间。',
  mistakes: '混用统计口径、重复计算增量或把假设当作事实。',
};

export async function method(query: Query, { scope, section, topic }: {
  scope?: PlanningScope; section?: string; topic?: string;
}) {
  const [rows, topics] = await Promise.all([
    query<Method>(`SELECT scope, section_number AS section,
        coalesce(m.title,s.title) AS title, m.topic_ids, m.questions_markdown AS questions,
        m.thinking_markdown AS thinking, m.criteria_markdown AS criteria, m.mistakes_markdown AS mistakes,
        m.related_markdown AS related
      FROM planning.plan_section_methods m FULL JOIN planning.plan_sections s USING (scope, section_number)
      WHERE ($1::text IS NULL OR scope = $1) AND ($2::text IS NULL OR section_number = $2)
      ORDER BY scope, coalesce(m.position,s.position), section`, [scope ?? null, section ?? null]),
    query<Topic>(`SELECT topic_id, name, body_markdown AS description FROM planning.plan_method_topics
      WHERE $1::text IS NULL OR scopes = '[]'::jsonb OR scopes ? $1 ORDER BY position, topic_id`, [scope ?? null]),
  ]);
  if (section && !rows.length) throw new McpFault('NOT_FOUND', '板块不存在', 404);
  const available = new Map(topics.map(item => [item.topic_id, item]));
  if (!available.size || rows.some(row => !row.topic_ids)) {
    for (const item of generalTopics) if (!available.has(item.topic_id)) available.set(item.topic_id, item);
  }
  const sections = rows.map(row => row.topic_ids ? row : {
    ...row, ...generalMethod, related: '', topic_ids: generalTopics.map(item => item.topic_id),
  }).filter(row => !topic || row.topic_ids.includes(topic));
  const selected = [...available.values()].filter(item => (!topic || item.topic_id === topic)
    && (!section || sections.some(row => row.topic_ids.includes(item.topic_id))));
  if (topic && !selected.length) throw new McpFault('NOT_FOUND', '未找到对应主题', 404);
  return { sections, topics: selected };
}

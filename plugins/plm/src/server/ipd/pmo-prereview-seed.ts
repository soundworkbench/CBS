import { DEFAULT_IPD_TEMPLATE_KEY, IPD_STANDARD_PHASES, IPD_STANDARD_LANES, IPD_STANDARD_PDP_NODES } from '../../shared/ipd/demo';
import type { Database } from '@nocobase/database';
import {
  CUSTOMER_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE_KEY, CUSTOMER_FLOW_TEMPLATE_NAME,
  TREND_DEV_FLOW_TEMPLATE_KEY, PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
  PRE_RESEARCH_FLOW_TEMPLATE, PRE_RESEARCH_FLOW_TEMPLATE_KEY,
  PUBLIC_RD_TASK_FLOW_TEMPLATE, PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY,
  SOFTWARE_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE_KEY, CBB_FLOW_TEMPLATE, CBB_FLOW_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_DELIVERABLES,
  PRODUCT_DEV_FLOW_NODES,
  PRODUCT_DEV_FLOW_PHASES,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_TEMPLATE_NAME,
  PRODUCT_DEV_FLOW_TEMPLATE_VERSION, currentTemplateName, LEGACY_CUSTOMER_FLOW_NAME,
  STANDARD_IPD_TEMPLATE_KEY, templateMetadata,
  type IpdProjectGrade,
  type IpdTemplate,
  type IpdTemplateNode,
} from '../../shared/ipd/index';
import { isPostgresDb } from '../sap-plm-service';
import { requireCollection, runInTransaction, toPlainRow } from './ipd-error';
import {
  PMO_ACTIVE_PREREVIEW_GATES,
  PMO_DEV_GUARDRAILS,
  PMO_PREREVIEW_CRITERIA,
  PMO_PREREVIEW_DELIVERABLES,
} from './pmo-prereview-data';

export {
  PMO_ACTIVE_PREREVIEW_GATES,
  PMO_DEV_GUARDRAILS,
  PMO_PREREVIEW_CRITERIA,
  PMO_PREREVIEW_DELIVERABLES,
};

export {
  DEFAULT_IPD_TEMPLATE_KEY,
  IPD_STANDARD_PHASES,
  IPD_STANDARD_LANES,
  IPD_STANDARD_PDP_NODES,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_TEMPLATE_NAME,
  PRODUCT_DEV_FLOW_PHASES,
  PRODUCT_DEV_FLOW_NODES,
  CUSTOMER_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE_KEY, CUSTOMER_FLOW_TEMPLATE_NAME,
  TREND_DEV_FLOW_TEMPLATE_KEY, PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
  PRE_RESEARCH_FLOW_TEMPLATE, PRE_RESEARCH_FLOW_TEMPLATE_KEY,
  PUBLIC_RD_TASK_FLOW_TEMPLATE, PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY,
  SOFTWARE_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE_KEY, CBB_FLOW_TEMPLATE, CBB_FLOW_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_DELIVERABLES,
};

import { slotName } from './deliverable-slots';
import { upgradeReviewTemplate } from './review-stage-upgrade';

export const defaultInitiators = {
  allowAdmin: true, allowPmo: true, allowLineOwner: true, allowProjectOwner: true,
};

// Apply defaults to old seed rows without overwriting a manager's explicit timing.
export function reviewDefaults(template: IpdTemplate, builtin?: IpdTemplate): IpdTemplate {
  const timings = new Map(builtin?.deliverables.map(d => [d.key, d.deliveryTiming]));
  const productFlow = [PRODUCT_DEV_FLOW_TEMPLATE_KEY, TREND_DEV_FLOW_TEMPLATE_KEY,
    PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY].includes(template.templateKey);
  const decisions = new Set(productFlow
    ? template.nodes.filter(n => n.nodeType === 'gate').flatMap(n =>
      (n.deliverables ?? []).filter(name => /评审(?:决议|(?:通过)?结论)$/.test(name)))
    : []);
  function defaultTiming(spec: IpdTemplate['deliverables'][number]) {
    const timing = timings.get(spec.key);
    if (timing) return timing;
    // A managed catalog can re-key a slot. Match the owner before comparing names.
    if (builtin) {
      const owner = template.nodes.find(n => spec.description?.startsWith(n.code + ' '));
      const original = owner && builtin.nodes.find(n => n.nodeKey === owner.nodeKey);
      const match = original && builtin.deliverables.find(d =>
        d.description?.startsWith(original.code + ' ') && slotName(d.name) === slotName(spec.name));
      if (match?.deliveryTiming) return match.deliveryTiming;
    }
    return decisions.has(spec.name) ? 'post_review_auto_archive' : 'pre_review_required';
  }
  return {
    ...template,
    ...templateMetadata(template.templateKey),
    reviewInitiatorPolicy: template.reviewInitiatorPolicy ?? { ...defaultInitiators },
    deliverables: template.deliverables.map(d => ({
      ...d, deliveryTiming: d.deliveryTiming || defaultTiming(d),
    })),
  };
}

export const PRODUCT_DEV_FLOW_TEMPLATE: IpdTemplate = reviewDefaults({
  templateKey: PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  name: PRODUCT_DEV_FLOW_TEMPLATE_NAME,
  category: 'PDP',
  version: PRODUCT_DEV_FLOW_TEMPLATE_VERSION,
  isActive: true,
  phases: [...PRODUCT_DEV_FLOW_PHASES],
  lanes: [...IPD_STANDARD_LANES],
  nodes: PRODUCT_DEV_FLOW_NODES.map(node => node.autoRules && node.preReviewStage !== 'MP'
    ? { ...node, autoRules: node.autoRules.filter(rule => rule !== 'ebom_frozen') }
    : node),
  deliverables: [...PRODUCT_DEV_FLOW_DELIVERABLES],
  criteria: [...PMO_PREREVIEW_CRITERIA],
  guardrails: [...PMO_DEV_GUARDRAILS],
});

function productVariant(templateKey: string, name: string, firstPhase: 'concept' | 'plan'): IpdTemplate {
  const source = PRODUCT_DEV_FLOW_TEMPLATE;
  const phases = source.phases.slice(source.phases.findIndex(p => p.key === firstPhase))
    .map((phase, i) => ({ ...phase, order: i + 1 }));
  const nodes = source.nodes.filter(n => phases.some(p => p.key === n.phaseKey));
  const keys = new Set(nodes.map(n => n.nodeKey));
  const retained = (key: string) => keys.has(key);
  const omitted = new Set(firstPhase === 'plan' ? ['立项', '需求'] : ['立项']);
  return reviewDefaults({
    ...source, templateKey, name, phases,
    nodes: nodes.map((node, i) => ({
      ...node, order: i + 1,
      predecessors: node.predecessors.filter(retained), successors: node.successors.filter(retained),
    })),
    deliverables: source.deliverables.filter(d => !omitted.has(d.stage)),
    criteria: source.criteria.filter(c => !omitted.has(c.stage)).map(c =>
      c.crossStageRef && omitted.has(c.crossStageRef.split(':')[0]) ? { ...c, crossStageRef: undefined } : c),
    guardrails: source.guardrails.filter(g => g.applicableStages.some(stage => !omitted.has(stage))),
  });
}

export const TREND_DEV_FLOW_TEMPLATE = productVariant(TREND_DEV_FLOW_TEMPLATE_KEY, '趋势开发流程', 'concept');
export const PRODUCT_IMPROVEMENT_FLOW_TEMPLATE = productVariant(
  PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY, '产品改进流程', 'plan',
);

export const DEFAULT_IPD_PDP_TEMPLATE: IpdTemplate = {
  templateKey: DEFAULT_IPD_TEMPLATE_KEY,
  name: '标准研发流程（旧7阶段）',
  category: 'PDP',
  version: '2.0',
  isActive: true,
  phases: [...IPD_STANDARD_PHASES],
  lanes: [...IPD_STANDARD_LANES],
  nodes: [...IPD_STANDARD_PDP_NODES],
  deliverables: [...PMO_PREREVIEW_DELIVERABLES],
  criteria: [...PMO_PREREVIEW_CRITERIA],
  guardrails: [...PMO_DEV_GUARDRAILS],
};

export const BUILTIN_IPD_TEMPLATES: readonly IpdTemplate[] = [
  PRODUCT_DEV_FLOW_TEMPLATE,
  DEFAULT_IPD_PDP_TEMPLATE,
  CUSTOMER_FLOW_TEMPLATE,
  SOFTWARE_FLOW_TEMPLATE,
  CBB_FLOW_TEMPLATE,
  TREND_DEV_FLOW_TEMPLATE,
  PRODUCT_IMPROVEMENT_FLOW_TEMPLATE,
  PRE_RESEARCH_FLOW_TEMPLATE,
  PUBLIC_RD_TASK_FLOW_TEMPLATE,
];

export interface TailoredTemplateNode extends IpdTemplateNode {
  isTailoredOut: boolean;
}

/**
 * Shared tailoring policy used consistently during both project creation and node updates:
 * - Mandatory gates (`nodeType === 'gate'` & mandatory for `grade`) can NEVER be tailored out.
 * - Mandatory S/A activities cannot be tailored out; Grade B activities may be optionally tailored out.
 * - Non-mandatory nodes for `grade` can always be tailored out.
 */
export function canTailorOutNode(
  nodeType: 'gate' | 'activity',
  mandatoryGrades: readonly string[],
  grade: IpdProjectGrade,
): boolean {
  const isMandatoryForGrade = mandatoryGrades.includes(grade);
  if (!isMandatoryForGrade) return true;
  if (nodeType === 'gate') return false;
  return grade === 'B';
}

/**
 * Pure S/A/B tailoring engine:
 * - Any node whose mandatoryGrades does not include `grade` is tailored out by default.
 * - Callers may additionally tailor out optional activity nodes via `customTailoredOutKeys`,
 *   governed by the exact same `canTailorOutNode` rule enforced on later updates.
 */
export function tailorTemplateNodesForGrade(
  template: IpdTemplate,
  grade: IpdProjectGrade,
  customTailoredOutKeys: readonly string[] = [],
): TailoredTemplateNode[] {
  const customSet = new Set(customTailoredOutKeys);
  return template.nodes
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((node) => {
      const isMandatoryForGrade = node.mandatoryGrades.includes(grade);
      const defaultTailoredOut = !isMandatoryForGrade;
      const allowCustomTailor = canTailorOutNode(node.nodeType, node.mandatoryGrades, grade);
      const isTailoredOut =
        defaultTailoredOut || (allowCustomTailor && customSet.has(node.nodeKey));
      return {
        ...node,
        isTailoredOut,
      };
    });
}

export interface SeedIpdTemplatesResult {
  insertedTemplates: number;
  skippedTemplates: number;
  templateKeys: string[];
  stats: {
    activeGatesCount: number;
    deliverablesCount: number;
    requiredDeliverablesCount: number;
    criteriaCount: number;
    vetoCriteriaCount: number;
    crossStageRefCount: number;
    guardrailsCount: number;
  };
}

/**
 * Idempotent loader for example ruleset and default IPD PDP template.
 * Uses ON CONFLICT DO NOTHING on PostgreSQL and check-before-insert on ORM/mock DBs.
 */
export async function seedIpdTemplatesAndPreReview(
  db: Database,
  templates: readonly IpdTemplate[] = BUILTIN_IPD_TEMPLATES,
): Promise<SeedIpdTemplatesResult> {
  const tplCol = requireCollection(db, 'rd_ipd_templates');

  let insertedTemplates = 0;
  let skippedTemplates = 0;
  const templateKeys: string[] = [];

  for (const tpl of templates) {
    templateKeys.push(tpl.templateKey);

    if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
      const now = new Date();
      const [rows] = await db.sequelize.query(
        `INSERT INTO rd_ipd_templates (
          template_key, name, category, version, is_active,
          phases_json, lanes_json, nodes_schema_json,
          deliverables_schema_json, criteria_schema_json, guardrails_json,
          "createdAt", "updatedAt"
        ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13)
        ON CONFLICT (template_key) DO NOTHING
        RETURNING template_key`,
        {
          bind: [
            tpl.templateKey,
            tpl.name,
            tpl.category,
            tpl.version,
            tpl.isActive,
            JSON.stringify(tpl.phases),
            JSON.stringify(tpl.lanes),
            JSON.stringify(tpl.nodes),
            JSON.stringify(tpl.deliverables),
            JSON.stringify(tpl.criteria),
            JSON.stringify(tpl.guardrails),
            now,
            now,
          ],
        },
      );
      if (Array.isArray(rows) && rows.length > 0) {
        insertedTemplates += 1;
      } else {
        skippedTemplates += 1;
      }
      continue;
    }

    const existing = await tplCol.model.findOne({
      where: { template_key: tpl.templateKey },
    });
    if (existing) {
      skippedTemplates += 1;
      continue;
    }

    await tplCol.model.create({
      template_key: tpl.templateKey,
      name: tpl.name,
      category: tpl.category,
      version: tpl.version,
      is_active: tpl.isActive,
      phases_json: tpl.phases,
      lanes_json: tpl.lanes,
      nodes_schema_json: tpl.nodes,
      deliverables_schema_json: tpl.deliverables,
      criteria_schema_json: tpl.criteria,
      guardrails_json: tpl.guardrails,
    });
    insertedTemplates += 1;
  }

  if (templateKeys.includes(CUSTOMER_FLOW_TEMPLATE_KEY)) {
    await runInTransaction(db, async transaction => {
      await tplCol.model.update({ name: CUSTOMER_FLOW_TEMPLATE_NAME }, {
        where: { template_key: CUSTOMER_FLOW_TEMPLATE_KEY, name: LEGACY_CUSTOMER_FLOW_NAME }, transaction,
      });
      await db.getCollection('rd_projects')?.model.update({ template_name: CUSTOMER_FLOW_TEMPLATE_NAME }, {
        where: { template_name: LEGACY_CUSTOMER_FLOW_NAME }, transaction,
      });
    });
  }

  return {
    insertedTemplates,
    skippedTemplates,
    templateKeys,
    stats: {
      activeGatesCount: PMO_ACTIVE_PREREVIEW_GATES.length,
      deliverablesCount: PMO_PREREVIEW_DELIVERABLES.length,
      requiredDeliverablesCount: PMO_PREREVIEW_DELIVERABLES.filter((d) => d.isRequired).length,
      criteriaCount: PMO_PREREVIEW_CRITERIA.length,
      vetoCriteriaCount: PMO_PREREVIEW_CRITERIA.filter((c) => c.isVeto).length,
      crossStageRefCount: PMO_PREREVIEW_CRITERIA.filter((c) => Boolean(c.crossStageRef)).length,
      guardrailsCount: PMO_DEV_GUARDRAILS.length,
    },
  };
}

export const seedPmoPreReviewData = seedIpdTemplatesAndPreReview;

const LEGACY_SIX_STAGE_KEYS = ['charter', 'concept', 'plan', 'develop', 'verify', 'release'] as const;

function isLegacySixStageSeed(phases: unknown): boolean {
  if (!Array.isArray(phases) || phases.length !== LEGACY_SIX_STAGE_KEYS.length) return false;
  return phases.every(
    (item, idx) =>
      Boolean(item) &&
      typeof item === 'object' &&
      (item as { key?: unknown }).key === LEGACY_SIX_STAGE_KEYS[idx],
  );
}

// Partial writes need the stored arrays before display-name upgrades and slot filtering.
export function storedTemplateRow(plain: Record<string, unknown>, fallbackKey = DEFAULT_IPD_TEMPLATE_KEY) {
  const templateKey = String(plain.template_key ??
    (currentTemplateName(String(plain.name)) === CUSTOMER_FLOW_TEMPLATE_NAME ? CUSTOMER_FLOW_TEMPLATE_KEY : fallbackKey));
  const defaults = BUILTIN_IPD_TEMPLATES.find(t => t.templateKey === templateKey) ?? DEFAULT_IPD_PDP_TEMPLATE;
  // Seed rows store a bare list. Managed rows also carry the threshold and edit revision.
  const rules = plain.guardrails_json as IpdTemplate['guardrails'] | Pick<IpdTemplate,
    'guardrails' | 'maxRegularFailBeforeBlock' | 'lockVersion' | 'reviewInitiatorPolicy'> | null;
  const managed = rules && !Array.isArray(rules) ? rules : undefined;
  const rawPhases = plain.phases_json;
  const hasStoredPhases = Array.isArray(rawPhases) && rawPhases.length > 0;
  const upgradedPhases = !managed && templateKey === DEFAULT_IPD_TEMPLATE_KEY && isLegacySixStageSeed(rawPhases);
  const phases: IpdTemplate['phases'] =
    !hasStoredPhases
      ? [...defaults.phases]
      : upgradedPhases
        ? [...IPD_STANDARD_PHASES]
        : (rawPhases as IpdTemplate['phases']);
  const template: IpdTemplate = {
    templateKey,
    reviewInitiatorPolicy: managed?.reviewInitiatorPolicy,
    name: currentTemplateName(String(plain.name ?? defaults.name)),
    category: plain.category === 'TDP' ? 'TDP' : 'PDP',
    version: String(plain.version ?? defaults.version),
    isActive: plain.is_active !== false,
    phases,
    lanes: (plain.lanes_json as IpdTemplate['lanes']) ?? [...IPD_STANDARD_LANES],
    nodes: (plain.nodes_schema_json as IpdTemplate['nodes']) ?? [...defaults.nodes],
    deliverables:
      (plain.deliverables_schema_json as IpdTemplate['deliverables']) ??
      [...defaults.deliverables],
    criteria:
      (plain.criteria_schema_json as IpdTemplate['criteria']) ?? [...defaults.criteria],
    guardrails: (Array.isArray(rules) ? rules : managed?.guardrails) ?? [...defaults.guardrails],
    ...(managed && { maxRegularFailBeforeBlock: managed.maxRegularFailBeforeBlock, lockVersion: managed.lockVersion }),
  };
  return { template, managed, upgradedPhases, builtin: defaults.templateKey === templateKey ? defaults : undefined };
}

export function mapTemplateRow(plain: Record<string, unknown>, fallbackKey = DEFAULT_IPD_TEMPLATE_KEY): IpdTemplate {
  const { template, builtin } = storedTemplateRow(plain, fallbackKey);
  return reviewDefaults(upgradeReviewTemplate(template), builtin);
}

export async function loadIpdTemplate(
  db: Database,
  templateKey = PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  transaction?: unknown,
): Promise<IpdTemplate | null> {
  const tplCol = db.getCollection('rd_ipd_templates');
  if (tplCol) {
    const row = await tplCol.model.findOne({ where: { template_key: templateKey }, transaction });
    if (row) return mapTemplateRow(toPlainRow(row), templateKey);
  }
  if (templateKey === STANDARD_IPD_TEMPLATE_KEY) return loadIpdTemplate(db, DEFAULT_IPD_TEMPLATE_KEY, transaction);
  return BUILTIN_IPD_TEMPLATES.find(t => t.templateKey === templateKey) ?? null;
}

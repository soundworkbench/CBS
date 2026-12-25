import { DEFAULT_IPD_TEMPLATE_KEY, IPD_STANDARD_PHASES, IPD_STANDARD_LANES, IPD_STANDARD_PDP_NODES } from '../../shared/ipd/demo';
import type { Database } from '@nocobase/database';
import {
  CUSTOMER_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE_KEY,
  SOFTWARE_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE_KEY, CBB_FLOW_TEMPLATE, CBB_FLOW_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_DELIVERABLES,
  PRODUCT_DEV_FLOW_NODES,
  PRODUCT_DEV_FLOW_PHASES,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_TEMPLATE_NAME,
  PRODUCT_DEV_FLOW_TEMPLATE_VERSION,
  type IpdProjectGrade,
  type IpdTemplate,
  type IpdTemplateNode,
} from '../../shared/ipd/index';
import { isPostgresDb } from '../sap-plm-service';
import { requireCollection, toPlainRow } from './ipd-error';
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
  CUSTOMER_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE_KEY,
  SOFTWARE_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE_KEY, CBB_FLOW_TEMPLATE, CBB_FLOW_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_DELIVERABLES,
};

import { upgradeReviewTemplate } from './review-stage-upgrade';

export const defaultInitiators = {
  allowAdmin: true, allowPmo: true, allowLineOwner: true, allowProjectOwner: true,
};

// Apply defaults to old seed rows without overwriting a manager's explicit timing.
export function reviewDefaults(template: IpdTemplate): IpdTemplate {
  const decisions = new Set(template.templateKey === PRODUCT_DEV_FLOW_TEMPLATE_KEY
    ? template.nodes.filter(n => n.nodeType === 'gate').flatMap(n =>
      (n.deliverables ?? []).filter(name => /评审(?:决议|(?:通过)?结论)$/.test(name)))
    : []);
  return {
    ...template,
    reviewInitiatorPolicy: template.reviewInitiatorPolicy ?? { ...defaultInitiators },
    deliverables: template.deliverables.map(d => ({
      ...d, deliveryTiming: d.deliveryTiming ?? (decisions.has(d.name) ? 'post_review_auto_archive' : 'pre_review_required'),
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

export function mapTemplateRow(plain: Record<string, unknown>, fallbackKey = DEFAULT_IPD_TEMPLATE_KEY): IpdTemplate {
  const templateKey = String(plain.template_key ?? fallbackKey);
  const defaults = BUILTIN_IPD_TEMPLATES.find(t => t.templateKey === templateKey) ?? DEFAULT_IPD_PDP_TEMPLATE;
  // Seed rows store a bare list. Managed rows also carry the threshold and edit revision.
  const rules = plain.guardrails_json as IpdTemplate['guardrails'] | Pick<IpdTemplate,
    'guardrails' | 'maxRegularFailBeforeBlock' | 'lockVersion' | 'reviewInitiatorPolicy'> | null;
  const managed = rules && !Array.isArray(rules) ? rules : undefined;
  const rawPhases = plain.phases_json;
  const hasStoredPhases = Array.isArray(rawPhases) && rawPhases.length > 0;
  const phases: IpdTemplate['phases'] =
    !hasStoredPhases
      ? [...defaults.phases]
      : !managed && templateKey === DEFAULT_IPD_TEMPLATE_KEY && isLegacySixStageSeed(rawPhases)
        ? [...IPD_STANDARD_PHASES]
        : (rawPhases as IpdTemplate['phases']);
  return reviewDefaults(upgradeReviewTemplate({
    templateKey,
    reviewInitiatorPolicy: managed?.reviewInitiatorPolicy,
    name: String(plain.name ?? defaults.name),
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
  }));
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
  return BUILTIN_IPD_TEMPLATES.find(t => t.templateKey === templateKey) ?? null;
}

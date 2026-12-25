import { referenceSchema, validateReferenceFiles } from './review-references';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  IpdAutoCheckRuleSchema, IpdDeliverableArtifactKindSchema, IpdDeliverableStageSchema, IpdNodeTypeSchema, IpdPhaseKeySchema,
  IpdPreReviewCheckModeSchema, IpdPreReviewStageSchema, IpdProjectGradeSchema, IpdSwimlaneKeySchema,
  type IpdTemplate,
} from '../../shared/ipd/types';
import { AccessControlError } from '../access-control/errors';
import { HISTORY } from '../admin-config/collections';
import { scanZeroPiiStrict } from '../pii-guard';
import { toPlainRow } from './ipd-error';
import { criterionNodeKeys } from './node-criteria';
import { BUILTIN_IPD_TEMPLATES, mapTemplateRow, reviewDefaults } from './pmo-prereview-seed';

const key = z.string().trim().min(1).max(80).regex(/^[\p{L}\d_.:-]+$/u);
const label = z.string().trim().min(1).max(255);
const text = z.string().trim().max(4000);
const order = z.number().int().min(0).max(100000);
const threshold = z.number().int().min(1).max(1000);
const keys = z.array(key).max(1000);
const node = z.object({
  nodeKey: key, code: label, name: label, phaseKey: IpdPhaseKeySchema, phaseLabel: label,
  laneKey: IpdSwimlaneKeySchema, nodeType: IpdNodeTypeSchema, ownerRole: z.string().trim().max(120), order,
  mandatoryGrades: z.array(IpdProjectGradeSchema).max(3), preReviewStage: IpdPreReviewStageSchema.optional(),
  autoRules: z.array(IpdAutoCheckRuleSchema).max(4).optional(), predecessors: keys, successors: keys,
  foolproofTip: text.optional(), parentNodeKey: key.nullish(), isSummary: z.boolean().optional(),
  planLevel: label.optional(), wbsLevel: order.optional(), wbsLinked: z.boolean().optional(),
  isCritical: z.boolean().optional(), reviewType: z.enum(['DCP', 'TR', 'PEER_REVIEW', 'PRE_REVIEW']).nullish(),
  durationDays: order.optional(), deliverables: z.array(label).max(500).optional(),
  blockThreshold: threshold.optional(),
}).strict();
const deliverable = z.object({
  // An explicit null unlinks a file. Older clients omit this key altogether.
  referenceTemplate: referenceSchema.nullable().transform(value => value ?? undefined).optional(),
  deliveryTiming: z.enum(['pre_review_required', 'post_review_auto_archive']).optional(),
  key, stage: IpdDeliverableStageSchema, sortOrder: order, name: label, isRequired: z.boolean(),
  description: text.nullish(), suggestedArtifactKind: IpdDeliverableArtifactKindSchema, autoRule: IpdAutoCheckRuleSchema.optional(),
}).strict();
const criterion = z.object({
  itemKey: key, stage: IpdPreReviewStageSchema, sortOrder: order, title: label, isVeto: z.boolean(),
  checkMode: IpdPreReviewCheckModeSchema, autoRule: IpdAutoCheckRuleSchema.optional(), crossStageRef: label.optional(),
  relatedDocs: z.array(label).max(100), criteriaPrompt: text, nodeKey: key.optional(), nodeKeys: keys.optional(),
  nodeCode: label.optional(), nodeName: label.optional(), category: label.optional(),
}).strict();
const guardrail = z.object({
  key, sortOrder: order, isPinnedTop: z.boolean(), applicableStages: z.array(IpdPreReviewStageSchema).max(20),
  category: label, content: text.min(1),
}).strict();

function validReferences(template: IpdTemplate) {
  const phases = new Set(template.phases.map(p => p.key));
  const lanes = new Set(template.lanes.map(l => l.key));
  const nodes = new Set(template.nodes.map(n => n.nodeKey));
  const bindings = template.criteria.map(criterionNodeKeys);
  return phases.size === template.phases.length && lanes.size === template.lanes.length &&
    template.deliverables.every(d => d.deliveryTiming !== 'post_review_auto_archive' ||
      (d.suggestedArtifactKind === 'document' && d.isRequired && template.nodes.some(n =>
        n.nodeType === 'gate' && n.preReviewStage === d.stage && (!n.deliverables || n.deliverables.includes(d.name))))) &&
    nodes.size === template.nodes.length &&
    new Set(template.deliverables.map(d => d.key)).size === template.deliverables.length &&
    new Set(template.criteria.map(c => c.itemKey)).size === template.criteria.length &&
    new Set(template.guardrails.map(g => g.key)).size === template.guardrails.length &&
    template.nodes.every(n => phases.has(n.phaseKey) && lanes.has(n.laneKey) &&
      [...n.predecessors, ...n.successors, n.parentNodeKey].every(k => !k || (k !== n.nodeKey && nodes.has(k)))) &&
    // The runtime switches the entire template to node binding when any criterion has a node key.
    (bindings.every(list => !list.length) || bindings.every(list => list.length && list.every(k => nodes.has(k))));
}

const templateSchema = z.object({
  description: label.optional(), sortOrder: order.optional(),
  reviewInitiatorPolicy: z.object({
    allowAdmin: z.boolean(), allowPmo: z.boolean(), allowLineOwner: z.boolean(), allowProjectOwner: z.boolean(),
  }).strict().optional(),
  templateKey: key, name: label, category: z.enum(['PDP', 'TDP']), version: label, isActive: z.boolean(),
  phases: z.array(z.object({ key: IpdPhaseKeySchema, label, order }).strict()).min(1).max(32),
  lanes: z.array(z.object({ key: IpdSwimlaneKeySchema, label, order }).strict()).min(1).max(4),
  nodes: z.array(node).min(1).max(1000), deliverables: z.array(deliverable).max(5000),
  criteria: z.array(criterion).max(5000), guardrails: z.array(guardrail).max(500),
  maxRegularFailBeforeBlock: threshold.default(3), lockVersion: z.number().int().nonnegative().safe().default(0),
}).strict().refine(validReferences);

export async function listIpdTemplatesAdmin(db: Database) {
  const model = db.getCollection('rd_ipd_templates')?.model;
  const rows = model ? await model.findAll({ order: [['id', 'ASC']] }) : [];
  const templates = rows.length ? rows.map(row => mapTemplateRow(toPlainRow(row))) : structuredClone(BUILTIN_IPD_TEMPLATES);
  return templates.map(t => ({ ...reviewDefaults(t), lockVersion: t.lockVersion ?? 0, maxRegularFailBeforeBlock: t.maxRegularFailBeforeBlock ?? 3 }));
}

export async function saveIpdTemplateAdmin(db: Database, body: unknown, actorUserId: string) {
  const parsed = templateSchema.safeParse(body);
  if (!parsed.success || scanZeroPiiStrict(parsed.data).length) {
    throw new AccessControlError('INVALID_TEMPLATE', 422, '请检查模板字段、节点引用、评审规则和隐私信息');
  }
  const model = db.getCollection('rd_ipd_templates')?.model;
  const snapshots = db.getCollection(HISTORY)?.model;
  if (!model || !snapshots) throw new AccessControlError('CONFIG_UNAVAILABLE', 503, '模板或快照表尚未就绪');
  const conflict = () => new AccessControlError('VERSION_CONFLICT', 409, '模板已更新，请刷新后重试');
  return db.sequelize.transaction(async transaction => {
    const where = { template_key: parsed.data.templateKey };
    const row = await model.findOne({ where, transaction, lock: true });
    const previous = row ? mapTemplateRow(toPlainRow(row)) : null;
    const previousByKey = new Map(previous?.deliverables.map(d => [d.key, d]));
    const input = reviewDefaults({
      ...parsed.data,
      reviewInitiatorPolicy: parsed.data.reviewInitiatorPolicy ?? previous?.reviewInitiatorPolicy,
      deliverables: parsed.data.deliverables.map(d => {
        const prior = previousByKey.get(d.key);
        const referenceTemplate = Object.hasOwn(d, 'referenceTemplate') ? d.referenceTemplate : prior?.referenceTemplate;
        return { ...d, deliveryTiming: d.deliveryTiming ?? prior?.deliveryTiming, referenceTemplate };
      }),
    });
    if (input.lockVersion !== (previous?.lockVersion ?? 0)) throw conflict();
    await validateReferenceFiles(db, input, previous, transaction);
    const lockVersion = input.lockVersion + 1;
    const values = {
      ...where, name: input.name, category: input.category, version: input.version, is_active: input.isActive,
      phases_json: input.phases, lanes_json: input.lanes, nodes_schema_json: input.nodes,
      deliverables_schema_json: input.deliverables, criteria_schema_json: input.criteria,
      guardrails_json: { guardrails: input.guardrails, maxRegularFailBeforeBlock: input.maxRegularFailBeforeBlock,
        reviewInitiatorPolicy: input.reviewInitiatorPolicy, lockVersion },
    };
    if (previous) {
      const [updated] = await model.update(values, { where: { ...where, version: previous.version }, transaction });
      if (updated !== 1) throw conflict();
    } else await model.create(values, { transaction });
    const payload = { ...input, lockVersion };
    await snapshots.create({
      module: 'ipd_template:' + input.templateKey, version: lockVersion, previous, payload,
      operation: '保存流程模板', actor: actorUserId, time: new Date().toISOString(),
    }, { transaction });
    return payload;
  });
}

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
import { BUILTIN_IPD_TEMPLATES, mapTemplateRow, reviewDefaults, storedTemplateRow } from './pmo-prereview-seed';

const key = z.string().trim().min(1).max(80).regex(/^[\p{L}\d_.:-]+$/u);
const label = z.string().trim().min(1).max(255);
const text = z.string().trim().max(4000);
const order = z.number().int().min(0).max(100000);
const threshold = z.number().int().min(1).max(1000);
const keys = z.array(key).max(1000);
const extensions = z.array(z.string().trim().regex(/^\.?[a-zA-Z0-9]{1,32}$/)).max(100);
const revision = z.number().int().nonnegative().safe();
function optional<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess(value => value === null ? undefined : value, schema.optional());
}
const node = z.object({
  nodeKey: key, code: label, name: label, phaseKey: IpdPhaseKeySchema, phaseLabel: label,
  laneKey: IpdSwimlaneKeySchema, nodeType: IpdNodeTypeSchema, ownerRole: z.string().trim().max(120), order,
  mandatoryGrades: z.array(IpdProjectGradeSchema).max(3), preReviewStage: optional(IpdPreReviewStageSchema),
  autoRules: optional(z.array(IpdAutoCheckRuleSchema).max(4)), predecessors: keys, successors: keys,
  foolproofTip: optional(text), parentNodeKey: key.nullish(), isSummary: optional(z.boolean()),
  planLevel: optional(label), wbsLevel: optional(order), wbsLinked: optional(z.boolean()),
  isCritical: optional(z.boolean()), reviewType: z.enum(['DCP', 'TR', 'PEER_REVIEW', 'PRE_REVIEW']).nullish(),
  durationDays: optional(order), deliverables: optional(z.array(label).max(500)),
  deliverableFormats: optional(z.record(label, extensions)), blockThreshold: optional(threshold),
}).strict();
const deliverable = z.object({
  // An explicit null unlinks a file. Older clients omit this key altogether.
  referenceTemplate: referenceSchema.nullable().transform(value => value ?? undefined).optional(),
  deliveryTiming: optional(z.enum(['pre_review_required', 'post_review_auto_archive'])),
  key, stage: IpdDeliverableStageSchema, sortOrder: order, name: label, isRequired: z.boolean(),
  description: text.nullish(), suggestedArtifactKind: IpdDeliverableArtifactKindSchema, autoRule: optional(IpdAutoCheckRuleSchema),
  allowedExtensions: optional(extensions),
}).strict();
const criterion = z.object({
  itemKey: key, stage: IpdPreReviewStageSchema, sortOrder: order, title: label, isVeto: z.boolean(),
  checkMode: IpdPreReviewCheckModeSchema, autoRule: optional(IpdAutoCheckRuleSchema), crossStageRef: optional(label),
  relatedDocs: z.preprocess(value => value ?? [], z.array(label).max(100)),
  criteriaPrompt: text, nodeKey: optional(key), nodeKeys: optional(keys),
  nodeCode: optional(label), nodeName: optional(label), category: optional(label), rawTitle: optional(text),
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
  maxRegularFailBeforeBlock: threshold.default(3), lockVersion: revision.default(0),
}).strict().refine(validReferences);

const referenceSaveSchema = z.object({
  templateKey: key, deliverableKey: key, referenceTemplate: referenceSchema.nullable(), lockVersion: revision.optional(),
}).strict();

// Format map keys are user-entered document names, never part of a public error path.
function fieldPath(path: string) {
  return path.replace(/\.deliverableFormats\..*$/s, '.deliverableFormats').replace(/\[(\d+)\]/g, '.$1') || '$';
}

function checkPrivacy(value: unknown) {
  const violations = scanZeroPiiStrict(value);
  if (violations.length) {
    throw new AccessControlError('PII_VIOLATION', 422, '请移除模板中的个人隐私信息', {
      errorFields: violations.map(({ path, kind }) => ({ path: fieldPath(path.replace(/^\$\./, '')), code: kind })),
    });
  }
}

function parseInput<T extends z.ZodTypeAny>(schema: T, body: unknown): z.output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AccessControlError('INVALID_TEMPLATE', 422, '请检查模板字段、节点引用和评审规则', {
      errorFields: parsed.error.issues.map(({ path, code }) => ({ path: fieldPath(path.join('.')), code })),
    });
  }
  checkPrivacy(parsed.data);
  return parsed.data;
}

export async function listIpdTemplatesAdmin(db: Database) {
  const model = db.getCollection('rd_ipd_templates')?.model;
  const rows = model ? await model.findAll({ order: [['id', 'ASC']] }) : [];
  const templates = rows.length ? rows.map(row => mapTemplateRow(toPlainRow(row))) : structuredClone(BUILTIN_IPD_TEMPLATES);
  return templates.map(t => ({ ...reviewDefaults(t), lockVersion: t.lockVersion ?? 0, maxRegularFailBeforeBlock: t.maxRegularFailBeforeBlock ?? 3 }));
}

function templateModels(db: Database) {
  const model = db.getCollection('rd_ipd_templates')?.model;
  const snapshots = db.getCollection(HISTORY)?.model;
  if (!model || !snapshots) throw new AccessControlError('CONFIG_UNAVAILABLE', 503, '模板或快照表尚未就绪');
  return { model, snapshots };
}

const conflict = () => new AccessControlError('VERSION_CONFLICT', 409, '模板已更新，请刷新后重试');

export async function saveIpdTemplateReference(db: Database, body: unknown, actorUserId: string) {
  const { templateKey, deliverableKey, referenceTemplate, lockVersion: expected } = parseInput(referenceSaveSchema, body);
  const { model, snapshots } = templateModels(db);
  return db.sequelize.transaction(async transaction => {
    const where = { template_key: templateKey };
    const row = await model.findOne({ where, transaction, lock: true });
    if (!row) throw new AccessControlError('TEMPLATE_NOT_FOUND', 404, '未找到流程模板');
    const plain = toPlainRow(row);
    const { template: previous, managed, upgradedPhases } = storedTemplateRow(plain);
    const current = previous.lockVersion ?? 0;
    if (expected !== undefined && expected !== current) throw conflict();
    const matches = previous.deliverables.filter(d => d.key === deliverableKey);
    if (matches.length !== 1) {
      throw new AccessControlError('INVALID_DELIVERABLE', 422, '未找到唯一匹配的交付件', {
        errorFields: [{ path: 'deliverableKey', code: 'invalid_reference' }],
      });
    }
    const updated = { ...matches[0] };
    if (referenceTemplate) {
      updated.referenceTemplate = referenceTemplate;
      // Recheck ownership even for a re-link of the same attachment.
      await validateReferenceFiles(db, { ...previous, deliverables: [updated] }, null, transaction);
      checkPrivacy({ referenceTemplate });
    } else delete updated.referenceTemplate;
    const deliverables = previous.deliverables.map(d => d === matches[0] ? updated : d);
    const lockVersion = current + 1;
    const [count] = await model.update({
      deliverables_schema_json: deliverables,
      guardrails_json: { ...managed, guardrails: previous.guardrails, lockVersion },
      ...(upgradedPhases && { phases_json: previous.phases }),
    }, { where, transaction });
    if (count !== 1) throw conflict();
    await snapshots.create({
      module: 'ipd_template:' + templateKey, version: lockVersion, previous,
      payload: { ...previous, deliverables, lockVersion }, operation: '保存参考模板',
      actor: actorUserId, time: new Date().toISOString(),
    }, { transaction });
    return { referenceTemplate, lockVersion };
  });
}

export async function saveIpdTemplateAdmin(db: Database, body: unknown, actorUserId: string) {
  const data = parseInput(templateSchema, body);
  for (const n of data.nodes) if (n.deliverableFormats) checkPrivacy({ deliverableFormats: Object.keys(n.deliverableFormats) });
  const { model, snapshots } = templateModels(db);
  return db.sequelize.transaction(async transaction => {
    const where = { template_key: data.templateKey };
    const row = await model.findOne({ where, transaction, lock: true });
    const previous = row ? mapTemplateRow(toPlainRow(row)) : null;
    const previousByKey = new Map(previous?.deliverables.map(d => [d.key, d]));
    const input = reviewDefaults({
      ...data,
      reviewInitiatorPolicy: data.reviewInitiatorPolicy ?? previous?.reviewInitiatorPolicy,
      deliverables: data.deliverables.map(d => {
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

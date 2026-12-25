import { reviewReferenceSlots } from '../../shared/ipd/reviewReferences';
import { currentTemplateName } from '../../shared/ipd/customerFlowTemplate';
import { deliverableProgress } from '../../shared/ipd/deliverableProgress';
import { isReviewNodeKey } from '../../shared/ai-prereview';
import { isLocalFlowTemplate } from '../../shared/projectStages';
import type { IpdNodeDeliverable, IpdTemplate, IpdTemplateNode } from '../../shared/ipd/types';
import { retiredSlots, slotName } from './deliverable-slots';
import type { DeliverableItem } from '../../shared/types';
import { parseJsonObject } from './ipd-error';
import { BUILTIN_IPD_TEMPLATES } from './pmo-prereview-seed';

export { slotName };

type Row = Record<string, unknown>;

export function isOrdinaryNode(node: Row) {
  const raw = parseJsonObject(node.raw_json);
  const key = String(node.node_key);
  return node.node_type !== 'gate' && !isReviewNodeKey(key) && raw?.g !== 1 &&
    !(node.node_type == null && (raw?.preReviewStage || /^node_tr\d+$/i.test(key))) &&
    !node.is_tailored_out && !node.is_summary && !raw?.isSummary && !node.archived && !node.deleted_at;
}

export function isLocalOrdinaryNode(project: Row, node: Row) {
  return isOrdinaryNode(node) && supportsLocalDeliverables(project) &&
    (project.source === 'native' || (project.source === 'meegle' && node.source === 'native' &&
      isLocalFlowTemplate(String(project.template_key ?? '').trim())));
}

export function supportsLocalDeliverables(project: Row) {
  return ['native', 'meegle', 'external'].includes(String(project.source))
    && !project.deleted_at && project.status !== 'archived';
}

export function projectTemplateKey(project: Row) {
  const key = String(project.template_key ?? '').trim();
  if (key) return key;
  const raw = parseJsonObject(project.raw_json);
  const base = parseJsonObject(raw?.project);
  return String(raw?.templateKey ?? base?.templateKey ?? '').trim() ||
    BUILTIN_IPD_TEMPLATES.find(t => t.name === currentTemplateName(String(project.template_name || base?.tpl)))?.templateKey;
}

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Map<string, string>();
  for (const item of value) {
    const key = typeof item === 'string' ? slotName(item) : '';
    if (key && !unique.has(key)) unique.set(key, item.trim());
  }
  return [...unique.values()];
}

function requiredNames(template: IpdTemplate, node: IpdTemplateNode) {
  // Older stage-based templates have no node-level lists. An explicit empty list
  // must not pull in every other task's outputs from the same stage.
  if (node.deliverables || !node.preReviewStage || template.nodes.some(n => Array.isArray(n.deliverables))) {
    return names(node.deliverables);
  }
  return names(template.deliverables.filter(d => d.stage === node.preReviewStage && d.isRequired).map(d => d.name));
}

function findTemplateNodeDeliverables(
  template: IpdTemplate | null | undefined,
  key: string,
  code: unknown,
  name: unknown,
  activityOnly: boolean,
): string[] {
  if (!template) return [];
  const node = template.nodes.find(n => n.nodeKey === key) ??
    template.nodes.find(n => n.code === code) ?? template.nodes.find(n => n.name === name);
  if (!node) return [];
  // Legacy activities can store an empty placeholder. Only recover their own outputs.
  if (activityOnly) return node.nodeType === 'activity' ? names(node.deliverables) : [];
  return requiredNames(template, node);
}

function standardNames(
  templateKey: string | undefined,
  key: string,
  code: unknown,
  name: unknown,
  activityOnly = false,
  dbTemplate?: IpdTemplate | null,
) {
  const fromDb = findTemplateNodeDeliverables(dbTemplate, key, code, name, activityOnly);
  if (fromDb.length) return fromDb;
  const builtin = BUILTIN_IPD_TEMPLATES.find(t => t.templateKey === templateKey);
  return findTemplateNodeDeliverables(builtin, key, code, name, activityOnly);
}

export function templateDeliverables(template: IpdTemplate, node: IpdTemplateNode) {
  const configured = names(node.deliverables);
  if (configured.length) return configured;
  if (Array.isArray(node.deliverables)) {
    return node.nodeType === 'gate' ? [] : standardNames(template.templateKey, node.nodeKey, node.code, node.name, true, template);
  }
  const standard = standardNames(template.templateKey, node.nodeKey, node.code, node.name, false, template);
  return standard.length ? standard : requiredNames(template, node);
}

export function templateOutputs(template: IpdTemplate, node: IpdTemplateNode) {
  const deliverables = templateDeliverables(template, node);
  const optional = template.deliverables.filter(d => !d.isRequired && d.description?.startsWith(node.code + ' '));
  const optionalDeliverables = deliverables.filter(name => optional.some(spec => spec.name === name));
  // Keep the full slot list for signing, but persist only the initial visible workload.
  const initial = resolveNodeDeliverables(template.templateKey, {
    node_key: node.nodeKey, node_type: node.nodeType, code: node.code,
    raw_json: { deliverables, optionalDeliverables, preReviewStage: node.preReviewStage },
  }, [], template);
  return { deliverables, optionalDeliverables, progressTotal: initial.progressTotal ?? 0 };
}

// The node owns the list. The catalog only supplies metadata, even when
// several activities and reviews in one stage share the same output name.
export function reviewDeliverables(template: IpdTemplate | null, row: Row, slots?: string[]) {
  const raw = parseJsonObject(row.raw_json);
  const nodeKey = String(row.node_key ?? raw?.k ?? '');
  const node = template?.nodes.find(n => n.nodeKey === nodeKey);
  // Some old rows carry a catalog but no node blueprint. Recover its owner metadata only.
  const owner = node ?? BUILTIN_IPD_TEMPLATES.find(t => t.templateKey === template?.templateKey)
    ?.nodes.find(n => n.nodeKey === nodeKey);
  const outputs = slots ?? (Array.isArray(raw?.deliverables) ? names(raw.deliverables)
    : template && node ? templateDeliverables(template, node) : []);
  const stage = raw?.preReviewStage ?? owner?.preReviewStage ?? owner?.phaseLabel;
  const catalog = template?.deliverables.filter(spec => spec.stage === stage) ?? [];
  const code = String(row.code || owner?.code || '');
  const retired = retiredSlots.get(nodeKey);
  return outputs.flatMap((name, i) => {
    const key = slotName(name);
    if (retired?.has(key)) return [];
    const matches = catalog.filter(spec => slotName(spec.name) === key);
    const spec = matches.find(d => d.description?.startsWith(code + ' ')) ?? matches[0];
    if (spec && !spec.isRequired && spec.deliveryTiming !== 'post_review_auto_archive') return [];
    return [{
      name, key: spec?.key ?? `${row.node_key}_${i + 1}`,
      deliveryTiming: spec?.deliveryTiming, isRequired: spec?.isRequired ?? true,
      suggestedArtifactKind: spec?.suggestedArtifactKind ?? 'document' as const,
    }];
  });
}

// Enrich only the response. Project snapshots, progress and submitted files are independent.
export function applyReviewReferences(
  template: IpdTemplate | null, row: Row, items: Pick<IpdNodeDeliverable, 'deliverableName' | 'referenceTemplate'>[],
) {
  if (!template || !items.length) return;
  const node = template.nodes.find(n => n.nodeKey === row.node_key)
    ?? template.nodes.find(n => n.code === row.code)
    ?? template.nodes.find(n => n.name === row.name);
  if (!node || node.nodeType !== 'gate' || row.node_type === 'activity') return;
  const refs = new Map(reviewReferenceSlots(template, node).map(d => [slotName(d.name), d.referenceTemplate]));
  for (const item of items) {
    const reference = refs.get(slotName(item.deliverableName));
    if (reference) item.referenceTemplate = reference;
  }
}

export function resolveNodeDeliverables(
  templateKey: string | undefined,
  row: Row,
  records: IpdNodeDeliverable[],
  template?: IpdTemplate | null,
) {
  const raw = parseJsonObject(row.raw_json);
  const nodeKey = String(row.node_key ?? raw?.k ?? '');
  const configured = names(raw?.deliverables);
  const emptyList = Array.isArray(raw?.deliverables) && !configured.length;
  const isGate = row.node_type === 'gate' || raw?.g === 1 || raw?.preReviewStage;
  const expected = configured.length || (emptyList && isGate) ? configured :
    standardNames(templateKey, nodeKey, row.code || raw?.t, row.name || raw?.n, emptyList, template);
  const retired = retiredSlots.get(nodeKey);
  const byName = new Map<string, IpdNodeDeliverable>();
  // Both queries order bindings by id, so the most recent real binding wins.
  for (const item of records) {
    const name = slotName(item.deliverableName);
    if (name && (item.artifactRefId || !byName.get(name)?.artifactRefId)) byName.set(name, item);
  }
  function addDocument(name: string, isRequired: boolean, ref = '') {
    const key = slotName(name);
    if (!key || byName.has(key) || (!ref && retired?.has(key))) return;
    byName.set(key, {
      projectWorkItemId: String(row.project_work_item_id), nodeKey, deliverableName: name,
      artifactKind: 'document', artifactRefId: ref, isRequired, lastVerifiedStatus: 'pending',
      lastVerifiedAt: null, boundByUserId: null, boundByRole: '',
    });
  }
  if (Array.isArray(raw?.dv)) {
    for (const item of raw.dv) {
      if (typeof item?.n !== 'string') continue;
      const file = item.f?.[0]?.name;
      addDocument(item.n.trim(), item.r === 1, typeof file === 'string' ? file : '');
    }
  }
  const optional = new Set(names(raw?.optionalDeliverables));
  for (const name of expected) addDocument(name, !optional.has(name));
  const catalog = template ?? BUILTIN_IPD_TEMPLATES.find(t => t.templateKey === templateKey);
  const review = isGate || isReviewNodeKey(nodeKey) ||
    (row.node_type == null && catalog?.nodes.some(n => n.nodeKey === nodeKey && n.nodeType === 'gate'));
  const hadSlots = byName.size > 0 || expected.length > 0;
  if (review && catalog && byName.size) {
    const slots = [...byName.values()].map(item => item.deliverableName);
    for (const spec of reviewDeliverables(catalog, row, slots)) {
      if (spec.deliveryTiming !== 'post_review_auto_archive') continue;
      const key = slotName(spec.name);
      const item = byName.get(key);
      if (!item?.id && !item?.artifactRefId) byName.delete(key);
    }
  }
  const deliverables = [...byName.values()];
  return { deliverables, ...(hadSlots ? deliverableProgress(deliverables) : {}) };
}

export function snapshotDeliverables(items: IpdNodeDeliverable[], legacy: DeliverableItem[]): DeliverableItem[] {
  const files = new Map(legacy.filter(d => typeof d?.n === 'string' && d.f?.length).map(d => [slotName(d.n), d.f]));
  return items.map(d => ({
    n: d.deliverableName, r: d.isRequired ? 1 : 0,
    f: files.get(slotName(d.deliverableName)) ?? (d.artifactRefId ? [{ name: d.artifactRefId }] : []),
    ...(d.artifactRefId && { artifactRefId: d.artifactRefId }),
    ...((d.artifactRefId || d.lastVerifiedStatus !== 'pending') && { lastVerifiedStatus: d.lastVerifiedStatus }),
  }));
}

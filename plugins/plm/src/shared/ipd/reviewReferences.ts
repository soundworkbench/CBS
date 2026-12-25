import type { IpdTemplate, IpdTemplateNode } from './templateTypes';
import { normalizeSlotName, retiredSlots } from './retiredSlots';

export const referenceDomain = 'plm_review_ref_templates';
export const referenceEntity = 'review_template';
export const referenceAccept = '.docx,.doc,.pptx,.ppt,.xlsx,.xls,.pdf,.md';
export const referenceMaxBytes = 5 * 1024 * 1024;

export function referenceMime(filename: string) {
  const dot = filename.lastIndexOf('.');
  const suffix = filename.slice(dot).toLowerCase();
  if (dot <= 0 || !referenceAccept.split(',').includes(suffix)) return null;
  return suffix === '.pdf' ? 'application/pdf' : suffix === '.md' ? 'text/plain' : 'application/octet-stream';
}

// A gate and its preparation task can have identically named outputs. The seeded
// catalog identifies the owner by code. Legacy stage-only templates omit it.
export function reviewReferenceSlots(template: IpdTemplate, node: IpdTemplateNode) {
  if (node.nodeType !== 'gate') return [];
  const retired = retiredSlots.get(node.nodeKey);
  return template.deliverables.filter(d => {
    if (d.deliveryTiming === 'post_review_auto_archive' || retired?.has(normalizeSlotName(d.name))) return false;
    if (node.deliverables && !node.deliverables.includes(d.name)) return false;
    if (d.description?.startsWith(node.code + ' ')) return true;
    if (d.stage !== node.preReviewStage) return false;
    return !d.description || !template.nodes.some(n => d.description?.startsWith(n.code + ' '));
  });
}

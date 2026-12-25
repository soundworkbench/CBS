import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import {
  formatAuditSummary,
  formatConflictKind,
  formatRelation,
  formatSource,
  formatEntityType,
  ontologyWords,
} from '../src/client/i18n';
import { AuditRows, OntologyWorkbenchApp } from '../src/client/OntologyWorkbenchApp';
import { propertyViews, sameValue } from '../src/client/property-views';
import { initialWalk, walkReducer } from '../src/client/walk-reducer';
import { ontologyPathnameForTab, ontologyTabForPathname } from '../src/client/route';
import { ontologyWorkbenchRegistration, platformRegistration } from '../src/shell-registration';
import { conflict } from './fixtures';

it('selects and preserves the registered view for direct links, trailing slashes and refreshes', () => {
  expect(ontologyTabForPathname('/platform')).toBe('entities');
  expect(ontologyTabForPathname('/platform/')).toBe('entities');
  expect(ontologyTabForPathname('/platform/conflicts')).toBe('conflicts');
  expect(ontologyTabForPathname('/ontology-workbench')).toBe('conflicts');
  expect(ontologyTabForPathname('/platform/crosswalk')).toBe('crosswalk');
  expect(ontologyTabForPathname('/platform/crosswalk/')).toBe('crosswalk');
  expect(ontologyTabForPathname('/platform/drafts')).toBe('drafts');
  expect(ontologyTabForPathname('/platform/drafts/')).toBe('drafts');
  expect(ontologyTabForPathname('/platform/knowledge')).toBe('knowledge');
  expect(ontologyTabForPathname('/platform/metrics')).toBe('metrics');
  expect(ontologyTabForPathname('/platform/audit')).toBe('audit');
  expect(ontologyTabForPathname('/platform/audit/')).toBe('audit');
  expect(ontologyTabForPathname('/ontology-workbench/audit')).toBe('audit');
  expect(ontologyTabForPathname('/ontology-workbench/audit/')).toBe('audit');
  expect(ontologyTabForPathname('/design')).toBe('components');
  expect(ontologyTabForPathname('/design/')).toBe('components');
  expect(ontologyTabForPathname('/design?view=all')).toBe('components');
  expect(ontologyTabForPathname('/platform/design-system')).toBe('components');
  expect(ontologyTabForPathname('/platform/design-system/')).toBe('components');
  expect(ontologyTabForPathname('/platform/design-system?view=all')).toBe('components');
  expect(ontologyTabForPathname('/platform/components')).toBe('components');
  expect(ontologyTabForPathname('/platform/components/')).toBe('components');
  expect(ontologyTabForPathname('/platform/components/?view=all')).toBe('components');

  // Tab switch URL sync round-trips cleanly so browser refresh lands on the active view
  for (const tab of ['entities', 'conflicts', 'crosswalk', 'drafts', 'knowledge', 'metrics', 'audit', 'components'] as const) {
    const platformUrl = ontologyPathnameForTab('/platform', tab);
    expect(platformUrl).not.toBeNull();
    expect(ontologyTabForPathname(platformUrl!)).toBe(tab);

    const legacyUrl = ontologyPathnameForTab('/ontology-workbench/crosswalk', tab);
    expect(legacyUrl).not.toBeNull();
    expect(ontologyTabForPathname(legacyUrl!)).toBe(tab);
  }
  expect(ontologyPathnameForTab('/platform', 'components')).toBe('/design');
  expect(ontologyPathnameForTab('/platform', 'audit')).toBe('/platform/audit');
  expect(ontologyPathnameForTab('/custom-embed', 'audit')).toBeNull();
});

it('registers platform in inset mode without duplicating shell pending counts', () => {
  expect(ontologyWorkbenchRegistration.id).toBe('platform');
  expect(ontologyWorkbenchRegistration.layoutMode).toBe('inset');
  expect(ontologyWorkbenchRegistration.pendingCountAdapter).toBeUndefined();
  expect(ontologyWorkbenchRegistration.requiredRoles).not.toContain('design_system_viewer');
  expect(ontologyWorkbenchRegistration.menus).toHaveLength(6);
  expect(ontologyWorkbenchRegistration.menus.map((menu) => menu.path)).toEqual([
    '/platform',
    '/platform/conflicts',
    '/platform/crosswalk',
    '/platform/drafts',
    '/platform/knowledge',
    '/platform/metrics',
  ]);
  const zhRegistration = platformRegistration('zh-CN');
  expect(zhRegistration.menus).toHaveLength(6);
  expect(zhRegistration.menus.some((menu) => menu.key === 'components')).toBe(false);
  const enRegistration = platformRegistration('en');
  expect(enRegistration.menus).toHaveLength(6);
  expect(enRegistration.menus.some((menu) => menu.key === 'components')).toBe(false);
  expect(ontologyWorkbenchRegistration.settings).toEqual([
    expect.objectContaining({ key: 'audit', path: '/platform/audit', scope: 'workbench' }),
  ]);
});

it('scopes platform audit setting to workbench so it does not leak into other workbenches', () => {
  for (const registration of [ontologyWorkbenchRegistration, platformRegistration('zh-CN'), platformRegistration('en')]) {
    const audit = registration.settings?.find((item) => item.key === 'audit');
    expect(audit).toMatchObject({ key: 'audit', path: '/platform/audit', scope: 'workbench' });
    expect(registration.settings?.some((item) => item.scope === 'system')).toBe(false);
  }
});

it('localizes conflict kinds, entity types and all audit summaries (known, missing, unknown, and en fallback)', () => {
  const zh = ontologyWords(true);
  const en = ontologyWords(false);
  expect(zh.title).toBe('底座工作台');
  expect(zh.views).toBe('底座视图');
  expect(zh.directory).toBe('实体目录');
  expect(zh.conflicts).toBe('冲突审批队列');
  expect(zh.crosswalk).toBe('实体映射台账');
  expect(formatSource('platform', true)).toBe('底座');
  expect(platformRegistration('zh-CN')).toMatchObject({ shortName: '底座', displayTitle: zh.title });
  expect(platformRegistration('en')).toMatchObject({ shortName: 'Central Hub', displayTitle: en.title });
  expect(en.title).toBe('Ontology Workbench');
  for (const [key, value] of Object.entries(zh)) {
    if (key === 'logicalUrnPlaceholder') continue;
    expect(value, `zh-CN key "${key}" should contain Chinese`).toMatch(/[\u4e00-\u9fff]/);
  }
  expect(formatConflictKind('fixed', true)).toBe('固定');
  expect(formatConflictKind('time_varying', true)).toBe('时变');
  expect(formatConflictKind('time_varying', false)).toBe('Time varying');
  expect(formatEntityType('product_model', true)).toBe('产品型号');
  expect(formatEntityType('product_model', false)).toBe('Product model');

  // Known transitions
  expect(formatAuditSummary('ack', 'applyConflictAction', true)).toBe('确认');
  expect(formatAuditSummary('assign', 'applyConflictAction', true)).toBe('分派');
  expect(formatAuditSummary('resolve', 'applyConflictAction', true)).toBe('决议');
  expect(formatAuditSummary('reject', 'applyConflictAction', true)).toBe('驳回');
  expect(formatAuditSummary('undo', 'applyConflictAction', true)).toBe('撤销决议');
  expect(formatAuditSummary('resolve', 'applyConflictAction', false)).toBe('Resolve');
  expect(formatAuditSummary('undo', 'applyConflictAction', false)).toBe('Undo decision');

  // Known action names without transition
  expect(formatAuditSummary(undefined, 'issueConfirmation', true)).toBe('签发操作确认凭证');
  expect(formatAuditSummary(undefined, 'issue_confirmation', true)).toBe('签发操作确认凭证');
  expect(formatAuditSummary(undefined, 'issueConfirmation', false)).toBe('Issue confirmation token');
  expect(formatAuditSummary(undefined, 'submitConflict', true)).toBe('提交冲突');
  expect(formatAuditSummary(undefined, 'registerModel', true)).toBe('登记产品型号');
  expect(formatAuditSummary(undefined, 'reviseModel', true)).toBe('修订产品型号');
  expect(formatAuditSummary(undefined, 'registerCrosswalk', true)).toBe('登记实体映射');
  expect(formatAuditSummary(undefined, 'registerSkuLink', true)).toBe('登记物料关联');
  expect(formatAuditSummary(undefined, 'submitConflict', false)).toBe('Submit conflict');

  // Missing / empty / non-string transition and action_name
  expect(formatAuditSummary(undefined, '', true)).toBe('审计记录');
  expect(formatAuditSummary(null, '   ', true)).toBe('审计记录');
  expect(formatAuditSummary(123, undefined, true)).toBe('审计记录');
  expect(formatAuditSummary(undefined, '', false)).toBe('Audit event');
  expect(formatAuditSummary(null, '   ', false)).toBe('Audit event');

  // Unknown transition / action_name never leaks raw English in zh-CN, falls back cleanly in en
  expect(formatAuditSummary('force_override', 'unknownAction', true)).toBe('其他审计操作');
  expect(formatAuditSummary(undefined, 'customSyncAction', true)).toBe('其他审计操作');
  expect(formatAuditSummary('force_override', 'applyConflictAction', true)).toBe('冲突处置');
  expect(formatAuditSummary('force_override', 'unknownAction', false)).toBe('Force override');
  expect(formatAuditSummary(undefined, 'customSyncAction', false)).toBe('Custom sync action');

  // Rendered AuditRows in zh-CN never displays raw transition or action_name in <summary><strong>
  const auditHtmlZh = renderToStaticMarkup(
    React.createElement(AuditRows, {
      zh: true,
      items: [
        {
          seq_id: '1', action_name: 'applyConflictAction', actor_user_id: 'u1',
          target_entity_type: 'conflict', target_entity_id: 'c1', before_json: null, after_json: null,
          decision_trace_json: { transition: 'resolve' }, prev_hash: null, entry_hash: 'a'.repeat(64),
        },
        {
          seq_id: '2', action_name: 'customSyncAction', actor_user_id: 'u1',
          target_entity_type: 'conflict', target_entity_id: 'c2', before_json: null, after_json: null,
          decision_trace_json: { transition: 'force_override' }, prev_hash: null, entry_hash: 'b'.repeat(64),
        },
        {
          seq_id: '3', action_name: '', actor_user_id: 'u1',
          target_entity_type: 'conflict', target_entity_id: 'c3', before_json: null, after_json: null,
          decision_trace_json: {}, prev_hash: null, entry_hash: 'c'.repeat(64),
        },
      ],
    }),
  );
  const headingsZh = [...auditHtmlZh.matchAll(/<summary><strong>([^<]+)<\/strong>/g)].map((m) => m[1]);
  expect(headingsZh).toEqual(['决议', '其他审计操作', '审计记录']);

  const auditHtmlEn = renderToStaticMarkup(
    React.createElement(AuditRows, {
      zh: false,
      items: [
        {
          seq_id: '1', action_name: 'applyConflictAction', actor_user_id: 'u1',
          target_entity_type: 'conflict', target_entity_id: 'c1', before_json: null, after_json: null,
          decision_trace_json: { transition: 'resolve' }, prev_hash: null, entry_hash: 'a'.repeat(64),
        },
        {
          seq_id: '2', action_name: 'customSyncAction', actor_user_id: 'u1',
          target_entity_type: 'conflict', target_entity_id: 'c2', before_json: null, after_json: null,
          decision_trace_json: { transition: 'force_override' }, prev_hash: null, entry_hash: 'b'.repeat(64),
        },
        {
          seq_id: '3', action_name: '', actor_user_id: 'u1',
          target_entity_type: 'conflict', target_entity_id: 'c3', before_json: null, after_json: null,
          decision_trace_json: {}, prev_hash: null, entry_hash: 'c'.repeat(64),
        },
      ],
    }),
  );
  const headingsEn = [...auditHtmlEn.matchAll(/<summary><strong>([^<]+)<\/strong>/g)].map((m) => m[1]);
  expect(headingsEn).toEqual(['Resolve', 'Force override', 'Audit event']);
});

it('keeps conflict filters inside main results so inset mode does not hide them', () => {
  const html = renderToStaticMarkup(
    React.createElement(OntologyWorkbenchApp, {
      initialTab: 'conflicts', locale: 'en-US',
      api: { call: async () => ({ items: [], nextOffset: null }) as never },
    }),
  );
  expect(html).not.toContain('<aside class="ont-sidebar">');
  expect(html).toContain('class="sw-page-header"');
  expect(html).toContain('role="tablist"');
  expect(html).toContain('aria-busy="true"');
  expect(html.match(/<h1>/g)).toHaveLength(1);
  expect(html).toContain('class="sw-page-shell"');
  const results = html.split('<section class="ont-results"')[1]?.split('</section>')[0] ?? '';
  expect(results).toContain('class="ont-facets"');
  // The shared faceted controls open dialogs from buttons, one for each filter.
  expect(results.match(/<button[^>]*sw-facet-trigger[^>]*>/g)).toHaveLength(2);
  expect(results.match(/aria-haspopup="dialog"/g)).toHaveLength(2);
  expect(results).toContain(ontologyWords(false).reviewState);
  expect(results).toContain(ontologyWords(false).conflictKind);
  expect(results).toContain('type="search"');
  expect(results).not.toContain('<select');
});

it('normalizes equivalent Unicode, whitespace, numbers and nested JSON', () => {
  expect(sameValue({ a: ' ＺＸ　44 ', b: [1, null] }, { b: [1.0000000005, null], a: 'ZX 44' })).toBe(true);
  expect(sameValue(1, 1.00001)).toBe(false);
  expect(sameValue({ a: null }, { b: null })).toBe(false);
});
it('keeps authoritative, supporting, dissenting and unclassified evidence visible', () => {
  const views = propertyViews([
    { field: 'code', source: 'reference', value: 'ZX 44', authoritative: true },
    { field: 'code', source: 'support', value: 'ＺＸ 44' },
    { field: 'code', source: 'other', value: 'ZX 45' },
    { field: 'status', source: 'support', value: 'unknown' },
  ]);
  expect(views[0]).toMatchObject({ authoritative: { source: 'reference' }, supporting: [{ source: 'support' }], dissenting: [{ source: 'other' }] });
  expect(views[1]).toMatchObject({ authoritative: null, unclassified: [{ source: 'support' }] });
});
it('tracks successful review, one in-flight request, undo and external decisions', () => {
  const review = walkReducer(initialWalk, { type: 'review', row: conflict, transition: 'resolve' });
  const sending = walkReducer(review, { type: 'send', row: conflict, transition: 'resolve' });
  expect(sending.status).toBe('sending');
  expect(walkReducer(sending, { type: 'send', row: conflict, transition: 'reject' })).toBe(sending);
  const decided = { ...conflict, lock_version: 1 };
  expect(walkReducer(sending, { type: 'saved', row: conflict })).toBe(sending);
  const saved = walkReducer(sending, { type: 'saved', row: decided });
  expect(saved).toMatchObject({ status: 'saved', undo: [{ conflictId: conflict.id, version: 1 }] });
  const undoReview = walkReducer(saved, { type: 'review', row: decided, transition: 'undo' });
  const undo = walkReducer(undoReview, { type: 'send', row: decided, transition: 'undo' });
  expect(walkReducer(undo, { type: 'saved', row: { ...decided, lock_version: 2 } }).undo).toEqual([]);
  expect(walkReducer(undo, { type: 'refused', status: 409, message: 'Changed' })).toMatchObject({ status: 'decided_elsewhere', undo: [] });
  expect(walkReducer(undo, { type: 'refused', status: 403, message: 'Forbidden' }).status).toBe('refused');
});

it('keeps the evidence shown when review opened and clears it after a conflict', () => {
  const review = walkReducer(initialWalk, { type: 'review', row: conflict, transition: 'resolve' });
  const refreshed = { ...conflict, lock_version: 1, statement_hash: 'a'.repeat(64) };
  expect(walkReducer(review, { type: 'send', row: refreshed, transition: 'resolve' })).toBe(review);
  const sending = walkReducer(review, { type: 'send', row: conflict, transition: 'resolve' });
  expect(sending.review?.row).toBe(conflict);
  expect(walkReducer(sending, { type: 'refused', status: 409, message: 'Changed' })).toMatchObject({
    status: 'decided_elsewhere', review: null, pending: null,
  });
});

it.each([
  ['submitConflict', '提交冲突', 'Submit conflict'],
  ['applyConflictAction', '冲突处置', 'Conflict decision'],
  ['registerModel', '登记产品型号', 'Register model'],
  ['reviseModel', '修订产品型号', 'Revise model'],
  ['registerCrosswalk', '登记实体映射', 'Register crosswalk'],
  ['registerSkuLink', '登记物料关联', 'Register SKU link'],
  ['issueConfirmation', '签发操作确认凭证', 'Issue confirmation token'],
  ['ack', '确认', 'Acknowledge'], ['assign', '分派', 'Assign'], ['resolve', '决议', 'Resolve'],
  ['reject', '驳回', 'Reject'], ['undo', '撤销决议', 'Undo decision'],
])('labels audit action or transition %s in both locales', (key, zh, en) => {
  expect(formatAuditSummary(null, key, true)).toBe(zh);
  expect(formatAuditSummary(key, 'applyConflictAction', false)).toBe(en);
});

it.each(['BELONGS_TO_LINE', 'BELONGS TO LINE', 'belongs_to_line', ' Belongs  To Line '])(
  'normalizes %s in both locales', type => {
    expect(formatRelation(type, true)).toBe('归属产线');
    expect(formatRelation(type, false)).toBe('Product line');
  },
);

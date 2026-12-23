import { describe, expect, it } from 'vitest';
import { GTM_APPEALS_DIMENSION_LABELS } from '../src/shared/gtm/helpers';
import { LIFECYCLE_STAGE_LABELS } from '../src/client/product-hub/productHubApi';
import {
  DEFAULT_IPD_TEMPLATE_KEY,
  IPD_STANDARD_PHASES,
  mapTemplateRow,
} from '../src/server/ipd/pmo-prereview-seed';

describe('Wave 2A data-driven fixes', () => {
  it('uses domain-neutral performance label in GTM_APPEALS_DIMENSION_LABELS', () => {
    expect(GTM_APPEALS_DIMENSION_LABELS.performance).toBe('P 核心性能指标 (Performance)');
  });

  it('distinguishes eos and eol in LIFECYCLE_STAGE_LABELS', () => {
    expect(LIFECYCLE_STAGE_LABELS.eos).toEqual({ label: '停产过渡', tone: 'warn' });
    expect(LIFECYCLE_STAGE_LABELS.eol).toEqual({ label: '已退市', tone: 'neutral' });
  });

  it('preserves custom phases_json for DEFAULT_IPD_TEMPLATE_KEY while upgrading legacy 6-phase or empty seeds', () => {
    // 1. Empty / missing / non-array falls back to IPD_STANDARD_PHASES
    expect(mapTemplateRow({ template_key: DEFAULT_IPD_TEMPLATE_KEY, phases_json: null }).phases).toEqual([
      ...IPD_STANDARD_PHASES,
    ]);
    expect(mapTemplateRow({ template_key: DEFAULT_IPD_TEMPLATE_KEY, phases_json: [] }).phases).toEqual([
      ...IPD_STANDARD_PHASES,
    ]);

    // 2. Legacy 6-phase seed without pilot upgrades to IPD_STANDARD_PHASES (7 phases)
    const legacySix = [
      { key: 'charter', label: '立项', order: 1 },
      { key: 'concept', label: '概念', order: 2 },
      { key: 'plan', label: '计划', order: 3 },
      { key: 'develop', label: '开发', order: 4 },
      { key: 'verify', label: '验证', order: 5 },
      { key: 'release', label: '发布', order: 6 },
    ];
    expect(mapTemplateRow({ template_key: DEFAULT_IPD_TEMPLATE_KEY, phases_json: legacySix }).phases).toEqual([
      ...IPD_STANDARD_PHASES,
    ]);

    // 3. Custom phases array in DB is returned faithfully without overwrite
    const customPhases = [
      { key: 'charter', label: '项目启动', order: 1 },
      { key: 'design', label: '方案设计', order: 2 },
      { key: 'pilot', label: '小批试产', order: 3 },
      { key: 'ga', label: '正式上市', order: 4 },
    ];
    expect(
      mapTemplateRow({ template_key: DEFAULT_IPD_TEMPLATE_KEY, phases_json: customPhases }).phases,
    ).toEqual(customPhases);
  });
});

import { expect, it } from 'vitest';
import { summarizeBlueprintMetrics } from '../../../packages/workbench-kit/src/blueprint/gate';
import { createBlueprintRegistry } from '../../workbench-shell/src/shared/blueprint';
import { createWorkbenchRegistry } from '../../workbench-shell/src/shared/registry';
import { pathWithin } from '../../workbench-shell/src/shared/validation-lite';
import { CRM_BLUEPRINT_SPEC as spec } from '../src/server/blueprint';
import { CRM_WORKBENCH_REGISTRATION, searchCrm } from '../src/shared/shell-domain';

const expectedTree = `
leads intake voice-intake asr-extract callback-merge
leads intake multimodal-capture multimodal-capture
leads intake registry-dedup registry-verify four-source-dedup
leads routing routing-score explainable-score proxy-owner-route
leads routing two-tier-dispatch market-confirm leader-reassign
leads workspace persona-views dual-view-toggle analytics-drilldown
leads workspace board-convert stage-board convert-to-deal
leads workspace empty-fallback empty-fallback
accounts list-drawer minimal-table five-col-table smart-views
accounts list-drawer light-drawer light-drawer
accounts cockpit three-col left-profile-rail mid-timeline-summary
accounts cockpit right-rail right-related-rail
accounts cockpit group-hierarchy three-tier-tree entity-isolation-guard erp-readonly-ledger
accounts contacts-gov contacts contact-inline-crud decision-orgchart
accounts contacts-gov collab-merge collaborator-team safe-merge
accounts contacts-gov audit-create append-only-audit quick-create-dedup
accounts contacts-gov export-transfer export-guard batch-owner-transfer
deals pipeline-views board-list kanban-weighted five-col-inline-table
deals pipeline-views watchlist star-watchlist
deals progression stepper-lines stage-stepper product-lines
deals progression close-demo win-loss-closure sample-demo-track
deals collab-forecast blockers blocker-create blocker-nudge
deals collab-forecast discussion comment-mention
deals collab-forecast forecast-health forecast-drawer stagnation-health
pool protection hard-locks 730d-erp-lock overseas-isolation
pool protection gentle-reminder 7d-gentle-reminder
pool discovery-claim browse-claim zero-pii-browse atomic-claim-quota
pool discovery-claim voluntary-return voluntary-return
pool governance audit-assign append-only-audit admin-targeted-assign
pool governance insights-policy activation-insights quota-rule-config
quote-ar quote-pricing quote-builder product-tree-pick floor-price-guard
quote-ar quote-pricing channel-reg channel-registration
quote-ar contracts-orders contracts-unclosed contract-attachment shipped-unclosed-check
quote-ar contracts-orders delivery-warranty delivery-warranty-sync
quote-ar receivables aging-collection ar-aging-isolation ar-collection-followup
quote-ar receivables reconcile-trend ar-reconciliation-diff performance-trend
copilot-mcp voice-watchdog voice-watchdog voice-triage 48h-gentle-watchdog
copilot-mcp voice-watchdog precall-ammo precall-ammo-brief
copilot-mcp partner-bridge partner-confirm partner-skill-isolation partner-1s-confirm
copilot-mcp partner-bridge partner-undo partner-30min-undo
copilot-mcp partner-bridge partner-security partner-hmac-bridge oss-ssrf-transfer
copilot-mcp unified-mcp mcp-readonly mcp-registry-mount mcp-readonly-tools
copilot-mcp unified-mcp mcp-write-audit mcp-write-tools mcp-audit-dashboard
rbac-shell rbac rbac-guards feishu-fail-closed org-normalizer
rbac-shell rbac lock-impersonate product-line-lock impersonate-preview
rbac-shell shell-search shell-search sidebar-compliance cmdk-global-search
rbac-shell shell-search pending-inbox pending-inbox
rbac-shell governance hygiene-blueprint dual-repo-hygiene blueprint-pstack-v2
rbac-shell governance cutover-rollback cutover-rollback
`;

it('matches 85/85 exact domain, module, scene and leaf IDs', () => {
  const expected = expectedTree.trim().split('\n').flatMap(line => {
    const [domain, mod, scene, ...leaves] = line.split(' ');
    const id = 'crm.' + domain;
    return leaves.map(leaf => [id, id + '.mod-' + mod, id + '.scene-' + scene, id + '.' + leaf]);
  });
  const actual = spec.nodes.flatMap(d => d.children!.flatMap(m => m.children!.flatMap(s =>
    s.children!.map(leaf => {
      const isLeads = d.id === 'crm.leads';
      expect(leaf.status).toBe(isLeads ? 'in_progress' : 'planned');
      expect(leaf.evidenceTier).toBe(isLeads ? 'L1' : 'L0');
      expect(leaf.coveredPaths?.length).toBeGreaterThan(0);
      expect(leaf.entryCoverage?.page).toBeTruthy();
      expect(leaf.benchmarks?.map(b => [b.id, b.era])).toEqual([['bm-1', 'gen3'], ['bm-2', 'gen3']]);
      expect(leaf.tabs?.every(tab => tab.length <= 5)).toBe(true);
      return [d.id, m.id, s.id, leaf.id];
    }))));
  expect(actual).toHaveLength(85);
  expect(actual).toEqual(expected);
  expect(new Set(actual.map(path => path[3])).size).toBe(85);
});

it('passes the shared contract and tab metrics without claiming completion', () => {
  expect(spec).toMatchObject({ id: 'crm', title: '销售工作台', gatePolicy: 'pstack-v2' });
  expect(summarizeBlueprintMetrics(spec.nodes)).toMatchObject({
    totalLeaves: 85, planned: 71, l0Count: 71, completeContractCount: 85,
    viewAndTabsCompliantCount: 85, closedWithEvidence: 0, benchmarkFullyMetCount: 85,
  });
  const registry = createBlueprintRegistry();
  const remove = registry.register(spec);
  expect(registry.listSummaries()[0]).toMatchObject({ moduleCount: 7, leafCount: 85, architectureBlocksCount: 6 });
  remove();
  expect(registry.get('crm')).toBeNull();
});

it('registers five marketing menus and preserves the blueprint through the shell path filter', async () => {
  const registry = createWorkbenchRegistry();
  const remove = registry.register(CRM_WORKBENCH_REGISTRATION);
  const [domain] = registry.getSnapshot();
  expect(domain).toMatchObject({ id: 'crm', displayTitle: '销售工作台', shortName: '销售', basePath: '/crm' });
  expect(domain.menus.map(menu => menu.label)).toEqual(['今日聚焦', '线索', '客户', '商机', '公海']);
  expect(domain.menus.every(menu => menu.group === '营销')).toBe(true);
  for (const term of ['蓝图', '系统蓝图']) {
    expect(searchCrm(term)[0].path).toBe('/blueprint/crm');
    const [match] = await domain.searchAdapter!(term);
    expect(pathWithin(match.path, domain.basePath)).toBe(true);
    expect(match.path).toBe('/crm/blueprint');
    expect(domain.systemBlueprint?.route).toBe('/blueprint/crm');
  }
  remove();
  expect(registry.getSnapshot()).toEqual([]);
});

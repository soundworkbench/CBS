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

const expectedTitles: Record<string, [string, string][]> = {
  'crm.leads': [
    ['gen3', '新一代智能 CRM 线索工作区与自动路由'],
    ['gen2', 'B2B 行业 CRM 多源查重与分配队列'],
  ],
  'crm.accounts': [
    ['gen3', '新一代关系型 CRM 客户全景舱与层级图谱'],
    ['gen1', '企业级 CRM 集团多主体客户台账'],
  ],
  'crm.deals': [
    ['gen2', '可视化销售管道 CRM 阶段推进与防停滞'],
    ['gen3', '智能 CRM 加权商机预测与行内快改'],
  ],
  'crm.pool': [
    ['gen2', 'B2B 行业 CRM 公海回收规则与成交老客保护'],
    ['gen1', '企业级 CRM 区域与客户归属隔离'],
  ],
  'crm.quote-ar': [
    ['gen1', '企业级 CRM 行项目配置报价与合同审批'],
    ['gen2', 'B2B 行业 CRM 订单交付与应收逾期预警'],
  ],
  'crm.copilot-mcp': [
    ['gen3', '全渠道销售 CRM 通话录音与时间轴留痕'],
    ['gen3', '智能 CRM 会话助手确认入库与摘要卡片'],
  ],
  'crm.rbac-shell': [
    ['gen1', '企业级 CRM 销售漏斗分析与多维权限审计'],
    ['gen3', '新一代 CRM 灵活视图与受控只读接口治理'],
  ],
};

const expectedSummaries: Record<string, [string, string]> = {
  'crm.leads.asr-extract': ['录音转写预填', '回听核对来源'],
  'crm.leads.callback-merge': ['同号回电并入原记录', '补空保留人工修改'],
  'crm.leads.multimodal-capture': ['图片文字提取', '核准后入池'],
  'crm.leads.registry-verify': ['主体资料补全', '排除占位名称'],
  'crm.leads.four-source-dedup': ['仅同手机号判重', '同公司只查原销售'],
  'crm.leads.explainable-score': ['拆解意向评分', '按优先级排队'],
  'crm.leads.proxy-owner-route': ['先查代采终端', '老客保留原销售'],
  'crm.leads.market-confirm': ['初审确认', '无效询盘归档'],
  'crm.leads.leader-reassign': ['组长改派', '同步承接人'],
  'crm.leads.dual-view-toggle': ['个人线索清单', '团队分配统计'],
  'crm.leads.analytics-drilldown': ['下钻超时线索', '对照领取时间'],
  'crm.leads.stage-board': ['按状态分列', '标记缺失计划'],
  'crm.leads.convert-to-deal': ['转建商机', '继承客户关联'],
  'crm.leads.empty-fallback': ['空池引导', '筛选无结果时提示复位'],
  'crm.accounts.five-col-table': ['精简五列', '选配台账字段'],
  'crm.accounts.smart-views': ['保存个人筛选', '按辖区分组'],
  'crm.accounts.light-drawer': ['侧栏连阅', '定位主档'],
  'crm.accounts.left-profile-rail': ['档案快捷联系', '核对客户归属'],
  'crm.accounts.mid-timeline-summary': ['摘要回看', '查阅往来记录'],
  'crm.accounts.right-related-rail': ['展开关联对象', '新建关联记录'],
  'crm.accounts.three-tier-tree': ['穿透集团层级', '分法人挂账'],
  'crm.accounts.entity-isolation-guard': ['同名主体核验', '独立实体分列'],
  'crm.accounts.erp-readonly-ledger': ['关联历史订单', '只读核对出货'],
  'crm.accounts.contact-inline-crud': ['就地维护联系人', '标记决策角色'],
  'crm.accounts.decision-orgchart': ['展示汇报关系', '核对关联单位'],
  'crm.accounts.collaborator-team': ['邀请协作', '限定团队范围'],
  'crm.accounts.safe-merge': ['复核重复档案', '合并保留关联'],
  'crm.accounts.append-only-audit': ['追溯归属变更', '留存修改历史'],
  'crm.accounts.quick-create-dedup': ['创建时补全', '校验重复主体'],
  'crm.accounts.export-guard': ['限制导出列', '记录导出范围'],
  'crm.accounts.batch-owner-transfer': ['批选交接', '复核接收团队'],
  'crm.deals.kanban-weighted': ['分列合计', '按概率加权'],
  'crm.deals.five-col-inline-table': ['管道切换清单', '行内改阶段'],
  'crm.deals.star-watchlist': ['筛选重点机会', '优先安排跟进'],
  'crm.deals.stage-stepper': ['展示阶段路径', '查看停留天数'],
  'crm.deals.product-lines': ['关联产品', '汇总预计金额'],
  'crm.deals.win-loss-closure': ['登记输赢', '回看成交依据'],
  'crm.deals.sample-demo-track': ['安排样机演示', '更新下次活动'],
  'crm.deals.blocker-create': ['标记推进障碍', '指定协作人'],
  'crm.deals.blocker-nudge': ['识别逾期', '合并催办提醒'],
  'crm.deals.comment-mention': ['记录讨论', '通知跟进人'],
  'crm.deals.forecast-drawer': ['漏斗转化分析', '按月预测'],
  'crm.deals.stagnation-health': ['识别停滞交易', '提示临期风险'],
  'crm.pool.730d-erp-lock': ['近730天成交免回收', '核对历史归属'],
  'crm.pool.overseas-isolation': ['排除海外成交', '隔离海外客户'],
  'crm.pool.7d-gentle-reminder': ['提前七天仅提醒', '保持到期前归属'],
  'crm.pool.zero-pii-browse': ['认领前隐藏联系方式', '按授权展示字段'],
  'crm.pool.atomic-claim-quota': ['原子校验配额', '限定认领人'],
  'crm.pool.voluntary-return': ['退回登记原因', '校验持仓下限'],
  'crm.pool.append-only-audit': ['追踪进出池记录', '核验经办人'],
  'crm.pool.admin-targeted-assign': ['筛选待激活客户', '按辖区指派'],
  'crm.pool.activation-insights': ['统计激活转化', '下钻责任团队'],
  'crm.pool.quota-rule-config': ['配置持仓与冷却', '限定规则范围'],
  'crm.quote-ar.product-tree-pick': ['配置产品组合', '报价带入订单'],
  'crm.quote-ar.floor-price-guard': ['核对折扣明细', '特价送审'],
  'crm.quote-ar.channel-registration': ['绑定渠道主体', '核验报备保护期'],
  'crm.quote-ar.contract-attachment': ['关联合同版本', '查阅签章附件'],
  'crm.quote-ar.shipped-unclosed-check': ['核对订单状态', '提醒出货后关单'],
  'crm.quote-ar.delivery-warranty-sync': ['追踪交付资产', '提示质保节点'],
  'crm.quote-ar.ar-aging-isolation': ['区分应收账龄', '分列可催与陈年款'],
  'crm.quote-ar.ar-collection-followup': ['核对应收明细', '登记承诺日期'],
  'crm.quote-ar.ar-reconciliation-diff': ['比对合同金额', '提醒核销差异'],
  'crm.quote-ar.performance-trend': ['汇总签约趋势', '下钻区域回款'],
  'crm.copilot-mcp.voice-triage': ['归集语音与截图', '识别跟进意图'],
  'crm.copilot-mcp.48h-gentle-watchdog': ['识别未跟进线索', '仅私下提醒本人'],
  'crm.copilot-mcp.precall-ammo-brief': ['回听上次通话', '提炼拜访要点'],
  'crm.copilot-mcp.partner-skill-isolation': ['定位销售会话', '排除无关内容'],
  'crm.copilot-mcp.partner-1s-confirm': ['预览跟进记录', '本人确认入库'],
  'crm.copilot-mcp.partner-30min-undo': ['追溯原始动态', '限时撤回本人留痕'],
  'crm.copilot-mcp.partner-hmac-bridge': ['核验记录来源', '校验操作者身份'],
  'crm.copilot-mcp.oss-ssrf-transfer': ['关联跟进原件', '控制附件访问'],
  'crm.copilot-mcp.mcp-registry-mount': ['汇集销售事件', '统一登记助手能力'],
  'crm.copilot-mcp.mcp-readonly-tools': ['检索往来', '仅读脱敏摘要'],
  'crm.copilot-mcp.mcp-write-tools': ['核对写入目标', '重复确认只记一次'],
  'crm.copilot-mcp.mcp-audit-dashboard': ['追踪跟进结果', '汇总调用审计'],
  'crm.rbac-shell.feishu-fail-closed': ['核验销售身份', '无授权拒绝读取'],
  'crm.rbac-shell.org-normalizer': ['归并区域团队', '同组共享清单'],
  'crm.rbac-shell.product-line-lock': ['限定产品线', '分别核验访问范围'],
  'crm.rbac-shell.impersonate-preview': ['按角色核对可见客户', '只读预览'],
  'crm.rbac-shell.sidebar-compliance': ['销售导航分层', '按需展示页签'],
  'crm.rbac-shell.cmdk-global-search': ['跨对象检索', '隐藏受限信息'],
  'crm.rbac-shell.pending-inbox': ['汇总销售待办', '直达授权记录'],
  'crm.rbac-shell.dual-repo-hygiene': ['审查客户字段边界', '隔离私有配置'],
  'crm.rbac-shell.blueprint-pstack-v2': ['核验漏斗指标来源', '标记待复核口径'],
  'crm.rbac-shell.cutover-rollback': ['核对切换前后客户归属', '保留主档只读入口'],
};

it('matches 85/85 exact domain, module, scene and leaf IDs', () => {
  const expected = expectedTree.trim().split('\n').flatMap(line => {
    const [domain, mod, scene, ...leaves] = line.split(' ');
    const id = 'crm.' + domain;
    return leaves.map(leaf => [id, id + '.mod-' + mod, id + '.scene-' + scene, id + '.' + leaf]);
  });
  const actual = spec.nodes.flatMap(d => d.children!.flatMap(m => m.children!.flatMap(s =>
    s.children!.map(leaf => {
      expect(leaf.status).toBe('planned');
      expect(leaf.evidenceTier).toBe('L0');
      expect(leaf.coveredPaths?.length).toBeGreaterThan(0);
      expect(leaf.entryCoverage?.page).toBeTruthy();
      const [[era1, product1], [era2, product2]] = expectedTitles[d.id];
      const [summary1, summary2] = expectedSummaries[leaf.id];
      expect(leaf.benchmarks, leaf.id).toStrictEqual([
        { id: 'bm-1', era: era1, product: product1, summary: summary1 },
        { id: 'bm-2', era: era2, product: product2, summary: summary2 },
      ]);
      expect(leaf.tabs?.every(tab => tab.length <= 5)).toBe(true);
      return [d.id, m.id, s.id, leaf.id];
    }))));
  expect(actual).toHaveLength(85);
  expect(actual).toEqual(expected);
  expect(Object.keys(expectedSummaries)).toEqual(expected.map(path => path[3]));
  expect(new Set(actual.map(path => path[3])).size).toBe(85);
});

it('passes the shared contract and tab metrics without claiming completion', () => {
  expect(spec).toMatchObject({ id: 'crm', title: '销售工作台', gatePolicy: 'pstack-v2' });
  expect(summarizeBlueprintMetrics(spec.nodes)).toMatchObject({
    totalLeaves: 85, planned: 85, l0Count: 85, completeContractCount: 85,
    viewAndTabsCompliantCount: 85, closedWithEvidence: 0,
    benchmarkCoveredCount: 85, benchmarkFullyMetCount: 12,
  });
  const registry = createBlueprintRegistry();
  const remove = registry.register(spec);
  expect(registry.listSummaries()[0]).toMatchObject({ moduleCount: 7, leafCount: 85, architectureBlocksCount: 6 });
  remove();
  expect(registry.get('crm')).toBeNull();
});

it('registers six marketing menus and preserves the blueprint through the shell path filter', async () => {
  const registry = createWorkbenchRegistry();
  const remove = registry.register(CRM_WORKBENCH_REGISTRATION);
  const [domain] = registry.getSnapshot();
  expect(domain).toMatchObject({ id: 'crm', displayTitle: '销售工作台', shortName: '销售', basePath: '/crm' });
  expect(domain.menus.map(menu => menu.label)).toEqual(['今日聚焦', '线索', '客户', '商机', '报价与报备', '公海']);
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

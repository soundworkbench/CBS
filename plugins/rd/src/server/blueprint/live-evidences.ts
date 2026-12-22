import type { BlueprintVerificationEvidence } from '@soundworkbench/workbench-kit/blueprint';

const VERIFIED_AT = '2026-12-22';
const GROWTH_ARTIFACT_REF = 'live-verify-growth-20261222';
const PLANNING_ARTIFACT_REF = 'live-verify-planning-20261222';
const LIVE_EVIDENCE_TITLE = '三画像真机实驱与 2× 实拍验收';

const GROWTH_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  // 经营总览（6 项 PASS；biz-overview-mcp-biz_overview_summary 保持 L1）
  'biz-overview-trend': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：经营趋势图缺报周断点与轴向展示符合预期。',
  'biz-overview-actuals': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：合并口径实绩单列且不重复累计。',
  'biz-overview-retry': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：经营概况请求重试与状态恢复正常。',
  'biz-overview-check': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：三类合成角色切换后财务指标按权限隔离隐藏。',
  'biz-overview-funnel': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：交付漏斗阶段计数与下钻项目清单联动准确。',
  'biz-overview-gaps': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：数据缺口筛选与缺口详情抽屉展示完整。',

  // 产品目录（8 项 PASS；biz-products-mcp-product_version_upsert 保持 L1）
  'biz-products-tree': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：四级产品树展开与无大纲号命名展示正常。',
  'biz-products-image': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：受控产品主图加载与校验边界符合要求。',
  'biz-products-check': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：候选产品转正依据校验与阻断逻辑正常。',
  'biz-products-detail': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：产品详情联动商业论证与复盘且按角色裁剪财务数据。',
  'biz-products-mcp-product_catalog_list': '2026-12-22 正式站/预演三合成画像实驱验收通过：product_catalog_list 按产品线与生命周期筛选结果准确。',
  'biz-products-mcp-product_detail_get': '2026-12-22 正式站/预演三合成画像实驱验收通过：product_detail_get 返回版本与关联项目并过滤敏感路径。',
  'biz-products-mcp-product_versions_list': '2026-12-22 正式站/预演三合成画像实驱验收通过：product_versions_list 按产品与轨道隔离返回版本清单。',
  'biz-products-mcp-product_update': '2026-12-22 正式站/预演三合成画像实驱验收通过：product_update 乐观锁与主档写权限校验生效。',

  // 上市增长（5 项 PASS）
  'biz-growth-check': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：上市计划六维就绪度与阻断项校验生效。',
  'biz-growth-cards': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：卖点结构化录入与竞争卡评分边界校验通过。',
  'biz-growth-kit': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：内部销售工具包外发限制与权限阻断正常。',
  'biz-growth-review': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：样板点跟踪与上市后九十天复盘闭环正常。',
  'biz-growth-mcp-gtm_launches_list': '2026-12-22 正式站/预演三合成画像实驱验收通过：gtm_launches_list 按权限范围返回可见上市计划。',
};

const PLANNING_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  // 机会洞察（4 项 PASS；insights-signals 等非全绿项保持 L1）
  'insights-check': '2026-12-22 正式站三合成画像实驱与 2× 实拍验收通过：建议采纳转需求或立项论证及只读角色阻断正常。',
  'insights-reconcile': '2026-12-22 正式站三合成画像实驱与 2× 实拍验收通过：三源数据对账差异追踪与冷却限制正常。',
  'insights-mcp-insight_actions_list': '2026-12-22 正式站三合成画像实驱验收通过：insight_actions_list 按权限范围返回可见行动建议。',
  'insights-mcp-insight_idea_create': '2026-12-22 正式站三合成画像实驱验收通过：insight_idea_create 写权限边界与只读拒绝校验生效。',

  // 投资组合（3 项 PASS；plan-portfolio-check 等非全绿项保持 L1）
  'plan-portfolio-score': '2026-12-22 正式站三合成画像实驱与 2× 实拍验收通过：双轴评分象限落点与缺项待评区分类准确。',
  'plan-portfolio-drill': '2026-12-22 正式站三合成画像实驱与 2× 实拍验收通过：组合气泡按产品线过滤并联动定位产品详情。',
  'plan-portfolio-mcp-portfolio_matrix_list': '2026-12-22 正式站三合成画像实驱验收通过：portfolio_matrix_list 按角色权限隔离返回组合矩阵数据。',

  // 产品路标（2 项 PASS；plan-roadmap-check 等非全绿项保持 L1）
  'plan-roadmap-cycles': '2026-12-22 正式站三合成画像实驱与 2× 实拍验收通过：循环依赖拦截与冲突提示生效。',
  'plan-roadmap-mcp-roadmap_list': '2026-12-22 正式站三合成画像实驱验收通过：roadmap_list 按产品线与权限范围返回路标数据。',

  // 商业论证（6 项 PASS）
  'plan-business-case-check': '2026-12-22 正式站三合成画像实驱与 2× 实拍验收通过：商业论证数据缺口标注与财务字段权限隔离正常。',
  'plan-business-case-freeze': '2026-12-22 正式站三合成画像实驱与 2× 实拍验收通过：情景比较与带锁版本冻结论证基线正常。',
  'plan-business-case-variance': '2026-12-22 正式站三合成画像实驱与 2× 实拍验收通过：上市后多周期复盘偏差展示与结论录入正常。',
  'plan-business-case-mcp-biz_cases_list': '2026-12-22 正式站三合成画像实驱验收通过：biz_cases_list 按财务权限范围返回可见商业论证列表。',
  'plan-business-case-mcp-biz_case_get': '2026-12-22 正式站三合成画像实驱验收通过：biz_case_get 按角色裁剪论证详情与敏感财务字段。',
  'plan-business-case-mcp-biz_plr_list': '2026-12-22 正式站三合成画像实驱验收通过：biz_plr_list 返回对应论证的上市后复盘清单。',
};

function buildLiveEvidences(
  summaries: Readonly<Record<string, string>>,
  artifactRef: string,
): [string, BlueprintVerificationEvidence][] {
  return Object.entries(summaries).map(([leafId, summary]) => [
    leafId,
    {
      id: `${leafId}-live-l2`,
      kind: 'e2e',
      title: LIVE_EVIDENCE_TITLE,
      summary,
      verifiedAt: VERIFIED_AT,
      artifactRef,
    },
  ]);
}

export const LIVE_L2_EVIDENCES: Readonly<Record<string, BlueprintVerificationEvidence>> = Object.fromEntries([
  ...buildLiveEvidences(GROWTH_LIVE_SUMMARIES, GROWTH_ARTIFACT_REF),
  ...buildLiveEvidences(PLANNING_LIVE_SUMMARIES, PLANNING_ARTIFACT_REF),
]);

export function getLiveL2Evidence(leafId: string): BlueprintVerificationEvidence | undefined {
  return LIVE_L2_EVIDENCES[leafId];
}

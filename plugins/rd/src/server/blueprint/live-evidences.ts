import type { BlueprintVerificationEvidence } from '@soundworkbench/workbench-kit/blueprint';

const VERIFIED_AT = '2026-12-22';
const ARTIFACT_REF = 'live-verify-growth-20261222';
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

export const LIVE_L2_EVIDENCES: Readonly<Record<string, BlueprintVerificationEvidence>> = Object.fromEntries(
  Object.entries(GROWTH_LIVE_SUMMARIES).map(([leafId, summary]) => [
    leafId,
    {
      id: `${leafId}-live-l2`,
      kind: 'e2e',
      title: LIVE_EVIDENCE_TITLE,
      summary,
      verifiedAt: VERIFIED_AT,
      artifactRef: ARTIFACT_REF,
    },
  ]),
);

export function getLiveL2Evidence(leafId: string): BlueprintVerificationEvidence | undefined {
  return LIVE_L2_EVIDENCES[leafId];
}

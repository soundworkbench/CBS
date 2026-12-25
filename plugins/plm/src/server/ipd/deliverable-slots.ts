import { currentReviewText } from '../../shared/ipd/reviewRenames';

// Former decision titles share the slot of the current one, so pending rounds still archive in place.
export function slotName(name: string) {
  return currentReviewText(name.normalize('NFKC').replace(/[\s\u200b]+/g, '')).toLowerCase();
}

// Old node snapshots and stored templates can still request these slots.
// Match by node as well as name: other reviews still require 新增物料清单.
export const retiredSlots = new Map([
  ['node_3_22', new Set(['研发沟通要素表', '财经沟通要素表', '计划资源沟通要素表', '决策评审要素表', '内部项目合同书'])],
  ['node_4_17', new Set([slotName('研发决策评审（原型机评审）报告')])],
  ['node_5_24', new Set(['研发交付评审报告'])],
  ['node_6_15', new Set(['新增物料清单', '转量产评审报告',
    slotName('产品资料（产品官方名称、价格清单、产品信息地图、产品宣传彩页、产品手册、用户手册）')])],
]);

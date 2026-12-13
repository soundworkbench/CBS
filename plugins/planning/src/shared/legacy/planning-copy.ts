// 网页与 Excel 共用的显示规则。标题直接使用库内模板定义。
/** 显示和查找链接编号；上传键、库内编号保持原样。 */
export const displaySectionNumber = (number: string) => number.replace(/^〇/, '0');

export const planningProvider = (provider: string) => provider.replace(/Jason\s*\/\s*经营层/g, '经营层');

/** 模板年份只在展示/导出时展开，不改模板正文。 */
export const planningCell = (value: string) => value
  .replace(/<(?:规划)?基准年>/g, '2026')
  .replace(/<(?:规划)?第\s*([123一二三])\s*年>/g, (_, year: '1' | '2' | '3' | '一' | '二' | '三') =>
    ({ '1': '2027', '2': '2028', '3': '2029', '一': '2027', '二': '2028', '三': '2029' })[year])
  .replace(/<[^<>]+>/g, '')
  .replace(/^待填$/, '')
  .replace(/([①-⑨])\s*待填/g, '$1')
  .replace(/\*\*|`/g, '').trim();

export const planningDate = (value: string) => value.replace(/^\d{4}-(\d{2}-\d{2}).*$/, '$1');

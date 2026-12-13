import React from 'react';

const sections = [
  ['news', '资讯'], ['tenders', '招标'], ['companies', '公司'], ['products', '产品'],
  ['industries', '行业'], ['applications', '应用'], ['exhibitions', '展会'], ['taxonomy', '分类快照'],
];

export function DataAccess() {
  return <div className="cry-ins-access sw-form-grid">
    <section className="sw-card cry-ins-panel"><h2>采集与内部研判分离</h2>
      <p>边缘 Data API v1 提供八个只读栏目。NocoBase 承载内部关注、研判和本体转化。</p>
      <ul>{sections.map(([code, label]) => <li key={code}><strong>{label}</strong> <code>{code}</code></li>)}</ul>
    </section>
    <section className="sw-card cry-ins-panel"><h2>零个人信息</h2>
      <p>只读数据排除人员栏目和个人联系方式。接口仅分享经核验的公开记录与机构公用渠道。</p>
    </section>
    <section className="sw-card cry-ins-panel"><h2>申请独立 consumer 令牌</h2>
      <p>联系数据负责人，提供接入应用、用途和所需栏目，按需签发独立 consumer 令牌。由接入服务端通过受控环境变量注入。</p>
    </section>
    <section className="sw-card cry-ins-panel"><h2>只读请求示例</h2>
      <p>以获批的 Data API v1 基址替换占位符，并附上授权请求头。</p>
      <pre>{'Authorization: Bearer <专用令牌>\nGET <DATA_API_V1_BASE>/sections\nGET <DATA_API_V1_BASE>/news\nGET <DATA_API_V1_BASE>/exhibitions\nGET <DATA_API_V1_BASE>/taxonomy'}</pre>
      <p>MCP 服务端可用相同的只读范围封装查询工具。先核验栏目权限，再按响应的 nextCursor 翻页。分类快照一次读取。</p>
    </section>
  </div>;
}

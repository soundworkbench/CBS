# @soundworkbench/plugin-insights

洞察工作台 0.8.1 运行于 NocoBase 2.2.57，安装时只创建或更新 12 张插件集合。洞察插件向共享外壳注册七个一级直达入口。「公司」页默认打开「对标企业」，可在页顶切换到「展会」。旧入口 `/insights/company-directory` 自动跳转到 `/insights/companies`，展会仍可通过 `/insights/exhibitions` 直达。右上角设置提供数据同步、只读数据与 MCP 接入、关注偏好。所有成员可查看同步健康，写入操作依宿主权限显示。复杂视图使用限域的 AG Grid Community 和 AG Charts Community。

## 统一搜索联测

旧外壳可继续调用 `searchAdapter(query, signal?)`。v2 额外传入可选的 `ctx`，其中 `signal` 与第二参为同一对象，`deadlineAtMs` 是 Unix 毫秒绝对截止时间，`limit` 为洞察域上限。结果仍为原数组，每类最多十六个有效结果，域内轮转合并至多二十条。PostgreSQL 先按时间和编号倒序保留原窗口。动态和招标匹配集超过十六条且存在精确标题时，在同一只读快照内追加一次查询，在原窗口之外优先取精确标题候选，至多十六条。只有来源或路径已确定不合格的精确项才降至普通项之后，标题隐私由应用对原文终检。两段恢复时间和编号次序后统一终检、去重，合法精确标题在前，其余命中维持相对顺序。空位、拒绝项与重复项不消耗有效名额。未覆盖的候选可能仍有命中，按检索不完整处理。补取失败时，事务清理完且调用仍有效才保留合格首段，报告部分失败、原因和截断。其他后端最多两页各八条。每个进程内同一数据库实例最多并发两类查询。

同一数据库的搜索共享两席。每次释放后，按绝对截止、待查分类数、已占用时间与另一席归属重新分配。紧限下为较早请求保留短查询机会，必要时穿插短查询，长查询仍可跨请求重叠。调度只依据当时可见的信息，无法保证过载或成本未知时查全。结果仍按动态、招标、企业、产品、市场轮转。使用外壳剩余时间和本地 1100 毫秒上限中的较小值，PG 托管搜索事务在等池前、等池期间、申请连接前和 SET 后均检查实际余量。低于 12 毫秒时停止，恰余 12 毫秒仍可继续。分类启动表示已获得本地席位，借用连接及业务读取可能因时间不足而未发生。若本地预算先耗尽，保留已核验的结果，未完成分类标记截断。即使补足二十条，也要结合各分类终态判断检索是否完整。外壳撤销或封口后，迟到结果不能用于补位。

`ctx.reportCategoryStart` 在每类取得本地执行名额、准备取连接时可选地通知一次。`ctx.reportCategory` 为五类各接收一次耗时、域内裁切前已取得的有效去重数、已知截断和状态。无法确认候选已穷尽时报告 `partial/scan_limit` 并标记截断。仅展示配额不足时保留 `ok` 并标记截断。只有 `ok` 且条数为零才表示已查无命中。域授权、二次校验、跨域裁切和汇总由外壳负责。取消后适配器停止排队和翻页。对已验证的 pg 8 直接 TCP 连接，取消会向当前事务的在途查询发送驱动取消请求。其他传输或取消失败时由只读事务内的语句超时兜底。连接和名额均等到事务结束才释放。

## 宿主接线

宿主应提供共享外壳的 Workbench Kit 和 grid、charts 两组 AMD 资源。构建时优先读取 org/active/organization.json，默认组织使用示例域名。组织配置的可选 insights 对象指定 dataHost、mediaHost 和 relevanceField。只有 dataHost 可用于受控同步，mediaHost 只用于识别镜像中的媒体路径。organizationId 决定来源 URN 命名空间，已有数据的安装应保持该值不变。

- `insightsWorkbench` 提供已登录会话的概览、查询、研判、关注、转化提报及图片代理。同步操作仅允许宿主的 `root` 或 `admin` 活跃角色执行。员工记录由登录态绑定，原生集合读取也按当前员工编号过滤。
- `INSIGHTS_WORKBENCH_DATA_API_URL` 与 `INSIGHTS_WORKBENCH_DATA_API_TOKEN` 由宿主受控注入。定时同步默认关闭。配置 `INSIGHTS_SYNC_ENABLED=true` 后在首个间隔到期时执行。通过 `INSIGHTS_SYNC_INTERVAL_MS` 调整间隔，默认 600000 毫秒，最低 60000 毫秒。
- 部署已核验档令牌时，将 `INSIGHTS_WORKBENCH_PRODUCT_VERIFIED_ONLY` 设置为 `true`。切换档位须按同步契约完成访问限制和重建核验。
- 三类提报写入 `ins_ontology_conversions`。产品对标和提供两条候选客商 URN 的招标线索通过宿主 `ontologyWorkbench` 获取一次性确认，再执行 `registerCrosswalk` 或 `submitConflict`。确认在当前登录用户与活跃角色下签发和消费。共享底座记录交叉映射、消歧和审计。洞察台账保存 `ontology_ref`，待研发建议、商机或规划提供方处理的记录保留 `queued_for_target` 状态。原提报人可重提排队记录，或以 `retry: true` 重试失败记录。商机和规划提供方通过 `registerSharedInsightsOntologyActions(resourceManager, actions)` 接收结构化载荷。

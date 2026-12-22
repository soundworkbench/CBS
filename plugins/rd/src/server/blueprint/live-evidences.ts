import type { BlueprintVerificationEvidence } from '@soundworkbench/workbench-kit/blueprint';

const VERIFIED_AT = '2026-12-22';
const VERIFIED_AT_B1 = '2026-12-23';
const GROWTH_ARTIFACT_REF = 'live-verify-growth-20261222';
const PLANNING_ARTIFACT_REF = 'live-verify-planning-20261222';
const PROJECTS_BATCH3A_ARTIFACT_REF = 'live-verify-projects-3a-20261222';
const PROJECTS_BATCH3B_ARTIFACT_REF = 'live-verify-projects-3b-20261222';
const PLM_BATCH4A_ARTIFACT_REF = 'live-verify-plm-4a-20261222';
const PLM_BATCH4B_ARTIFACT_REF = 'live-verify-plm-4b-20261222';
const PLATFORM_BATCH5_ARTIFACT_REF = 'live-verify-platform-5-20261222';
const B1_ARTIFACT_REF = 'live-verify-b1-20261223';
const B2_ARTIFACT_REF = 'live-verify-b2-20261223';
const LIVE_EVIDENCE_TITLE = '三画像真机实驱与 2× 实拍验收';

const GROWTH_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  // 经营总览（7 项 PASS；biz-overview-mcp-biz_overview_summary 经统一 /mcp 复验补齐 L2）
  'biz-overview-trend': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：经营趋势图缺报周断点与轴向展示符合预期。',
  'biz-overview-actuals': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：合并口径实绩单列且不重复累计。',
  'biz-overview-retry': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：经营概况请求重试与状态恢复正常。',
  'biz-overview-check': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：三类合成角色切换后财务指标按权限隔离隐藏。',
  'biz-overview-funnel': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：交付漏斗阶段计数与下钻项目清单联动准确。',
  'biz-overview-gaps': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：数据缺口筛选与缺口详情抽屉展示完整。',
  'biz-overview-mcp-biz_overview_summary': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 复验通过：biz_overview_summary 按角色财务权限裁剪净收入并返回受限标记。',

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

const PROJECTS_BATCH3A_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  // 项目清单（2 项 UI + 12 项 MCP PASS；projects-check 与 projects-mcp-ipd_project_update 保持 L1）
  'projects-views': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：清单、看板与甘特图切换进出项目详情保留原视图与筛选条件。',
  'projects-weekly': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：跨年周与历史周报快照按项目只读回看展示准确。',
  'projects-mcp-ipd_projects_list': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_projects_list 按阶段与当前成员范围准确返回可见项目。',
  'projects-mcp-ipd_project_detail': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_project_detail 返回完整节点、交付物及锁版本且隔离无权项目。',
  'projects-mcp-ipd_node_update': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_node_update 乐观锁、幂等重放与写权限校验生效。',
  'projects-mcp-ipd_deliverables_list': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_deliverables_list 按项目和节点返回交付件并隔离不可见文档。',
  'projects-mcp-ipd_deliverable_upsert': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_deliverable_upsert 交付件写入、事件同步及冲突拦截生效。',
  'projects-mcp-ipd_project_context_get': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_project_context_get 按项目与槽位读取定稿基线且跨项目隔离。',
  'projects-mcp-ipd_project_context_upsert': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_project_context_upsert 按槽位递增版本并拦截过期覆盖。',
  'projects-mcp-ipd_node_skills_list': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_node_skills_list 按流程模板与技能类型准确筛选共用节点技能。',
  'projects-mcp-ipd_node_skill_upsert': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_node_skill_upsert 治理写权限校验生效并拒绝普通成员越权写入。',
  'projects-mcp-ipd_node_task_pack_get': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_node_task_pack_get 汇总当前节点基线、评审要素、技能与交付件无串扰。',
  'projects-mcp-ipd_events_poll': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_events_poll 按游标顺序返回可见未确认事件。',
  'projects-mcp-ipd_event_ack': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_event_ack 确认事件消费记录幂等且阻断越权确认。',

  // 研发任务（5 项 UI + 4 项 MCP PASS；tasks-readonly 与 tasks-mcp-ipd_task_update 保持 L1）
  'tasks-cycle': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：并发互设父任务防环校验生效且祖先链无循环。',
  'tasks-unscheduled': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：缺日期任务保留待排期标记且不自动补填当天日期。',
  'tasks-tree': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：WBS 任务树层级展开、深度与子项汇总展示正常。',
  'tasks-check': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：父任务范围校验拦截跨项目父子挂接。',
  'tasks-gantt': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：项目排期甘特图按阶段分组折叠与无日期标识展示正常。',
  'tasks-mcp-ipd_tasks_list': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_tasks_list 按项目、阶段与优先级返回任务树且隔离跨项目子项。',
  'tasks-mcp-ipd_task_create': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_task_create 同项目子任务创建正常并拒绝跨项目父任务挂接。',
  'tasks-mcp-ipd_requirements_list': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_requirements_list 按项目、来源与层级准确过滤研发需求。',
  'tasks-mcp-ipd_requirement_upsert': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_requirement_upsert 锁版本修订生效且冲突不转为新建。',

  // 项目风险（4 项 UI + 2 项 MCP PASS）
  'risks-check': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：风险清单按级别与状态筛选并完整展示缓解措施与只读保护。',
  'risks-version': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：风险记录并发编辑乐观锁冲突提示与防覆盖生效。',
  'risks-matrix': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：风险矩阵按概率和影响分格定位高风险项且未评估项单列。',
  'risks-convert': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：同项目风险转处置任务回链去重保护生效。',
  'risks-mcp-ipd_risks_list': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_risks_list 按项目、等级与状态准确返回风险清单。',
  'risks-mcp-ipd_risk_upsert': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_risk_upsert 缓解计划与期限修订按锁版本保护并发写入。',

  // 问题缺陷（3 项 UI + 3 项 MCP PASS；issues-complaint 保持 L1）
  'issues-ecr': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：同一问题并发转变更申请去重保护生效。',
  'issues-unified': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：软件缺陷、硬件问题与客诉三类分流准确且排除风险记录。',
  'issues-check': '2026-12-22 正式站/预演三合成画像实驱与 2× 实拍验收通过：严重缺陷关闭前强校验根因且缺项阻断流转。',
  'issues-mcp-ipd_issues_list': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_issues_list 按产品、来源与严重度筛选缺陷且脱敏客诉身份。',
  'issues-mcp-ipd_issue_create': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_issue_create 登记缺陷保存复现步骤且隔离于风险台账。',
  'issues-mcp-ipd_issue_transition': '2026-12-22 正式站/预演三合成画像实驱及统一 /mcp 验收通过：ipd_issue_transition 按版本流转缺陷并强制校验严重缺陷根因。',
};

const PROJECTS_BATCH3B_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  // 测试验证与阶段评审（仅收录全通过项，tests-retest 保持 L1）
  'tests-check': '2026-12-22 正式站/预演三合成画像实驱验收通过：测试计划与覆盖报告的通过率均为 50%。',
  'tests-mcp-test_plans_list': '2026-12-22 三合成画像经统一 /mcp 验收通过：builder 调用 test_plans_list 可读回执行记录与版本，非成员和 viewer 均返回 403。',
  'reviews-mcp-ipd_reviews_list': '2026-12-22 三合成画像经统一 /mcp 验收通过：ipd_reviews_list 关闭 includeCriteria 时仅返回 flows，开启后同时返回 flows 和 criteria。',

  // 人员排期与研发工时
  'schedule-capacity': '2026-12-22 正式站/预演三合成画像实驱验收通过：7 个专业组 × 6 个月的 FTE 矩阵共 42 格，负荷按配置显示。',
  'schedule-check': '2026-12-22 正式站/预演三合成画像实驱验收通过：336/320（105%）时 0 格超载，337/320（105.3%）时 1 格超载。',
  'schedule-baseline': '2026-12-22 正式站/预演三合成画像实驱验收通过：排期保存返回 200，旧版本返回 409 SCHEDULE_CONFLICT，冻结后读回基线及 -2 天、+3 天偏差。',
  'schedule-mcp-schedule_capacity_list': '2026-12-22 三合成画像经统一 /mcp 验收通过：schedule_capacity_list 的六周边界与 40% 峰值负荷一致，member 和 viewer 均返回 403。',
  'timesheet-check': '2026-12-22 正式站/预演三合成画像实驱验收通过：当日已有 4 小时，并发两次各提交 12 小时，一次返回 200，另一次返回 400 HOURS_LIMIT_EXCEEDED，读回合计 16 小时。',
};

const PLM_BATCH4A_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  'plm-cad-revision': '2026-12-22 正式站与预演站三画像验收通过。WIP 自发布返回 403，独立发布返回 200，缺少 ECN 升大版返回 409 LIFECYCLE_LOCKED。签核前下载返回 403，所有者检查草稿返回 200，旧版本返回 409，自批返回 403，第二人签核及随后下载均返回 200。',
  'plm-cad-mcp-plm_vault_files_list': '2026-12-22 三画像经统一 /mcp 验收通过。业务接口中 builder 可见 3 条图档，member 和 viewer 各可见 2 条。个人 MCP 调用 plm_vault_files_list 均返回 2 条，保密图档命中 0 条，未泄露路径、上传者或受限数量。',
};

const PLM_BATCH4B_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  'plm-ecn-check': '2026-12-22 正式站与预演站三画像均默认打开变更申请。viewer 新建返回 403，自批返回 403 SOD_VIOLATION，独立审批返回 200。并发转换分别返回 200 和 409 ECR_ALREADY_CONVERTED，仅生成一张 ECN。',
  'eng-prototypes-failure': '2026-12-22 预演站三画像验收通过。DFMEA 未关联项目时转任务返回 400，关联后转任务返回 201，解绑返回 409 LINKED_TASK_PROJECT_LOCKED。',
  'eng-prototypes-metrics': '2026-12-22 预演站三画像验收通过。500 ms 与 1 s 归一后差值为 +500 ms，混入电阻单位 Ω 时返回 comparable=false。',
  'eng-reuse-check': '2026-12-22 预演站三画像验收通过。无证据直接设为 TRL 9 和留空证据从 TRL 3 升至 9 均返回 400。',
  'plm-ecn-mcp-eng_ecn_list': '2026-12-22 三画像经统一 /mcp 调用 eng_ecn_list 查询工程变更进度，验收通过。',
  'plm-ecn-mcp-plm_changes_list': '2026-12-22 三画像经统一 /mcp 调用 plm_changes_list 查询变更申请与通知，验收通过。',
  'plm-ecn-mcp-plm_ecr_draft_create': '2026-12-22 三画像经统一 /mcp 调用 plm_ecr_draft_create 创建变更申请草稿，验收通过。',
  'eng-prototypes-mcp-plm_prototypes_list': '2026-12-22 三画像经统一 /mcp 调用 plm_prototypes_list 查询试制批次，验收通过。',
  'eng-prototypes-mcp-plm_pilot_rma_log': '2026-12-22 三画像经统一 /mcp 调用 plm_pilot_rma_log 登记试制故障反馈，验收通过。',
  'eng-certs-mcp-plm_certs_avl_list': '2026-12-22 三画像经统一 /mcp 调用 plm_certs_avl_list 联查认证与二供记录，验收通过。',
};

const PLATFORM_BATCH5_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  'admin-check': '2026-12-22 正式站与预演站三画像验收通过。projects 表配置从 v0 保存为 v1，回滚快照后生成 v2，逐字段核对与原配置一致，历史快照 57 和 58 均完整保留。',
};

const B1_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  // 经营增长（1 项）
  'biz-products-mcp-product_version_upsert': '2026-12-23 波士顿 13400 真机三合成画像实驱及统一 /mcp 验收通过：product_version_upsert 按产品与轨道新增/修订版本及写权限校验生效。',

  // 产品规划（10 项：产品路标 2 项 + 技术预研受控容器真机实驱 8 项）
  'plan-roadmap-check': '2026-12-23 波士顿 13400 真机三合成画像实驱与 2× 实拍验收通过：产品路标时间线与只读边界校验正常。',
  'plan-roadmap-milestones': '2026-12-23 波士顿 13400 真机三合成画像实驱与 2× 实拍验收通过：路标里程碑联动、排期展示与状态核验通过。',
  'plan-pre-research-check': '2026-12-23 13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口：预研权限隔离与主列表校验通过。',
  'plan-pre-research-original': '2026-12-23 13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口：预研原件受控访问与归档记录校验通过。',
  'plan-pre-research-reader': '2026-12-23 13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口：真实原件读取器分页渲染与路径防穿越校验通过。',
  'plan-pre-research-categories': '2026-12-23 13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口：预研分类筛选与主题归组校验通过。',
  'plan-pre-research-mcp-rd_pre_research_list_topics': '2026-12-23 13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口：rd_pre_research_list_topics 负责人调用返回主题列表且非负责人拒绝。',
  'plan-pre-research-mcp-rd_pre_research_list_documents': '2026-12-23 13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口：rd_pre_research_list_documents 负责人调用返回文档清单且非负责人拒绝。',
  'plan-pre-research-mcp-rd_pre_research_get_document': '2026-12-23 13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口：rd_pre_research_get_document 负责人读取原件内容准确且非负责人拒绝。',
  'plan-pre-research-mcp-rd_pre_research_upsert_record': '2026-12-23 13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口：rd_pre_research_upsert_record 负责人写入校验生效且非负责人拒绝。',

  // 平台底座（5 项）
  'access-check': '2026-12-23 波士顿 13400 真机三合成画像实驱验收通过：成员角色撤销后下一请求即时失效，不跨请求复用旧授权。',
  'access-limits': '2026-12-23 波士顿 13400 真机三合成画像实驱验收通过：个人 MCP 读写限流窗口按密钥与动作类型隔离计数生效。',
  'admin-cache': '2026-12-23 波士顿 13400 真机三合成画像实驱验收通过：写入后关联读缓存失效且跨角色严格隔离不串数。',
  'admin-paging': '2026-12-23 波士顿 13400 真机三合成画像实驱验收通过：受控图档大表条件过滤与分页快照一致性校验通过。',
  'blueprint-mount': '2026-12-23 波士顿 13400 真机三合成画像实驱与 2× 实拍验收通过：共享外壳自动挂载唯一产品台系统蓝图并正确展示版本与节点。',
};

const B2_LIVE_SUMMARIES: Readonly<Record<string, string>> = {
  // 项目清单（2 项）
  'projects-check': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：明确名单取代旧快照，M 仅见 α/β 详情 403，N 见 αβ，P/A 见全量。',
  'projects-mcp-ipd_project_update': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱及统一 /mcp 验收通过：V 403、P 改名 200、旧锁 409，单项目旧快照回放不覆写受保护字段。',

  // 研发任务（2 项）
  'tasks-readonly': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：V 点击排期条不开编辑且 ipdTasksUpdate 返回 403，M 可正常编辑。',
  'tasks-mcp-ipd_task_update': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱及统一 /mcp 验收通过：V 403、M 改标题 200、旧锁 409，增量重放不覆写受保护标题。',

  // 测试验证（4 项）
  'tests-library': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：用例库四选三批量加入计划，3 条执行记录精确关联。',
  'tests-retest': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：失败转问题建单 201、关单 200 后原执行转为 retest_needed 并复测通过。',
  'tests-requirement': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：执行详情准确回显多需求业务编号 B2QA-R1/R2。',
  'tests-mcp-test_run_record': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱及统一 /mcp 验收通过：双名授权生效，V 403、P 实测 200、旧锁 409，复测后通过率由 33.3% 升至 66.7%。',

  // 阶段评审（3 项）
  'reviews-artifacts': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：缺材料、空清单及普通文档冒充发布 BOM 均阻断，立项材料齐备后放行。',
  'reviews-check': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：未指派管理员与发起人拒签 403、职责冲突 SOD_VIOLATION 403、独立或指定签核人 200 放行。',
  'reviews-mcp-ipd_review_criteria_get': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱及统一 /mcp 验收通过：返回 13 项含 2 条否决、核验数 0 至 13，未授权 M 返回 403。',

  // 人员排期（1 项）
  'schedule-budget': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：真机配置测量组 2027-01 2.5 FTE / 420 h 回显 1/42，负值返回 400、V 返回 403。',

  // 研发工时（3 项）
  'timesheet-isolation': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱与 2× 实拍验收通过：M/N 双向读改 403 且隔离浏览器迟到响应无串数据。',
  'timesheet-mcp-ipd_timesheet_list': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱及统一 /mcp 验收通过：严限本人查询，传入他人编号仍仅返回本人记录。',
  'timesheet-mcp-ipd_timesheet_log': '2026-12-23 波士顿 13400 第 2 批三合成画像真机实驱及统一 /mcp 验收通过：增改 200、跨人 403、旧锁 409、非法值及日累计超 24h 返回 400。',
};

function buildLiveEvidences(
  summaries: Readonly<Record<string, string>>,
  artifactRef: string,
  title = LIVE_EVIDENCE_TITLE,
  verifiedAt = VERIFIED_AT,
): [string, BlueprintVerificationEvidence][] {
  return Object.entries(summaries).map(([leafId, summary]) => [
    leafId,
    {
      id: `${leafId}-live-l2`,
      kind: 'e2e',
      title,
      summary,
      verifiedAt,
      artifactRef,
    },
  ]);
}

export const LIVE_L2_EVIDENCES: Readonly<Record<string, BlueprintVerificationEvidence>> = Object.fromEntries([
  ...buildLiveEvidences(GROWTH_LIVE_SUMMARIES, GROWTH_ARTIFACT_REF),
  ...buildLiveEvidences(PLANNING_LIVE_SUMMARIES, PLANNING_ARTIFACT_REF),
  ...buildLiveEvidences(PROJECTS_BATCH3A_LIVE_SUMMARIES, PROJECTS_BATCH3A_ARTIFACT_REF),
  ...buildLiveEvidences(PROJECTS_BATCH3B_LIVE_SUMMARIES, PROJECTS_BATCH3B_ARTIFACT_REF),
  ...buildLiveEvidences(PLM_BATCH4A_LIVE_SUMMARIES, PLM_BATCH4A_ARTIFACT_REF, '受控图档三画像实驱验收'),
  ...buildLiveEvidences(PLM_BATCH4B_LIVE_SUMMARIES, PLM_BATCH4B_ARTIFACT_REF, '工程变更、试制、合规与复用三画像验收'),
  ...buildLiveEvidences(PLATFORM_BATCH5_LIVE_SUMMARIES, PLATFORM_BATCH5_ARTIFACT_REF, '产品台配置回滚三画像验收'),
  ...buildLiveEvidences(B1_LIVE_SUMMARIES, B1_ARTIFACT_REF, LIVE_EVIDENCE_TITLE, VERIFIED_AT_B1),
  ...buildLiveEvidences(B2_LIVE_SUMMARIES, B2_ARTIFACT_REF, LIVE_EVIDENCE_TITLE, VERIFIED_AT_B1),
]);

export function getLiveL2Evidence(leafId: string): BlueprintVerificationEvidence | undefined {
  return LIVE_L2_EVIDENCES[leafId];
}

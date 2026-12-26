type Source = 'standup' | 'index' | 'pre-research' | 'extended-domain-tools' | 'plm-tools' | 'ipd-agent' | 'engineering';
type Unit = `server-${string}.test.ts`;

function operation(source: Source, write: boolean, suite?: Unit) {
  return (name: string, title: string, behavior: string, steps: string, redline: string, test = suite, sync?: string) =>
    ({ source, write, ownerOnly: source === 'pre-research', name, title, behavior, steps, redline, test, sync });
}

const blueprintEvidence = 'server-mcp-blueprint-evidence.test.ts';
const coverage = 'server-mcp-coverage-guard.test.ts';
const selfService = 'server-mcp-selfservice.test.ts';
const shell = 'server-mcp-shell-mount.test.ts';
const read = operation('index', false);
const write = operation('index', true);
const query = operation('extended-domain-tools', false, coverage);
const record = operation('extended-domain-tools', true, coverage);
const engineering = operation('plm-tools', false, coverage);
const register = operation('plm-tools', true, coverage);
const readNode = operation('ipd-agent', false, 'server-mcp-ipd-agent.test.ts');
const saveNode = operation('ipd-agent', true, 'server-mcp-ipd-agent.test.ts');
const verify = operation('engineering', false, 'server-mcp-ipd-agent.test.ts');
const research = operation('pre-research', false, 'server-pre-research.test.ts');
const saveResearch = operation('pre-research', true, 'server-pre-research.test.ts');

export type ToolCase = ReturnType<typeof read>;

// Names follow the plugin registry. The shared gateway also qualifies unprefixed names.
export const toolCases: Record<string, ToolCase[]> = {
  'biz-overview': [
    query('biz_overview_summary', '读取经营概况', '工程身份收到财务受限标记，结果省略净收入。',
      '用经营与工程身份依次查询同一组合，比较返回字段。', '受限时不能用零值暗示收入。'),
  ],
  'biz-products': [
    read('product_catalog_list', '筛选目录主档', '清单仅列出匹配产品线和生命周期的产品。',
      '准备两条线的同名产品，按线和阶段筛选。', '同名记录不得合并。', blueprintEvidence),
    read('product_detail_get', '按编码读取产品关联', '产品详情包含对应版本与关联项目，过滤受限附件。',
      '分别按编号和编码查询同一产品，比较关联项与文件字段。', '不得返回存储位置或下载地址。', shell),
    read('product_versions_list', '按轨道查询版本', '返回指定产品在所选轨道上的版本。',
      '给两个产品设置同名轨道，限定产品和状态查询。', '不能混入其他产品版本。', blueprintEvidence),
    write('product_update', '按版本更新产品主档', '具备主档写权限时按预期版本更新属性。',
      '提交当前版本，再以旧版本改名，核对保存值和响应字段。', '普通项目写权限不能代替主档授权。', shell),
    write('product_version_upsert', '维护产品版本记录', '新增版本关联指定产品，修订时核对已有版本号。',
      '为产品新建版本，带记录编号和预期锁版本修改发布日期。', '不得通过修订重复新增版本。', blueprintEvidence),
  ],
  'biz-growth': [
    query('gtm_launches_list', '检索上市就绪度', '按产品线和状态返回可见计划及就绪度。',
      '用分属两个项目的同状态计划查询并核对总数。', '分页总数不能泄露不可见项目。'),
  ],
  insights: [
    query('insight_actions_list', '过滤行动建议', '类型、优先级和处理状态共同限定结果。',
      '对同类建议设置不同优先级，再查询待办项。', '页码变化时不得丢失筛选条件。'),
    record('insight_idea_create', '登记洞察创意', '新建创意返回独立编号，保存建议行动。',
      '提交分类、严重度和标题，按返回编号复查建议与审计。', '登记创意不得自动触发立项。'),
  ],
  'plan-portfolio': [
    query('portfolio_matrix_list', '按产品线读取组合分布', '返回生命周期分布与在研项目规模。',
      '先查全部，再指定单条产品线比较汇总。', '组合查询不得附带财务测算明细。'),
  ],
  'plan-roadmap': [
    query('roadmap_list', '查询项目发布日期', '路标按产品线和阶段返回计划日期。',
      '选定阶段后用项目简称查询，核对命中项目的时间。', '计划日期不能当作实际发布记录。'),
  ],
  'plan-business-case': [
    read('biz_cases_list', '筛选财务论证台账', '财务角色按情景查到对应论证，普通成员无法调用。',
      '按产品线与情景查询，再撤销财务权限重查。', '撤权后原名与别名都须拒绝。', selfService),
    read('biz_case_get', '读取单份财务测算', '获财务授权后按编号返回该论证的测算。',
      '用不同财务授权的两种身份读取同一编号。', '已知编号不能代替财务授权。', blueprintEvidence),
    read('biz_plr_list', '筛选商业复盘结论', '按论证和复盘窗口返回对应结论。',
      '为同一论证准备两个周期，指定其中一段查询。', '不得跨窗口汇总实际值。', blueprintEvidence),
  ],
  'plan-pre-research': [
    research('rd_pre_research_list_topics', '读取课题概况', '负责人可查课题及关联评审、专利概况。',
      '核对课题关联项，撤销负责人身份后再次列举工具。', '管理员身份不能替代负责人。'),
    research('rd_pre_research_list_documents', '按课题检索资料', '资料清单同时匹配课题、分类和格式。',
      '在两课题下放置同名文档，限定课题及格式查询。', '撤权后不得残留文档标题。'),
    research('rd_pre_research_get_document', '读取文档预览元数据', '按文档键返回所属课题和受控预览。',
      '用有效文档键查看课题归属，再撤权复查。', '不得以预览接口下载原件。'),
    saveResearch('rd_pre_research_upsert_record', '按唯一编号修订预研记录', '同类记录按键保存，可核验更新时间。',
      '新建课题后修订，再带旧时间戳提交并核对审计。', '不允许用请求参数冒充负责人。'),
  ],
  'rd-dashboard': [
    read('plm_get_rd_dashboard', '查询研发看板聚合数据', '按模块与产品线筛选可见项目的研发看板，人员编号仅在本次结果有效。',
      '切换模块与产品线编码或名称筛选，核对仅包含可见项目且不泄露不可见项目数据。', '不得泄露不可见项目或跨请求复用匿名人员编号。', 'server-rd-dashboard.test.ts'),
  ],
  projects: [
    read('ipd_projects_list', '按阶段过滤可见项目', '项目列表同时满足阶段条件与成员范围。',
      '以两个成员检索同一阶段，核对各自项目集合。', '失去成员资格后不得继续列出项目。', blueprintEvidence),
    read('ipd_project_detail', '读取项目流程快照', '按项目标识返回节点、交付物及锁版本。',
      '打开两个项目，逐项核对交付物归属及审计轨迹。', '不得沿用前一项目的快照。', blueprintEvidence),
    write('ipd_project_update', '更新项目并保护本地修改', '项目更新递增版本并登记本地编辑字段。',
      '修改同步项目名称，重放旧上游快照后核对名称与审计。', '同步不得覆盖本地编辑值。', selfService, '项目增量同步'),
    write('ipd_node_update', '修订原生节点排期', '按项目和节点键更新排期，校验预期版本。',
      '带幂等键调整计划开始日，重放请求核对审计数。', '同一请求不能重复推进节点。', blueprintEvidence),
    readNode('ipd_deliverables_list', '列出节点交付件', '返回待起草项及已有交付件版本。',
      '分别按项目和节点读取，核对项目归属。', '不得列出不可见项目的文档。'),
    saveNode('ipd_deliverable_upsert', '提交节点交付件', '提交时同步记录交付事件。',
      '先起草再提交，重放旧版本后核对事件。', '写入冲突不得产生新事件。'),
    saveNode('ipd_node_attachment_upload', '上传节点交付件附件', '个人密钥按项目写权限向已有交付件上传附件，登记摘要并更新必交计数。',
      '上传 PDF 与演示文稿，由评审角色读回核对，再试跨项目和伪造文件头。', '禁止上传受控图档、越权写入或代替人工核验。'),
    saveNode('ipd_node_attachment_upload_init', '签发节点附件上传链接', '校验项目写权限、交付件和文件信息，返回十分钟内有效的一次性上传链接。',
      '分段写入二进制附件，核对摘要，再次使用同一链接。', '禁止跨项目上传、重复使用链接或写入受控图档。'),
    readNode('ipd_project_context_get', '读取项目定稿基线', '按项目和槽位读取定稿内容。',
      '分别查询全部和单个槽位。', '同名槽位不得跨项目混用。'),
    saveNode('ipd_project_context_upsert', '修订项目定稿基线', '定稿按槽位递增版本。',
      '写入正文后更新结构化内容。', '过期版本不得覆盖定稿。'),
    readNode('ipd_node_skills_list', '查询共用节点技能', '区分流程模板以及起草和评审技能。',
      '按模板和类型筛选同名节点。', '评审技能不得冒充起草技能。'),
    saveNode('ipd_node_skill_upsert', '维护共用节点技能', '按授权更新共用技能及输出模板。',
      '用治理角色写入，再以普通成员更新。', '项目成员资格不能授予共用技能写权限。'),
    readNode('ipd_node_task_pack_get', '汇总节点任务包', '合并项目基线、正式评审要素、技能和交付件。',
      '切换项目和节点，逐项核对返回内容。', '不得带出其他节点的评审要素。'),
    readNode('ipd_events_poll', '拉取未确认事件', '按游标顺序返回可见事件。',
      '限制条数并按类型续读。', '不得返回已确认事件。'),
    saveNode('ipd_event_ack', '确认事件消费', '保存首次确认时间和摘要。',
      '重复确认并重新拉取。', '禁止确认其他项目成员的受限事件。'),
  ],
  weekly: [
    operation('standup', false, 'server-standup.test.ts')('plm_standup_board_get', '读取产线早会', '仅汇总本产线可见项目和关联事项。',
      '分别用项目成员和管理员读取早会，核对项目与点名统计。', '不得从置顶设置或统计推断其他项目。'),
    operation('standup', true, 'server-standup.test.ts')('plm_standup_focus_save', '保存早会重点', '管理者按当前版本提交本周重点。',
      '用同一版本连续提交两次。', '旧版本不得覆盖已保存的重点。'),
    operation('standup', true, 'server-standup.test.ts')('plm_standup_item_mark', '标记早会议题', '必聊跨日保留，已过按上海日期重置。',
      '标记议题并在次日重新读取。', '批量重置不得影响不可见项目。'),
  ],
  tasks: [
    read('ipd_tasks_list', '查询阶段任务树', '按项目与阶段返回任务及子任务清单。',
      '在同阶段放入多种优先级任务，指定优先级复查。', '子任务不能泄露其他项目内容。', blueprintEvidence),
    write('ipd_task_create', '在项目下创建子任务', '新任务关联指定父任务及项目。',
      '提供同项目父任务编号创建，再用异项目父项重试。', '拒绝跨项目挂接。', blueprintEvidence),
    write('ipd_task_update', '保护同步任务的本地编辑', '按锁版本更新任务并记录变更字段。',
      '修改任务标题后同步上游旧值，复查标题和缓存。', '迟到的同步不能抹去本地修改。', selfService, '任务增量同步'),
    read('ipd_member_directory_list', '查找可指派成员', '仅返回启用成员的编号、姓名、部门和角色。',
      '分别按姓名和项目查询，再以项目外成员重试。', '不得返回联系方式或项目外名单。', blueprintEvidence),
    read('ipd_requirements_list', '按层级追踪研发需求', '按项目、来源及层级筛选需求。',
      '准备不同层级的需求，限定来源和层级查询。', '不得把其他来源的同名需求混入。', blueprintEvidence),
    write('ipd_requirement_upsert', '保存研发需求修订', '创建需求后可带编号及锁版本修订描述。',
      '新增需求，修改描述并用旧版本再提交。', '更新冲突不能转为新建。', blueprintEvidence),
  ],
  risks: [
    read('ipd_risks_list', '筛选风险等级', '按项目及等级返回匹配的处置状态。',
      '查询高风险未关闭项，再对照已关闭清单。', '状态过滤不能改变风险等级。', blueprintEvidence),
    write('ipd_risk_upsert', '更新风险缓解计划', '按记录编号和锁版本修订缓解方案与期限。',
      '新增风险后并发提交两份缓解方案，核对最终版本。', '过期修订不得覆盖新方案。', blueprintEvidence),
  ],
  issues: [
    read('ipd_issues_list', '按产品筛选问题来源', '返回命中产品、来源和严重度的缺陷。',
      '按同一产品的不同来源查询并比较编号集合。', '不得泄露客诉人身份。', blueprintEvidence),
    write('ipd_issue_create', '登记可复现缺陷', '按来源与严重度创建问题，保存复现步骤。',
      '提交合成缺陷后按返回编号核对复现文本。', '问题不能落入风险台账。', blueprintEvidence),
    write('ipd_issue_transition', '按版本流转缺陷', '目标状态受流转规则与根因要求约束。',
      '对严重缺陷先留空根因尝试关闭，再补齐并复查版本。', '禁止跳过根因检查。', blueprintEvidence),
  ],
  tests: [
    verify('ipd_rtm_and_complaints_get', '核对测试覆盖与客诉', '列出缺少用例的需求及同产线客诉。',
      '对照关联用例、根因与纠正措施。', '不得带出不可见客诉。'),
    query('test_plans_list', '读取测试计划执行记录', '指定计划编号后列出执行记录与当前版本。',
      '先列出本项目计划，再指定计划及外部项目编号分别查询。', '不得通过计划编号越权读取。'),
    record('test_run_record', '提交单次实测结果', '带当前版本提交结果，记录执行人并递增版本。',
      '提交通过结论后以旧版本改写为失败，复查记录。', '冲突时不能失效其他计划的缓存。'),
  ],
  reviews: [
    readNode('ipd_review_criteria_get', '核对正式评审要素', '列出审查项与否决项的核验状态。',
      '按节点核对判定口径。', '不得混入其他项目的核验结果。'),
    saveNode('ipd_prereview_checklist_toggle', '预勾常规预审要素', '仅对本轮预审通过的常规要素预勾为 pass，严格拒绝一票否决项与人工结果覆盖。',
      '分别提交常规项、否决项、混合批量与人工已核验项。', '任何角色均不得经 MCP 变更一票否决项或覆盖人工结果。'),
    saveNode('ipd_review_findings_submit', '登记独立质询单', '同一节点同一运行只保存一次。',
      '重复提交后核对交付件正文与终审状态。', '禁止改动交付件或代替人工放行。'),
    readNode('ipd_node_attachment_read', '读取节点交付件附件', '校验项目与节点归属后返回短期下载链接，3 MB 以内的附件同时返回正文，最大支持 200 MB。',
      '以评审角色读取文本与二进制附件，再用普通成员和跨项目附件编号重试。', '禁止越权遍历任意附件编号或读取受控图档库文件。'),
    saveNode('ipd_node_comment_create', '写入节点评论区评审意见', '自动附带来源标记并经零隐私校验后写入节点评论区与审计日志。',
      '分别以评审角色、普通成员和含隐私文本调用，核对来源标记与评论落库。', '禁止普通成员调用或写入未脱敏隐私信息。'),
    readNode('ipd_node_comments_list', '读取节点协同讨论', '按创建时间分页返回指定项目节点的脱敏评论。',
      '写入评审意见后，对照节点抽屉核对评论编号、正文和创建时间。', '禁止跨项目读取或返回作者与提及人身份。'),
    read('ipd_reviews_list', '附带阶段评审要素', '按需在评审进度中附加交付物与否决项。',
      '对同阶段切换 includeCriteria，比较响应结构。', '要素清单不代表签核已完成。', blueprintEvidence),
  ],
  'plan-changes': [
    read('ipd_plan_changes_list', '查询计划变更', '按项目和状态筛选变更申请。',
      '在两个项目查询同一状态，检查返回范围。', '不得列出无权项目。', 'server-plan-change.test.ts'),
    read('ipd_plan_change_detail', '读取变更明细', '单号和项目同时匹配才返回申请。',
      '交叉使用不同项目的单号查询。', '不允许跨项目读单。', 'server-plan-change.test.ts'),
    write('ipd_plan_change_draft_create', '起草计划变更', '按当前项目版本创建延期草稿。',
      '起草后读回状态，再试提交参数。', '禁止通过工具提交、审批、驳回或特批。', 'server-plan-change.test.ts'),
  ],
  schedule: [
    query('schedule_capacity_list', '读取六周可用工时', '按人员或团队返回指定起始日的六周负荷。',
      '固定项目和起始日，切换分组核对周界与工时。', '不能读取未授权项目的人员排期。'),
  ],
  timesheet: [
    read('ipd_timesheet_list', '列出本人研发工时', '仅返回当前调用者名下的填报记录。',
      '同一天为两人填报，分别查询并比较明细。', '管理员调用个人工具也须限定本人。', selfService),
    write('ipd_timesheet_log', '修订本人日工时', '本人记录可按版本修订，日累计不超过二十四小时。',
      '新增工时后尝试修订另一成员记录，再核对双方合计。', '不得代其他成员填报。', selfService),
  ],
  'plm-parts': [
    verify('eng_materials_search', '检索库存与交期', '按物料编码核对工厂库存和呆滞状态。',
      '用不同财务权限查询同一物料。', '普通角色不得获取采购价格。'),
    engineering('plm_parts_search', '按分组检索器件规格', '按分组和清单关联条件返回料号及规格。',
      '切换 hasBom 条件，对照结果中的关联标识。', '不能借检索改写上游主档。'),
  ],
  'plm-bom': [
    verify('eng_bom_get', '比对工程草稿与正式用量', '按母件及单位返回组件差异。',
      '核对多级用量与草稿数量。', '不得包含不可见项目的草稿。'),
    engineering('plm_ebom_query', '按工厂展开工程清单', '指定清单键后按限定深度返回结构。',
      '指定工厂查询清单，分别展开一层和两层。', '不得串用另一工厂的物料结构。'),
  ],
  'plm-cad': [
    engineering('plm_vault_files_list', '列出可见图档版本', '仅列出允许展示的文件元数据。',
      '混合普通和保密文件，按最新版本查询并核对字段。', '禁止返回保密记录、原件位置与受限数量。'),
  ],
  'plm-ecn': [
    verify('eng_ecn_list', '核验工程变更进度', '返回变更前后摘要与会签状态。',
      '按项目、产品与状态分别查询。', '不得返回签署人身份。'),
    engineering('plm_changes_list', '分查变更申请与通知', '申请和通知按状态分别分页。',
      '准备同关键词的申请和通知，按状态查询并比较分区。', '不得混用申请与通知的总数。'),
    register('plm_ecr_draft_create', '登记工程变更草稿', '生成申请编号，状态保持草稿。',
      '提交目标物料，再尝试传入立即送审标记。', '工具不能提交审批。'),
  ],
  'eng-prototypes': [
    engineering('plm_prototypes_list', '检索样机试制批次', '按项目与料号返回试制批次及良率。',
      '用同料号的两个批次查询并逐项核对良率。', '批次之间不得借用产量。'),
    register('plm_pilot_rma_log', '登记试制故障反馈', '新建反馈保留型号、失效现象及严重度。',
      '登记故障后带旧记录编号再次提交。', '不允许覆盖已有反馈。'),
  ],
  'eng-certs': [
    engineering('plm_certs_avl_list', '联查证书与二供验证', '按物料分别返回认证与二供验证记录。',
      '指定物料并翻页，核查两类记录的总数。', '二供验证不能当作认证通过。'),
  ],
  'eng-reuse': [
    engineering('plm_reuse_list', '按料号定位复用模块', '货架支持料号和名称检索。',
      '先用料号再用名称片段查找同一组件。', '命中货架不能视作已批准选用。'),
  ],
};

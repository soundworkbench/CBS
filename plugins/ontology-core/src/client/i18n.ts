import type { ConflictState, Transition } from '../contracts';

export function formatRawLabel(value: string): string {
  return value.replace(/_/g, ' ');
}

export function ontologyWords(inChinese: boolean) {
  return inChinese ? {
    columns: '显示列', fullscreen: '全屏查看', properties: '基础属性', relations: '上下游关系', ledger: '映射台账', history: '审计',
    selectPage: '全选本页可裁决项', selectRow: '勾选', acceptBatch: '批量采纳', rejectBatch: '批量驳回', clearSelection: '取消勾选',
    verdictOnly: '批量裁决只记录决议，不合并或新建实体。',
    directory: '实体目录', panorama: '实体全景', findEntity: '搜索标准码或名称', entityType: '实体类型', owner: '归属产线',
    code: '标准码', name: '名称', total: '总数', entityCount: '主实体总数', pending: '待裁决冲突', mappings: '映射条数',
    latestSync: '最近同步', noSync: '暂无同步', noEntities: '没有符合筛选条件的实体。', rawFields: '查看原始字段', missingEntity: '关联实体不可用',
    basics: '基础属性与版本', valid: '业务有效期', recorded: '系统记录期', ongoing: '至今', version: '版本',
    upstream: '上游关系', downstream: '下游关系', noRelations: '暂无关系', recent: '最近防篡改审计', noOwner: '未指定产线',
    merge: '确认合并到已有实体', create: '确认新建独立主实体', ignore: '忽略误报', target: '合并目标', incoming: '待映射的来源',
    chooseTarget: '选择已有实体', direct: '直接裁决', mergeSearch: '查找合并目标', undoScope: '撤销只会重新打开冲突，已创建的实体和映射会保留。',
    title: '底座工作台', subtitle: '审阅身份匹配及其来源证据。', refresh: '刷新', views: '底座视图', conflicts: '冲突审批队列', crosswalk: '实体映射台账', audit: '防篡改审计',
    close: '关闭详情', pageCount: '当前页', findCandidate: '在当前页查找候选项', auditEvent: '审计事件', occurredAt: '发生时间',
    auditDescription: '查看操作记录及变更前后的数据。', crosswalkDescription: '按外部系统编号 查询来源与实体的对应关系。',
    reviewState: '审核状态', allStates: '全部状态', conflictKind: '冲突类型', allKinds: '全部类型', fixed: '固定', timeVarying: '时变',
    candidates: '候选项', probability: '匹配概率', state: '状态', logicalUrn: '外部系统编号', source: '来源', identity: '身份', primary: '主记录', alias: '别名',
    search: '查询', pager: '分页导航', loading: '加载中…', noConflicts: '没有符合筛选条件的冲突。', noIdentities: '未找到身份映射。', details: '记录详情', identityDetails: '身份详情', conflictDetails: '冲突详情',
    selectUrn: '选择外部系统编号查看身份。', selectConflict: '选择冲突查看证据。', evidence: '证据', auditLog: '审计日志', provenance: '来源溯源', noProvenance: '未提供字段级来源信息。', sourcePayload: '来源载荷', matchWeights: '匹配权重', noWeights: '未提供匹配权重。',
    agrees: '一致', differs: '不一致', sequence: '序号', entryHash: '条目哈希', previous: '上一页', next: '下一页', logicalUrnPlaceholder: '输入外部编号，如 ERP:9001000006',
    entity: '实体', nativeId: '原生 ID', new: '新建', acknowledged: '已确认', assigned: '已分派', decided: '已决策',
    acknowledge: '确认', assign: '分派', resolve: '决议', reject: '驳回', undo: '撤销决议', reviewerRole: '审核角色', ontologyReviewer: '本体审核员', ontologySteward: '本体管理员', reason: '决策理由', confirm: '确认提交', cancel: '取消', saving: '保存中…', resolved: '已解决', rejected: '已驳回',
    reviewDetails: '冲突详情视图', noAudit: '此视图暂无审计条目。', couldNotVerify: '无法验证结果，请刷新后重试。', saved: '决策已保存', requestFailed: '请求未完成，请稍后重试。',
    auditFallback: '审计记录', auditUnknown: '其他审计操作',
    // Phase 2: Draft Review Queue, Knowledge & Health, Certified Metric Explorer
    drafts: '待审草稿队列', draftsDescription: '审阅待发布的规则与知识草稿，通过后进入双层知识库。',
    knowledge: '知识检索与健康度', knowledgeDescription: '统一检索建模层与经验碎片层知识，并跟踪引用与反馈健康度。',
    metrics: '认证指标浏览器', metricsDescription: '浏览已认证的可执行指标口径，支持按维度只读试算。',
    components: '设计组件',
    newDraft: '新建草稿', createDraftTitle: '提交新知识草稿', submitDraft: '提交草稿', draftCreated: '草稿已提交，等待审核。',
    snippetKey: '知识标识键', draftTitle: '标题', scopeDomain: '业务域', entityRef: '关联实体编号', draftContent: '知识内容',
    visibilityRoles: '可见角色', allRolesVisible: '全部已授权角色', proposer: '提交人', layer: '知识层级',
    layerModeled: '建模层 · 认证优先', layerLearned: '经验碎片层', allLayers: '全部层级',
    draftPending: '待审核', draftApproved: '已通过', draftRejected: '已驳回', draftArchived: '已归档',
    draftDetails: '草稿详情', conflictOrReviewReason: '说明与审核备注', approvePublish: '通过发布', approveDraftTitle: '确认通过并发布草稿',
    approveDraftImpact: '通过后该草稿将立即发布为经验碎片层知识，并在统一检索中对授权角色生效。',
    rejectDraft: '驳回草稿', rejectReasonRequired: '驳回理由（必填）', rejectReasonPlaceholder: '请说明驳回原因或修改建议',
    draftApprovedNotice: '草稿已通过并发布。', draftRejectedNotice: '草稿已驳回。',
    draftReadonlyHint: '当前角色为只读视图，仅管理员或治理员可审核待审草稿；您仍可提交新草稿供治理审核。',
    separationOfDutiesHint: '分离职责：您是该草稿的提交人，需由其他审核员审批。',
    noDrafts: '当前筛选条件下暂无草稿。', findDraft: '搜索标题、标识键或提交人', domainFilterPlaceholder: '按业务域筛选',
    knowledgeSearchPlaceholder: '搜索知识片段、主实体或认证指标', searchResultsTab: '检索结果', healthGovernanceTab: '健康度治理',
    totalApproved: '已发布知识总计', modeledCertified: '建模层认证', pendingReview: '待审草稿', highNegativeFeedback: '高负面反馈',
    zeroCitationStale: '零引用待复核', citationCount: '引用次数', feedbackRatio: '有用率', flagForReview: '降级 / 复核',
    knowledgeObject: '知识对象', notProvided: '未提供',
    usefulVote: '有用', unhelpfulVote: '待改进', feedbackSubmitted: '反馈已记录。', feedbackNotePlaceholder: '补充复核或降级说明（可选）',
    topCitedTitle: '高频引用榜单', frequentlyCorrectedTitle: '高负面反馈待治理', staleSnippetsTitle: '零引用沉睡片段',
    noKnowledgeResults: '未检索到匹配的知识片段。', noHealthData: '暂无引用或反馈记录。', matchedEntities: '匹配主实体', matchedMetrics: '匹配指标',
    metricCode: '指标编码', metricName: '指标名称', metricUnit: '单位', metricVersion: '版本', certifiedBy: '认证口径方',
    allowedRoles: '允许角色', metricFormula: '口径公式', metricDescription: '口径说明', sourceView: '数据来源视图',
    allowedDimensions: '支持维度', dryRunTitle: '只读试算', runQuery: '执行试算', runningQuery: '试算中…', queryResultValue: '试算值',
    queriedAt: '试算时间', noMetrics: '暂无已认证指标。', noMetricRows: '当前维度下暂无试算数据。', findMetric: '搜索指标编码或名称',
    newMetric: '新建指标', editMetric: '编辑指标', saveMetric: '保存指标', metricSaved: '指标定义已保存。',
    metricDetails: '指标详情', metricActive: '已认证启用', metricDeprecated: '已停用',
    sourceEntityCounts: '主实体统计视图', sourceConflictSummary: '冲突汇总视图',
    dirtyDiscardTitle: '放弃未保存的更改？', dirtyDiscardDesc: '当前表单存在未保存内容，关闭后将丢失。', dirtyDiscardConfirm: '放弃并关闭', dirtyDiscardCancel: '继续编辑',
    fullContent: '完整内容', reviewedBy: '审核人', updatedAt: '更新时间',
    // Phase 2 Governance: Draft Impact, Node Locks, Evidence Grade
    impactReportTitle: '审批前影响面评估', impactLoading: '正在评估影响面…', impactLoadFailed: '暂时无法获取影响面报告，请稍后重试。',
    riskHigh: '高风险', riskMedium: '中风险', riskLow: '低风险',
    lockedTargetsWarning: '命中已锁定核心节点', affectedEntities: '受影响实体数', affectedRelations: '受影响关系数',
    affectedMetrics: '受影响认证指标', modeledOverrides: '建模层覆盖数', noAffectedMetrics: '无受影响指标',
    lockedApproveBlocked: '该草稿命中已锁定核心节点，非管理员不可审批发布，请联系管理员核验后覆写锁定。',
    overrideLockTitle: '确认覆写锁定并发布草稿', overrideLockConfirm: '覆写锁定并发布',
    overrideLockImpact: '该草稿命中已锁定核心节点。确认后将以管理员身份显式覆写锁定保护并立即发布，操作将写入防篡改审计。',
    nodeLocked: '已锁定', lockNode: '锁定防误改', unlockNode: '解除锁定',
    lockReasonLabel: '锁定原因', lockReasonPlaceholder: '请输入简短锁定原因（如核心口径冻结中）',
    confirmLock: '确认锁定', nodeLockedNotice: '节点已锁定保护。', nodeUnlockedNotice: '节点已解除锁定。',
    lockKindEntity: '实体', lockKindRule: '规则', lockKindMetric: '指标',
    evidenceGrade: '可信度分级',
    gradeConstitutionProved: '宪法已证', gradeCertifiedRule: '已认证规则', gradeEmpiricalEstimate: '经验参考',
    gradePendingData: '待接入/估算', gradePendingEstimate: '经验参考 · 待接入/估算',
    // Three-view directory (Overview / List / Graph) & batch lock controls
    viewOverview: '总览', viewList: '列表', viewGraph: '图谱', viewSwitcher: '实体目录视图',
    resetFilters: '重置筛选',
    coverageMatrix: '产线 × 类型覆盖矩阵', matrixDrillHint: '点击任意非零单元格或合计项下钻至列表视图',
    matrixRowTotal: '产线合计', matrixColTotal: '类型合计', matrixEmpty: '暂无可统计的实体数据。',
    matrixOwnerHeader: '归属产线',
    batchLock: '批量锁定', batchUnlock: '批量解锁', batchLockPrompt: '锁定原因（选填）',
    batchLockDefaultReason: '核心节点批量锁定保护', selectAllEntities: '全选本页实体',
    graphFocus: '焦点链路图谱', graphSelectFocus: '切换焦点实体', graphUpstream: '上游血缘',
    graphFocusNode: '焦点主实体', graphDownstream: '下游血缘', graphMappings: '外部映射',
    graphConflicts: '关联冲突图层', graphToggleConflicts: '显示冲突图层',
    graphNoFocus: '暂无可展示图谱的主实体。', graphNoMappings: '暂无外部映射',
    graphNoConflicts: '暂无未决冲突', graphOpenConflicts: '前往冲突审批',
    graphOwnerTag: '归属', graphEdgeSummary: '真实归属连线',
  } : {
    columns: 'Columns', fullscreen: 'View full screen', properties: 'Properties', relations: 'Relations', ledger: 'Mappings', history: 'Audit',
    selectPage: 'Select all eligible on this page', selectRow: 'Select', acceptBatch: 'Accept selected', rejectBatch: 'Reject selected', clearSelection: 'Clear selection',
    verdictOnly: 'Batch decisions do not merge or create entities.',
    directory: 'Master entity directory', panorama: 'Entity 360', findEntity: 'Search by code or name', entityType: 'Entity type', owner: 'Product line',
    code: 'Canonical code', name: 'Name', total: 'Total', entityCount: 'Master entities', pending: 'Pending conflicts', mappings: 'Mappings',
    latestSync: 'Latest sync', noSync: 'No sync yet', noEntities: 'No matching entities.', rawFields: 'View raw fields', missingEntity: 'Related entity unavailable',
    basics: 'Properties and version', valid: 'Valid time', recorded: 'Transaction time', ongoing: 'Present', version: 'Version',
    upstream: 'Incoming relations', downstream: 'Outgoing relations', noRelations: 'No relations', recent: 'Recent audit events', noOwner: 'Unassigned',
    merge: 'Confirm merge into existing entity', create: 'Confirm new master entity', ignore: 'Ignore false positive', target: 'Merge target', incoming: 'Source to map',
    chooseTarget: 'Select an existing entity', direct: 'Direct decision', mergeSearch: 'Find a merge target', undoScope: 'Undo reopens the conflict. Created entities and mappings remain in place.',
    title: 'Ontology Workbench', subtitle: 'Review identity matches and their source evidence.', refresh: 'Refresh', views: 'Workbench views', conflicts: 'Conflict queue', crosswalk: 'URN crosswalk', audit: 'Audit log',
    close: 'Close details', pageCount: 'On this page', findCandidate: 'Find candidates on this page', auditEvent: 'Event', occurredAt: 'Time',
    auditDescription: 'Inspect recorded actions and the changes they made.', crosswalkDescription: 'Look up source identities by external system ID.',
    reviewState: 'Review state', allStates: 'All states', conflictKind: 'Conflict kind', allKinds: 'All kinds', fixed: 'Fixed', timeVarying: 'Time varying',
    candidates: 'Candidates', probability: 'Probability', state: 'State', logicalUrn: 'External system ID', source: 'Source', identity: 'Identity', primary: 'Primary', alias: 'Alias',
    search: 'Search', pager: 'Results pages', loading: 'Loading…', noConflicts: 'No conflicts match these filters.', noIdentities: 'No identities found.', details: 'Record details', identityDetails: 'Identity details', conflictDetails: 'Conflict details',
    selectUrn: 'Select an external ID to inspect the identity.', selectConflict: 'Select a conflict to inspect its evidence.', evidence: 'Evidence', auditLog: 'Audit log', provenance: 'Provenance', noProvenance: 'No field-level provenance was supplied.', sourcePayload: 'Source payload', matchWeights: 'Match weights', noWeights: 'No match weights were supplied.',
    agrees: 'Agrees', differs: 'Differs', sequence: 'Sequence', entryHash: 'Entry hash', previous: 'Previous', next: 'Next', logicalUrnPlaceholder: 'Enter an external ID, e.g. ERP:9001000006',
    entity: 'Entity', nativeId: 'Native ID', new: 'New', acknowledged: 'Acknowledged', assigned: 'Assigned', decided: 'Decided',
    acknowledge: 'Acknowledge', assign: 'Assign', resolve: 'Resolve', reject: 'Reject', undo: 'Undo decision', reviewerRole: 'Reviewer role', ontologyReviewer: 'Ontology reviewer', ontologySteward: 'Ontology steward', reason: 'Decision reason', confirm: 'Confirm', cancel: 'Cancel', saving: 'Saving…', resolved: 'Resolved', rejected: 'Rejected',
    reviewDetails: 'Conflict details view', noAudit: 'No audit entries in this view.', couldNotVerify: 'Could not verify the result. Refresh before retrying.', saved: 'Decision saved', requestFailed: 'The request could not be completed',
    auditFallback: 'Audit event', auditUnknown: 'Other audit action',
    // Phase 2: Draft Review Queue, Knowledge & Health, Certified Metric Explorer
    drafts: 'Draft review queue', draftsDescription: 'Review pending knowledge and rule drafts before publishing to the dual-layer store.',
    knowledge: 'Knowledge & health', knowledgeDescription: 'Search Modeled and Learned knowledge layers and track citations and feedback health.',
    metrics: 'Certified metrics', metricsDescription: 'Browse certified executable metrics and run read-only dimension queries.',
    components: 'Design components',
    newDraft: 'New draft', createDraftTitle: 'Propose knowledge draft', submitDraft: 'Submit draft', draftCreated: 'Draft submitted for review.',
    snippetKey: 'Snippet key', draftTitle: 'Title', scopeDomain: 'Scope domain', entityRef: 'Entity reference', draftContent: 'Content',
    visibilityRoles: 'Visibility roles', allRolesVisible: 'All authorized roles', proposer: 'Proposer', layer: 'Layer',
    layerModeled: 'Modeled · Certified', layerLearned: 'Learned', allLayers: 'All layers',
    draftPending: 'Pending', draftApproved: 'Approved', draftRejected: 'Rejected', draftArchived: 'Archived',
    draftDetails: 'Draft details', conflictOrReviewReason: 'Summary & review note', approvePublish: 'Approve & publish', approveDraftTitle: 'Approve and publish draft',
    approveDraftImpact: 'Publishing makes this draft immediately available in the Learned knowledge layer for authorized roles.',
    rejectDraft: 'Reject draft', rejectReasonRequired: 'Rejection reason (required)', rejectReasonPlaceholder: 'Explain why this draft is rejected or what to revise',
    draftApprovedNotice: 'Draft approved and published.', draftRejectedNotice: 'Draft rejected.',
    draftReadonlyHint: 'Read-only role: only administrators, stewards, or reviewers can review pending drafts. You can still propose a new draft.',
    separationOfDutiesHint: 'Separation of duties: you proposed this draft, so another reviewer must decide.',
    noDrafts: 'No drafts match the current filters.', findDraft: 'Search title, key, or proposer', domainFilterPlaceholder: 'Filter by domain',
    knowledgeSearchPlaceholder: 'Search snippets, entities, or certified metrics', searchResultsTab: 'Search results', healthGovernanceTab: 'Health governance',
    totalApproved: 'Total approved', modeledCertified: 'Modeled certified', pendingReview: 'Pending review', highNegativeFeedback: 'High negative feedback',
    zeroCitationStale: 'Zero-citation stale', citationCount: 'Citations', feedbackRatio: 'Usefulness rate', flagForReview: 'Flag / downgrade',
    knowledgeObject: 'Knowledge object', notProvided: 'Not provided',
    usefulVote: 'Useful', unhelpfulVote: 'Needs review', feedbackSubmitted: 'Feedback recorded.', feedbackNotePlaceholder: 'Optional review or downgrade note',
    topCitedTitle: 'Top cited knowledge', frequentlyCorrectedTitle: 'Frequently corrected', staleSnippetsTitle: 'Zero-citation stale snippets',
    noKnowledgeResults: 'No matching knowledge snippets found.', noHealthData: 'No citation or feedback records yet.', matchedEntities: 'Matched entities', matchedMetrics: 'Matched metrics',
    metricCode: 'Metric key', metricName: 'Metric name', metricUnit: 'Unit', metricVersion: 'Version', certifiedBy: 'Certified by',
    allowedRoles: 'Allowed roles', metricFormula: 'Formula', metricDescription: 'Definition', sourceView: 'Source view',
    allowedDimensions: 'Allowed dimensions', dryRunTitle: 'Read-only dry run', runQuery: 'Run query', runningQuery: 'Running…', queryResultValue: 'Value',
    queriedAt: 'Queried at', noMetrics: 'No certified metrics available.', noMetricRows: 'No rows returned for the selected dimensions.', findMetric: 'Search metric key or name',
    newMetric: 'New metric', editMetric: 'Edit metric', saveMetric: 'Save metric', metricSaved: 'Metric definition saved.',
    metricDetails: 'Metric details', metricActive: 'Certified active', metricDeprecated: 'Deprecated',
    sourceEntityCounts: 'Entity counts view', sourceConflictSummary: 'Conflict summary view',
    dirtyDiscardTitle: 'Discard unsaved changes?', dirtyDiscardDesc: 'Closing this drawer will discard your unsaved form changes.', dirtyDiscardConfirm: 'Discard & close', dirtyDiscardCancel: 'Keep editing',
    fullContent: 'Full content', reviewedBy: 'Reviewed by', updatedAt: 'Updated at',
    // Phase 2 Governance: Draft Impact, Node Locks, Evidence Grade
    impactReportTitle: 'Pre-approval impact assessment', impactLoading: 'Evaluating impact…', impactLoadFailed: 'Could not load impact report. Please try again later.',
    riskHigh: 'High risk', riskMedium: 'Medium risk', riskLow: 'Low risk',
    lockedTargetsWarning: 'Locked core nodes affected', affectedEntities: 'Affected entities', affectedRelations: 'Affected relations',
    affectedMetrics: 'Affected certified metrics', modeledOverrides: 'Modeled overrides', noAffectedMetrics: 'None',
    lockedApproveBlocked: 'This draft touches locked core nodes. Only administrators can override locks and approve publishing.',
    overrideLockTitle: 'Override node lock and publish draft', overrideLockConfirm: 'Override lock & publish',
    overrideLockImpact: 'This draft touches locked core nodes. Confirming will explicitly override lock protection as an administrator and record an audit entry.',
    nodeLocked: 'Locked', lockNode: 'Lock node', unlockNode: 'Unlock',
    lockReasonLabel: 'Lock reason', lockReasonPlaceholder: 'Brief reason for locking (e.g. core baseline frozen)',
    confirmLock: 'Confirm lock', nodeLockedNotice: 'Node lock enabled.', nodeUnlockedNotice: 'Node unlocked.',
    lockKindEntity: 'Entity', lockKindRule: 'Rule', lockKindMetric: 'Metric',
    evidenceGrade: 'Evidence grade',
    gradeConstitutionProved: 'Constitution Proved', gradeCertifiedRule: 'Certified Rule', gradeEmpiricalEstimate: 'Empirical Estimate',
    gradePendingData: 'Pending / Estimate', gradePendingEstimate: 'Empirical Estimate · Pending Data',
    // Three-view directory (Overview / List / Graph) & batch lock controls
    viewOverview: 'Overview', viewList: 'List', viewGraph: 'Graph', viewSwitcher: 'Entity directory views',
    resetFilters: 'Reset',
    coverageMatrix: 'Product line × type coverage matrix', matrixDrillHint: 'Click any non-zero cell or total to drill down into the list view',
    matrixRowTotal: 'Line total', matrixColTotal: 'Type total', matrixEmpty: 'No entities available for coverage statistics.',
    matrixOwnerHeader: 'Product line',
    batchLock: 'Batch lock', batchUnlock: 'Batch unlock', batchLockPrompt: 'Lock reason (optional)',
    batchLockDefaultReason: 'Core node batch lock protection', selectAllEntities: 'Select all entities on this page',
    graphFocus: 'Focus lineage graph', graphSelectFocus: 'Focus entity', graphUpstream: 'Upstream lineage',
    graphFocusNode: 'Focus entity', graphDownstream: 'Downstream lineage', graphMappings: 'External mappings',
    graphConflicts: 'Conflict overlay', graphToggleConflicts: 'Show conflict layer',
    graphNoFocus: 'No master entities available for graph view.', graphNoMappings: 'No external mappings',
    graphNoConflicts: 'No open conflicts', graphOpenConflicts: 'Open conflict queue',
    graphOwnerTag: 'Owner', graphEdgeSummary: 'Ownership links',
  };
}

export function formatSelection(count: number, chinese: boolean) {
  return chinese ? `已选 ${count} 项` : `${count} selected`;
}

export function formatBatchResult(success: number, failed: number, chinese: boolean) {
  return chinese ? `成功 ${success} 项，失败 ${failed} 项` : `${success} succeeded, ${failed} failed`;
}

export function stateLabels(inChinese: boolean): Record<ConflictState, string> {
  const words = ontologyWords(inChinese);
  return { new: words.new, ack: words.acknowledged, assigned: words.assigned, resolved: words.decided };
}

export function actionLabels(inChinese: boolean): Record<Transition, string> {
  const words = ontologyWords(inChinese);
  return { ack: words.acknowledge, assign: words.assign, resolve: words.resolve, reject: words.reject, undo: words.undo };
}

export function formatConflictKind(kind: string, inChinese: boolean): string {
  const words = ontologyWords(inChinese);
  if (kind === 'fixed') return words.fixed;
  if (kind === 'time_varying') return words.timeVarying;
  return formatRawLabel(kind);
}

const ENTITY_TYPE_LABELS: Record<string, [string, string]> = {
  product_line: ['产品线', 'Product line'],
  cbb_module: ['共用模块', 'Shared module'],
  core_component: ['核心部件', 'Core component'],
  industry_scenario: ['行业场景', 'Industry scenario'],
  organization: ['组织', 'Organization'],
  customer: ['客户', 'Customer'],
  channel: ['渠道', 'Channel'],
  metric_definition: ['指标定义', 'Metric definition'],
  rd_project: ['研发项目', 'R&D project'],
  business_case: ['商业论证', 'Business case'],
  hardware_baseline: ['硬件基线', 'Hardware baseline'],
  test_station: ['测试工位', 'Test station'],
  failure_case: ['故障案例', 'Failure case'],
  product_model: ['产品型号', 'Product model'],
  sku_link: ['物料关联', 'SKU link'],
  entity_crosswalk: ['实体映射', 'Entity crosswalk'],
};

export function formatEntityType(entityType: string, inChinese: boolean): string {
  const entry = ENTITY_TYPE_LABELS[entityType];
  if (entry) return inChinese ? entry[0] : entry[1];
  return formatRawLabel(entityType);
}

const AUDIT_ACTION_LABELS: Record<string, [string, string]> = {
  'resolveConflict.mergeIntoEntity': ['合并到已有实体', 'Merge into existing entity'],
  'resolveConflict.createMasterEntity': ['新建主实体', 'Create master entity'],
  'resolveConflict.linkCrosswalk': ['关联实体映射', 'Link crosswalk'],
  upsertEntity: ['更新主实体', 'Save entity'],
  upsertRelation: ['更新实体关系', 'Save relation'],
  ingestBatch: ['批量采集', 'Batch ingestion'],
  policyGateBlocked: ['策略校验未通过', 'Blocked by policy'],
  issueConfirmation: ['签发操作确认凭证', 'Issue confirmation token'],
  issue_confirmation: ['签发操作确认凭证', 'Issue confirmation token'],
  submitConflict: ['提交冲突', 'Submit conflict'],
  submit_conflict: ['提交冲突', 'Submit conflict'],
  applyConflictAction: ['冲突处置', 'Conflict decision'],
  apply_conflict_action: ['冲突处置', 'Conflict decision'],
  registerModel: ['登记产品型号', 'Register model'],
  register_model: ['登记产品型号', 'Register model'],
  reviseModel: ['修订产品型号', 'Revise model'],
  revise_model: ['修订产品型号', 'Revise model'],
  registerCrosswalk: ['登记实体映射', 'Register crosswalk'],
  register_crosswalk: ['登记实体映射', 'Register crosswalk'],
  registerSkuLink: ['登记物料关联', 'Register SKU link'],
  register_sku_link: ['登记物料关联', 'Register SKU link'],
  proposeDraft: ['提交知识草稿', 'Propose draft'],
  reviewDraft: ['审核知识草稿', 'Review draft'],
  submitFeedback: ['提交知识反馈', 'Submit feedback'],
  upsertMetricView: ['保存认证指标', 'Save metric view'],
  setNodeLock: ['变更节点锁定', 'Set node lock'],
};

function humanizeEnglishIdentifier(value: string): string {
  const spaced = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return 'Audit event';
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

export function formatAuditSummary(transition: unknown, actionName: unknown, inChinese: boolean): string {
  const words = ontologyWords(inChinese);
  const actions = actionLabels(inChinese);
  const rawTransition = typeof transition === 'string' ? transition.trim() : '';
  const rawAction = typeof actionName === 'string' ? actionName.trim() : '';

  if (rawTransition && Object.hasOwn(actions, rawTransition)) {
    return actions[rawTransition as Transition];
  }
  if (rawTransition && Object.hasOwn(AUDIT_ACTION_LABELS, rawTransition)) {
    const mapped = AUDIT_ACTION_LABELS[rawTransition]!;
    return inChinese ? mapped[0] : mapped[1];
  }
  if (rawAction && Object.hasOwn(actions, rawAction)) {
    return actions[rawAction as Transition];
  }
  if (rawAction && Object.hasOwn(AUDIT_ACTION_LABELS, rawAction)) {
    const mapped = AUDIT_ACTION_LABELS[rawAction]!;
    return inChinese ? mapped[0] : mapped[1];
  }

  const candidate = rawTransition || rawAction;
  if (!candidate) return words.auditFallback;
  if (inChinese) return words.auditUnknown;
  return humanizeEnglishIdentifier(candidate);
}

const terms: Record<string, [string, string]> = {
  running: ['同步中', 'Running'], completed: ['已完成', 'Completed'], failed: ['失败', 'Failed'],
  active: ['启用', 'Active'], inactive: ['停用', 'Inactive'], draft: ['草稿', 'Draft'], archived: ['归档', 'Archived'],
  belongs_to: ['隶属', 'Belongs to'], belongs_to_line: ['归属产线', 'Product line'], competes_with: ['对标竞品', 'Competes with'],
  belongs_to_product_line: ['所属产线', 'Product line'], benchmarks: ['对标竞品', 'Benchmarks'],
  benchmarks_against: ['对标竞品', 'Benchmarks against'], uses_cbb: ['使用模块', 'Uses module'],
  depends_on: ['依赖关系', 'Depends on'], contains: ['包含组成', 'Contains'], succeeds: ['接替', 'Succeeds'],
  replaces: ['替代', 'Replaces'], related_to: ['关联', 'Related to'], uses: ['使用', 'Uses'],
  uses_module: ['使用模块', 'Uses module'], applies_to: ['适用场景', 'Applies to'], part_of: ['组成部分', 'Part of'],
};

export function formatTerm(key: string, chinese: boolean) {
  const normalized = key.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return Object.hasOwn(terms, normalized) ? terms[normalized]![chinese ? 0 : 1] : formatRawLabel(key);
}

export function formatRelation(type: string, chinese: boolean) {
  const label = formatTerm(type, chinese);
  return chinese && /[a-z]/i.test(label) ? '其他关系' : label;
}

const sources: Record<string, string> = {
  planning: '规划', rd: '研发', insights: '洞察', insight: '洞察', hub: '协作', platform: '底座',
  erp: '企业资源计划', plm: '产品生命周期管理', sap: 'SAP',
};

export function formatSource(source = '', chinese: boolean) {
  const key = source.toLowerCase();
  return chinese && Object.hasOwn(sources, key) ? sources[key]! : source;
}

const attributes: Record<string, [string, string]> = {
  aliases: ['别名', 'Aliases'], color: ['颜色', 'Color'], power_watts: ['功率（瓦）', 'Power (W)'],
  sap_code: ['SAP 编号', 'SAP code'], planning_node_key: ['规划节点编号', 'Planning node ID'],
  rd_product_tree_key: ['研发产品树编号', 'R&D product tree ID'], model_code: ['型号编码', 'Model code'],
  product_line: ['所属产线', 'Product line'], brand: ['品牌', 'Brand'], model: ['型号', 'Model'],
  category: ['分类', 'Category'], description: ['描述', 'Description'], source_system: ['来源', 'Source'],
  owner_line: ['归属产线', 'Product line'], status: ['状态', 'Status'], name: ['名称', 'Name'],
};

export function attributeLabel(key: string, chinese: boolean) {
  return Object.hasOwn(attributes, key) ? attributes[key]![chinese ? 0 : 1] : undefined;
}

const METRIC_UNIT_LABELS: Record<string, [string, string]> = {
  ratio: ['比率(%)', 'Ratio (%)'],
  currency_per_head: ['人均产值', 'Per-head value'],
  distribution: ['分布', 'Distribution'],
  count: ['计数', 'Count'],
  percent: ['百分比(%)', 'Percent (%)'],
  percentage: ['百分比(%)', 'Percentage (%)'],
  currency: ['金额', 'Currency'],
  days: ['天', 'Days'],
  hours: ['小时', 'Hours'],
};

export function formatMetricUnit(unit: string, inChinese: boolean): string {
  const trimmed = unit.trim();
  if (!trimmed) return '—';
  const normalized = trimmed.toLowerCase();
  const entry = Object.hasOwn(METRIC_UNIT_LABELS, normalized) ? METRIC_UNIT_LABELS[normalized] : undefined;
  return entry ? entry[inChinese ? 0 : 1] : trimmed;
}

const ROLE_LABELS: Record<string, [string, string]> = {
  root: ['系统管理员', 'Admin'],
  admin: ['管理员', 'Admin'],
  ontology_steward: ['本体管理员', 'Steward'],
  ontology_reviewer: ['本体审核员', 'Reviewer'],
  ontology_reader: ['只读成员', 'Reader'],
  ontology_integration: ['系统集成', 'Integration'],
  member: ['常规成员', 'Member'],
};

export function formatRoleLabel(role: string, inChinese: boolean): string {
  const trimmed = role.trim();
  if (!trimmed) return '';
  const entry = Object.hasOwn(ROLE_LABELS, trimmed) ? ROLE_LABELS[trimmed] : undefined;
  return entry ? entry[inChinese ? 0 : 1] : trimmed;
}

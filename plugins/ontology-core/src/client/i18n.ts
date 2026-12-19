import type { ConflictState, Transition } from '../contracts';

export function formatRawLabel(value: string): string {
  return value.replace(/_/g, ' ');
}

export function ontologyWords(inChinese: boolean) {
  return inChinese ? {
    columns: '显示列', fullscreen: '全屏查看', properties: '基础属性', relations: '上下游关系', ledger: '映射台账', history: '审计',
    selectPage: '全选本页可裁决项', selectRow: '勾选', acceptBatch: '批量采纳', rejectBatch: '批量驳回', clearSelection: '取消勾选',
    verdictOnly: '批量裁决只记录决议，不合并或新建实体。',
    directory: '主实体目录', panorama: '实体全景', findEntity: '搜索标准码或名称', entityType: '实体类型', owner: '归属产线',
    code: '标准码', name: '名称', total: '总数', entityCount: '主实体总数', pending: '待裁决冲突', mappings: '映射条数',
    latestSync: '最近同步', noSync: '暂无同步', noEntities: '没有符合筛选条件的实体。', rawFields: '查看原始字段', missingEntity: '关联实体不可用',
    basics: '基础属性与版本', valid: '业务有效期', recorded: '系统记录期', ongoing: '至今', version: '版本',
    upstream: '上游关系', downstream: '下游关系', noRelations: '暂无关系', recent: '最近防篡改审计', noOwner: '未指定产线',
    merge: '确认合并到已有实体', create: '确认新建独立主实体', ignore: '忽略误报', target: '合并目标', incoming: '待映射的来源',
    chooseTarget: '选择已有实体', direct: '直接裁决', mergeSearch: '查找合并目标', undoScope: '撤销只会重新打开冲突，已创建的实体和映射会保留。',
    title: '数智底座', subtitle: '审阅身份匹配及其来源证据。', refresh: '刷新', views: '底座视图', conflicts: '冲突审批队列', crosswalk: '实体映射台账', audit: '防篡改审计',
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
  planning: '规划', rd: '研发', insights: '洞察', insight: '洞察', hub: '协作', platform: '数智底座',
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

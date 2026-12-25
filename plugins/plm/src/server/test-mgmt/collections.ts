import {
  defineCollection,
  type CollectionFieldOptions,
  type CollectionOptions,
  type Database,
} from '@nocobase/database';
import {
  buildTestMgmtDdlStatements,
  ensureTestMgmtTables,
  TEST_MGMT_DDL_STATEMENTS,
  TEST_MGMT_INDEX_NAMES,
} from './ddl';

export {
  buildTestMgmtDdlStatements,
  ensureTestMgmtTables,
  TEST_MGMT_DDL_STATEMENTS,
  TEST_MGMT_INDEX_NAMES,
};

const fStr = (
  name: string,
  title: string,
  extra: Partial<CollectionFieldOptions> = {},
): CollectionFieldOptions => ({
  type: 'string',
  name,
  interface: 'input',
  uiSchema: { type: 'string', title, 'x-component': 'Input' },
  ...extra,
});

const fText = (
  name: string,
  title: string,
  extra: Partial<CollectionFieldOptions> = {},
): CollectionFieldOptions => ({
  type: 'text',
  name,
  interface: 'textarea',
  uiSchema: { type: 'string', title, 'x-component': 'Input.TextArea' },
  ...extra,
});

const fInt = (
  name: string,
  title: string,
  extra: Partial<CollectionFieldOptions> = {},
): CollectionFieldOptions => ({
  type: 'integer',
  name,
  interface: 'integer',
  uiSchema: { type: 'number', title, 'x-component': 'InputNumber' },
  ...extra,
});

const fBigInt = (
  name: string,
  title: string,
  extra: Partial<CollectionFieldOptions> = {},
): CollectionFieldOptions => ({
  type: 'bigInt',
  name,
  interface: 'integer',
  uiSchema: { type: 'number', title, 'x-component': 'InputNumber' },
  ...extra,
});

const fJson = (
  name: string,
  title: string,
  extra: Partial<CollectionFieldOptions> = {},
): CollectionFieldOptions => ({
  type: 'jsonb',
  name,
  interface: 'json',
  uiSchema: { type: 'object', title, 'x-component': 'Input.JSON' },
  ...extra,
});

const fDate = (
  name: string,
  title: string,
  extra: Partial<CollectionFieldOptions> = {},
): CollectionFieldOptions => ({
  type: 'date',
  name,
  interface: 'datetime',
  uiSchema: { type: 'string', title, 'x-component': 'DatePicker' },
  ...extra,
});

export const rdTestSuitesCollection = defineCollection({
  name: 'rd_test_suites',
  title: '测试模块与用例套件目录',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_test_suite_code', fields: ['suite_code'], unique: true },
    { name: 'idx_rd_test_suite_parent', fields: ['parent_id', 'sort_order'] },
    { name: 'idx_rd_test_suite_line_tag', fields: ['product_line', 'standard_tag'] },
  ],
  fields: [
    fStr('suite_code', '套件编码', { allowNull: false, unique: true }),
    fBigInt('parent_id', '父套件 ID', { allowNull: true }),
    fStr('name', '套件名称', { allowNull: false }),
    fStr('product_line', '所属产品线', { allowNull: false, defaultValue: '' }),
    fStr('standard_tag', '测试标准标签', { allowNull: false, defaultValue: '' }),
    fInt('sort_order', '排序序号', { allowNull: false, defaultValue: 0 }),
    fStr('created_by', '创建人标识', { allowNull: false, defaultValue: '' }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdTestCasesCollection = defineCollection({
  name: 'rd_test_cases',
  title: '研发标准测试用例库',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_test_case_code', fields: ['case_code'], unique: true },
    { name: 'idx_rd_test_case_suite_st', fields: ['suite_id', 'status'] },
    { name: 'idx_rd_test_case_type_prio', fields: ['case_type', 'priority'] },
  ],
  fields: [
    fStr('source', '来源', { allowNull: false, defaultValue: 'manual' }),
    fStr('project_id', '关联项目 ID'),
    fDate('deleted_at', '删除时间'),
    fStr('deleted_by_user_id', '删除人标识'),
    fStr('case_code', '用例编号', { allowNull: false, unique: true }),
    fBigInt('suite_id', '所属套件 ID', { allowNull: true }),
    fStr('title', '用例标题', { allowNull: false }),
    fStr('case_type', '用例类型', { allowNull: false, defaultValue: 'functional' }),
    fStr('priority', '优先级', { allowNull: false, defaultValue: 'P1' }),
    fStr('status', '用例状态', { allowNull: false, defaultValue: 'active' }),
    fText('preconditions', '前置条件', { allowNull: false, defaultValue: '' }),
    fJson('steps_json', '测试步骤与预期结果', { allowNull: false, defaultValue: [] }),
    fJson('linked_req_ids', '关联需求编号列表', { allowNull: false, defaultValue: [] }),
    fStr('owner_role', '责任角色', { allowNull: false, defaultValue: '测试工程师' }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fStr('created_by', '创建人标识', { allowNull: false, defaultValue: '' }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdTestPlansCollection = defineCollection({
  name: 'rd_test_plans',
  title: '研发测试计划与阶段验证单',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_test_plan_code', fields: ['plan_code'], unique: true },
    { name: 'idx_rd_test_plan_proj_st', fields: ['project_id', 'status'] },
    { name: 'idx_rd_test_plan_gate', fields: ['project_id', 'review_gate_key'] },
  ],
  fields: [
    fStr('plan_code', '计划编号', { allowNull: false, unique: true }),
    fStr('project_id', '关联项目 ID', { allowNull: false, defaultValue: '' }),
    fStr('stage', '验证阶段', { allowNull: false, defaultValue: 'DVT' }),
    fStr('test_type', '测试类型', { allowNull: false, defaultValue: 'functional' }),
    fStr('name', '测试计划名称', { allowNull: false }),
    fStr('status', '计划状态', { allowNull: false, defaultValue: 'draft' }),
    fStr('owner_role', '责任角色', { allowNull: false, defaultValue: '测试负责人' }),
    fStr('owner_user_id', '负责人账号'),
    fStr('owner_name', '负责人'),
    fStr('hw_version', '硬件版本', { defaultValue: '' }),
    fStr('fw_version', '固件版本', { defaultValue: '' }),
    fStr('sw_version', '软件版本', { defaultValue: '' }),
    fDate('archived_at', '归档时间'),
    fStr('archived_prev_status', '归档前状态'),
    fInt('current_round', '当前轮次', { allowNull: false, defaultValue: 1 }),
    fStr('planned_start', '计划开始日期', { allowNull: true }),
    fStr('planned_end', '计划结束日期', { allowNull: true }),
    fStr('review_gate_key', '关联评审节点键', { allowNull: true }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fStr('created_by', '创建人标识', { allowNull: false, defaultValue: '' }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdTestPlanRoundsCollection = defineCollection({
  name: 'rd_test_plan_rounds',
  title: '测试计划回归轮次',
  createdAt: false,
  updatedAt: false,
  indexes: [
    { name: 'uq_rd_test_round_plan_no', fields: ['plan_id', 'round_no'], unique: true },
  ],
  fields: [
    fBigInt('plan_id', '所属测试计划 ID', { allowNull: false }),
    fInt('round_no', '轮次', { allowNull: false }),
    fStr('name', '轮次名称'),
    fStr('scope', '回归范围'),
    fStr('hw_version', '硬件版本', { defaultValue: '' }),
    fStr('fw_version', '固件版本', { defaultValue: '' }),
    fStr('sw_version', '软件版本', { defaultValue: '' }),
    fText('change_note', '变更说明'),
    fDate('started_at', '开始时间'),
    fStr('created_by', '创建人标识', { defaultValue: '' }),
    // ensureTestMgmtTables installs SQL defaults after db.sync().
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdTestPlanRunsCollection = defineCollection({
  name: 'rd_test_plan_runs',
  title: '测试计划用例执行记录',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_test_run_plan_round_case', fields: ['plan_id', 'round_no', 'case_id'], unique: true },
    { name: 'idx_rd_test_run_plan_round', fields: ['plan_id', 'round_no'] },
    { name: 'idx_rd_test_run_plan_res', fields: ['plan_id', 'result'] },
    { name: 'idx_rd_test_run_case_exec', fields: ['case_id', 'executed_at'] },
    { name: 'idx_rd_test_run_issue_id', fields: ['linked_issue_id'] },
  ],
  fields: [
    fBigInt('plan_id', '所属测试计划 ID', { allowNull: false }),
    fInt('round_no', '轮次', { allowNull: false, defaultValue: 1 }),
    fJson('step_results_json', '步骤执行结果', { allowNull: false, defaultValue: [] }),
    fJson('evidence_attachment_ids', '证据附件', { allowNull: false, defaultValue: [] }),
    fBigInt('case_id', '测试用例 ID', { allowNull: false }),
    fStr('case_code', '用例编号快照', { allowNull: false }),
    fStr('case_title', '用例标题快照', { allowNull: false }),
    fStr('suite_name', '套件名称快照', { allowNull: false, defaultValue: '' }),
    fStr('result', '执行结论', { allowNull: false, defaultValue: 'untested' }),
    fText('actual_note', '实际结果与备注', { allowNull: false, defaultValue: '' }),
    fBigInt('linked_issue_id', '关联缺陷 ID', { allowNull: true }),
    fStr('linked_issue_code', '关联缺陷编号', { allowNull: true }),
    fStr('executed_by', '执行人标识', { allowNull: true }),
    fDate('executed_at', '执行时间', { allowNull: true }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const TEST_MGMT_COLLECTIONS: readonly CollectionOptions[] = [
  rdTestSuitesCollection,
  rdTestCasesCollection,
  rdTestPlansCollection,
  rdTestPlanRoundsCollection,
  rdTestPlanRunsCollection,
];

export const TEST_MGMT_COLLECTION_NAMES = [
  'rd_test_suites',
  'rd_test_cases',
  'rd_test_plans',
  'rd_test_plan_rounds',
  'rd_test_plan_runs',
] as const;

export function registerTestMgmtCollections(db: Database): void {
  for (const def of TEST_MGMT_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

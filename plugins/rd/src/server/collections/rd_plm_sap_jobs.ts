import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'rd_plm_sap_jobs',
  title: 'PLM SAP 同步与预检任务',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['job_no'], unique: true },
    { fields: ['status'] },
    { fields: ['requested_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'job_no',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '同步任务号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'target_type',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '对象类型',
        'x-component': 'Select',
        enum: [
          { value: 'bom', label: 'EBOM', color: 'blue' },
          { value: 'ecn', label: 'ECN', color: 'purple' },
          { value: 'part', label: '物料', color: 'cyan' },
        ],
      },
    },
    {
      type: 'string',
      name: 'target_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '对象标识', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'target_label',
      interface: 'input',
      uiSchema: { type: 'string', title: '对象标题', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'mode',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '执行模式',
        'x-component': 'Select',
        enum: [
          { value: 'dry_run', label: '预检 Dry-Run', color: 'default' },
          { value: 'queue', label: '加入抛转队列', color: 'blue' },
        ],
      },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '任务状态',
        'x-component': 'Select',
        enum: [
          { value: 'dry_run_ok', label: '预检通过', color: 'success' },
          { value: 'dry_run_failed', label: '预检阻断', color: 'error' },
          { value: 'queued', label: '待抛转', color: 'processing' },
          { value: 'synced', label: '已同步 SAP', color: 'success' },
          { value: 'failed', label: '同步失败', color: 'error' },
        ],
      },
    },
    {
      type: 'boolean',
      name: 'passed',
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '校验是否通过', 'x-component': 'Checkbox' },
    },
    {
      type: 'jsonb',
      name: 'checks_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '规则校验明细', 'x-component': 'Input.JSON' },
    },
    {
      type: 'string',
      name: 'requested_by',
      interface: 'input',
      uiSchema: { type: 'string', title: '发起人', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'requested_at',
      interface: 'datetime',
      uiSchema: { type: 'string', title: '发起时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'completed_at',
      interface: 'datetime',
      uiSchema: { type: 'string', title: '完成时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'string',
      name: 'sap_doc_no',
      interface: 'input',
      uiSchema: { type: 'string', title: 'SAP 凭证号', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'message',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '执行回执消息', 'x-component': 'Input.TextArea' },
    },
  ],
});

import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'rd_refresh_requests',
  title: '单项目流程刷新队列',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['request_id'], unique: true },
    { fields: ['work_item_id', 'requested_at'] },
    { fields: ['status', 'requested_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'request_id',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '刷新单号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'work_item_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '飞书项目工作项 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'pending',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '队列状态',
        'x-component': 'Select',
        enum: [
          { value: 'pending', label: '待拉取', color: 'default' },
          { value: 'running', label: '同步中', color: 'processing' },
          { value: 'done', label: '已完成', color: 'success' },
          { value: 'failed', label: '失败', color: 'error' },
        ],
      },
    },
    {
      type: 'string',
      name: 'requested_by',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '发起人', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'requested_at',
      allowNull: false,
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
      type: 'text',
      name: 'error_message',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '失败原因', 'x-component': 'Input.TextArea' },
    },
  ],
});

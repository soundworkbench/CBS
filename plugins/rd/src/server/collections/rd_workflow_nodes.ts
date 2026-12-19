import { softDeleteFields } from '../ipd-ops/soft-delete-schema';
import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'rd_workflow_nodes',
  title: 'IPD 开发流程节点',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['project_work_item_id', 'node_key'], unique: true },
    { fields: ['project_work_item_id'] },
    { fields: ['status'] },
  ],
  fields: [
    ...softDeleteFields(),
    {
      type: 'string',
      name: 'project_work_item_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'node_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '节点键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'stage_key',
      interface: 'input',
      uiSchema: { type: 'string', title: '阶段键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'stage_label',
      interface: 'input',
      uiSchema: { type: 'string', title: '阶段名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'lane_key',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '泳道分组',
        'x-component': 'Select',
        enum: [
          { value: 'gate', label: '评审关口', color: 'purple' },
          { value: 'biz', label: '市场与业务', color: 'blue' },
          { value: 'eng', label: '研发与工程', color: 'geekblue' },
          { value: 'mfg', label: '制造与供应链', color: 'cyan' },
        ],
      },
    },
    {
      type: 'string',
      name: 'node_type',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '节点类型',
        'x-component': 'Select',
        enum: [
          { value: 'gate', label: '评审点', color: 'purple' },
          { value: 'activity', label: '三级活动', color: 'blue' },
        ],
      },
    },
    {
      type: 'string',
      name: 'name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '节点名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'code',
      interface: 'input',
      uiSchema: { type: 'string', title: '节点编码/关口标号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'status',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '执行状态',
        'x-component': 'Select',
        enum: [
          { value: 'finished', label: '已完成', color: 'success' },
          { value: 'doing', label: '进行中', color: 'processing' },
          { value: 'not_started', label: '未开始', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'owner_role',
      interface: 'input',
      uiSchema: { type: 'string', title: '责任角色', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'owner_name',
      interface: 'input',
      uiSchema: { type: 'string', title: '负责人', 'x-component': 'Input' },
    },
    {
      type: 'integer',
      name: 'delay_days',
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '延期天数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'progress_done',
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '已传必需交付件', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'progress_total',
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '必需交付件总数', 'x-component': 'InputNumber' },
    },
    {
      type: 'jsonb',
      name: 'raw_json',
      interface: 'json',
      uiSchema: { type: 'object', title: '节点完整 JSON', 'x-component': 'Input.JSON' },
    },
  ],
});

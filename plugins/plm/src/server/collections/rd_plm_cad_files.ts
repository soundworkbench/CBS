import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'rd_plm_cad_files',
  title: 'PLM CAD 受控图档库',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['sap_code', 'file_name'], unique: true },
    { fields: ['lock_state'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'file_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '图档文件名', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'file_type',
      interface: 'input',
      uiSchema: { type: 'string', title: '文件类型', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'category',
      defaultValue: 'native',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '文档分类',
        'x-component': 'Select',
        enum: [
          { value: 'native', label: '原生 CAD/ECAD', color: 'blue' },
          { value: 'deliverable', label: '受控交付件', color: 'green' },
          { value: 'library', label: '标准库文件', color: 'cyan' },
          { value: 'spec', label: '规格书', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'tool',
      interface: 'input',
      uiSchema: { type: 'string', title: '设计工具', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'version',
      allowNull: false,
      defaultValue: 'A.1',
      interface: 'input',
      uiSchema: { type: 'string', title: '图档版本', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'lock_state',
      allowNull: false,
      defaultValue: 'controlled',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '锁定状态',
        'x-component': 'Select',
        enum: [
          { value: 'controlled', label: '已受控', color: 'success' },
          { value: 'checked_out', label: '已检出锁定', color: 'warning' },
        ],
      },
    },
    {
      type: 'string',
      name: 'locked_by',
      interface: 'input',
      uiSchema: { type: 'string', title: '检出人', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'locked_by_user_id',
      interface: 'input',
      uiSchema: { type: 'string', title: '检出用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'locked_at',
      interface: 'datetime',
      uiSchema: { type: 'string', title: '检出时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'text',
      name: 'note',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '检入/检出备注', 'x-component': 'Input.TextArea' },
    },
  ],
});

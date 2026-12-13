import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'rd_plm_bom_headers',
  title: 'PLM SAP BOM 抬头清单',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['bom_key'], unique: true },
    { fields: ['material'] },
    { fields: ['plant'] },
    { fields: ['product_type'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'bom_key',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'BOM 唯一键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'material',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '父件 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'material_name',
      interface: 'input',
      uiSchema: { type: 'string', title: '父件物料名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'product_type',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: 'SAP 物料类型',
        'x-component': 'Select',
        enum: [
          { value: 'FERT', label: '成品 FERT', color: 'blue' },
          { value: 'HALB', label: '半成品 HALB', color: 'geekblue' },
          { value: 'ROH', label: '原材料 ROH', color: 'green' },
          { value: 'HAWA', label: '贸易件 HAWA', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'plant',
      interface: 'input',
      uiSchema: { type: 'string', title: '工厂代码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'bom_usage',
      interface: 'input',
      uiSchema: { type: 'string', title: 'BOM 用途', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'bom_no',
      interface: 'input',
      uiSchema: { type: 'string', title: 'BOM 编号/可选号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'bom_version_status',
      interface: 'input',
      uiSchema: { type: 'string', title: 'BOM 版本状态', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'base_unit',
      defaultValue: 'EA',
      interface: 'input',
      uiSchema: { type: 'string', title: '基本单位', 'x-component': 'Input' },
    },
    {
      type: 'double',
      name: 'base_qty',
      defaultValue: 1,
      interface: 'number',
      uiSchema: { type: 'number', title: '基准数量', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'item_count',
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '子件行数', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'data_source',
      defaultValue: 'sap_live',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '数据来源',
        'x-component': 'Select',
        enum: [
          { value: 'seed', label: 'PLM 样机/本地', color: 'default' },
          { value: 'sap_live', label: 'SAP 实时同步', color: 'blue' },
        ],
      },
    },
    {
      type: 'date',
      name: 'synced_at',
      interface: 'datetime',
      uiSchema: { type: 'string', title: '最近同步时间', 'x-component': 'DatePicker' },
    },
  ],
});

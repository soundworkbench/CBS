import type { StandardWorkbenchRole } from './types';

export interface StandardRoleDefinition {
  code: StandardWorkbenchRole;
  label: string;
  shortLabel: string;
  summary: string;
  aliases: readonly string[];
  defaultForTrial: boolean;
  responsibilities: readonly string[];
}

export const STANDARD_ROLE_DEFINITIONS: readonly StandardRoleDefinition[] = [
  {
    code: 'rd_builder',
    label: '系统管理员',
    shortLabel: '系统管理',
    summary: '全站配置、成员角色分配、动态试用白名单、权限审计与系统治理',
    aliases: [],
    defaultForTrial: false,
    responsibilities: [
      '成员角色分配与权限治理（不含宿主特权角色 root/admin）',
      '飞书动态试用白名单开通与一键停用',
      '权限与敏感操作不可变审计台账核查',
      '全站能力开关与系统蓝图治理',
    ],
  },
  {
    code: 'rd_pmo',
    label: 'PMO 治理',
    shortLabel: 'PMO',
    summary: 'IPD 阶段预审、PDCP 计划基线冻结、FTE 产能池配置、TRL 卡点治理',
    aliases: ['pmo'],
    defaultForTrial: false,
    responsibilities: [
      'IPD 阶段评审与 AI 预审放行核验',
      'PDCP 计划基线冻结与延期偏差审计',
      '部门 FTE 产能预算池配置与负荷治理',
      '核心技术 TRL 1-9 成熟度卡点维护',
    ],
  },
  {
    code: 'plm_admin',
    label: 'PLM 管理员',
    shortLabel: 'PLM 管理',
    summary: 'ECN 跨整机批量替料、防护禁替锁、参数模板管理与 BOM 工程目标参考价维护',
    aliases: [],
    defaultForTrial: false,
    responsibilities: [
      'ECN 影响穿透与跨整机批量替料执行',
      '本安防护禁替锁与替代合规配置',
      '物料参数化分类模板与属性规范治理',
      'BOM 工程目标参考价与 CBB 复用快照治理',
    ],
  },
  {
    code: 'doc_control',
    label: '文控管理员',
    shortLabel: '文控管理',
    summary: '受控文档模板与自动编号、电子仓发布/作废、外发包签发',
    aliases: [],
    defaultForTrial: false,
    responsibilities: [
      '受控文档编号规则与标准模板维护',
      '受控电子仓图档发布、升版与作废',
      '水印受控外发包签发与先签后下核验',
    ],
  },
  {
    code: 'rd_member',
    label: '研发成员',
    shortLabel: '研发成员',
    summary: '日常项目/任务/缺陷/工时、工程属性编辑、提交新料/ECR/DFMEA/试验报告、受控图档目录查看与受控预览（禁下原件）',
    aliases: [],
    defaultForTrial: true,
    responsibilities: [
      '项目任务、缺陷与工时日常协同录入',
      '物料工程属性维护、新料申请与草稿 EBOM 编辑',
      '提交 ECR、DFMEA 风险分析与实验室试验报告',
      '受控图档目录查看与受控预览（禁止下载原件，受制于采购底价脱敏与防护锁）',
    ],
  },
  {
    code: 'rd_viewer',
    label: '只读观察者',
    shortLabel: '只读观察',
    summary: '跨部门/管理层旁听使用，非涉密页面只读浏览、零写入（工程 BOM 与受控图档原件拦截）',
    aliases: [],
    defaultForTrial: false,
    responsibilities: [
      '经营总览、产品目录、规划视图与项目进度只读浏览',
      '工程 BOM 与受控图档原件无权查看（现网 P0 强拦截）',
      '全站零写入、零审批、零导出涉密底价',
    ],
  },
] as const;

export type MatrixPermissionLevel = 'manage' | 'write' | 'read' | 'masked' | 'denied';

export type MatrixDomainGroupKey = 'biz' | 'plan' | 'dev' | 'eng' | 'admin' | 'security';

export const MATRIX_DOMAIN_GROUPS: ReadonlyArray<{ key: MatrixDomainGroupKey; label: string }> = [
  { key: 'biz', label: '经营增长' },
  { key: 'plan', label: '产品规划' },
  { key: 'dev', label: '研发项目' },
  { key: 'eng', label: '工程数据' },
  { key: 'admin', label: '工作台管理' },
  { key: 'security', label: '数据安全红线' },
] as const;

export interface RoleMatrixCell {
  level: MatrixPermissionLevel;
  label: string;
}

export interface RolePermissionMatrixRow {
  domainGroup: MatrixDomainGroupKey;
  domainGroupLabel: string;
  moduleKey: string;
  moduleName: string;
  scopeDesc: string;
  permissions: Readonly<Record<StandardWorkbenchRole, RoleMatrixCell>>;
}

const CELL_READ_ONLY: RoleMatrixCell = { level: 'read', label: '只读查看' };
const CELL_READ_BLUEPRINT: RoleMatrixCell = { level: 'read', label: '蓝图只读' };

export const ROLE_PERMISSION_MATRIX: readonly RolePermissionMatrixRow[] = [
  // 1. 经营增长
  {
    domainGroup: 'biz',
    domainGroupLabel: '经营增长',
    moduleKey: 'biz_growth',
    moduleName: '经营总览 / 产品目录 / 上市增长',
    scopeDesc: '经营看板（工程视角财务脱敏）、产品主档目录、上市增长复盘',
    permissions: {
      rd_builder: { level: 'manage', label: '管理配置' },
      rd_pmo: { level: 'write', label: '目录/规划协同' },
      plm_admin: { level: 'write', label: '产品主档维护' },
      doc_control: { level: 'read', label: '只读查看' },
      rd_member: { level: 'write', label: '产品主档协同' },
      rd_viewer: CELL_READ_ONLY,
    },
  },
  // 2. 产品规划
  {
    domainGroup: 'plan',
    domainGroupLabel: '产品规划',
    moduleKey: 'planning',
    moduleName: '机会洞察 / 投资组合 / 产品路标 / 商业论证',
    scopeDesc: '机会洞察、投资组合、产品路标、商业论证与 PDCP 基线/产能',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: { level: 'manage', label: '基线冻结/产能' },
      plm_admin: CELL_READ_ONLY,
      doc_control: CELL_READ_ONLY,
      rd_member: CELL_READ_ONLY,
      rd_viewer: CELL_READ_ONLY,
    },
  },
  // 3. 研发项目
  {
    domainGroup: 'dev',
    domainGroupLabel: '研发项目',
    moduleKey: 'ipd',
    moduleName: '项目清单 / 研发任务 / 项目风险 / 问题缺陷 / 测试验证 / 阶段评审 / 人员排期 / 研发工时',
    scopeDesc: 'IPD 阶段评审、TRL 卡点、研发任务 WBS、项目风险、问题缺陷、测试验证、人员排期与研发工时',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: { level: 'manage', label: '预审/TRL 卡点' },
      plm_admin: { level: 'write', label: 'TRL/技术协同' },
      doc_control: { level: 'write', label: '交付物核验' },
      rd_member: { level: 'write', label: '日常提报/编辑' },
      rd_viewer: { level: 'read', label: '只读旁听' },
    },
  },
  // 4. 工程数据
  {
    domainGroup: 'eng',
    domainGroupLabel: '工程数据',
    moduleKey: 'plm_parts_ecn',
    moduleName: '物料器件 / 工程变更 / 样机试制 / 合规认证 / 平台复用',
    scopeDesc: '新料申请、工程属性、ECN 跨整机批量替料、样机试制与平台复用',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: CELL_READ_ONLY,
      plm_admin: { level: 'manage', label: '批量替料/模板' },
      doc_control: CELL_READ_ONLY,
      rd_member: { level: 'write', label: '属性/新料/ECR' },
      rd_viewer: { level: 'read', label: '只读旁听' },
    },
  },
  {
    domainGroup: 'eng',
    domainGroupLabel: '工程数据',
    moduleKey: 'plm_bom',
    moduleName: '工程BOM',
    scopeDesc: '多级工程 BOM 树、基线对比、草稿 EBOM 与替代料校验（P0 角色准入）',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: CELL_READ_ONLY,
      plm_admin: { level: 'manage', label: 'BOM/替代料治理' },
      doc_control: CELL_READ_ONLY,
      rd_member: { level: 'write', label: '草稿 EBOM 编辑' },
      rd_viewer: { level: 'denied', label: '无权查看/拦截' },
    },
  },
  {
    domainGroup: 'eng',
    domainGroupLabel: '工程数据',
    moduleKey: 'vault_doc',
    moduleName: '受控图档',
    scopeDesc: '受控电子仓图档目录、在线受控预览、发布/作废、水印外发与原件下载',
    permissions: {
      rd_builder: { level: 'manage', label: '全权治理' },
      rd_pmo: { level: 'masked', label: '目录查看/受控预览' },
      plm_admin: { level: 'manage', label: '图档/原件管理' },
      doc_control: { level: 'manage', label: '发布/作废/外发' },
      rd_member: { level: 'masked', label: '目录查看/受控预览（禁下原件）' },
      rd_viewer: { level: 'denied', label: '无权查看/拦截' },
    },
  },
  // 5. 工作台管理
  {
    domainGroup: 'admin',
    domainGroupLabel: '工作台管理',
    moduleKey: 'governance',
    moduleName: '成员角色 / 试用白名单 / 权限矩阵 / 审计日志 / MCP 接入 / 系统蓝图',
    scopeDesc: '6 角色分配、动态试用白名单、不可变审计台账、MCP 接入与系统蓝图',
    permissions: {
      rd_builder: { level: 'manage', label: '治理台全权' },
      rd_pmo: CELL_READ_BLUEPRINT,
      plm_admin: CELL_READ_BLUEPRINT,
      doc_control: CELL_READ_BLUEPRINT,
      rd_member: CELL_READ_BLUEPRINT,
      rd_viewer: CELL_READ_BLUEPRINT,
    },
  },
  // 6. 数据安全红线
  {
    domainGroup: 'security',
    domainGroupLabel: '数据安全红线',
    moduleKey: 'cost_financial_isolation',
    moduleName: '采购底价与经营财务实绩隔离',
    scopeDesc: '采购精确底价、客户实绩毛利与财务敏感字段按数据库角色强隔离脱敏',
    permissions: {
      rd_builder: { level: 'masked', label: '工程目标价/底价脱敏' },
      rd_pmo: { level: 'masked', label: '底价脱敏只读' },
      plm_admin: { level: 'masked', label: '目标价/底价脱敏' },
      doc_control: { level: 'masked', label: '底价脱敏只读' },
      rd_member: { level: 'masked', label: '底价脱敏隔离' },
      rd_viewer: { level: 'denied', label: '严格隔离拦截' },
    },
  },
  {
    domainGroup: 'security',
    domainGroupLabel: '数据安全红线',
    moduleKey: 'vault_ex_guard',
    moduleName: '防爆/安规禁替锁与受控图档原件红线',
    scopeDesc: '本安防爆禁替锁、受控图档原件下载白名单校验与全链路不可变审计留痕',
    permissions: {
      rd_builder: { level: 'manage', label: '护栏管理' },
      rd_pmo: { level: 'denied', label: '禁下原件' },
      plm_admin: { level: 'manage', label: '防护锁/原件授权' },
      doc_control: { level: 'manage', label: '外发签发/原件授权' },
      rd_member: { level: 'denied', label: '受锁/禁下原件' },
      rd_viewer: { level: 'denied', label: '无权查看/拦截' },
    },
  },
] as const;

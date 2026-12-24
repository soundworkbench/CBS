import type { ProjectPlanFields } from './ipd/planCompletionRate';
import type { PlmHubSummaryCounters } from './plm-types.js';

export type AccessMode = 'pilot' | 'all_company';

export interface AuthUser {
  unionId: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  picture: string | null;
  accessMode: AccessMode;
  devBypass?: boolean;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user?: AuthUser;
  accessMode?: AccessMode;
  error?: {
    code: string;
    message: string;
  };
}

// ==================== Meegle RD Snapshot Types ====================

export interface DeliverableFile {
  name: string;
  url?: string;
}

export interface DeliverableItem {
  n: string;
  r: number; // 1 = required, 0 = optional
  f: DeliverableFile[];
  artifactRefId?: string;
  lastVerifiedStatus?: import('./ipd/types').IpdNodeDeliverable['lastVerifiedStatus'];
}

export type WorkflowNodeStatus = 'finished' | 'doing' | 'not_started' | 'skipped';
export type WorkflowBand = 'gate' | 'biz' | 'eng' | 'mfg';

export interface WorkflowNode {
  note?: string;
  k: string;
  n: string;
  pk: string;
  st: string;
  bd: WorkflowBand;
  s: WorkflowNodeStatus;
  reviewStatus?: 'blocked' | 'pre_review';
  approvalStatus?: 'pending' | 'rejected';
  g: number; // 1 = review gate, 0 = activity
  t: string; // e.g. "DCP0", "TR1·DCP1"
  rl: string; // role name
  ow: string[]; // owner display names (internal RD view only)
  es: string | null;
  ef: string | null;
  as: string | null;
  af: string | null;
  du: number | null;
  dl: number; // delay days
  sp: number; // 1 = suspect instant-finish missing required deliverables
  rc: number; // required deliverable count
  rf: number; // uploaded required deliverable count
  dv: DeliverableItem[];
  pr: string[];
  nx: string[];
  parentKey?: string | null;
  isSummary?: boolean;
  planLevel?: string;
  wbsLevel?: number;
  wbsLinked?: boolean;
  reviewType?: string | null;
}

export interface WorkflowData {
  stages: string[];
  hidden_dummy: number;
  nodes: WorkflowNode[];
}

export interface WorkflowSummary {
  total: number;
  done: number;
  doing: number;
  delay: number;
  suspect: number;
  req_t: number;
  req_f: number;
}

export interface RoadmapItem {
  owner?: string;
  start?: string;
  lockVersion?: number;
  localEditedFields?: string[];
  id: string;
  n: string;
  sn: string;
  ln: string;
  lv: string;
  st: string;
  rt: number;
  doing: string[];
  rel: string | null;
  pvt: string | null;
  dvt: string | null;
  dlv: string | null;
  od: number;
  left: number | null;
  hasWf: number;
}

export interface RdProject extends Partial<ProjectPlanFields> {
  weekly?: Partial<import('./weekly').Weekly>;
  activeTasks?: string[];
  stageSummaries?: import('./projectStages').ProjectStageSummary[];
  templateKey?: string;
  id: string;
  n: string;
  tpl: string;
  st: string;
  fin: number;
  ln: string;
  lv: string;
  rt: number;
  up: string;
  tst: number;
  hasWf: number;
  ws: WorkflowSummary | null;
  rel: string | null;
  releaseSource?: 'manual' | 'review';
  od: number;
  source?: 'native' | 'meegle';
  grade?: 'S' | 'A' | 'B';
  status?: 'open' | 'done' | 'archived';
  category?: '进行中' | '维护中' | '已结项' | '已暂停';
  pvt?: string | null;
  projectMembers?: string[];
  lpdtRoleCode?: string | null;
  planningProductCode?: string | null;
  lockVersion?: number;
  localEditedFields?: string[];
}

export type SnapshotSourceStatus = 'live' | 'file-fallback' | 'dev-fallback';

export interface RdSnapshotPayload {
  today: string;
  fetchedAt: string;
  roadmap: RoadmapItem[];
  projects: RdProject[];
  workflows: Record<string, WorkflowData>;
}

export interface RdSnapshotResponse extends RdSnapshotPayload {
  sourceStatus: SnapshotSourceStatus;
}

// ==================== Single-Project Refresh Queue ====================

export type RefreshRequestStatus = 'pending' | 'running' | 'done' | 'failed';

export interface RefreshRequestRecord {
  id: string;
  workItemId: string;
  status: RefreshRequestStatus;
  requestedBy: string;
  requestedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
  debounced?: boolean;
}

// ==================== Planning Center Types ====================

export interface PlanningIndustryNode {
  id: string;
  name: string;
  sids?: string[];
}

export interface PlanningIndustryGroup {
  id: string;
  name: string;
  nodes: PlanningIndustryNode[];
}

export interface PlanningApplicationNode {
  id: string;
  name: string;
}

export interface PlanningApplicationGroup {
  id: string;
  name: string;
  nodes: PlanningApplicationNode[];
}

export interface PlanningFamily {
  code: string;
  name: string;
  st: string;
  note: string;
}

export interface PlanningLine {
  code: string;
  name: string;
  short: string;
  desc: string;
  families: PlanningFamily[];
}

export interface PlanningPlatform {
  id: string;
  name: string;
  st: string;
  owner?: string;
  scope?: string;
  note?: string;
  assets?: string[];
}

export interface PlanningTechPlatform {
  id: string;
  name: string;
  scope?: string;
}

export interface PlanningTechItem {
  id: string;
  name: string;
  sourceIds?: string[];
  status: string;
  hist: string[];
  period?: string;
  note?: string;
  subs?: string[];
}

export interface PlanningTechDomain {
  id: string;
  name: string;
  techs: PlanningTechItem[];
}

export interface PlanningSeries {
  id: string;
  name: string;
  fc: string;
  ln: string;
  res: boolean;
}

export interface PlanningProduct {
  id: string;
  c: string;
  n: string;
  fc: string;
  sr: string;
  st: string;
  ns?: string;
  s?: string;
  u?: string;
  tags?: string[];
  maturity?: string;
}

export interface PlanningLinks {
  famInd: Record<string, string[]>;
  famApp: Record<string, string[]>;
  famPlat: Record<string, string[]>;
  platTp: Record<string, string[]>;
  tpTech: Record<string, string[]>;
}

export type PlanningSourceStatus = 'live' | 'cached' | 'dev-fallback' | 'degraded';

export interface PlanningBundleData {
  meta: {
    version: string;
    updatedAt: string;
    source: string;
  };
  industries: PlanningIndustryGroup[];
  applications: PlanningApplicationGroup[];
  lines: PlanningLine[];
  platforms: PlanningPlatform[];
  techPlatforms: PlanningTechPlatform[];
  techDomains: PlanningTechDomain[];
  cbbs: Array<{
    id: string;
    name: string;
    status?: string;
    linkedPlatforms?: string[];
    note?: string;
  }>;
  series: PlanningSeries[];
  products: PlanningProduct[];
  links: PlanningLinks;
}

export interface PlanningBundleResponse extends PlanningBundleData {
  sourceStatus: PlanningSourceStatus;
  cachedAt: string;
  revisions: Record<string, number>;
}

// ==================== Hub Zero-PII Summary ====================

export interface StageDistributionItem {
  stage: string;
  count: number;
}

export interface HubRdSummary {
  asOf: string;
  totalProjects: number;
  formalPdpInProgress: number;
  stageDistribution: StageDistributionItem[];
  overdueMilestoneCount: number;
  missingDeliverableProjects: number;
  linkUrl: string;
  plm?: PlmHubSummaryCounters;
}

// ==================== CBB Shelf (SAP BOM Reuse Penetration + Planning CBB) ====================

export type CbbCategoryKey = 'struct_HALB' | 'pcba_semi_HAWA_ROH' | 'planning_cbb';
export type CbbDataSourceLabel = 'SAP×规划双源' | 'SAP BOM 示例穿透' | '规划中心 CBB';
export type CbbPreferredStatus = '核心平台件' | '高频复用件' | '跨品复用件' | '规划资产';

export interface CbbParentRef {
  sapCode: string;
  name: string;
  plant?: string;
}

export interface CbbShelfItem {
  id: string;
  sapCode: string;
  name: string;
  productType: string;
  productGroup?: string;
  category: CbbCategoryKey;
  categoryLabel: string;
  dataSource: CbbDataSourceLabel;
  inPlanningCatalog?: boolean;
  planningCbbId?: string;
  planningStatus?: string;
  linkedPlatforms?: string[];
  distinctFinishedCount: number;
  distinctBomCount: number;
  preferredStatus: CbbPreferredStatus;
  sampleParents: CbbParentRef[];
  note?: string;
}

export interface CbbShelfSummary {
  totalModules: number;
  crossProductReusedCount: number;
  structHalbCount: number;
  pcbaSemiCount: number;
  planningCbbCount: number;
  topPlatforms: Array<{ sapCode: string; name: string; distinctFinishedCount: number }>;
}

export interface CbbShelfResponse {
  items: CbbShelfItem[];
  summary: CbbShelfSummary;
  cachedAt: string;
  fromCache: boolean;
}

// ==================== Workbench Insights & Remediation Center ====================

export type InsightCategory =
  | 'product_tree_gap'
  | 'sap_bom_gap'
  | 'marketing_sap_code'
  | 'cross_line_mismatch'
  | 'cbb_opportunity'
  | 'ipd_schedule'
  | 'cert_expiry';

export type InsightSeverity = 'P0' | 'P1' | 'P2' | 'info';

export type InsightSourceSystem =
  | 'SAP×营销×规划'
  | '营销报价×SAP'
  | 'IPD项目'
  | 'PLM合规';

export type InsightStatus = 'open' | 'in_progress' | 'verifying' | 'closed' | 'ignored';

export interface InsightIssue {
  id?: number;
  issueCode: string;
  title: string;
  category: InsightCategory;
  severity: InsightSeverity;
  sourceSystem: InsightSourceSystem;
  productLine: string;
  modelCode: string;
  sapCode: string;
  description: string;
  suggestedAction: string;
  assigneeName: string;
  status: InsightStatus;
  resolutionNote: string;
  dueDate: string;
  updatedBy: string;
  updatedByUserId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InsightLiveAlert {
  id: string;
  kind: 'ipd_schedule' | 'cert_expiry';
  severity: InsightSeverity;
  title: string;
  detail: string;
  refCode: string;
  productLine?: string;
}

export interface InsightsSummaryCounters {
  total: number;
  openTotal: number;
  openP0: number;
  openP1: number;
  openP0P1: number;
  inProgress: number;
  verifying: number;
  closed: number;
  ignored: number;
  byCategory: Record<string, number>;
}

export interface InsightsListResponse {
  items: InsightIssue[];
  summary: InsightsSummaryCounters;
  liveAlerts: InsightLiveAlert[];
  generatedAt: string;
}

export interface InsightCreateInput {
  issueCode?: string;
  title: string;
  category: InsightCategory;
  severity: InsightSeverity;
  sourceSystem?: InsightSourceSystem;
  productLine?: string;
  modelCode?: string;
  sapCode?: string;
  description?: string;
  suggestedAction?: string;
  assigneeName?: string;
  dueDate?: string;
}

export interface InsightUpdateInput {
  issueCode: string;
  assigneeName?: string;
  status?: InsightStatus;
  resolutionNote?: string;
  dueDate?: string;
  severity?: InsightSeverity;
  suggestedAction?: string;
}

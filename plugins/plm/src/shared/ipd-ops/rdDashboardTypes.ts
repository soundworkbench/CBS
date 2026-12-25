import type { RdDashboardPolicy } from '../adminConfig';

export type RdDashboardModule =
  | 'overview'
  | 'issues'
  | 'tasks'
  | 'risks'
  | 'reviews'
  | 'testing'
  | 'capacity'
  | 'timesheets';

export interface RdDashboardProductLine {
  code: string;
  label: string;
  projectCount: number;
}

export interface RdDashboardDistributionItem {
  group: string;
  count: number;
}

export interface RdDashboardProjectBrief {
  projectId: string;
  projectName: string;
  productLine: string;
  category: string;
  stage: string;
  projectGradeLabel: string;
  projectManager: string | null;
}

export interface RdDashboardPlanProject extends RdDashboardProjectBrief {
  rate: number;
  baseRate?: number | null;
  changeCount?: number;
  changeFactor?: number;
  warningLevel: 'none' | 'level1' | 'level2' | 'level3';
  currentReview: string | null;
  overdueDays: number;
  mainDelayedReview: {
    nodeKey: string;
    label: string;
    overdueDays: number;
  } | null;
}

export interface RdDashboardIssueClosure {
  total: number;
  closed: number;
  open: number;
  closureRate: number;
}

export interface RdDashboardIssueStayItem {
  projectId: string;
  issueCode: string;
  severity: string;
  status: string;
  stayDays: number;
  exceededEscalationThreshold: boolean;
}

export interface RdDashboardOverviewData {
  keyProjects: {
    total: number;
    inProgress: number;
    maintenance: number;
    paused: number;
    closed: number;
    stages: Array<{
      key: string;
      label: string;
      count: number;
      projects: RdDashboardProjectBrief[];
    }>;
  };
  planCompletion: {
    overallAvgRate: number | null;
    companyGradeAvgRate: number | null;
    departmentGradeAvgRate: number | null;
    lowestProjects: RdDashboardPlanProject[];
  };
  warnings: {
    level1: number;
    level2: number;
    level3: number;
    projects: RdDashboardPlanProject[];
  };
  issues: RdDashboardIssueClosure & {
    inProgress: number;
    criticalMajor: RdDashboardIssueClosure;
    critical: RdDashboardIssueClosure;
    major: RdDashboardIssueClosure;
    topStays: RdDashboardIssueStayItem[];
  };
}

export interface RdDashboardIssuesData {
  summary: RdDashboardIssueClosure & {
    inProgress: number;
    criticalMajor: RdDashboardIssueClosure;
    critical: RdDashboardIssueClosure;
    major: RdDashboardIssueClosure;
  };
  stayRanking: RdDashboardIssueStayItem[];
  openByProject: RdDashboardDistributionItem[];
  openByOwner: RdDashboardDistributionItem[];
}

export interface RdDashboardReviewSignoff {
  projectId: string;
  nodeKey: string;
  plannedEnd: string | null;
  roundNo: number;
  reviewers: Array<{
    reviewer: string | null;
    stayHours: number;
    overdue: boolean;
  }>;
  overdue: boolean;
}

export interface RdDashboardReviewsData {
  summary: {
    pending: number;
    signing: number;
    passed: number;
    firstPassRate: number;
  };
  signoffs: RdDashboardReviewSignoff[];
  overdueReviews: RdDashboardReviewSignoff[];
  upcomingGates: Array<{
    projectId: string;
    nodeKey: string;
    plannedEnd: string | null;
  }>;
}

export interface RdDashboardRisksData {
  summary: {
    total: number;
    exposed: number;
    mitigated: number;
    openHigh: number;
  };
  highRisks: Array<{
    projectId: string;
    riskCode: string;
    exposureDays: number;
    staleDays: number;
    overdue: boolean;
  }>;
  byLevelAndStage: Array<{
    level: string;
    stages: RdDashboardDistributionItem[];
  }>;
}

export interface RdDashboardTaskDueItem {
  projectId: string;
  taskCode: string;
  priority: string;
  phase: string;
  plannedEnd: string;
  remainingDays: number;
  responsible: string | null;
}

export interface RdDashboardTasksData {
  summary: {
    total: number;
    inProgress: number;
    completed: number;
    blocked: number;
    overdueCount: number;
    dueSoonCount: number;
  };
  overdue: RdDashboardTaskDueItem[];
  dueSoon: RdDashboardTaskDueItem[];
  topByResponsible: RdDashboardDistributionItem[];
  topByStage: RdDashboardDistributionItem[];
}

export interface RdDashboardTestingPlanItem {
  projectId: string;
  planCode: string;
  stage: string;
  reviewDate: string | null;
  passedCases: number;
  cases: number;
  passRate: number;
  openCriticalMajor: number;
  meetsExit: boolean;
  nearReview: boolean;
  status: string;
}

export interface RdDashboardTestingData {
  summary: {
    total: number;
    running: number;
    passed: number;
    detectedDefects: number;
    defectClosureRate: number;
  };
  notReady: RdDashboardTestingPlanItem[];
  stages: Array<{
    stage: string;
    passRate: number;
  }>;
}

export interface RdDashboardCapacityLoadItem {
  member: string;
  group?: string;
  loadPct: number;
  projects: string[];
  overloaded: boolean;
  idle: boolean;
}

export interface RdDashboardCapacityMatrixRow {
  group: string;
  loads: Array<{
    week: string;
    loadPct: number;
  }>;
}

export interface RdDashboardCapacityData {
  summary: {
    participants: number;
    averageLoadPct: number;
    overloaded: number;
    idle: number;
  };
  overloaded: RdDashboardCapacityLoadItem[];
  conflicts: RdDashboardCapacityLoadItem[];
  matrix: RdDashboardCapacityMatrixRow[];
}

export interface RdDashboardTimesheetShareItem {
  group: string;
  hours: number;
  sharePct: number;
}

export interface RdDashboardTimesheetReminderItem {
  member: string;
  department?: string;
  missingDays?: number;
}

export interface RdDashboardTimesheetsData {
  scope: 'self' | 'projects';
  weekStart: string;
  summary: {
    expected: number;
    submitted: number;
    coverageRate: number;
    totalHours: number;
    missingCount: number;
    dueDate: string;
  };
  byProject: RdDashboardTimesheetShareItem[];
  byProductLine: RdDashboardTimesheetShareItem[];
  reminders: RdDashboardTimesheetReminderItem[];
}

export interface RdDashboardResponse {
  asOf: string;
  thresholds: RdDashboardPolicy;
  productLines: RdDashboardProductLine[];
  projectCount: number;
  overview?: RdDashboardOverviewData;
  issues?: RdDashboardIssuesData;
  reviews?: RdDashboardReviewsData;
  risks?: RdDashboardRisksData;
  tasks?: RdDashboardTasksData;
  testing?: RdDashboardTestingData;
  capacity?: RdDashboardCapacityData;
  timesheets?: RdDashboardTimesheetsData;
}

import { vi } from 'vitest';
import type { RdProject, RdSnapshotResponse, WorkflowNode } from '../../src/shared/types';

export const nativeProject: RdProject = {
  id: 'PRJ-ALPHA-1',
  n: '示例声学模组项目 A',
  tpl: '产品开发流程',
  st: '开发',
  fin: 0,
  ln: '声学平台线',
  lv: '公司级',
  rt: 55,
  up: '2031-04-10',
  tst: 0,
  hasWf: 1,
  ws: { total: 4, done: 2, doing: 1, delay: 0, suspect: 0, req_t: 2, req_f: 1 },
  rel: '2031-06-30',
  od: 0,
  source: 'native',
  grade: 'A',
};

export const meegleProject: RdProject = {
  ...nativeProject,
  id: 'PRJ-LEGACY-2',
  n: '示例存量同步项目 B',
  source: 'meegle',
};

export const devNodes: WorkflowNode[] = [
  {
    k: 'n_dev_done',
    n: '原理图与架构冻结',
    pk: 'step_design',
    st: '开发',
    bd: 'eng',
    s: 'finished',
    g: 0,
    t: '',
    rl: '硬件工程师',
    ow: ['研发负责人 A'],
    es: '2031-03-01',
    ef: '2031-03-20',
    as: '2031-03-01',
    af: '2031-03-19',
    du: 19,
    dl: 0,
    rc: 1,
    rf: 1,
    sp: 0,
    dv: [{ n: '原理图基线包', r: 1, f: [{ name: 'SCH-REV1.pdf' }] }],
    pr: [],
    nx: ['n_dev_doing'],
  },
  {
    k: 'n_dev_doing',
    n: '样机联调与固件集成',
    pk: 'step_proto',
    st: '开发',
    bd: 'eng',
    s: 'doing',
    g: 0,
    t: '',
    rl: '系统工程师',
    ow: ['研发负责人 B'],
    es: '2031-03-21',
    ef: '2031-04-25',
    as: '2031-03-22',
    af: null,
    du: 35,
    dl: 0,
    rc: 1,
    rf: 0,
    sp: 0,
    dv: [{ n: '联调测试记录', r: 1, f: [] }],
    pr: ['n_dev_done'],
    nx: ['n_tr4_gate'],
  },
  {
    k: 'n_tr4_gate',
    n: 'TR4 技术评审准出',
    pk: '',
    st: '开发',
    bd: 'gate',
    s: 'not_started',
    g: 1,
    t: 'TR4',
    rl: 'PDT经理',
    ow: ['评审负责人 C'],
    es: '2031-04-26',
    ef: '2031-04-30',
    as: null,
    af: null,
    du: 4,
    dl: 0,
    rc: 1,
    rf: 0,
    sp: 0,
    dv: [{ n: 'TR4 关键缺陷清零报告', r: 1, f: [] }],
    pr: ['n_dev_doing'],
    nx: [],
  },
];

export const snapshot: RdSnapshotResponse = {
  today: '2031-04-12',
  fetchedAt: '2031-04-12T08:00:00.000Z',
  sourceStatus: 'dev-fallback',
  projects: [nativeProject, meegleProject],
  roadmap: [
    {
      id: nativeProject.id,
      n: nativeProject.n,
      sn: nativeProject.n,
      ln: nativeProject.ln,
      lv: nativeProject.lv,
      st: nativeProject.st,
      rel: nativeProject.rel,
      rt: 55,
      doing: ['样机联调与固件集成'],
      pvt: '2031-05-20',
      dvt: '2031-05-05',
      dlv: '2031-06-01',
      od: 0,
      left: 79,
      hasWf: 1,
      owner: 'PDT 负责人 A',
      start: '2031-02-01',
      lockVersion: 2,
    },
  ],
  workflows: {
    [nativeProject.id]: { stages: ['开发'], hidden_dummy: 0, nodes: devNodes },
    [meegleProject.id]: { stages: ['开发'], hidden_dummy: 0, nodes: devNodes },
  },
};

export function makeMockApiClient(feishuSpy: ReturnType<typeof vi.fn>, options: {
  failStats?: boolean; multiGate?: boolean; scope?: 'self' | 'all';
} = {}) {
  let passed = false;
  let syncedNode = { projectWorkItemId: meegleProject.id, nodeKey: 'n_dev_doing', nodeType: 'activity',
    status: 'in_progress', source: 'meegle', syncedEditable: true, syncState: 'synced', lockVersion: 4,
    plannedStart: '2031-04-01', plannedEnd: '2031-04-15', note: '已有进展', deliverables: [] };
  return {
    request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
      const url = String(cfg.url ?? '');
      if (url.includes('aiPrereviewHistoryList')) {
        const projects = [meegleProject, nativeProject].map((project, index) => ({
          id: index + 1, project_code: project.id, name: project.n, source: project.source,
        }));
        const rows = projects.map(project => ({
          id: project.id, project_code: project.project_code, stage_code: 'TR5', overall_verdict: 'ready',
          readiness_score: 100, veto_fail_count: 0, created_at: '2031-04-12',
        }));
        return { data: { data: { rows, projects } } };
      }
      if (url.includes('aiPrereviewBriefGet')) {
        return { data: { data: { run: { project_code: meegleProject.id }, briefMarkdown: '其他项目简报' } } };
      }
      if (url.includes('aiPrereviewRun')) throw new Error('模拟预审中止');
      if (url.includes('commentsList')) {
        return { data: { data: { items: [], mentionCandidates: [{ userId: '202', displayName: '测试工程师' }] } } };
      }
      if (url.includes('commentsCreate')) {
        return { data: { data: { comment: { ...cfg.data, id: 1, authorName: '研发成员', createdAt: '2031-04-12' }, dispatches: [] } } };
      }
      if (url.includes('trReadiness')) {
        return { data: { data: { checks: [{ key: 'bom', status: 'pass', label: '基线通过' }], totalCount: 1, passedCount: 1, overallStatus: 'pass' } } };
      }
      if (url.includes('plmOverview')) return { data: { data: { bomSummaries: [] } } };
      if (url.includes('productCatalogList')) {
        return {
          data: {
            data: {
              items: [],
              unlinkedProjects: [{ work_item_id: nativeProject.id, name: nativeProject.n, stage: '开发', status: 'open', unlinked: true }],
              financialsRestricted: true,
            },
          },
        };
      }
      if (url.includes('ipdRequirementsList')) return { data: { data: { items: [], total: 0 } } };
      if (url.includes('ipdRisksList')) return { data: { data: { items: [], total: 0 } } };
      if (url.includes('ipdTasksList')) return { data: { data: { items: [], tree: [], flat: [], summary: { total: 0 } } } };
      if (url.includes('ipdNodeUpdate') && cfg.data.projectId === meegleProject.id) {
        syncedNode = { ...syncedNode, ...cfg.data, lockVersion: 5, syncState: 'queued' };
        return { data: { data: { node: syncedNode } } };
      }
      if (url.includes('ipdProjectDetail') && cfg.params?.projectId === meegleProject.id) {
        return { data: { data: { project: { workItemId: meegleProject.id, source: 'meegle' },
          nodes: [syncedNode, {
            projectWorkItemId: meegleProject.id, nodeKey: 'node_4_9', name: '详设方案评审', stageKey: 'develop',
            stageLabel: '开发', nodeType: 'gate', source: 'meegle', lockVersion: passed ? 3 : 2,
            criteria: [{ nodeKey: 'node_4_9', itemKey: 'local_check', title: '本地审查项',
              checkMode: 'manual', verdict: passed ? 'pass' : 'pending' }],
          }], availableArtifacts: [] } } };
      }
      if (url.includes('ipdProjectDetail')) {
        return {
          data: {
            data: {
              project: {
                workItemId: nativeProject.id,
                name: nativeProject.n,
                lineName: nativeProject.ln,
                templateKey: 'pdp_v1',
                templateName: '产品开发流程',
                source: 'native',
                grade: 'A',
                planningProductCode: 'DEMO-PART',
                lpdtRoleCode: 'PDT 负责人 A',
                stage: '开发',
                status: 'open',
                plannedReleaseDate: '2031-06-30',
                lockVersion: 2,
              },
              nodes: [
                { nodeKey: 'n_dev_doing', stageKey: 'develop', nodeType: 'activity', deliverables: [
                  { deliverableName: '联调验证文档', artifactRefId: 'DOC-1', isRequired: true, lastVerifiedStatus: 'pass' },
                  { deliverableName: '样件记录', artifactRefId: 'DOC-2', isRequired: true, lastVerifiedStatus: 'block' },
                ] },
                ...(options.multiGate ? [{
                  nodeKey: 'gate_extra', name: '第二关口', stageKey: 'develop', nodeType: 'gate',
                  criteria: [{ nodeKey: 'gate_extra', itemKey: 'extra', title: '第二关口核验', verdict: 'pass' }],
                }] : []),
                {
                  projectWorkItemId: nativeProject.id,
                  nodeKey: 'n_tr4_gate',
                  code: 'TR4',
                  name: 'TR4 技术评审准出',
                  stageKey: 'develop',
                  stageLabel: '开发',
                  laneKey: 'gate',
                  nodeType: 'gate',
                  status: 'in_progress',
                  source: 'native',
                  ownerRole: 'PDT经理',
                  isTailoredOut: false,
                  plannedStart: '2031-04-26',
                  plannedEnd: '2031-04-30',
                  actualStart: null,
                  actualEnd: null,
                  progressDone: 0,
                  progressTotal: 2,
                  lockVersion: 3,
                  deliverables: [],
                  criteria: [
                    {
                      projectWorkItemId: nativeProject.id,
                      nodeKey: 'n_tr4_gate',
                      itemKey: 'veto_bom_frozen',
                      stage: '研发评审',
                      sortOrder: 1,
                      title: 'EBOM 基线已冻结且无阻断缺陷',
                      isVeto: true,
                      checkMode: 'manual',
                      relatedDocs: [],
                      criteriaPrompt: '一票否决项',
                      verdict: passed ? 'pass' : 'pending',
                      isChecked: passed,
                      checkedByRole: null,
                      checkedByUserId: null,
                      checkedAt: null,
                      evidenceNote: '待确认 EBOM 冻结',
                    },
                    {
                      projectWorkItemId: nativeProject.id,
                      nodeKey: 'n_tr4_gate',
                      itemKey: 'reg_test_report',
                      stage: '研发评审',
                      sortOrder: 2,
                      title: '样机联调测试报告已归档',
                      isVeto: false,
                      checkMode: 'manual',
                      relatedDocs: [],
                      criteriaPrompt: '常规交付件',
                      verdict: 'pass',
                      isChecked: true,
                      checkedByRole: '系统工程师',
                      checkedByUserId: '101',
                      checkedAt: '2031-04-11T10:00:00.000Z',
                      evidenceNote: '已归档',
                    },
                  ],
                  comments: [],
                  auditLogs: [],
                },
              ],
              availableArtifacts: [],
            },
          },
        };
      }
      if (url.includes('ipdPreReviewToggle')) {
        passed = cfg.data.isChecked;
        return { data: { data: { ok: true } } };
      }
      if (url.includes('ipdTrEvaluate')) {
        return {
          data: {
            data: {
              projectId: nativeProject.id,
              nodeKey: 'n_tr4_gate',
              nodeName: 'TR4 技术评审准出',
              stageName: '开发',
              canPass: passed,
              blockers: [],
              vetoFailures: [],
              checks: [],
              summary: { totalChecks: 2, passedChecks: 1, failedChecks: 0, pendingChecks: 1, vetoFailureCount: 1 },
              evaluatedAt: '2031-04-12T08:00:00.000Z',
            },
          },
        };
      }
      if (url.includes('ipdFeishuCardSend')) {
        feishuSpy(cfg.data);
        return {
          data: {
            data: {
              sent: false,
              messageId: 'om_dryrun_test_001',
              cardKind: 'tr_review',
              deliveryMode: 'dry_run',
              sentAt: '2031-04-12T09:30:00.000Z',
            },
          },
        };
      }
      if (options.failStats && /ipdIssues|ipdTimesheet/.test(url)) throw new Error('offline');
      if (url.includes('ipdIssues') || url.includes('ipdIssueList')) {
        return {
          data: {
            data: {
              countsBySource: {}, countsBySeverity: {}, total: 1,
              openCount: 1,
              criticalOpenCount: 1,
              items: [{ id: 2, projectId: cfg.params?.projectId, issueCode: 'ISS-2', title: '项目缺陷样例',
                severity: 'S1', sourceType: 'hardware_dvt', status: 'open', productCode: '', ownerName: '' }],
            },
          },
        };
      }
      if (url.includes('ipdTimesheetSummary')) {
        return { data: { data: { period: 'week', byProject: [], byDepartment: [], totalHours: 0, workHours: 0, transitHours: 0, onsiteEligibleDays: 0 } } };
      }
      if (url.includes('ipdTimesheet')) {
        return {
          data: {
            data: {
              total: 1, totalHours: 14.5, scope: options.scope ?? 'all',
              items: [{ id: 1, projectId: cfg.params?.projectId, hours: 14.5, totalHours: 14.5, submittedByUserId: '101' }],
            },
          },
        };
      }
      return { data: { data: { items: [], comments: [] } } };
    }),
  };
}

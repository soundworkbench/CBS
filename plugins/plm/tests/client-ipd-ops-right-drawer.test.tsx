/**
 * @vitest-environment jsdom
 */
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  IpdIssueRecord,
  IpdRequirementListResponse,
  IpdRiskRecord,
  IpdScheduleWeeklyLoadResponse,
  IpdTaskRecord,
  IpdTimesheetRecord,
} from '../src/shared/ipd-ops';
import { RightDrawer } from '../src/client/ipd-ops/sharedStyles';
import { RequirementsView } from '../src/client/ipd-ops/RequirementsView';
import { TaskEditDrawer } from '../src/client/ipd-ops/TaskEditDrawer';
import { RiskDrawer } from '../src/client/ipd-ops/RiskDrawer';
import { IssueCreateDrawer, IssueDetailDrawer } from '../src/client/ipd-ops/IssueDrawers';
import { ScheduleView } from '../src/client/ipd-ops/ScheduleView';
import { TimesheetEditDrawer } from '../src/client/ipd-ops/TimesheetEditDrawer';

function mockFetchOk() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        data: {
          items: [],
          total: 0,
          comments: [],
          departments: [],
          months: [],
          summary: { overloadedCells: 0, configuredCells: 0, totalCells: 0 },
        },
      }),
    ),
  );
}

beforeEach(() => {
  mockFetchOk();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('RightDrawer -> DetailDrawer adaptation (R16)', () => {
  it('maps props to DetailDrawer, handles full detail, ESC/close/backdrop, dirty confirm cancel/discard, and focus restoration', async () => {
    const onExpandDetail = vi.fn();

    function Host() {
      const [open, setOpen] = useState(false);
      const [val, setVal] = useState('初始内容');
      return (
        <div>
          <button type="button" data-testid="opener" onClick={() => setOpen(true)}>
            打开抽屉
          </button>
          <RightDrawer
            open={open}
            title="主标题"
            subtitle="副标题描述 · v1"
            drawerKey="contract-test"
            headerAction={<span data-testid="extra-badge">自定义操作</span>}
            onExpandDetail={onExpandDetail}
            expandDetailLabel="打开完整详情"
            onClose={() => setOpen(false)}
          >
            <label>
              备注
              <input aria-label="备注" value={val} onChange={(e) => setVal(e.target.value)} />
            </label>
          </RightDrawer>
        </div>
      );
    }

    const { container } = render(<Host />);
    const opener = screen.getByTestId('opener');
    opener.focus();
    fireEvent.click(opener);

    const drawer = container.querySelector<HTMLElement>('[data-ipd-ops-drawer="contract-test"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.getAttribute('data-slot')).toBe('detail-drawer');
    expect(drawer.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('主标题');
    expect(drawer.querySelector('[data-slot="detail-drawer-description"]')?.textContent).toBe('副标题描述 · v1');
    expect(screen.getByTestId('extra-badge')).toBeTruthy();

    // Clean full-detail jump
    const fullLink = drawer.querySelector<HTMLButtonElement>('[data-slot="detail-drawer-full-link"]')!;
    expect(fullLink.textContent).toContain('打开完整详情');
    fireEvent.click(fullLink);
    expect(onExpandDetail).toHaveBeenCalledTimes(1);

    // Dirty form -> Escape opens DetailDrawer dirty confirmation dialog
    const input = screen.getByLabelText('备注') as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '未保存修改' } });

    fireEvent.keyDown(input, { key: 'Escape' });
    const dirtyDialog = await waitFor(() => {
      const dlg = container.querySelector('[data-slot="detail-drawer-dirty-dialog"]');
      expect(dlg).toBeTruthy();
      return dlg!;
    });
    expect(dirtyDialog.textContent).toContain('放弃未保存的更改？');

    // Cancel keeps drawer open and restores focus to input
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeNull();
    });
    expect(container.querySelector('[data-ipd-ops-drawer="contract-test"]')).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });

    // Dirty full-detail jump prompts before calling onExpandDetail
    fireEvent.click(fullLink);
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    expect(onExpandDetail).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '放弃并离开' }));
    expect(onExpandDetail).toHaveBeenCalledTimes(2);

    // Reverting value clears dirty state -> clean close without prompt & restores focus
    fireEvent.change(input, { target: { value: '初始内容' } });
    fireEvent.click(drawer.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!);
    expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeNull();
    expect(container.querySelector('[data-ipd-ops-drawer="contract-test"]')).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });

    // Reopen, dirty again, close via close button -> confirm discard -> focus returns to opener
    opener.focus();
    fireEvent.click(opener);
    const drawer2 = container.querySelector<HTMLElement>('[data-ipd-ops-drawer="contract-test"]')!;
    const input2 = screen.getByLabelText('备注') as HTMLInputElement;
    fireEvent.change(input2, { target: { value: '再次编辑' } });
    fireEvent.click(drawer2.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!);
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '放弃并关闭' }));
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-ops-drawer="contract-test"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it('keeps RightDrawer open when Escape closes an expanded combobox, then handles Escape normally once collapsed', async () => {
    function Host() {
      const [open, setOpen] = useState(true);
      const [expanded, setExpanded] = useState(false);
      const [val, setVal] = useState('初始人');
      return (
        <RightDrawer open={open} title="责任人抽屉" drawerKey="combobox-esc" onClose={() => setOpen(false)}>
          <input
            role="combobox"
            aria-label="责任人选择"
            aria-expanded={expanded}
            value={val}
            onFocus={() => setExpanded(true)}
            onChange={(e) => {
              setExpanded(true);
              setVal(e.target.value);
            }}
            onKeyDown={(e) => {
              if (expanded && e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setExpanded(false);
              }
            }}
          />
        </RightDrawer>
      );
    }

    const { container } = render(<Host />);
    const combo = screen.getByRole('combobox', { name: '责任人选择' }) as HTMLInputElement;
    fireEvent.focus(combo);
    fireEvent.change(combo, { target: { value: '搜索中' } });
    expect(combo.getAttribute('aria-expanded')).toBe('true');

    // First Escape collapses the combobox without closing the drawer or opening dirty confirm
    fireEvent.keyDown(combo, { key: 'Escape' });
    expect(combo.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-ipd-ops-drawer="combobox-esc"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeNull();

    // Second Escape (now collapsed & dirty) triggers the dirty confirmation dialog
    fireEvent.keyDown(combo, { key: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
  });
});

describe('IPD Ops 6-entry DetailDrawer regression suite', () => {
  it('1. 创意需求 RequirementsView: opens, renders title/subtitle, intercepts dirty ESC, and restores focus', async () => {
    const initialData: IpdRequirementListResponse = {
      total: 1,
      facets: {
        byLayer: { customer: 1, product: 0, system: 0 },
        bySource: { 客户需求: 1, 市场规划: 0, 合规标准: 0, 内部优化: 0, 洞察转化: 0, 复盘纠偏: 0 },
        byPriority: { P0: 1, P1: 0, P2: 0 },
        byStatus: { 待评审: 1, 已规划: 0, 开发中: 0, 已验证: 0, 已发布: 0, pending_requester_acceptance: 0 },
        bySourceSystem: { native: 1, meegle: 0 },
      },
      items: [
        {
          id: 101,
          reqCode: 'REQ-2031-001',
          projectId: 'PRJ-A',
          parentReqId: null,
          reqLayer: 'customer',
          source: '客户需求',
          title: '远场降噪 15dB 需求',
          description: '支持 5m 远场降噪',
          priority: 'P0',
          status: '待评审',
          ownerName: '李工',
          linkedTaskCount: 0,
          sourceSystem: 'native',
          externalWorkItemId: null,
          externalItemType: null,
          lockVersion: 2,
          syncedAt: null,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
      ],
    };

    const { container } = render(
      <RequirementsView
        projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
        initialData={initialData}
      />,
    );

    const createBtn = screen.getByRole('button', { name: '新建需求' });
    createBtn.focus();
    fireEvent.click(createBtn);

    const drawer = container.querySelector<HTMLElement>('[data-ipd-ops-drawer="requirement-drawer"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.getAttribute('data-slot')).toBe('detail-drawer');
    expect(drawer.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('新建需求');
    expect(drawer.querySelector('[data-slot="detail-drawer-description"]')?.textContent).toContain('分层需求');

    const titleInput = drawer.querySelector<HTMLInputElement>('input')!;
    titleInput.focus();
    fireEvent.change(titleInput, { target: { value: '未保存需求草稿' } });

    fireEvent.keyDown(titleInput, { key: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(container.querySelector('[data-ipd-ops-drawer="requirement-drawer"]')).toBeTruthy();

    fireEvent.keyDown(document.activeElement ?? drawer, { key: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '放弃并关闭' }));
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-ops-drawer="requirement-drawer"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(createBtn);
    });
  });

  it('2. 研发任务 TaskEditDrawer: opens, renders title/subtitle, intercepts dirty close, and restores focus', async () => {
    const task: IpdTaskRecord = {
      id: 201,
      taskCode: 'TSK-2031-001',
      parentTaskId: null,
      projectId: 'PRJ-A',
      phase: '开发',
      title: '完成 ADC 驱动联调',
      taskType: 'dev',
      priority: 'P1',
      status: 'in_progress',
      ownerRole: '嵌入式工程师',
      assigneeName: '王工',
      plannedStart: '2031-04-01',
      plannedEnd: '2031-04-10',
      actualEnd: null,
      lockVersion: 3,
      createdAt: '2031-04-01T00:00:00Z',
      updatedAt: '2031-04-02T00:00:00Z',
    };

    function Host() {
      const [active, setActive] = useState<IpdTaskRecord | null>(null);
      return (
        <div>
          <button type="button" data-testid="open-task" onClick={() => setActive(task)}>
            编辑任务
          </button>
          <TaskEditDrawer
            task={active}
            projectName="示例项目 A"
            projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
            allTasks={[task]}
            submitting={false}
            onClose={() => setActive(null)}
            onSave={vi.fn(async () => {})}
          />
        </div>
      );
    }

    const { container } = render(<Host />);
    const trigger = screen.getByTestId('open-task');
    trigger.focus();
    fireEvent.click(trigger);

    const drawer = container.querySelector<HTMLElement>('[data-ipd-ops-drawer="task"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.getAttribute('data-slot')).toBe('detail-drawer');
    expect(drawer.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('编辑任务 TSK-2031-001');
    expect(drawer.querySelector('[data-slot="detail-drawer-description"]')?.textContent).toContain('v3');

    const desc = screen.getByLabelText('任务描述') as HTMLTextAreaElement;
    desc.focus();
    fireEvent.change(desc, { target: { value: '新增测试描述' } });

    fireEvent.click(drawer.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!);
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(container.querySelector('[data-ipd-ops-drawer="task"]')).toBeTruthy();

    fireEvent.click(drawer.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!);
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '放弃并关闭' }));
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-ops-drawer="task"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });

  it('3. 项目风险 RiskDrawer: opens, renders title/subtitle, intercepts dirty ESC, and restores focus', async () => {
    const risk: IpdRiskRecord = {
      id: 301,
      riskCode: 'RSK-2031-001',
      projectId: 'PRJ-A',
      title: '主控芯片交期延迟风险',
      description: '主控芯片交期可能顺延 3 周',
      riskLevel: 'high',
      status: 'monitoring',
      ownerRole: '供应链经理',
      ownerName: '赵工',
      dueDate: '2031-05-01',
      mitigationPlan: '提前锁定二供物料',
      sourceSystem: 'native',
      externalWorkItemId: null,
      externalItemType: null,
      lockVersion: 4,
      syncedAt: null,
      createdAt: '2031-04-01T00:00:00Z',
      updatedAt: '2031-04-02T00:00:00Z',
    };

    const mockDict = {
      options: [{ value: 'supply', label: '供应链风险' }],
      choices: () => [{ value: 'supply', label: '供应链风险' }],
      label: (v?: string | null, fallback = '') => (v === 'supply' ? '供应链风险' : fallback),
      loading: false,
    } as any;

    function Host() {
      const [open, setOpen] = useState(false);
      const [title, setTitle] = useState(risk.title);
      const [mitigation, setMitigation] = useState(risk.mitigationPlan ?? '');
      return (
        <div>
          <button type="button" data-testid="open-risk" onClick={() => setOpen(true)}>
            查看风险
          </button>
          <RiskDrawer
            open={open}
            editing={risk}
            projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
            readOnly={false}
            isDrawerReadOnly={false}
            synced={false}
            canMove={false}
            moved={false}
            busy={false}
            taskAction={null}
            probability="high"
            impact="high"
            onProbabilityChange={vi.fn()}
            onImpactChange={vi.fn()}
            drawerError={null}
            types={mockDict}
            riskType="supply"
            formTitle={title}
            formLevel="high"
            formStatus="monitoring"
            formProjectId="PRJ-A"
            formDueDate="2031-05-01"
            formOwner={null}
            formMitigation={mitigation}
            formDesc=""
            onRiskTypeChange={vi.fn()}
            onTitleChange={setTitle}
            onLevelChange={vi.fn()}
            onStatusChange={vi.fn()}
            onProjectIdChange={vi.fn()}
            onDueDateChange={vi.fn()}
            onOwnerChange={vi.fn()}
            onMitigationChange={setMitigation}
            onDescChange={vi.fn()}
            onSave={(e) => e.preventDefault()}
            onDelete={vi.fn()}
            onClose={() => setOpen(false)}
          />
        </div>
      );
    }

    const { container } = render(<Host />);
    const trigger = screen.getByTestId('open-risk');
    trigger.focus();
    fireEvent.click(trigger);

    const drawer = container.querySelector<HTMLElement>('[data-ipd-ops-drawer="risk-drawer"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.getAttribute('data-slot')).toBe('detail-drawer');
    expect(drawer.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('RSK-2031-001 · 风险详情');
    expect(drawer.querySelector('[data-slot="detail-drawer-description"]')?.textContent).toContain('v4');

    const mitigationInput = drawer.querySelector<HTMLTextAreaElement>('textarea')!;
    mitigationInput.focus();
    fireEvent.change(mitigationInput, { target: { value: '追加备选封装方案' } });

    fireEvent.keyDown(mitigationInput, { key: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(container.querySelector('[data-ipd-ops-drawer="risk-drawer"]')).toBeTruthy();

    fireEvent.keyDown(document.activeElement ?? drawer, { key: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '放弃并关闭' }));
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-ops-drawer="risk-drawer"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });

  it('4. 问题缺陷 IssueDrawers: opens detail & create drawers, intercepts dirty close, and restores focus', async () => {
    const issue: IpdIssueRecord = {
      id: 401,
      issueCode: 'ISS-2031-001',
      projectId: 'PRJ-A',
      productCode: 'PRD-A1',
      linkedEcrNo: null,
      sourceType: 'hardware_dvt',
      severity: 'S1',
      priority: 'P1',
      status: 'open',
      title: '低温启动偶发复位',
      reproSteps: '-20C 冷启动 10 次复现 2 次',
      rootCause: 'LDO 上电时序裕量不足',
      ownerName: '孙工',
      lockVersion: 5,
      createdAt: '2031-04-01T00:00:00Z',
      updatedAt: '2031-04-02T00:00:00Z',
    };

    function Host() {
      const [active, setActive] = useState<IpdIssueRecord | null>(null);
      const [createOpen, setCreateOpen] = useState(false);
      const [title, setTitle] = useState(issue.title);
      const [rootCause, setRootCause] = useState(issue.rootCause ?? '');
      return (
        <div>
          <button type="button" data-testid="open-issue" onClick={() => setActive(issue)}>
            查看问题
          </button>
          <button type="button" data-testid="open-issue-create" onClick={() => setCreateOpen(true)}>
            新建问题
          </button>
          <IssueDetailDrawer
            issue={active}
            projectName="示例项目 A"
            projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
            title={title}
            onTitleChange={setTitle}
            rootCause={rootCause}
            reproSteps={issue.reproSteps ?? ''}
            priority="P1"
            onPriorityChange={vi.fn()}
            severity="S1"
            owner={{ id: '1', name: '孙工', role: '硬件工程师' } as any}
            busy={false}
            errorMsg={null}
            isVersionConflict={false}
            onRootCauseChange={setRootCause}
            onReproStepsChange={vi.fn()}
            onSeverityChange={vi.fn()}
            onOwnerChange={vi.fn()}
            onSave={vi.fn()}
            onEscalateEcr={vi.fn()}
            onReload={vi.fn()}
            onClose={() => setActive(null)}
          />
          <IssueCreateDrawer
            open={createOpen}
            projectId="PRJ-A"
            availableProjects={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
            sourceType="hardware_dvt"
            priority="P1"
            severity="S1"
            title=""
            productCode=""
            reproSteps=""
            owner={{ id: '', name: '', role: '' } as any}
            busy={false}
            errorMsg={null}
            onProjectIdChange={vi.fn()}
            onSourceTypeChange={vi.fn()}
            onPriorityChange={vi.fn()}
            onSeverityChange={vi.fn()}
            onTitleChange={vi.fn()}
            onProductCodeChange={vi.fn()}
            onReproStepsChange={vi.fn()}
            onOwnerChange={vi.fn()}
            onSubmit={(e) => e.preventDefault()}
            onClose={() => setCreateOpen(false)}
          />
        </div>
      );
    }

    const { container } = render(<Host />);
    const trigger = screen.getByTestId('open-issue');
    trigger.focus();
    fireEvent.click(trigger);

    const drawer = container.querySelector<HTMLElement>('[data-ipd-ops-drawer="issue-detail"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.getAttribute('data-slot')).toBe('detail-drawer');
    expect(drawer.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('ISS-2031-001 · 低温启动偶发复位');
    expect(drawer.querySelector('[data-slot="detail-drawer-description"]')?.textContent).toContain('v5');

    const rootCauseField = screen.getByLabelText('详情根因分析') as HTMLTextAreaElement;
    rootCauseField.focus();
    fireEvent.change(rootCauseField, { target: { value: '更换高低温 LDO 型号' } });

    fireEvent.keyDown(rootCauseField, { key: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(container.querySelector('[data-ipd-ops-drawer="issue-detail"]')).toBeTruthy();

    fireEvent.click(drawer.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!);
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '放弃并关闭' }));
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-ops-drawer="issue-detail"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });

    // Clean open/close on IssueCreateDrawer
    const createTrigger = screen.getByTestId('open-issue-create');
    createTrigger.focus();
    fireEvent.click(createTrigger);
    expect(container.querySelector('[data-ipd-ops-drawer="issue-create"]')).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-ops-drawer="issue-create"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(createTrigger);
    });
  });

  it('5. 人员排期 ScheduleView: opens cell drawer, renders title/subtitle, closes on ESC, and restores focus', async () => {
    const weeklyLoad: IpdScheduleWeeklyLoadResponse = {
      startDate: '2031-04-07',
      groupBy: 'member',
      weeks: [
        { weekKey: '2031-W15', label: 'W15', startDate: '2031-04-07', endDate: '2031-04-13', workdays: 5 },
      ],
      summary: { totalRows: 1, normalCells: 0, fullCells: 0, overloadCells: 1, peakUtilizationPct: 120 },
      rows: [
        {
          rowKey: 'm-1',
          rowType: 'member',
          label: '声学系统工程师',
          deptCode: 'ACOUSTIC',
          deptName: '声学组',
          budgetConfigured: true,
          weeklyCapacityHours: 40,
          totalAllocatedHours: 48,
          overloadWeekCount: 1,
          peakUtilizationPct: 120,
          cells: [
            {
              weekKey: '2031-W15',
              allocatedHours: 48,
              capacityHours: 40,
              utilizationPct: 120,
              loadLevel: 'overload',
              taskCount: 1,
              tasks: [
                {
                  id: 501,
                  taskCode: 'TSK-501',
                  title: '阵列降噪算法联调',
                  projectId: 'PRJ-A',
                  projectName: '示例项目 A',
                  status: 'in_progress',
                  priority: 'P1',
                  allocatedHours: 48,
                  plannedStart: '2031-04-07',
                  plannedEnd: '2031-04-13',
                },
              ],
            },
          ],
        },
      ],
    };

    const { container } = render(<ScheduleView initialData={weeklyLoad} />);
    const cell = await waitFor(() => {
      const el = container.querySelector<HTMLButtonElement>('[data-schedule-cell="m-1:2031-W15"]');
      expect(el).toBeTruthy();
      return el!;
    });
    cell.focus();
    fireEvent.click(cell);

    const drawer = container.querySelector<HTMLElement>('[data-ipd-ops-drawer="schedule-cell-drawer"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.getAttribute('data-slot')).toBe('detail-drawer');
    expect(drawer.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('声学系统工程师 · W15');
    expect(drawer.querySelector('[data-slot="detail-drawer-description"]')?.textContent).toContain('48h / 容量 40h');

    fireEvent.keyDown(document.activeElement ?? drawer, { key: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-ops-drawer="schedule-cell-drawer"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(cell);
    });
  });

  it('6. 研发工时 TimesheetEditDrawer: opens, renders title, intercepts dirty close, and restores focus', async () => {
    const row: IpdTimesheetRecord = {
      id: 601,
      entryDate: '2031-04-10',
      projectId: 'PRJ-A',
      projectName: '示例项目 A',
      taskId: null,
      taskCode: null,
      submittedByUserId: 'u-1',
      department: '声学组',
      workType: 'coding',
      category: 'normal',
      hours: 6,
      onsiteType: 'none',
      transitHours: 0,
      onsiteAllowanceEligible: false,
      totalHours: 6,
      summary: '声学算法单元测试',
      lockVersion: 1,
      writebackEnabled: true,
      writebackFields: ['summary', 'hours', 'work_type', 'category', 'entry_date', 'project_id'],
      createdAt: '2031-04-10T00:00:00Z',
      updatedAt: '2031-04-10T00:00:00Z',
    };

    function Host() {
      const [editing, setEditing] = useState<IpdTimesheetRecord | null>(null);
      return (
        <div>
          <button type="button" data-testid="open-timesheet" onClick={() => setEditing(row)}>
            编辑工时
          </button>
          {editing ? (
            <TimesheetEditDrawer
              row={editing}
              projects={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
              fixed={false}
              onSaved={vi.fn()}
              onClose={() => setEditing(null)}
            />
          ) : null}
        </div>
      );
    }

    const { container } = render(<Host />);
    const trigger = screen.getByTestId('open-timesheet');
    trigger.focus();
    fireEvent.click(trigger);

    const drawer = container.querySelector<HTMLElement>('[data-ipd-ops-drawer="timesheet-edit"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.getAttribute('data-slot')).toBe('detail-drawer');
    expect(drawer.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('编辑工时');

    const summaryInput = screen.getByLabelText('工作内容摘要') as HTMLInputElement;
    summaryInput.focus();
    fireEvent.change(summaryInput, { target: { value: '声学算法联调与回归' } });

    fireEvent.click(drawer.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!);
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(container.querySelector('[data-ipd-ops-drawer="timesheet-edit"]')).toBeTruthy();

    fireEvent.click(drawer.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!);
    await waitFor(() => {
      expect(container.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '放弃并关闭' }));
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-ops-drawer="timesheet-edit"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });
});

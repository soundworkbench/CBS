// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  WorkbenchSheet,
  resolveWorkbenchDrawerSize,
  type BuildWorkbenchSheetArgs,
} from '../src/client/components/WorkbenchDrawers';
import { PlmEcnBoard } from '../src/client/plm/PlmEcnBoard';
import { PlmSapBoundary } from '../src/client/plm/PlmSapBoundary';
import type { ActivityPackage } from '../src/client/lib/ipd';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeBaseArgs(overrides: Partial<BuildWorkbenchSheetArgs> = {}): BuildWorkbenchSheetArgs {
  return {
    sheet: { type: 'none' },
    snapshot: null,
    planning: null,
    currentProject: undefined,
    setProjectId: vi.fn(),
    setRoleFilter: vi.fn(),
    setNav: vi.fn(),
    setPtLine: vi.fn(),
    setPtFamily: vi.fn(),
    setWaistSel: vi.fn(),
    setTtSel: vi.fn(),
    setSelectedProductId: vi.fn(),
    setImmediateClose: vi.fn(),
    setSheet: vi.fn(),
    closeSheet: vi.fn(),
    handleNavigateToPlm: vi.fn(),
    ...overrides,
  };
}

describe('WorkbenchSheet DetailDrawer migration (Batch 1A)', () => {
  it('maps drawer widths to DetailDrawer size tiers accurately', () => {
    expect(resolveWorkbenchDrawerSize({ width: 760, swapKey: 'x' })).toBe('xl');
    expect(resolveWorkbenchDrawerSize({ width: 720, swapKey: 'x' })).toBe('xl');
    expect(resolveWorkbenchDrawerSize({ width: 640, swapKey: 'x' })).toBe('lg');
    expect(resolveWorkbenchDrawerSize({ width: 560, swapKey: 'x' })).toBe('md');
    expect(resolveWorkbenchDrawerSize({ width: 480, swapKey: 'x' })).toBe('sm');
    expect(resolveWorkbenchDrawerSize({ width: undefined, swapKey: 'plm-part:100' })).toBe('md');
    expect(
      resolveWorkbenchDrawerSize({
        width: undefined,
        swapKey: JSON.stringify(['plm-baseline', 'BOM-1', 'K1', '1000', 'diff']),
      }),
    ).toBe('xl');
  });

  it('renders DetailDrawer with title, subtitle, headerAction, footer, nonModal, and size mapping', () => {
    const onRequestClose = vi.fn();
    const args = makeBaseArgs({
      sheet: {
        type: 'plm',
        payload: {
          swapKey: 'plm-ecr:ECR-001:detail',
          title: '会签详情 · ECR-001',
          subtitle: '音频功放模块散热片变更',
          width: 640,
          headerAction: <button type="button" data-testid="sheet-hdr-action">完整详情</button>,
          body: <div data-testid="sheet-body">主体内容</div>,
          footer: <button type="button" data-testid="sheet-footer-btn">确认</button>,
        },
      },
    });

    render(<WorkbenchSheet args={args} immediateClose={false} onRequestClose={onRequestClose} />);

    const drawer = document.querySelector<HTMLElement>('[data-slot="detail-drawer"]');
    expect(drawer).toBeTruthy();
    expect(drawer?.getAttribute('data-size')).toBe('lg');
    expect(drawer?.getAttribute('data-modal')).toBe('false');
    expect(document.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('会签详情 · ECR-001');
    expect(document.querySelector('[data-slot="detail-drawer-description"]')?.textContent).toBe(
      '音频功放模块散热片变更',
    );
    expect(document.querySelector('[data-testid="sheet-hdr-action"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="sheet-body"]')?.textContent).toBe('主体内容');
    expect(document.querySelector('[data-testid="sheet-footer-btn"]')).toBeTruthy();

    const closeBtn = document.querySelector<HTMLButtonElement>('[data-slot="detail-drawer-close"]');
    expect(closeBtn).toBeTruthy();
    fireEvent.click(closeBtn!);
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });

  it('uses size="xl" for baseline diff drawers and supports smooth record switching without closing', () => {
    const onRequestClose = vi.fn();
    const firstArgs = makeBaseArgs({
      sheet: {
        type: 'plm',
        payload: {
          swapKey: JSON.stringify(['plm-baseline', 'BOM-1', 'K1', '1000', 'diff']),
          title: 'BOM 基线双版本红线对比',
          subtitle: '整机主机 (100-0001)',
          width: 760,
          body: <div data-testid="baseline-body">基线对比内容</div>,
        },
      },
    });

    const { rerender } = render(
      <WorkbenchSheet args={firstArgs} immediateClose={false} onRequestClose={onRequestClose} />,
    );

    const drawer = document.querySelector<HTMLElement>('[data-slot="detail-drawer"]');
    expect(drawer?.getAttribute('data-size')).toBe('xl');
    expect(document.querySelector('[data-testid="baseline-body"]')).toBeTruthy();

    // Switch to another record while open
    const secondArgs = makeBaseArgs({
      sheet: {
        type: 'plm',
        payload: {
          swapKey: 'plm-part:200-0010',
          title: '主控板组件',
          subtitle: '200-0010 · 9003',
          body: <div data-testid="part-body">物料详情</div>,
        },
      },
    });

    rerender(
      <WorkbenchSheet args={secondArgs} immediateClose={false} onRequestClose={onRequestClose} />,
    );

    expect(onRequestClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="detail-drawer"]')?.getAttribute('data-size')).toBe('md');
    expect(document.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('主控板组件');
    expect(document.querySelector('[data-testid="part-body"]')).toBeTruthy();
  });

  it('scrolls to [data-sheet-node] when focusNodeKey is provided on pkg sheet', async () => {
    const pkg: ActivityPackage = {
      id: 'pkg-1',
      title: '硬件架构设计',
      stage: '计划',
      track: 'eng',
      isGate: false,
      pre: [],
      nxt: [],
      nodes: [
        {
          k: 'node-a',
          n: '原理图评审',
          t: 'T1',
          rl: '硬件',
          s: 'finished',
          ow: ['张三'],
          es: '2026-01-01',
          ef: '2026-01-05',
          dl: 0,
          sp: 0,
          dv: [],
        } as unknown as ActivityPackage['nodes'][number],
        {
          k: 'node-b',
          n: 'PCB 布局评审',
          t: 'T2',
          rl: '硬件',
          s: 'doing',
          ow: ['李四'],
          es: '2026-01-06',
          ef: '2026-01-10',
          dl: 0,
          sp: 0,
          dv: [],
        } as unknown as ActivityPackage['nodes'][number],
      ],
    };

    const args = makeBaseArgs({
      currentProject: {
        id: 'proj-1',
        n: '测试项目',
        source: 'feishu',
      } as unknown as BuildWorkbenchSheetArgs['currentProject'],
      currentFlowPackages: {
        pkgList: [pkg],
        pkgById: { 'pkg-1': pkg },
      },
      sheet: {
        type: 'pkg',
        projectId: 'proj-1',
        pkgId: 'pkg-1',
        focusKey: 'node-b',
      },
    });

    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });

    const { rerender } = render(
      <WorkbenchSheet args={args} immediateClose={false} onRequestClose={vi.fn()} />,
    );

    const mainEl = document.querySelector<HTMLElement>('[data-slot="detail-drawer-main"]');
    const targetNode = document.querySelector<HTMLElement>('[data-sheet-node="node-b"]');
    expect(mainEl).toBeTruthy();
    expect(targetNode).toBeTruthy();
    expect(targetNode?.classList.contains('is-focus')).toBe(true);
    expect(rafSpy).toHaveBeenCalled();

    // Verify scrollTo / scrollTop adjustment when target is below viewport
    const scrollToSpy = vi.fn();
    mainEl!.scrollTo = scrollToSpy;
    vi.spyOn(mainEl!, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 200,
      left: 0,
      right: 500,
      width: 500,
      height: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.spyOn(targetNode!, 'getBoundingClientRect').mockReturnValue({
      top: 320,
      bottom: 380,
      left: 0,
      right: 500,
      width: 500,
      height: 60,
      x: 0,
      y: 320,
      toJSON: () => ({}),
    });

    // Re-trigger focusNodeKey change on the same drawer instance
    rerender(
      <WorkbenchSheet
        args={{ ...args, sheet: { type: 'pkg', projectId: 'proj-1', pkgId: 'pkg-1', focusKey: 'node-a' } }}
        immediateClose={false}
        onRequestClose={vi.fn()}
      />,
    );
    rerender(
      <WorkbenchSheet args={args} immediateClose={false} onRequestClose={vi.fn()} />,
    );

    await waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalled();
    });
  });

  it('removes outer .cs-sheet-panel wrappers in PlmEcnBoard impact view and PlmSapBoundary', () => {
    const { container: ecnContainer } = render(
      <PlmEcnBoard
        ecns={[]}
        ecrs={[]}
        subTab="impact"
        searchQuery=""
        selectedEcnId={null}
        selectedEcrNo={null}
        onChangeSubTab={vi.fn()}
        onSelectEcn={vi.fn()}
        onOpenNewEcn={vi.fn()}
        onSelectEcr={vi.fn()}
      />,
    );
    expect(ecnContainer.querySelector('[data-plm-panel="ecn"]')).toBeTruthy();
    expect(ecnContainer.querySelector('[data-plm-ecn-impact-mount="true"]')).toBeTruthy();
    expect(ecnContainer.querySelector('.cs-sheet-panel')).toBeNull();

    const { container: sapContainer } = render(
      <PlmSapBoundary
        bomSummaries={[]}
        ecns={[]}
        jobs={[]}
        systemBoundaries={[]}
        latestJob={null}
        runningSync={false}
        onRunSapSync={vi.fn(async () => {})}
      />,
    );
    expect(sapContainer.querySelector('[data-plm-panel="sap"]')).toBeTruthy();
    expect(sapContainer.querySelector('[data-plm-boundaries="true"]')).toBeTruthy();
    expect(sapContainer.querySelector('[data-plm-table="sap-queue"]')).toBeTruthy();
    expect(sapContainer.querySelector('.cs-sheet-panel')).toBeNull();
  });
});

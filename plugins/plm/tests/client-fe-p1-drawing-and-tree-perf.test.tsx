// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseOption } from './rd-select';
import type {
  Drawing2dMarkupRecord,
  DrawingCandidateFile,
  DrawingCompareCandidatesResponse,
  DrawingDiffKind,
  DrawingDiffSummaryPayload,
} from '../src/shared/drawing-diff/index';
import type { IpdTaskTreeNode } from '../src/shared/ipd-ops/index';
import type { LedgerView } from '../src/client/admin-config/runtime';
import {
  DrawingDiffWorkbench,
  type DrawingDiffApiClient,
} from '../src/client/drawing-diff/index';
import { DrawingOverlayCanvas } from '../src/client/drawing-diff/DrawingOverlayCanvas';
import * as PlmBomTablesModule from '../src/client/plm/PlmBomTables';
import { TaskWbsTable } from '../src/client/ipd-ops/TaskWbsTable';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeCandidate(
  id: number,
  drawing_kind: DrawingDiffKind,
  file_name: string,
  version: string,
): DrawingCandidateFile {
  return {
    id,
    file_id: `VLT-${id}`,
    file_name,
    sap_code: '7006008636',
    doc_master_id: `DOC-${drawing_kind}`,
    drawing_no: `DWG-${id}`,
    version,
    major_rev: version.split('.')[0] ?? 'A',
    minor_iter: 1,
    lifecycle: '已发布',
    drawing_kind,
    size_bytes: 10240,
    drawing_package_id: null,
    signoff_locked: false,
    accessible: true,
    uploaded_at: '2026-12-10T08:00:00.000Z',
    preview_url: null,
  };
}

function makeSummary(
  base: DrawingCandidateFile,
  compare: DrawingCandidateFile,
): DrawingDiffSummaryPayload {
  return {
    kind: compare.drawing_kind,
    analysis_source: 'metadata_only',
    has_visual_preview: false,
    base_preview_url: null,
    compare_preview_url: null,
    analyzed_at: '2026-12-10T08:30:00.000Z',
    base_file: {
      id: base.id,
      file_id: base.file_id,
      file_name: base.file_name,
      sap_code: base.sap_code,
      doc_master_id: base.doc_master_id,
      drawing_no: base.drawing_no,
      version: base.version,
      major_rev: base.major_rev,
      minor_iter: base.minor_iter,
      lifecycle: base.lifecycle,
      size_bytes: base.size_bytes,
      sha256_short: 'aaaaaaaaaaaa…',
      drawing_package_id: null,
      signoff_locked: false,
    },
    compare_file: {
      id: compare.id,
      file_id: compare.file_id,
      file_name: compare.file_name,
      sap_code: compare.sap_code,
      doc_master_id: compare.doc_master_id,
      drawing_no: compare.drawing_no,
      version: compare.version,
      major_rev: compare.major_rev,
      minor_iter: compare.minor_iter,
      lifecycle: compare.lifecycle,
      size_bytes: compare.size_bytes,
      sha256_short: 'bbbbbbbbbbbb…',
      drawing_package_id: null,
      signoff_locked: false,
    },
    version_chain: {
      same_doc_master: true,
      same_sap_code: true,
      version_progression: 'upgrade',
      size_delta_bytes: 0,
      sha256_changed: true,
      page_count_hint: 1,
      base_page_count: 1,
      compare_page_count: 1,
    },
    warnings: [],
  };
}

function makeFullDrawingDiffApi(
  overrides: Partial<DrawingDiffApiClient> = {},
): DrawingDiffApiClient {
  const defaultBase = makeCandidate(1, 'ecad_pcb', 'Mainboard-A1.pdf', 'A.1');
  const defaultCompare = makeCandidate(2, 'ecad_pcb', 'Mainboard-B1.pdf', 'B.1');
  return {
    listCandidates: vi.fn(async () => ({
      rows: [defaultCompare, defaultBase],
      total: 2,
      page: 1,
      pageSize: 50,
      hasMore: false,
      nextCursor: null,
    })),
    fetchPreviewBlob: vi.fn(async () => ({
      blob: new Blob(['mock'], { type: 'application/pdf' }),
      mimeType: 'application/pdf',
    })),
    analyzeDiff: vi.fn(async () => ({
      session: null,
      summary: makeSummary(defaultBase, defaultCompare),
    })),
    listSessions: vi.fn(async () => ({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 50,
    })),
    listMarkups: vi.fn(async () => ({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 50,
      hasMore: false,
      nextCursor: null,
      countsByStatus: { open: 0, resolved: 0, converted_defect: 0, converted_ecr: 0 },
      countsBySeverity: { info: 0, minor: 0, major: 0, critical: 0 },
    })),
    createMarkup: vi.fn(async (input) => ({
      id: 901,
      base_file_id: Number(input.base_file_id),
      compare_file_id: input.compare_file_id ? Number(input.compare_file_id) : null,
      drawing_kind: input.drawing_kind,
      page_number: input.page_number ?? 1,
      x_ratio: Number(input.x_ratio),
      y_ratio: Number(input.y_ratio),
      width_ratio: null,
      height_ratio: null,
      diff_layer: input.diff_layer ?? 'overlay',
      severity: input.severity ?? 'minor',
      title: input.title,
      comment_text: input.comment_text ?? '',
      status: 'open' as const,
      linked_defect_id: null,
      linked_defect_table: null,
      linked_ecr_id: null,
      author_user_id: 1,
      author_name: '测试工程师',
      lock_version: 1,
      created_at: '2026-12-10T08:40:00.000Z',
      updated_at: '2026-12-10T08:40:00.000Z',
    })),
    updateMarkupStatus: vi.fn(async (input) => ({
      id: input.id,
      base_file_id: 1,
      compare_file_id: 2,
      drawing_kind: 'ecad_pcb' as const,
      page_number: 1,
      x_ratio: 0.5,
      y_ratio: 0.5,
      width_ratio: null,
      height_ratio: null,
      diff_layer: 'overlay' as const,
      severity: 'minor' as const,
      title: 'mock',
      comment_text: '',
      status: input.status,
      linked_defect_id: null,
      linked_defect_table: null,
      linked_ecr_id: null,
      author_user_id: 1,
      author_name: '测试工程师',
      lock_version: input.expected_lock_version + 1,
      created_at: '2026-12-10T08:40:00.000Z',
      updated_at: '2026-12-10T08:41:00.000Z',
    })),
    convertMarkupToDefect: vi.fn(async (input) => ({
      markup: {
        id: input.id,
        base_file_id: 1,
        compare_file_id: 2,
        drawing_kind: 'ecad_pcb' as const,
        page_number: 1,
        x_ratio: 0.5,
        y_ratio: 0.5,
        width_ratio: null,
        height_ratio: null,
        diff_layer: 'overlay' as const,
        severity: 'major' as const,
        title: 'mock',
        comment_text: '',
        status: 'converted_defect' as const,
        linked_defect_id: 100,
        linked_defect_table: 'rd_ipd_issues' as const,
        linked_ecr_id: null,
        author_user_id: 1,
        author_name: '测试工程师',
        lock_version: input.expected_lock_version + 1,
        created_at: '2026-12-10T08:40:00.000Z',
        updated_at: '2026-12-10T08:41:00.000Z',
      },
      defect_id: 100,
      defect_code: 'ISS-100',
      target_table: 'rd_ipd_issues' as const,
    })),
    convertMarkupToEcr: vi.fn(async (input) => ({
      markup: {
        id: input.id,
        base_file_id: 1,
        compare_file_id: 2,
        drawing_kind: 'ecad_pcb' as const,
        page_number: 1,
        x_ratio: 0.5,
        y_ratio: 0.5,
        width_ratio: null,
        height_ratio: null,
        diff_layer: 'overlay' as const,
        severity: 'major' as const,
        title: 'mock',
        comment_text: '',
        status: 'converted_ecr' as const,
        linked_defect_id: null,
        linked_defect_table: null,
        linked_ecr_id: 200,
        author_user_id: 1,
        author_name: '测试工程师',
        lock_version: input.expected_lock_version + 1,
        created_at: '2026-12-10T08:40:00.000Z',
        updated_at: '2026-12-10T08:41:00.000Z',
      },
      ecr_id: 200,
      ecr_no: 'ECR-200',
      safety_impact_flag: false,
      affected_products_count: 0,
    })),
    ...overrides,
  };
}

describe('FE-P1-2 Drawing Diff Race, Keyboard Anchor & Responsive Layout', () => {
  it('clears old file pair on drawingKind switch, ignores stale candidate responses, and blocks compare with old IDs', async () => {
    const oldBase = makeCandidate(1, 'ecad_pcb', 'Old-PCB-A1.pdf', 'A.1');
    const oldCompare = makeCandidate(2, 'ecad_pcb', 'Old-PCB-B1.pdf', 'B.1');
    const dxfBase = makeCandidate(11, 'dxf_2d', 'Housing-A1.dxf', 'A.1');
    const dxfCompare = makeCandidate(12, 'dxf_2d', 'Housing-B1.dxf', 'B.1');

    let resolveStaleSearch!: (res: DrawingCompareCandidatesResponse) => void;
    let resolveDxfCandidates!: (res: DrawingCompareCandidatesResponse) => void;

    const listCandidates = vi.fn((filter?: { drawing_kind?: DrawingDiffKind | 'ALL'; q?: string }) => {
      if (filter?.drawing_kind === 'ecad_pcb') {
        return new Promise<DrawingCompareCandidatesResponse>((resolve) => {
          resolveStaleSearch = resolve;
        });
      }
      return new Promise<DrawingCompareCandidatesResponse>((resolve) => {
        resolveDxfCandidates = resolve;
      });
    });

    const analyzeDiff = vi.fn(async () => ({
      session: null,
      summary: makeSummary(dxfBase, dxfCompare),
    }));

    const api = makeFullDrawingDiffApi({ listCandidates, analyzeDiff });

    render(
      <DrawingDiffWorkbench
        api={api}
        initialCandidates={[oldBase, oldCompare]}
        initialMarkups={[]}
        initialDrawingKind="ecad_pcb"
      />,
    );

    // Responsive layout guards (no fixed 620px grid or rigid 300px squeeze)
    const selectorsGrid = screen.getByTestId('workbench-selectors-grid');
    expect(selectorsGrid.style.gridTemplateColumns).toContain('auto-fit');
    const mainLayout = screen.getByTestId('drawing-diff-main-layout');
    expect(mainLayout.style.flexWrap).toBe('wrap');

    // Trigger an in-flight search on old kind (ecad_pcb)
    fireEvent.click(screen.getByTestId('candidate-search-btn'));
    expect(listCandidates).toHaveBeenCalledWith(expect.objectContaining({ drawing_kind: 'ecad_pcb' }));

    // Switch drawing kind to dxf_2d BEFORE old ecad_pcb request resolves
    const kindSelect = screen.getByTestId('drawing-kind-select') as HTMLButtonElement;
    await chooseOption(kindSelect, 'dxf_2d');

    // Compare button MUST be disabled immediately so old IDs (1, 2) cannot be sent with dxf_2d
    const runBtn = screen.getByTestId('run-drawing-diff-btn') as HTMLButtonElement;
    expect(runBtn.disabled).toBe(true);
    fireEvent.click(runBtn);
    expect(analyzeDiff).not.toHaveBeenCalled();

    // Now the stale ecad_pcb response resolves late -> MUST be ignored
    await act(async () => {
      resolveStaleSearch({
        rows: [oldCompare, oldBase],
        total: 2,
        page: 1,
        pageSize: 50,
        hasMore: false,
        nextCursor: null,
      });
      await Promise.resolve();
    });
    expect(runBtn.disabled).toBe(true);
    fireEvent.click(runBtn);
    expect(analyzeDiff).not.toHaveBeenCalled();

    // Now the current dxf_2d candidate response resolves -> button enables for confirmed pair (11, 12)
    await act(async () => {
      resolveDxfCandidates({
        rows: [dxfCompare, dxfBase],
        total: 2,
        page: 1,
        pageSize: 50,
        hasMore: false,
        nextCursor: null,
      });
      await Promise.resolve();
    });

    expect(runBtn.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(runBtn);
    });
    expect(analyzeDiff).toHaveBeenCalledTimes(1);
    expect(analyzeDiff).toHaveBeenCalledWith({
      base_file_id: 11,
      compare_file_id: 12,
      drawing_kind: 'dxf_2d',
      save_session: true,
    });
  });

  it('supports keyboard crosshair navigation and Enter anchor placement on DrawingOverlayCanvas', () => {
    const onCanvasClick = vi.fn();
    render(
      <DrawingOverlayCanvas
        baseLabel="Base A.1"
        compareLabel="Compare B.1"
        pageNumber={1}
        markups={[] as Drawing2dMarkupRecord[]}
        onCanvasClick={onCanvasClick}
      />,
    );

    const stage = screen.getByTestId('drawing-canvas-stage');
    expect(stage.getAttribute('tabindex')).toBe('0');

    fireEvent.focus(stage);
    expect(screen.getByTestId('keyboard-anchor-crosshair')).toBeTruthy();

    fireEvent.keyDown(stage, { key: 'ArrowRight' });
    fireEvent.keyDown(stage, { key: 'ArrowRight' });
    fireEvent.keyDown(stage, { key: 'ArrowDown' });
    fireEvent.keyDown(stage, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(stage, { key: 'Enter' });

    expect(onCanvasClick).toHaveBeenCalledWith({
      x_ratio: 0.59,
      y_ratio: 0.55,
      page_number: 1,
    });
  });
});

describe('FE-P1-5 Dead Table Removal & Tree/Table Stable Rendering', () => {
  it('removes unused PlmEbomGridTable export from PlmBomTables', () => {
    expect('PlmEbomGridTable' in PlmBomTablesModule).toBe(false);
    expect(typeof PlmBomTablesModule.PlmPartsMasterTable).toBe('function');
  });

  it('isolates row hover locally in TaskWbsTable without rebuilding sibling rows', () => {
    const ledger: LedgerView = {
      order: <T extends { id: string }>(cols: T[]) => cols,
      visible: () => true,
      toggle: () => {},
      move: () => {},
      reset: () => {},
    } as unknown as LedgerView;

    const rows: IpdTaskTreeNode[] = [
      {
        id: 1,
        taskCode: 'TSK-001',
        title: '结构件评审',
        projectId: 'PRJ-1',
        taskType: 'design',
        phase: 'EVT',
        priority: 'P1',
        status: 'in_progress',
        assigneeName: 'Alice',
        ownerRole: 'ME',
        depth: 0,
        children: [],
      } as unknown as IpdTaskTreeNode,
      {
        id: 2,
        taskCode: 'TSK-002',
        title: 'PCBA 试产核验',
        projectId: 'PRJ-1',
        taskType: 'verify',
        phase: 'DVT',
        priority: 'P0',
        status: 'todo',
        assigneeName: 'Bob',
        ownerRole: 'EE',
        depth: 1,
        children: [],
      } as unknown as IpdTaskTreeNode,
    ];

    const collapsedIds = new Set<number>();
    const selectedIds = new Set<number>();
    const noop = () => {};

    const { container } = render(
      <TaskWbsTable
        ledger={ledger}
        loading={false}
        groupBy="none"
        visibleRows={rows}
        collapsedIds={collapsedIds}
        selectedIds={selectedIds}
        onToggleExpand={noop}
        onToggleSelect={noop}
        onToggleSelectAll={noop}
        onAddSubtask={noop}
        onEditTask={noop}
      />,
    );

    const trs = container.querySelectorAll('tbody tr');
    expect(trs.length).toBe(2);

    fireEvent.mouseEnter(trs[0]!);
    expect(trs[0]!.getAttribute('data-hovered')).toBe('true');
    expect(trs[1]!.getAttribute('data-hovered')).toBeNull();

    fireEvent.mouseLeave(trs[0]!);
    expect(trs[0]!.getAttribute('data-hovered')).toBeNull();
  });
});

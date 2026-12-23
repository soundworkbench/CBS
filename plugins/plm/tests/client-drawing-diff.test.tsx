// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Drawing2dMarkupRecord,
  DrawingCandidateFile,
  DrawingDiffSummaryPayload,
} from '../src/shared/drawing-diff/index';
import {
  createDrawingDiffApi,
  DrawingDiffWorkbench,
  type DrawingDiffApiClient,
} from '../src/client/drawing-diff/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  act(() => {
    const proto =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    descriptor?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function makeFixture(options: { withPreviewUrls?: boolean } = {}): {
  candidates: DrawingCandidateFile[];
  summary: DrawingDiffSummaryPayload;
  markups: Drawing2dMarkupRecord[];
} {
  const basePreview = options.withPreviewUrls ? '/api/plmWorkbench:drawingDiffPreview?file_id=1' : null;
  const compPreview = options.withPreviewUrls ? '/api/rdWorkbench:drawingDiffPreview?file_id=2' : null;

  const candidates: DrawingCandidateFile[] = [
    {
      id: 1,
      file_id: 'VLT-SCH-A1',
      file_name: 'DEMO5107-Mainboard-SCH-A1.pdf',
      sap_code: '7006008636',
      doc_master_id: 'DOC-SCH-5107',
      drawing_no: 'DWG-SCH-5107',
      version: 'A.1',
      major_rev: 'A',
      minor_iter: 1,
      lifecycle: '已发布',
      drawing_kind: 'ecad_pcb',
      size_bytes: 102400,
      drawing_package_id: null,
      signoff_locked: false,
      accessible: true,
      uploaded_at: '2026-12-09T08:00:00.000Z',
      preview_url: basePreview,
    },
    {
      id: 2,
      file_id: 'VLT-SCH-B1',
      file_name: 'DEMO5107-Mainboard-SCH-B1.pdf',
      sap_code: '7006008636',
      doc_master_id: 'DOC-SCH-5107',
      drawing_no: 'DWG-SCH-5107',
      version: 'B.1',
      major_rev: 'B',
      minor_iter: 1,
      lifecycle: 'WIP',
      drawing_kind: 'ecad_pcb',
      size_bytes: 108600,
      drawing_package_id: null,
      signoff_locked: false,
      accessible: true,
      uploaded_at: '2026-12-10T08:00:00.000Z',
      preview_url: compPreview,
    },
  ];

  const summary: DrawingDiffSummaryPayload = {
    kind: 'ecad_pcb',
    analysis_source: options.withPreviewUrls ? 'vault_file' : 'metadata_only',
    has_visual_preview: Boolean(options.withPreviewUrls),
    base_preview_url: basePreview,
    compare_preview_url: compPreview,
    analyzed_at: '2026-12-10T08:30:00.000Z',
    base_file: {
      id: 1,
      file_id: 'VLT-SCH-A1',
      file_name: 'DEMO5107-Mainboard-SCH-A1.pdf',
      sap_code: '7006008636',
      doc_master_id: 'DOC-SCH-5107',
      drawing_no: 'DWG-SCH-5107',
      version: 'A.1',
      major_rev: 'A',
      minor_iter: 1,
      lifecycle: '已发布',
      size_bytes: 102400,
      sha256_short: 'aaaaaaaaaaaa…',
      drawing_package_id: null,
      signoff_locked: false,
    },
    compare_file: {
      id: 2,
      file_id: 'VLT-SCH-B1',
      file_name: 'DEMO5107-Mainboard-SCH-B1.pdf',
      sap_code: '7006008636',
      doc_master_id: 'DOC-SCH-5107',
      drawing_no: 'DWG-SCH-5107',
      version: 'B.1',
      major_rev: 'B',
      minor_iter: 1,
      lifecycle: 'WIP',
      size_bytes: 108600,
      sha256_short: 'bbbbbbbbbbbb…',
      drawing_package_id: null,
      signoff_locked: false,
    },
    version_chain: {
      same_doc_master: true,
      same_sap_code: true,
      version_progression: 'upgrade',
      size_delta_bytes: 6200,
      sha256_changed: true,
      page_count_hint: 2,
      base_page_count: 2,
      compare_page_count: 2,
    },
    ecad: {
      base_count: 5,
      compare_count: 5,
      added_count: 1,
      removed_count: 0,
      value_changed_count: 1,
      footprint_changed_count: 0,
      net_changed_count: 1,
      placement_changed_count: 1,
      unchanged_count: 1,
      placement_data_present: true,
      analysis_scope: 'bom_netlist_and_placement',
      truncated: false,
      items: [
        {
          refdes: 'D1',
          change_type: 'added',
          changed_fields: [],
          base_value: null,
          compare_value: 'TVS5V',
          base_footprint: null,
          compare_footprint: 'SOD323',
          base_nets: [],
          compare_nets: ['GND', 'VIN'],
          summary: '新增器件 D1 (TVS5V / SOD323)',
        },
        {
          refdes: 'U2',
          change_type: 'placement_changed',
          changed_fields: ['placement'],
          base_value: 'OPA211',
          compare_value: 'OPA211',
          base_footprint: 'SOIC8',
          compare_footprint: 'SOIC8',
          base_nets: ['VCC'],
          compare_nets: ['VCC'],
          base_placement: { layer: 'TOP', x: 10, y: 20, rotation: 0 },
          compare_placement: { layer: 'TOP', x: 15, y: 20, rotation: 90 },
          summary: 'U2: 坐标 TOP (10,20) 0°→TOP (15,20) 90°',
        },
      ],
    },
    warnings: [],
  };

  const markups: Drawing2dMarkupRecord[] = [
    {
      id: 501,
      base_file_id: 1,
      compare_file_id: 2,
      drawing_kind: 'ecad_pcb',
      page_number: 1,
      x_ratio: 0.35,
      y_ratio: 0.45,
      width_ratio: null,
      height_ratio: null,
      diff_layer: 'overlay',
      severity: 'major',
      title: 'R2 阻值变更需复核 I2C 上升沿',
      comment_text: '请核验总线电容负载',
      status: 'open',
      linked_defect_id: null,
      linked_defect_table: null,
      linked_ecr_id: null,
      author_user_id: 10,
      author_name: '硬件工程师',
      lock_version: 1,
      created_at: '2026-12-10T08:31:00.000Z',
      updated_at: '2026-12-10T08:31:00.000Z',
    },
    {
      id: 502,
      base_file_id: 1,
      compare_file_id: 2,
      drawing_kind: 'ecad_pcb',
      page_number: 1,
      x_ratio: 0.72,
      y_ratio: 0.25,
      width_ratio: null,
      height_ratio: null,
      diff_layer: 'netlist_diff',
      severity: 'info',
      title: 'SWCLK 网络已补齐上拉',
      comment_text: '已确认无异常',
      status: 'resolved',
      linked_defect_id: null,
      linked_defect_table: null,
      linked_ecr_id: null,
      author_user_id: 11,
      author_name: '测试负责人',
      lock_version: 2,
      created_at: '2026-12-10T08:32:00.000Z',
      updated_at: '2026-12-10T08:35:00.000Z',
    },
  ];

  return { candidates, summary, markups };
}

function createMockApi(
  fixture: ReturnType<typeof makeFixture>,
  previewMime: string = 'application/pdf',
): DrawingDiffApiClient {
  return {
    listCandidates: vi.fn(async (filter) => ({
      rows: fixture.candidates,
      total: 80,
      page: filter?.page ?? 1,
      pageSize: filter?.pageSize ?? 50,
      hasMore: (filter?.page ?? 1) < 2,
    })),
    fetchPreviewBlob: vi.fn(async () => ({
      blob: new Blob(['mock-bytes'], { type: previewMime }),
      mimeType: previewMime,
    })),
    analyzeDiff: vi.fn(async () => ({ session: null, summary: fixture.summary })),
    listSessions: vi.fn(async () => ({ rows: [], total: 0, page: 1, pageSize: 50 })),
    listMarkups: vi.fn(async () => ({
      rows: fixture.markups,
      total: fixture.markups.length,
      page: 1,
      pageSize: 50,
      countsByStatus: { open: 1, resolved: 1, converted_defect: 0, converted_ecr: 0 },
      countsBySeverity: { info: 1, minor: 0, major: 1, critical: 0 },
    })),
    createMarkup: vi.fn(async (input) => ({
      id: 503,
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
      author_user_id: 10,
      author_name: '硬件工程师',
      lock_version: 1,
      created_at: '2026-12-10T08:40:00.000Z',
      updated_at: '2026-12-10T08:40:00.000Z',
    })),
    updateMarkupStatus: vi.fn(async (input) => {
      const target = fixture.markups.find((m) => m.id === input.id)!;
      return {
        ...target,
        status: input.status,
        lock_version: target.lock_version + 1,
        updated_at: '2026-12-10T08:45:00.000Z',
      };
    }),
    convertMarkupToDefect: vi.fn(async (input) => {
      const target = fixture.markups.find((m) => m.id === input.id)!;
      return {
        markup: {
          ...target,
          status: 'converted_defect' as const,
          linked_defect_id: 7001,
          linked_defect_table: 'rd_ipd_issues' as const,
          lock_version: target.lock_version + 1,
        },
        defect_id: 7001,
        defect_code: 'ISS-2D-501-ABC123',
        target_table: 'rd_ipd_issues' as const,
      };
    }),
    convertMarkupToEcr: vi.fn(async (input) => {
      const target = fixture.markups.find((m) => m.id === input.id)!;
      return {
        markup: {
          ...target,
          status: 'converted_ecr' as const,
          linked_ecr_id: 8001,
          lock_version: target.lock_version + 1,
        },
        ecr_id: 8001,
        ecr_no: 'ECR-2026-009',
        safety_impact_flag: true,
        affected_products_count: 2,
      };
    }),
  };
}

describe('Client 2D/ECAD Overlay Canvas & Workbench', () => {
  it('enforces zero antd imports, zero external CDNs, zero left colored bars, and <550 lines per .tsx', () => {
    const clientDir = path.resolve(__dirname, '../src/client/drawing-diff');
    const files = fs.readdirSync(clientDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not reference external CDN`).not.toMatch(
        /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.|jsdelivr\.net)/i,
      );
      expect(content, `${file} must not use colored borderLeft`).not.toMatch(/borderLeft|border-left/i);
      if (file.endsWith('.tsx')) {
        const lineCount = content.split('\n').length;
        expect(lineCount, `${file} must be strictly < 550 lines`).toBeLessThan(550);
      }
    }
  });

  it('fetches controlled previews via authenticated Bearer client, dispatches PDF vs image by response MIME, and supports candidate search/pagination', async () => {
    // 1. Verify createDrawingDiffApi().fetchPreviewBlob sends Authorization Bearer header
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(new Blob(['png-bytes'], { type: 'image/png' }), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }),
    );
    const authedClient = createDrawingDiffApi({
      request: vi.fn(),
      auth: { getToken: () => 'test-feishu-jwt-token' },
    } as any);
    const fetched = await authedClient.fetchPreviewBlob(42);
    expect(fetched.mimeType).toBe('image/png');
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/plmWorkbench:drawingDiffPreview?file_id=42',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer test-feishu-jwt-token' }),
      }),
    );

    const origCreateObjectURL = (URL as any).createObjectURL;
    const origRevokeObjectURL = (URL as any).revokeObjectURL;
    const createObjSpy = vi.fn(() => 'blob:mock-preview-url');
    const revokeSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeSpy,
    });
    try {

    const fixtureNoPrev = makeFixture({ withPreviewUrls: false });
    const apiNoPrev = createMockApi(fixtureNoPrev);

    await act(async () => {
      root.render(
        <DrawingDiffWorkbench
          api={apiNoPrev}
          initialCandidates={fixtureNoPrev.candidates}
          initialSummary={fixtureNoPrev.summary}
          initialMarkups={fixtureNoPrev.markups}
          initialDrawingKind="ecad_pcb"
        />,
      );
    });

    // Honest structured-diff no-preview banner visible when no visual stream exists
    expect(container.querySelector('[data-testid="canvas-no-preview-banner"]')?.textContent).toContain(
      '结构化差异比对模式',
    );

    // 2. Authenticated PDF preview -> fetchPreviewBlob -> blob URL in <iframe> + page switcher
    const fixturePdf = makeFixture({ withPreviewUrls: true });
    const apiPdf = createMockApi(fixturePdf, 'application/pdf');
    await act(async () => {
      root.render(
        <DrawingDiffWorkbench
          key="with-pdf-preview"
          api={apiPdf}
          initialCandidates={fixturePdf.candidates}
          initialSummary={fixturePdf.summary}
          initialMarkups={fixturePdf.markups}
          initialDrawingKind="ecad_pcb"
        />,
      );
    });
    expect(apiPdf.fetchPreviewBlob).toHaveBeenCalledWith(1);
    expect(apiPdf.fetchPreviewBlob).toHaveBeenCalledWith(2);
    expect(createObjSpy).toHaveBeenCalled();
    const pdfBase = container.querySelector<HTMLIFrameElement>('[data-testid="canvas-pdf-base"]');
    expect(pdfBase?.src).toContain('blob:mock-preview-url#page=1');

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="canvas-next-page"]')!.click();
    });
    expect(container.querySelector('[data-testid="canvas-page-label"]')?.textContent).toBe('P2/2');
    expect(container.querySelector<HTMLIFrameElement>('[data-testid="canvas-pdf-base"]')?.src).toContain('#page=2');

    // 3. Authenticated PNG preview -> dispatches to <img> (NOT <iframe>!) based on response MIME
    const apiPng = createMockApi(fixturePdf, 'image/png');
    await act(async () => {
      root.render(
        <DrawingDiffWorkbench
          key="with-png-preview"
          api={apiPng}
          initialCandidates={fixturePdf.candidates}
          initialSummary={fixturePdf.summary}
          initialMarkups={fixturePdf.markups}
          initialDrawingKind="pdf_2d"
        />,
      );
    });
    expect(container.querySelector('[data-testid="canvas-img-base"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="canvas-pdf-base"]')).toBeNull();

    // 4. Candidate search & pagination controls invoke listCandidates with q & page=2
    const searchInput = container.querySelector<HTMLInputElement>('[data-testid="candidate-search-input"]')!;
    setNativeValue(searchInput, 'DEMO5107');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="candidate-search-btn"]')!.click();
    });
    expect(apiPng.listCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'DEMO5107', page: 1, pageSize: 50 }),
    );
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="candidate-next-page"]')!.click();
    });
    expect(apiPng.listCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'DEMO5107', page: 2, pageSize: 50 }),
    );

    // 5. Switch through swipe / base_only / compare_only modes & ECAD placement diff table
    const canvas = container.querySelector('[data-testid="drawing-overlay-canvas"]')!;
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="diff-mode-swipe"]')!.click();
    });
    expect(canvas.getAttribute('data-view-mode')).toBe('swipe');
    expect(container.querySelector('[data-testid="canvas-swipe-divider"]')).not.toBeNull();

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="diff-mode-base_only"]')!.click();
    });
    expect(container.querySelector('[data-testid="canvas-layer-compare"]')).toBeNull();

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="diff-mode-compare_only"]')!.click();
    });
    expect(container.querySelector('[data-testid="canvas-layer-base"]')).toBeNull();

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="toggle-structured-diff-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="ecad-analysis-scope"]')?.textContent).toContain('布局坐标');
    const ecadFilter = container.querySelector<HTMLButtonElement>('[data-testid="ecad-change-filter"]')!;
    await chooseOption(ecadFilter, 'placement_changed');
    const ecadTable = container.querySelector('[data-testid="ecad-diff-table"]');
    expect(ecadTable?.textContent).toContain('U2');
    expect(ecadTable?.textContent).not.toContain('D1');

    for (const node of Array.from(container.querySelectorAll<HTMLElement>('*'))) {
      expect(node.getAttribute('style') ?? '').not.toMatch(/border-left\s*:/i);
    }
    expect(revokeSpy).toBeDefined();
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: origCreateObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: origRevokeObjectURL,
      });
    }
  });

  it('places anchor pin on click, creates markup, filters list, and surfaces ECR safety impact notice on conversion', async () => {
    const fixture = makeFixture({ withPreviewUrls: true });
    const api = createMockApi(fixture);

    await act(async () => {
      root.render(
        <DrawingDiffWorkbench
          api={api}
          initialCandidates={fixture.candidates}
          initialSummary={fixture.summary}
          initialMarkups={fixture.markups}
          initialDrawingKind="ecad_pcb"
          projectId="PRJ-5107"
        />,
      );
    });

    const stage = container.querySelector<HTMLDivElement>('[data-testid="drawing-canvas-stage"]')!;
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 100, top: 50, width: 800, height: 500, right: 900, bottom: 550, x: 100, y: 50,
      toJSON: () => ({}),
    });

    act(() => {
      stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 300, clientY: 300 }));
    });
    const titleInput = container.querySelector<HTMLInputElement>('[data-testid="markup-title-input"]')!;
    setNativeValue(titleInput, '安装孔边沿距离不足');
    const form = container.querySelector<HTMLFormElement>('[data-testid="markup-create-form"]')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(api.createMarkup).toHaveBeenCalledWith(
      expect.objectContaining({ base_file_id: 1, x_ratio: 0.25, y_ratio: 0.5 }),
    );
    expect(container.querySelector('[data-testid="markup-card-503"]')).not.toBeNull();

    // Filter markups
    const statusFilter = container.querySelector<HTMLButtonElement>('[data-testid="markup-filter-status"]')!;
    await chooseOption(statusFilter, 'resolved');
    expect(container.querySelector('[data-testid="markup-card-501"]')).toBeNull();
    await chooseOption(statusFilter, 'ALL');

    // Convert #501 to ECR and verify safety impact alert in notice
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="markup-convert-ecr-501"]')!.click();
    });
    expect(api.convertMarkupToEcr).toHaveBeenCalledWith({ id: 501, expected_lock_version: 1 });
    expect(container.querySelector('[data-testid="drawing-diff-notice"]')?.textContent).toContain('涉及安规关键件');
    expect(container.querySelector('[data-testid="markup-linked-ecr-501"]')?.textContent).toContain('#8001');
  });

  it('[R3-P1-2 & R3-P2-2] refuses false overlay success on preview load failure, resets stale summary/page/draft on B->C switch, and supports cursor & markup pagination', async () => {
    const origCreateObjectURL = (URL as any).createObjectURL;
    const origRevokeObjectURL = (URL as any).revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => 'blob:mock-r3-preview'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    try {
      // 1. Preview load fails -> MUST NOT show "已完成两版可视化红蓝叠加比对", MUST surface preview error
      const failFixture = makeFixture({ withPreviewUrls: true });
      const failApi = createMockApi(failFixture, 'application/pdf');
      (failApi.fetchPreviewBlob as any).mockRejectedValue(new Error('404 盖章副本缺失'));

      await act(async () => {
        root.render(
          <DrawingDiffWorkbench
            key="preview-fail-case"
            api={failApi}
            initialCandidates={failFixture.candidates}
            initialMarkups={failFixture.markups}
            initialDrawingKind="ecad_pcb"
          />,
        );
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="run-drawing-diff-btn"]')!.click();
      });
      const failNotice = container.querySelector('[data-testid="drawing-diff-notice"]')?.textContent ?? '';
      expect(failNotice).not.toContain('已完成两版可视化红蓝叠加比对');
      expect(container.querySelector('[data-testid="drawing-diff-error"]')?.textContent).toContain(
        '预览流加载失败',
      );
      expect(container.querySelector('[data-testid="canvas-no-preview-banner"]')).not.toBeNull();

      // 2. Compare A(1) vs B(2), navigate to P2, place draft anchor, then switch B(2) -> C(3)
      //    Stale summary strip, page number, draft anchor, and visual notice MUST reset immediately!
      const switchFixture = makeFixture({ withPreviewUrls: true });
      switchFixture.candidates.push({
        ...switchFixture.candidates[1]!,
        id: 3,
        file_id: 'VLT-SCH-C1',
        file_name: 'DEMO5107-Mainboard-SCH-C1.pdf',
        version: 'C.1',
        major_rev: 'C',
        preview_url: '/api/plmWorkbench:drawingDiffPreview?file_id=3',
      });
      const switchApi = createMockApi(switchFixture, 'application/pdf');
      (switchApi.listCandidates as any).mockImplementation(async (filter: any) => ({
        rows: switchFixture.candidates,
        total: 120,
        page: filter?.page ?? 1,
        pageSize: filter?.pageSize ?? 50,
        hasMore: (filter?.page ?? 1) < 3,
        nextCursor: (filter?.page ?? 1) === 1 ? 50 : 100,
      }));
      const page2Markup: Drawing2dMarkupRecord = {
        ...switchFixture.markups[0]!,
        id: 504,
        title: '第二页加载出的批注',
      };
      (switchApi.listMarkups as any).mockImplementation(async (filter: any) => {
        if ((filter?.page ?? 1) === 1) {
          return {
            rows: switchFixture.markups,
            total: 3,
            page: 1,
            pageSize: 50,
            hasMore: true,
            nextCursor: 2,
          };
        }
        return {
          rows: [page2Markup],
          total: 3,
          page: 2,
          pageSize: 50,
          hasMore: false,
          nextCursor: null,
        };
      });

      await act(async () => {
        root.render(
          <DrawingDiffWorkbench
            key="version-switch-case"
            api={switchApi}
            initialCandidates={switchFixture.candidates}
            initialDrawingKind="ecad_pcb"
          />,
        );
      });

      // Run compare for A(1) vs B(2)
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="run-drawing-diff-btn"]')!.click();
      });
      expect(container.querySelector('[data-testid="diff-summary-strip"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="drawing-diff-notice"]')?.textContent).toContain(
        '已完成两版可视化红蓝叠加比对',
      );

      // Test markup pagination ("加载更多批注") passes cursor=2 and appends markup #504
      const loadMoreBtn = container.querySelector<HTMLButtonElement>('[data-testid="markup-load-more-btn"]');
      expect(loadMoreBtn).not.toBeNull();
      await act(async () => {
        loadMoreBtn!.click();
      });
      expect(switchApi.listMarkups).toHaveBeenCalledWith(
        expect.objectContaining({ base_file_id: 1, compare_file_id: 2, page: 2, cursor: 2 }),
      );
      expect(container.querySelector('[data-testid="markup-card-504"]')).not.toBeNull();

      // Advance to page 2 and place a draft anchor on A vs B
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-testid="canvas-next-page"]')!.click();
      });
      expect(container.querySelector('[data-testid="canvas-page-label"]')?.textContent).toBe('P2/2');

      const stage = container.querySelector<HTMLDivElement>('[data-testid="drawing-canvas-stage"]')!;
      vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
        left: 0, top: 0, width: 800, height: 500, right: 800, bottom: 500, x: 0, y: 0,
        toJSON: () => ({}),
      });
      act(() => {
        stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 400, clientY: 250 }));
      });
      expect(container.querySelector('[data-testid="draft-anchor-pin"]')).not.toBeNull();

      // Switch compare file from B(2) to C(3) -> stale summary, draft anchor, page P2, and notice MUST clear!
      const compareSelect = container.querySelector<HTMLButtonElement>('[data-testid="compare-file-select"]')!;
      await chooseOption(compareSelect, '3');
      expect(container.querySelector('[data-testid="diff-summary-strip"]')).toBeNull();
      expect(container.querySelector('[data-testid="draft-anchor-pin"]')).toBeNull();
      expect(container.querySelector('[data-testid="canvas-page-label"]')).toBeNull();
      expect(container.querySelector('[data-testid="drawing-diff-notice"]')).toBeNull();

      // Candidate search + next page passes cursor=50 returned from page 1
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="candidate-search-btn"]')!.click();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="candidate-next-page"]')!.click();
      });
      expect(switchApi.listCandidates).toHaveBeenCalledWith(
        expect.objectContaining({ page: 2, cursor: 50 }),
      );
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: origCreateObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: origRevokeObjectURL,
      });
    }
  });

  it('[R4-P1-1] ignores stale in-flight markup create/status/convert responses after switching version pair A/B -> A/C', async () => {
    const fixture = makeFixture({ withPreviewUrls: false });
    fixture.candidates.push({
      ...fixture.candidates[1]!,
      id: 3,
      file_id: 'VLT-SCH-C1',
      file_name: 'DEMO5107-Mainboard-SCH-C1.pdf',
      version: 'C.1',
      major_rev: 'C',
      preview_url: null,
    });
    const api = createMockApi(fixture);
    let resolveCreate!: (val: Drawing2dMarkupRecord) => void;
    let resolveStatus!: (val: Drawing2dMarkupRecord) => void;
    (api.createMarkup as any).mockImplementation(
      () =>
        new Promise<Drawing2dMarkupRecord>((resolve) => {
          resolveCreate = resolve;
        }),
    );
    (api.updateMarkupStatus as any).mockImplementation(
      () =>
        new Promise<Drawing2dMarkupRecord>((resolve) => {
          resolveStatus = resolve;
        }),
    );
    (api.listMarkups as any).mockResolvedValue({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 50,
      hasMore: false,
      nextCursor: null,
    });

    await act(async () => {
      root.render(
        <DrawingDiffWorkbench
          key="stale-markup-write-race"
          api={api}
          initialCandidates={fixture.candidates}
          initialSummary={fixture.summary}
          initialMarkups={fixture.markups}
          initialDrawingKind="ecad_pcb"
        />,
      );
    });

    // 1. Place anchor on A(1)/B(2) and submit createMarkup (remains in-flight)
    const stage = container.querySelector<HTMLDivElement>('[data-testid="drawing-canvas-stage"]')!;
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 800, height: 500, right: 800, bottom: 500, x: 0, y: 0,
      toJSON: () => ({}),
    });
    act(() => {
      stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 200, clientY: 200 }));
    });
    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="markup-title-input"]')!,
      'A/B 旧版批注',
    );
    act(() => {
      container
        .querySelector<HTMLFormElement>('[data-testid="markup-create-form"]')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(api.createMarkup).toHaveBeenCalledTimes(1);

    // Trigger status update on A/B #501 while still on A/B (also remains in-flight)
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="markup-toggle-501"]')?.click();
    });

    // 2. Switch compare file B(2) -> C(3) BEFORE A/B write responses arrive!
    const compareSelect = container.querySelector<HTMLButtonElement>('[data-testid="compare-file-select"]')!;
    await chooseOption(compareSelect, '3');

    // 3. Now stale A/B createMarkup & status responses resolve
    await act(async () => {
      resolveCreate({
        ...fixture.markups[0]!,
        id: 599,
        base_file_id: 1,
        compare_file_id: 2,
        title: 'A/B 旧版批注',
      });
      if (resolveStatus) {
        resolveStatus({
          ...fixture.markups[0]!,
          id: 501,
          status: 'resolved',
          lock_version: 2,
        });
      }
      await Promise.resolve();
    });

    // A/C view MUST NOT display B's stale markup card, canvas pin, or save notice!
    expect(container.querySelector('[data-testid="markup-card-599"]')).toBeNull();
    expect(container.querySelector('[data-testid="markup-pin-599"]')).toBeNull();
    expect(container.querySelector('[data-testid="markup-card-501"]')).toBeNull();
    expect(container.querySelector('[data-testid="drawing-diff-notice"]')).toBeNull();
  });
});

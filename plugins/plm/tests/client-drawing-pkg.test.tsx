// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DrawingPackage,
  DrawingPackageDetailResponse,
} from '../src/shared/drawing-pkg/index.js';
import {
  downloadDrawingFileBlob,
  uploadDrawingFile,
  DrawingPackagesView,
  PackageSignoffDrawer,
} from '../src/client/drawing-pkg/index.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FORBIDDEN_TERM = '\u95e8\u7981';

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

const SAMPLE_PACKAGES: DrawingPackage[] = [
  {
    id: 1,
    package_code: 'DP-LAB4380-V0.3',
    product_code: 'LAB4380',
    product_name: 'LAB4380 测量设备',
    package_name: 'LAB4380 试产结构图纸包',
    version: 'V0.3',
    stage_stamp: 'trial',
    status: 'in_signoff',
    craft_folders: ['压铸件', '机加工件', '钣金件', '装配图'],
    file_count: 24,
    owner_user_id: 'uid-me-01',
    owner_name: '结构工程师',
    created_by_user_id: 'uid-me-01',
    signoff_round: 1,
    sign_before_download: true,
    lock_version: 2,
  },
  {
    id: 2,
    package_code: 'DP-LAB1692-V1.0',
    product_code: 'LAB1692',
    product_name: 'LAB1692 产线听音仪',
    package_name: 'LAB1692 量产受控图纸包',
    version: 'V1.0',
    stage_stamp: 'formal',
    status: 'released',
    craft_folders: ['注塑件', '外购标准件', '装配图'],
    file_count: 18,
    owner_user_id: 'uid-me-02',
    owner_name: '结构主管',
    created_by_user_id: 'uid-me-02',
    signoff_round: 1,
    sign_before_download: true,
    lock_version: 5,
    released_at: '2026-12-10T08:00:00.000Z',
  },
  {
    id: 3,
    package_code: 'DP-LAB7270-V1.01',
    product_code: 'LAB7270',
    product_name: 'LAB7270 声暴露计',
    package_name: 'LAB7270 打样验证结构包',
    version: 'V1.01',
    stage_stamp: 'sample',
    status: 'draft',
    craft_folders: ['机加工件', '硅胶件'],
    file_count: 6,
    owner_user_id: 'uid-me-03',
    owner_name: '结构工程师',
    created_by_user_id: 'uid-me-03',
    signoff_round: 0,
    sign_before_download: true,
    lock_version: 1,
  },
];

function makeDetail(pkg: DrawingPackage): DrawingPackageDetailResponse {
  const files = [
    {
      file_id: 'DRW-001',
      file_name: `${pkg.product_code}-FRONT-SHELL.pdf`,
      sap_code: '7019998766',
      version: 'R0.3',
      size_bytes: 184320,
      sha256: 'abc123',
      storage_key: `drawing-packages/${pkg.package_code}/front.pdf`,
      lifecycle: 'WIP',
      uploaded_by: '结构工程师',
      drawing_package_id: pkg.package_code,
      craft_subfolder: '压铸件',
      drawing_no: `${pkg.product_code}-DWG-001`,
      cad_format: 'pdf',
      stamp_level: 'trial' as const,
      stamped_storage_path: `stamped/${pkg.package_code}/DRW-001-trial.pdf`,
      signoff_locked: false,
      legacy_source_id: 'fixture_1001',
    },
    {
      file_id: 'DRW-002',
      file_name: `${pkg.product_code}-MAIN-ASM.step`,
      sap_code: '7019998765',
      version: 'R0.3',
      size_bytes: 2048000,
      sha256: 'def456',
      storage_key: `drawing-packages/${pkg.package_code}/asm.step`,
      lifecycle: 'WIP',
      uploaded_by: '结构工程师',
      drawing_package_id: pkg.package_code,
      craft_subfolder: '装配图',
      drawing_no: `${pkg.product_code}-ASM-001`,
      cad_format: 'step',
      stamp_level: 'none' as const,
      stamped_storage_path: null,
      signoff_locked: false,
      legacy_source_id: 'fixture_1002',
    },
  ];
  return {
    package: pkg,
    signoffs: [
      {
        id: 10,
        package_id: pkg.package_code,
        round: 1,
        signer_role: '结构主管',
        signer_user_id: 'uid-lead-01',
        signer_name: '结构主管',
        decision: 'approved',
        comment: '结构尺寸无异常',
        signed_at: '2026-12-10T09:15:00.000Z',
      },
      {
        id: 11,
        package_id: pkg.package_code,
        round: 1,
        signer_role: '品质部',
        signer_user_id: 'uid-qa-02',
        signer_name: '品质工程师',
        decision: 'pending',
        comment: null,
        signed_at: null,
      },
    ],
    files,
    craft_tree: [
      { folder_name: '压铸件', file_count: 1, files: [files[0]] },
      { folder_name: '装配图', file_count: 1, files: [files[1]] },
    ],
    download_allowed: true,
    download_reason: 'wip_owner_reviewer_inspection',
  };
}

function assertZeroColoredLeftBorderBars(el: HTMLElement) {
  const allNodes = [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))];
  for (const node of allNodes) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle).not.toMatch(/border-left\s*:\s*[234]px/i);
    expect(node.style.borderLeftWidth).not.toMatch(/^[234]px$/);
  }
}

describe('PLM Drawing Packages Client UI (soundworkbench 2.0 + P2-14/15/16 Hardening)', () => {
  it('renders product explorer, single search box, 6px status dots, lock badges, and prevents stale A->B detail races (P2-16)', async () => {
    let resolveA!: (val: DrawingPackageDetailResponse) => void;
    let resolveB!: (val: DrawingPackageDetailResponse) => void;
    const onFetchDetail = vi.fn((code: string) => {
      if (code === 'DP-LAB4380-V0.3') {
        return new Promise<DrawingPackageDetailResponse>((r) => {
          resolveA = r;
        });
      }
      return new Promise<DrawingPackageDetailResponse>((r) => {
        resolveB = r;
      });
    });

    await act(async () => {
      root.render(
        <DrawingPackagesView initialPackages={SAMPLE_PACKAGES} onFetchDetail={onFetchDetail} />,
      );
    });

    await vi.waitFor(() => {
      expect(container.querySelector('button[data-record-id="DP-LAB4380-V0.3"]')).not.toBeNull();
    });

    expect(container.querySelector('[data-slot="collection-view"]')).not.toBeNull();
    expect(container.querySelectorAll('input[type="search"]')).toHaveLength(1);
    expect(container.querySelectorAll('[role="radiogroup"][aria-label="视图切换"] [role="radio"]')).toHaveLength(2);
    expect(container.textContent).toContain('草稿');
    expect(container.textContent).toContain('会签中');
    expect(container.textContent).toContain('已签发');
    expect(container.textContent).toContain('会签后可下载');
    expect(container.textContent).toContain('已盖受控红章');

    const dots = container.querySelectorAll<HTMLElement>('[data-status-dot="true"]');
    expect(dots.length).toBeGreaterThanOrEqual(3);
    for (const dot of Array.from(dots)) {
      expect(dot.style.width).toBe('6px');
      expect(dot.style.height).toBe('6px');
    }

    // Fast A -> B click; B resolves first, then stale A resolves later -> drawer must keep B!
    const rowA = container.querySelector<HTMLButtonElement>('button[data-record-id="DP-LAB4380-V0.3"]')!;
    const rowB = container.querySelector<HTMLButtonElement>('button[data-record-id="DP-LAB1692-V1.0"]')!;

    await act(async () => {
      rowA.click();
      rowB.click();
    });
    await act(async () => {
      resolveB(makeDetail(SAMPLE_PACKAGES[1]));
    });
    await act(async () => {
      resolveA(makeDetail(SAMPLE_PACKAGES[0]));
    });

    const drawer = container.querySelector('[data-drawing-pkg-drawer="true"]')!;
    expect(drawer.getAttribute('aria-modal')).toBe('true');
    expect(drawer.textContent).toContain('DP-LAB1692-V1.0');
    expect(drawer.textContent).not.toContain('DP-LAB4380-V0.3');

    assertZeroColoredLeftBorderBars(container);
    expect(container.textContent ?? '').not.toContain(FORBIDDEN_TERM);
  });

  it('preserves comment on failed decision, supports Escape-to-close, and sends auth headers on blob download (P2-14, P2-15)', async () => {
    const onClose = vi.fn();
    const onDecideFail = vi.fn().mockResolvedValue(false);
    const detail = makeDetail(SAMPLE_PACKAGES[0]);

    await act(async () => {
      root.render(
        <PackageSignoffDrawer
          detail={detail}
          open={true}
          onClose={onClose}
          onDecideSignoff={onDecideFail}
        />,
      );
    });

    const textarea = container.querySelector<HTMLTextAreaElement>('textarea[data-signoff-comment-input="true"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(textarea, '公差需二次确认');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-signoff-approve-btn="true"]')!.click();
    });
    expect(onDecideFail).toHaveBeenCalledWith('DP-LAB4380-V0.3', 'approved', '公差需二次确认');
    // Comment preserved when submission returned false!
    expect(textarea.value).toBe('公差需二次确认');

    const drawerEl = container.querySelector<HTMLElement>('[data-drawing-pkg-drawer="true"]')!;
    await act(async () => {
      drawerEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    const cancelDiscardBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '继续编辑',
    )!;
    expect(cancelDiscardBtn).toBeTruthy();
    await act(async () => {
      cancelDiscardBtn.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(textarea.value).toBe('公差需二次确认');
    await act(async () => {
      drawerEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    const confirmDiscardBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '放弃并关闭',
    )!;
    expect(confirmDiscardBtn).toBeTruthy();
    await act(async () => {
      confirmDiscardBtn.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // P2-14: Authenticated blob download includes Authorization & X-Role headers
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(new Blob(['%PDF-1.7'], { type: 'application/pdf' }), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      }),
    );
    const res = await downloadDrawingFileBlob('DP-LAB4380-V0.3', 'DRW-001', {
      token: 'test-token-123',
      role: 'rd_engineer',
      fetcher: mockFetch as any,
    });
    expect(res.contentType).toBe('application/pdf');
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/plmWorkbench:drawingPkgDownload?package_code=DP-LAB4380-V0.3&file_id=DRW-001',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token-123',
          'X-Role': 'rd_engineer',
        }),
      }),
    );

    assertZeroColoredLeftBorderBars(container);
  });

  it('displays error alert when list fetch fails (P2-16) and passes static visual/compliance checks', async () => {
    const failingFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'HTTP_500', message: '后端服务暂不可用' }), {
        status: 500,
      }),
    );

    await act(async () => {
      root.render(<DrawingPackagesView apiConfig={{ fetcher: failingFetch as any }} />);
    });

    const errEl = container.querySelector('[role="alert"]');
    expect(errEl).not.toBeNull();
    expect(errEl?.textContent).toContain('后端服务暂不可用');
    assertZeroColoredLeftBorderBars(container);

    const clientDir = path.resolve(__dirname, '../src/client/drawing-pkg');
    const files = fs.readdirSync(clientDir).filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content).not.toMatch(/border-left\s*:\s*[234]px/i);
      expect(content).not.toMatch(/borderLeft\s*:\s*['"`][234]px/i);
      expect(content).not.toMatch(/from\s+['"]antd['"]/);
      expect(content).not.toMatch(/<select[\s>]/i);
      expect(content).not.toContain(FORBIDDEN_TERM);
    }
  });

  it('requests the next server page and resets offset on product selection', async () => {
    const fetcher = vi.fn(async (url: RequestInfo | URL) => {
      const params = new URL(String(url), 'https://example.invalid').searchParams;
      const second = params.get('offset') === '50';
      const selected = params.get('product_code') === 'LAB1692';
      return new Response(JSON.stringify({ data: {
        items: [SAMPLE_PACKAGES[second || selected ? 1 : 0]],
        total: selected ? 1 : 51,
        productCounts: [
          { code: 'LAB4380', count: 50, name: '样机' },
          { code: 'LAB1692', count: 1, name: '设备' },
        ],
        craftFolders: ['装配图'],
      } }));
    });
    await act(async () => {
      root.render(<DrawingPackagesView apiConfig={{ fetcher }} />);
    });
    await vi.waitFor(() => {
      expect(container.querySelector('nav[aria-label="受控图纸包分页"]')).not.toBeNull();
      expect(container.querySelector('[data-record-id]')).not.toBeNull();
    });
    const nav = container.querySelector('nav[aria-label="受控图纸包分页"]')!;
    const next = Array.from(nav.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === '下一页')!;
    expect(container.textContent).toContain('共 51 条');
    expect(container.querySelector('[data-product-filter="LAB4380"]')?.textContent).toContain('50');
    await act(async () => { next.click(); });
    expect(String(fetcher.mock.calls[1][0])).toContain('offset=50');
    await vi.waitFor(() => {
      expect(container.textContent).toContain(SAMPLE_PACKAGES[1].package_name);
    });
    expect(next.disabled).toBe(true);
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-product-filter="LAB1692"]')!.click(); });
    expect(String(fetcher.mock.calls[2][0])).toContain('product_code=LAB1692');
    expect(String(fetcher.mock.calls[2][0])).toContain('offset=0');
    expect(container.textContent).toContain('共 1 条');
    expect(container.querySelectorAll('select')).toHaveLength(0);
  });

  it('sends bounded vault chunks with a package target instead of a whole-file request', async () => {
    const actions: string[] = [];
    const drawing = { drawing_package_id: 'DP-DEMO', craft_subfolder: 'PCB', expected_lock_version: 3 };
    const file = new File([new Uint8Array(26 * 1024 * 1024)], 'board.brd');
    const fetcher: typeof fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body));
      const action = String(url).split(':').pop()!;
      actions.push(action);
      expect(String(init?.body).length).toBeLessThan(3 * 1024 * 1024);
      expect(body).not.toHaveProperty('content_base64');
      if (action === 'plmVaultUploadInit') {
        expect(body).toMatchObject({ totalSize: file.size, totalChunks: 13, drawing });
      } else {
        expect(body.uploadId).toBe('demo-session');
        if (action === 'plmVaultUploadChunk') expect(body.chunkIndex).toBe(actions.length - 2);
      }
      return new Response(JSON.stringify({ data: { uploadId: 'demo-session', chunkSize: 2 * 1024 * 1024 } }));
    };
    await uploadDrawingFile({ file, productCode: 'DEMO', drawing }, { fetcher });
    expect(actions).toEqual(['plmVaultUploadInit', ...Array(13).fill('plmVaultUploadChunk'), 'plmVaultUploadComplete']);
  });

  it('supports hardware drawing package template and discipline/purpose RdSelect filters with zero bare select elements', async () => {
    const mixedPackages: DrawingPackage[] = [
      ...SAMPLE_PACKAGES,
      {
        id: 4,
        package_code: 'DP-HW-DEMO-V0.1',
        product_code: 'HW9001',
        product_name: 'HW9001 采集主板',
        package_name: 'HW9001 硬件图档包',
        version: 'V0.1',
        stage_stamp: 'sample',
        status: 'draft',
        craft_folders: ['原理图', 'PCB', 'Gerber', '装配与坐标', '制板要求'],
        file_count: 5,
        owner_user_id: 'uid-hw-01',
        owner_name: '硬件工程师',
        created_by_user_id: 'uid-hw-01',
        signoff_round: 0,
        sign_before_download: true,
        lock_version: 1,
      },
    ];

    await act(async () => {
      root.render(<DrawingPackagesView initialPackages={mixedPackages} />);
    });

    // Zero bare <select> elements
    expect(container.querySelectorAll('select').length).toBe(0);

    // CollectionView standard discipline & purpose pinned filters + ModeSwitch exist
    expect(container.querySelector('[data-filter="discipline"]')).not.toBeNull();
    expect(container.querySelector('[data-filter="purpose"]')).not.toBeNull();
    const cardsRadio = container.querySelector<HTMLButtonElement>('[role="radio"][aria-label="卡片视图"]');
    expect(cardsRadio).not.toBeNull();
    await act(async () => {
      cardsRadio?.click();
    });
    expect(container.querySelector('.sw-rc-grid')).not.toBeNull();

    // Open create modal and verify template selector exists with zero bare <select>
    const newBtn = container.querySelector<HTMLButtonElement>('[data-drawing-pkg-new-btn="true"]');
    expect(newBtn).not.toBeNull();
    await act(async () => {
      newBtn?.click();
    });
    const tplTrigger = container.querySelector('[data-dp-input="folder_template"]');
    expect(tplTrigger).not.toBeNull();
    expect(tplTrigger?.getAttribute('role')).toBe('combobox');
    // Radix Select inside <form> renders aria-hidden bubble <select>; zero visible/bare <select>
    expect(container.querySelectorAll('select:not([aria-hidden="true"])').length).toBe(0);
  });
});

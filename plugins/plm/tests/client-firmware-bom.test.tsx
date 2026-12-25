// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { waitFor } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FirmwareListResponse,
  FirmwareReleaseRecord,
  HwFwCompatListResponse,
  ProductSoftwareBomResponse,
} from '../src/shared/firmware-bom/index';
import {
  createFirmwareBomApi,
  FirmwareBomApiError,
  FirmwareBomPanel,
  type FirmwareBomApiClient,
} from '../src/client/firmware-bom/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHA_DSP = 'a1b2c3d4'.repeat(8);
const SHA_MCU = 'f0e1d2c3'.repeat(8);
const SHA_NEW = '12345678'.repeat(8);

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

function assertNoColoredBorderLeft(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('*');
  for (const node of all) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle, 'DOM inline style must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

function makeFixtureData(): {
  fwList: FirmwareListResponse;
  compatList: HwFwCompatListResponse;
  productBom: ProductSoftwareBomResponse;
} {
  const fwDraft: FirmwareReleaseRecord = {
    id: 1,
    firmware_code: 'FW-LAB1500-DSP',
    version: 'v2.5.0',
    target_mcu: 'Zynq-7020',
    firmware_kind: 'dsp',
    file_name: 'lab1500_dsp_v2.5.0.bin',
    file_size_bytes: 1572864,
    sha256: SHA_DSP,
    vault_file_id: 88,
    lifecycle_state: 'draft',
    release_notes: '优化信号波束成形延时',
    released_by_name: null,
    released_at: null,
    lock_version: 1,
    created_by_name: '嵌入式工程师',
    created_at: '2026-12-10T01:00:00.000Z',
    updated_at: '2026-12-10T01:30:00.000Z',
  };

  const fwReleased: FirmwareReleaseRecord = {
    id: 2,
    firmware_code: 'FW-LAB1500-MCU',
    version: 'v1.4.2',
    target_mcu: 'STM32H7',
    firmware_kind: 'mcu',
    file_name: 'lab1500_mcu_v1.4.2.bin',
    file_size_bytes: 524288,
    sha256: SHA_MCU,
    vault_file_id: 89,
    lifecycle_state: 'released',
    release_notes: '量产受控基线',
    released_by_name: 'PLM管理员',
    released_at: '2026-12-10T02:00:00.000Z',
    lock_version: 3,
    created_by_name: '嵌入式工程师',
    created_at: '2026-12-09T01:00:00.000Z',
    updated_at: '2026-12-10T02:00:00.000Z',
  };

  return {
    fwList: {
      rows: [fwDraft, fwReleased],
      total: 2,
      countsByState: { draft: 1, testing: 0, released: 1, obsolete: 0 },
      targetMcus: ['STM32H7', 'Zynq-7020'],
    },
    compatList: {
      rows: [],
      total: 0,
      productSapCodes: ['7019991500'],
    },
    productBom: {
      product_sap_code: '7019991500',
      product_part: {
        sap_code: '7019991500',
        part_name: 'LAB1500 测试设备整机',
        product_type: 'FERT',
        part_rev: 'B.1',
        part_lifecycle: '已发布',
        sap_deletion_flag: false,
      },
      generated_at: '2026-12-10T03:00:00.000Z',
      summary: {
        total_boards: 1,
        total_entries: 2,
        default_ship_count: 1,
        verified_count: 0,
        blocked_count: 1,
      },
      boards: [
        {
          hw_board_sap_code: '7069991499',
          hw_rev: 'V1.2',
          board_part: {
            sap_code: '7069991499',
            part_name: 'LAB1500 主控 DSP PCBA',
            product_type: 'HALB',
            part_rev: 'V1.2',
            part_lifecycle: '已发布',
            sap_deletion_flag: false,
          },
          default_ship_entries: [
            {
              compat_id: 101,
              product_sap_code: '7019991500',
              hw_board_sap_code: '7069991499',
              hw_rev: 'V1.2',
              compat_status: 'default_ship',
              min_bootloader_ver: 'v1.0.0',
              test_report_ref: 'TR-2026-8500',
              notes: '产线标准烧录镜像',
              lock_version: 1,
              firmware: fwReleased,
            },
          ],
          verified_entries: [],
          blocked_entries: [
            {
              compat_id: 102,
              product_sap_code: '7019991500',
              hw_board_sap_code: '7069991499',
              hw_rev: 'V1.2',
              compat_status: 'blocked_incompatible',
              min_bootloader_ver: null,
              test_report_ref: null,
              notes: '电源时序冲突，禁止刷写',
              lock_version: 1,
              firmware: fwDraft,
            },
          ],
          has_blocked_warning: true,
        },
      ],
      alerts: [
        {
          severity: 'error',
          code: 'BLOCKED_INCOMPATIBLE_FIRMWARE',
          compat_id: 102,
          hw_board_sap_code: '7069991499',
          hw_rev: 'V1.2',
          firmware_release_id: 1,
          firmware_code: 'FW-LAB1500-DSP',
          firmware_version: 'v2.5.0',
          firmware_kind: 'dsp',
          message:
            '禁止烧录/升级：板卡 7069991499 (V1.2) 与固件 FW-LAB1500-DSP@v2.5.0 存在硬件不兼容风险，严禁产线刷写以防变砖',
        },
      ],
    },
  };
}

function makeMockApi(): {
  api: FirmwareBomApiClient;
  fixtures: ReturnType<typeof makeFixtureData>;
} {
  const fixtures = makeFixtureData();
  const api: FirmwareBomApiClient = {
    listFirmwares: vi.fn(async () => fixtures.fwList),
    upsertFirmware: vi.fn(async (input) => ({
      ...fixtures.fwList.rows[0]!,
      id: input.id ?? 99,
      firmware_code: input.firmware_code,
      version: input.version,
      target_mcu: input.target_mcu,
      firmware_kind: input.firmware_kind,
      file_name: input.file_name,
      file_size_bytes: input.file_size_bytes,
      sha256: input.sha256,
    })),
    transitionFirmware: vi.fn(async (input) => ({
      ...fixtures.fwList.rows[0]!,
      id: input.id,
      lifecycle_state: input.target_state,
      lock_version: 2,
    })),
    listHwFwCompat: vi.fn(async () => fixtures.compatList),
    upsertHwFwCompat: vi.fn(async (input) => ({
      id: 200,
      product_sap_code: input.product_sap_code,
      hw_board_sap_code: input.hw_board_sap_code,
      hw_rev: input.hw_rev,
      firmware_release_id: input.firmware_release_id,
      firmware_kind: 'mcu' as const,
      compat_status: input.compat_status,
      min_bootloader_ver: input.min_bootloader_ver ?? null,
      test_report_ref: input.test_report_ref ?? null,
      notes: input.notes ?? '',
      lock_version: 1,
      created_by_name: '嵌入式工程师',
      created_at: '2026-12-10T04:00:00.000Z',
      updated_at: '2026-12-10T04:00:00.000Z',
    })),
    deleteHwFwCompat: vi.fn(async (input) => ({ deletedId: input.id })),
    getProductSoftwareBom: vi.fn(async () => fixtures.productBom),
  };
  return { api, fixtures };
}

describe('Wave 3 Lane F: Embedded Firmware & HW-FW Software BOM (Client UI)', () => {
  it('enforces pure React component guardrails (zero antd, zero colored border-left, every .tsx < 550 lines)', () => {
    const clientDir = path.resolve(__dirname, '../src/client/firmware-bom');
    for (const file of fs.readdirSync(clientDir)) {
      if (!file.endsWith('.tsx') && !file.endsWith('.ts')) continue;
      const src = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(src, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(src, `${file} must not use colored border-left stripe`).not.toMatch(
        /borderLeft|border-left/i,
      );
      if (file.endsWith('.tsx')) {
        const lineCount = src.split(/\r?\n/).length;
        expect(lineCount, `${file} must be strictly < 550 lines`).toBeLessThan(550);
      }
    }
  });

  it('renders firmware archive view, copies SHA-256, creates a firmware archive, and transitions draft -> testing', async () => {
    const { api } = makeMockApi();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const toasts: string[] = [];

    await act(async () => {
      root.render(<FirmwareBomPanel api={api} onToast={(m) => toasts.push(m)} />);
    });

    await waitFor(() => {
      expect(container.textContent).toContain('FW-LAB1500-DSP');
      expect(container.textContent).toContain('FW-LAB1500-MCU');
      expect(container.querySelector('[data-testid="edit-fw-1"]')).not.toBeNull();
    });
    assertNoColoredBorderLeft(container);

    // Released row (#2) must not show edit button, while draft row (#1) shows edit & promote
    expect(container.querySelector('[data-testid="edit-fw-2"]')).toBeNull();

    // One-click copy SHA-256
    const copyBtn = container.querySelector<HTMLButtonElement>('[data-testid="copy-sha256-1"]')!;
    await act(async () => {
      copyBtn.click();
    });
    expect(writeText).toHaveBeenCalledWith(SHA_DSP);
    expect(toasts.some((t) => t.includes('已复制 SHA-256'))).toBe(true);

    // Promote draft -> testing
    const promoteBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="promote-testing-1"]',
    )!;
    await act(async () => {
      promoteBtn.click();
    });
    expect(api.transitionFirmware).toHaveBeenCalledWith({
      id: 1,
      target_state: 'testing',
      expected_lock_version: 1,
    });

    // Open create modal and submit new firmware
    const createBtn = container.querySelector<HTMLButtonElement>('[data-testid="fw-create-btn"]')!;
    await act(async () => {
      createBtn.click();
    });
    expect(container.querySelector('[data-testid="firmware-archive-modal"]')).not.toBeNull();

    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="fw-code-input"]')!,
      'FW-LAB7200-FPGA',
    );
    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="fw-version-input"]')!,
      'v1.1.0',
    );
    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="fw-mcu-input"]')!,
      'Artix-7',
    );
    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="fw-filename-input"]')!,
      'lab7200_fpga_v1.1.0.bit',
    );
    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="fw-size-input"]')!,
      '655360',
    );
    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="fw-sha256-input"]')!,
      SHA_NEW,
    );

    const submitBtn = container.querySelector<HTMLButtonElement>('[data-testid="fw-submit-btn"]')!;
    await act(async () => {
      submitBtn.click();
    });
    expect(api.upsertFirmware).toHaveBeenCalledWith(
      expect.objectContaining({
        firmware_code: 'FW-LAB7200-FPGA',
        version: 'v1.1.0',
        sha256: SHA_NEW,
        file_size_bytes: 655360,
      }),
    );
  });

  it('switches to product HW-FW compat matrix view, displays status dots & blocked alerts, and creates a compat entry', async () => {
    const { api } = makeMockApi();

    await act(async () => {
      root.render(<FirmwareBomPanel api={api} />);
    });

    const matrixTab = container.querySelector<HTMLButtonElement>(
      '[data-testid="tab-compat-matrix"]',
    )!;
    await act(async () => {
      matrixTab.click();
    });

    expect(api.getProductSoftwareBom).toHaveBeenCalledTimes(1);
    expect(api.getProductSoftwareBom).toHaveBeenCalledWith('7019991500');
    expect(container.querySelector('[data-testid="compat-matrix-view"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="product-part-summary"]')?.textContent).toContain(
      'LAB1500 测试设备整机',
    );
    expect(container.textContent).toContain('LAB1500 主控 DSP PCBA');
    expect(container.querySelector('[data-testid="blocked-compat-alerts"]')?.textContent).toContain(
      '严禁产线刷写以防变砖',
    );
    await waitFor(() => {
      expect(container.querySelectorAll('[data-status-dot="true"]').length).toBeGreaterThanOrEqual(3);
      expect(container.querySelector('[data-testid="compat-row-101"]')).not.toBeNull();
    });
    assertNoColoredBorderLeft(container);

    // P2-1: Clearing and typing into product-sap-input MUST NOT fire per-keystroke requests or overwrite back to firstCode
    const productInput = container.querySelector<HTMLInputElement>(
      '[data-testid="product-sap-input"]',
    )!;
    const bomCallsBeforeTyping = (api.getProductSoftwareBom as any).mock.calls.length;
    const compatCallsBeforeTyping = (api.listHwFwCompat as any).mock.calls.length;
    setNativeValue(productInput, '');
    await act(async () => {
      await Promise.resolve();
    });
    expect(productInput.value).toBe('');
    setNativeValue(productInput, '7019990001');
    expect((api.getProductSoftwareBom as any).mock.calls.length).toBe(bomCallsBeforeTyping);
    expect((api.listHwFwCompat as any).mock.calls.length).toBe(compatCallsBeforeTyping);

    // Clicking query triggers exactly 1 explicit query
    const queryBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="query-product-bom-btn"]',
    )!;
    await act(async () => {
      queryBtn.click();
    });
    expect((api.getProductSoftwareBom as any).mock.calls.length).toBe(bomCallsBeforeTyping + 1);
    expect(api.getProductSoftwareBom).toHaveBeenLastCalledWith('7019990001');

    // Open compat form and save a verified mapping
    const openFormBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="open-compat-form-btn"]',
    )!;
    await act(async () => {
      openFormBtn.click();
    });

    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="compat-product-input"]')!,
      '7019991500',
    );
    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="compat-board-input"]')!,
      '7069991498',
    );
    setNativeValue(
      container.querySelector<HTMLInputElement>('[data-testid="compat-rev-input"]')!,
      'Rev.C',
    );
    await chooseOption(
      container.querySelector<HTMLButtonElement>('[data-testid="compat-fw-select"]')!,
      '2',
    );
    await chooseOption(
      container.querySelector<HTMLButtonElement>('[data-testid="compat-status-select"]')!,
      'verified',
    );

    const saveCompatBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="compat-submit-btn"]',
    )!;
    await act(async () => {
      saveCompatBtn.click();
    });

    expect(api.upsertHwFwCompat).toHaveBeenCalledWith(
      expect.objectContaining({
        product_sap_code: '7019991500',
        hw_board_sap_code: '7069991498',
        hw_rev: 'Rev.C',
        firmware_release_id: 2,
        compat_status: 'verified',
      }),
    );
  });

  it('unwraps NocoBase APIClient responses and maps error responses to FirmwareBomApiError', async () => {
    const mockClient = {
      request: vi
        .fn()
        .mockResolvedValueOnce({
          data: {
            data: {
              rows: [],
              total: 0,
              countsByState: { draft: 0, testing: 0, released: 0, obsolete: 0 },
              targetMcus: [],
            },
          },
        })
        .mockRejectedValueOnce({
          response: {
            status: 409,
            data: { error: { code: 'FIRMWARE_NOT_RELEASED', message: '未发布固件禁设出厂默认' } },
          },
        }),
    };

    const api = createFirmwareBomApi(mockClient as any);
    const listRes = await api.listFirmwares({ firmware_kind: 'dsp' });
    expect(listRes.total).toBe(0);
    expect(mockClient.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'plmWorkbench:firmwareList',
        method: 'get',
      }),
    );

    await expect(
      api.upsertHwFwCompat({
        product_sap_code: '7019991500',
        hw_board_sap_code: '7069991499',
        hw_rev: 'V1.0',
        firmware_release_id: 1,
        compat_status: 'default_ship',
      }),
    ).rejects.toMatchObject({
      name: 'FirmwareBomApiError',
      status: 409,
      code: 'FIRMWARE_NOT_RELEASED',
    } satisfies Partial<FirmwareBomApiError>);
  });
});

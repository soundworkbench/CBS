// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { waitFor } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BomSubstituteAuditsListResponse,
  BomSubstitutesListResponse,
  ExGuardLocksListResponse,
} from '../src/shared/bom-substitute/index';
import {
  BomSubstituteApiError,
  BomSubstitutePanel,
  createBomSubstituteApi,
  type BomSubstituteApiClient,
} from '../src/client/bom-substitute/index';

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
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function assertNoColoredBorderLeft(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('*');
  for (const node of all) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle, 'DOM must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

function makeFixtures(): {
  subs: BomSubstitutesListResponse;
  locks: ExGuardLocksListResponse;
  audits: BomSubstituteAuditsListResponse;
} {
  return {
    subs: {
      parent_sap_code: '7001002758-EX',
      parent_ex_protected: true,
      parent_ex_signals: ['合规标签:Ex', '防爆证书:CNEx24.1892X'],
      isolated_global_count: 1,
      total: 2,
      items: [
        {
          id: 1,
          scope: 'local_row',
          parent_sap_code: '7001002758-EX',
          bom_row_id: 101,
          primary_sap_code: '7004001235',
          substitute_sap_code: '7004001237',
          priority: 10,
          qty_ratio: 1,
          effective_from: '2026-01-01T00:00:00.000Z',
          effective_to: null,
          status: 'active',
          approval_ecr_no: 'ECR-2026-0088',
          reason: '特批替代',
          lock_version: 1,
          created_by_name: '硬件工程师',
          created_at: '2026-12-10T03:00:00.000Z',
          updated_at: '2026-12-10T03:00:00.000Z',
        },
        {
          id: 2,
          scope: 'global_part',
          parent_sap_code: null,
          bom_row_id: null,
          primary_sap_code: '7004002335',
          substitute_sap_code: '7004002340',
          priority: 20,
          qty_ratio: 1,
          effective_from: null,
          effective_to: null,
          status: 'active',
          approval_ecr_no: null,
          reason: '通用阻容降本',
          lock_version: 1,
          created_by_name: '硬件工程师',
          created_at: '2026-12-10T03:10:00.000Z',
          updated_at: '2026-12-10T03:10:00.000Z',
        },
      ],
      local_items: [],
      global_items: [],
      ex_guards: [],
      row_summaries: [
        {
          primary_sap_code: '7004001235',
          bom_row_id: 101,
          local_count: 1,
          global_count: 0,
          ex_guard_locked: true,
          ex_guard_type: 'ex_proof_cdf',
          ex_guard_cert_no: 'CNEx24.1892X',
          ex_guard_reason: '本安关键件受控',
          allow_substitute_with_ecr: true,
          badge_mode: 'ex_locked',
        },
        {
          primary_sap_code: '7004002335',
          bom_row_id: 102,
          local_count: 0,
          global_count: 1,
          ex_guard_locked: false,
          ex_guard_type: null,
          ex_guard_cert_no: null,
          ex_guard_reason: null,
          allow_substitute_with_ecr: true,
          badge_mode: 'global_only',
        },
      ],
    },
    locks: {
      total: 1,
      items: [
        {
          id: 11,
          parent_sap_code: '7001002758-EX',
          part_sap_code: '7004008936',
          guard_type: 'ex_proof_cdf',
          cert_no: 'CNEx24.1892X',
          allow_substitute_with_ecr: false,
          reason: '本安电路限流电阻绝对禁替',
          status: 'locked',
          lock_version: 1,
          created_by_name: '安规工程师',
          created_at: '2026-12-10T02:00:00.000Z',
          updated_at: '2026-12-10T02:00:00.000Z',
        },
      ],
    },
    audits: {
      total: 2,
      items: [
        {
          id: 91,
          action: 'blocked_by_ex_guard',
          parent_sap_code: '7001002758-EX',
          primary_sap_code: '7004008936',
          substitute_sap_code: '7004008937',
          result: 'blocked',
          block_reason: '命中防爆/安规禁替硬锁：本安电路限流电阻绝对禁替',
          actor_user_id: 102,
          actor_name: '硬件工程师',
          created_at: '2026-12-10T05:30:00.000Z',
        },
        {
          id: 90,
          action: 'add_substitute',
          parent_sap_code: '7001002758-EX',
          primary_sap_code: '7004001235',
          substitute_sap_code: '7004001237',
          result: 'allowed',
          block_reason: '已凭核验通过的变更单 ECR-2026-0088 特批放行',
          actor_user_id: 102,
          actor_name: '硬件工程师',
          created_at: '2026-12-10T05:00:00.000Z',
        },
      ],
    },
  };
}

describe('BOM Substitute Client — Architecture & Line-Budget Guardrails', () => {
  it('enforces zero antd imports, client .tsx < 550 lines, and server .ts < 600 lines', () => {
    const clientDir = path.resolve(__dirname, '../src/client/bom-substitute');
    const serverDir = path.resolve(__dirname, '../src/server/bom-substitute');

    for (const file of fs.readdirSync(clientDir)) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must never import antd`).not.toMatch(/from\s+['"]antd['"]/);
      if (file.endsWith('.tsx')) {
        const lines = content.split(/\r?\n/).length;
        expect(lines, `${file} must be strictly < 550 lines`).toBeLessThan(550);
      }
    }

    for (const file of fs.readdirSync(serverDir)) {
      if (file.endsWith('.ts')) {
        const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
        const lines = content.split(/\r?\n/).length;
        expect(lines, `${file} must be strictly < 600 lines`).toBeLessThan(600);
      }
    }
  });
});

describe('BomSubstitutePanel — Interactive UI & Ex-Guard Interception UX', () => {
  it('renders local, global, and Ex-proof red lock badges cleanly with zero left border stripes', async () => {
    const fx = makeFixtures();
    const api: BomSubstituteApiClient = {
      listSubstitutes: vi.fn().mockResolvedValue(fx.subs),
      addSubstitute: vi.fn(),
      updateSubstitute: vi.fn(),
      removeSubstitute: vi.fn(),
      listExGuardLocks: vi.fn().mockResolvedValue(fx.locks),
      upsertExGuardLock: vi.fn(),
      listAudits: vi.fn().mockResolvedValue(fx.audits),
    };

    await act(async () => {
      root.render(
        <BomSubstitutePanel initialParentSapCode="7001002758-EX" apiClient={api} />,
      );
    });

    expect(container.textContent).toContain('BOM 局部替代与防爆禁替隔离中心');
    expect(container.querySelector('[data-testid="parent-ex-protected-banner"]')).not.toBeNull();
    await waitFor(() => {
      expect(container.querySelectorAll('[data-testid="badge-local-substitute"]').length).toBeGreaterThan(0);
      expect(container.querySelectorAll('[data-testid="badge-global-substitute"]').length).toBeGreaterThan(0);
      expect(container.querySelectorAll('[data-testid="badge-ex-guard-lock"]').length).toBeGreaterThan(0);
      expect(container.textContent).toContain('ECR-2026-0088');
    });
    assertNoColoredBorderLeft(container);
  });

  it('shows friendly Ex-proof interception alert when addSubstitute rejects with 409 EX_PROOF_SUBSTITUTION_BLOCKED', async () => {
    const fx = makeFixtures();
    const addMock = vi.fn().mockRejectedValue(
      new BomSubstituteApiError(
        409,
        'EX_PROOF_SUBSTITUTION_BLOCKED',
        '命中防爆/安规禁替硬锁：本安电路限流电阻绝对禁替',
        { cert_no: 'CNEx24.1892X', allow_substitute_with_ecr: false },
      ),
    );
    const api: BomSubstituteApiClient = {
      listSubstitutes: vi.fn().mockResolvedValue(fx.subs),
      addSubstitute: addMock,
      updateSubstitute: vi.fn(),
      removeSubstitute: vi.fn(),
      listExGuardLocks: vi.fn().mockResolvedValue(fx.locks),
      upsertExGuardLock: vi.fn(),
      listAudits: vi.fn().mockResolvedValue(fx.audits),
    };

    await act(async () => {
      root.render(
        <BomSubstitutePanel initialParentSapCode="7001002758-EX" apiClient={api} />,
      );
    });

    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新增替代料'),
    );
    expect(addBtn).toBeTruthy();

    await act(async () => {
      addBtn!.click();
    });

    const primaryInput = container.querySelector<HTMLInputElement>('#sub-primary-sap')!;
    const subInput = container.querySelector<HTMLInputElement>('#sub-substitute-sap')!;
    await act(async () => {
      setNativeValue(primaryInput, '7004008936');
      setNativeValue(subInput, '7004008937');
    });

    const submitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('保存替代关系'),
    );
    await act(async () => {
      submitBtn!.click();
    });

    expect(addMock).toHaveBeenCalledTimes(1);
    const alertEl = container.querySelector('[data-testid="ex-guard-block-alert"]');
    expect(alertEl).not.toBeNull();
    expect(alertEl?.textContent).toContain('防爆/安规关键件禁替护栏已拦截本次操作');
    expect(alertEl?.textContent).toContain('CNEx24.1892X');
    expect(alertEl?.textContent).toContain('审计留痕');
  });

  it('supports Ex guard lock management tab and audit trail tab', async () => {
    const fx = makeFixtures();
    const upsertLockMock = vi.fn().mockResolvedValue({
      lock: fx.locks.items[0]!,
      created: true,
    });
    const api: BomSubstituteApiClient = {
      listSubstitutes: vi.fn().mockResolvedValue(fx.subs),
      addSubstitute: vi.fn(),
      updateSubstitute: vi.fn(),
      removeSubstitute: vi.fn(),
      listExGuardLocks: vi.fn().mockResolvedValue(fx.locks),
      upsertExGuardLock: upsertLockMock,
      listAudits: vi.fn().mockResolvedValue(fx.audits),
    };

    await act(async () => {
      root.render(
        <BomSubstitutePanel initialParentSapCode="7001002758-EX" apiClient={api} />,
      );
    });

    // Switch to Ex guard locks tab
    const locksTab = Array.from(container.querySelectorAll('[role="tab"]')).find((t) =>
      t.textContent?.includes('防爆禁替锁'),
    ) as HTMLButtonElement;
    await act(async () => {
      locksTab.click();
    });
    await waitFor(() => {
      expect(container.textContent).toContain('7004008936');
      expect(container.textContent).toContain('CNEx24.1892X');
    });

    // Open lock modal & save
    const configBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('配置防爆锁'),
    )!;
    await act(async () => {
      configBtn.click();
    });
    const partInput = container.querySelector<HTMLInputElement>('#lock-part-sap')!;
    await act(async () => {
      setNativeValue(partInput, '7004010134');
    });
    const saveLockBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('保存防爆锁配置'),
    )!;
    await act(async () => {
      saveLockBtn.click();
    });
    expect(upsertLockMock).toHaveBeenCalledWith(
      expect.objectContaining({ part_sap_code: '7004010134', status: 'locked' }),
    );

    // Switch to Audits tab
    const auditsTab = Array.from(container.querySelectorAll('[role="tab"]')).find((t) =>
      t.textContent?.includes('审计留痕'),
    ) as HTMLButtonElement;
    await act(async () => {
      auditsTab.click();
    });
    await waitFor(() => {
      expect(container.textContent).toContain('防爆禁替拦截');
      expect(container.textContent).toContain('已拦截');
      expect(container.textContent).toContain('硬件工程师');
    });
    assertNoColoredBorderLeft(container);
  });

  it('unwraps EX_PROOF_SUBSTITUTION_BLOCKED error cleanly in createBomSubstituteApi', async () => {
    const fakeClient = {
      request: vi.fn().mockRejectedValue({
        response: {
          status: 409,
          data: {
            code: 'EX_PROOF_SUBSTITUTION_BLOCKED',
            message: '防爆禁替拦截',
            cert_no: 'CNEx24.1892X',
          },
        },
      }),
    };
    const api = createBomSubstituteApi(fakeClient as any);
    await expect(
      api.addSubstitute({
        scope: 'local_row',
        parent_sap_code: '7001-EX',
        primary_sap_code: 'P1',
        substitute_sap_code: 'P2',
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'EX_PROOF_SUBSTITUTION_BLOCKED',
    });
  });
});

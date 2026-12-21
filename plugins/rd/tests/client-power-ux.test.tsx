// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { chooseOption } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BulkEditWorkItemsResult,
  CommandPaletteSearchResponse,
  SavedViewRecord,
} from '../src/shared/power-ux/index';
import {
  BulkActionBar,
  CommandPaletteModal,
  SavedViewsBar,
  setPowerUxApiClient,
} from '../src/client/power-ux/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setPowerUxApiClient(null);
});

afterEach(() => {
  setIpdApiClient(null);
  act(() => {
    root.unmount();
  });
  container.remove();
  setPowerUxApiClient(null);
  vi.restoreAllMocks();
});

function setNativeInputValue(element: HTMLInputElement, value: string) {
  const proto = HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Architectural & visual boundary invariants', () => {
  it('enforces zero antd imports, zero thick left color stripes, and strict per-file line limits', () => {
    const clientDir = path.resolve(__dirname, '../src/client/power-ux');
    const serverDir = path.resolve(__dirname, '../src/server/power-ux');

    for (const file of fs.readdirSync(clientDir)) {
      if (!/\.(ts|tsx)$/.test(file)) continue;
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      const lineCount = content.split(/\r?\n/).length;
      expect(content).not.toMatch(/from\s+['"]antd['"]/);
      expect(content).not.toMatch(/borderLeft\s*:\s*['"]\s*[2-9]px/i);
      if (file.endsWith('.tsx')) {
        expect(lineCount).toBeLessThan(550);
      }
    }

    for (const file of fs.readdirSync(serverDir)) {
      if (!file.endsWith('.ts')) continue;
      const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThan(600);
    }
  });
});

describe('CommandPaletteModal (Cmd+K, Esc, keyboard navigation)', () => {
  const mockSearchResponse: CommandPaletteSearchResponse = {
    query: '测量',
    limitPerGroup: 8,
    totalCount: 3,
    groups: {
      actions: [
        {
          id: 'action:nav:tasks',
          group: 'actions',
          title: '前往 · 研发任务 (WBS)',
          subtitle: '父子任务树与批量编辑',
          badge: '导航',
          navKey: 'tasks',
        },
      ],
      projects: [
        {
          id: 'project:1',
          group: 'projects',
          title: 'DEMO5106 测试设备',
          subtitle: '工业测量 · WI-1',
          badge: '开发',
          navKey: 'projects',
          entityId: 'WI-1',
        },
      ],
      tasks: [],
      issues: [],
      parts: [
        {
          id: 'part:20100001',
          group: 'parts',
          title: '20100001 · 测量传感器阵列板',
          subtitle: 'PCBA · Rev A.1',
          badge: '已发布',
          navKey: 'plm',
          plmTab: 'parts',
          entityId: '20100001',
        },
      ],
    },
  };

  it('toggles on Cmd+K / Ctrl+K, closes on Esc, and executes selected item via ArrowDown + Enter', async () => {
    const onSearch = vi.fn().mockResolvedValue(mockSearchResponse);
    const onSelectItem = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(CommandPaletteModal, {
          onSearch,
          onSelectItem,
          debounceMs: 0,
        }),
      );
    });

    // Initially closed
    expect(container.querySelector('[data-testid="command-palette-modal"]')).toBeNull();

    // Open with Cmd+K
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="command-palette-modal"]')).not.toBeNull();
    expect(onSearch).toHaveBeenCalledWith('');

    // Type query
    const input = container.querySelector('[data-testid="command-palette-input"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(input, '测量');
    });
    expect(onSearch).toHaveBeenCalledWith('测量');

    // First item active by default; ArrowDown moves to project:1, ArrowDown moves to part:20100001, ArrowUp back to project:1
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(
      container
        .querySelector('[data-testid="command-item-project:1"]')
        ?.getAttribute('data-active'),
    ).toBe('true');

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(
      container
        .querySelector('[data-testid="command-item-part:20100001"]')
        ?.getAttribute('data-active'),
    ).toBe('true');

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(
      container
        .querySelector('[data-testid="command-item-project:1"]')
        ?.getAttribute('data-active'),
    ).toBe('true');

    // Press Enter to invoke onSelectItem and close
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectItem).toHaveBeenCalledWith(mockSearchResponse.groups.projects[0]);
    expect(container.querySelector('[data-testid="command-palette-modal"]')).toBeNull();

    // Open with Ctrl+K and close with Esc
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="command-palette-modal"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="command-palette-modal"]')).toBeNull();
  });

  it('[P1-3] ignores browser autofill keydown with undefined event.key and IME isComposing keys', async () => {
    const onSearch = vi.fn().mockResolvedValue(mockSearchResponse);
    const onSelectItem = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(CommandPaletteModal, {
          defaultOpen: true,
          onSearch,
          onSelectItem,
          debounceMs: 0,
        }),
      );
    });

    const input = container.querySelector('[data-testid="command-palette-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    // Browser autofill dispatches plain Event('keydown') where event.key is undefined -> must not throw
    expect(() => {
      act(() => {
        const autofillEvt = new Event('keydown', { bubbles: true });
        input.dispatchEvent(autofillEvt);
        window.dispatchEvent(new Event('keydown', { bubbles: true }));
      });
    }).not.toThrow();

    // IME composing Enter / ArrowDown / Escape must NOT hijack candidate selection or close modal
    const makeImeEvent = (key: string) => {
      const evt = new KeyboardEvent('keydown', { key, bubbles: true });
      Object.defineProperty(evt, 'isComposing', { value: true });
      Object.defineProperty(evt, 'keyCode', { value: 229 });
      return evt;
    };

    await act(async () => {
      input.dispatchEvent(makeImeEvent('ArrowDown'));
      input.dispatchEvent(makeImeEvent('Enter'));
      window.dispatchEvent(makeImeEvent('Escape'));
    });

    expect(onSelectItem).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="command-palette-modal"]')).not.toBeNull();
    expect(
      container
        .querySelector('[data-testid="command-item-action:nav:tasks"]')
        ?.getAttribute('data-active'),
    ).toBe('true');
  });
});

describe('BulkActionBar component', () => {
  it('stays hidden with 0 items, submits bulk patch for selected tasks, and clears selection', async () => {
    const onClearSelection = vi.fn();
    const mockResult: BulkEditWorkItemsResult = {
      entityType: 'tasks',
      requestedCount: 2,
      updatedIds: [11, 12],
      skipped: [],
      failed: [],
    };
    const onBulkEdit = vi.fn().mockResolvedValue(mockResult);
    const onCompleted = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(BulkActionBar, {
          entityType: 'tasks',
          selectedIds: [],
          onClearSelection,
          onBulkEdit,
          onCompleted,
        }),
      );
    });
    expect(container.querySelector('[data-slot="batch-action-bar"]')).toBeNull();

    await act(async () => {
      root.render(
        React.createElement(BulkActionBar, {
          entityType: 'tasks',
          selectedIds: [11, 12],
          drawerOpen: true,
          onClearSelection,
          onBulkEdit,
          onCompleted,
        }),
      );
    });

    const bar = container.querySelector('[data-slot="batch-action-bar"]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute('data-drawer-open')).toBe('true');
    expect(container.querySelector('[data-testid="bulk-selected-count"]')?.textContent).toContain('已选 2 项');
    const submitBtn = container.querySelector('[data-testid="bulk-submit-btn"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    const statusSelect = container.querySelector('[data-testid="bulk-select-status"]') as HTMLButtonElement;
    const levelSelect = container.querySelector('[data-testid="bulk-select-level"]') as HTMLButtonElement;
    const assigneeInput = container.querySelector('[data-testid="bulk-input-assignee"]') as HTMLInputElement;

    await chooseOption(statusSelect, 'in_progress');
    await chooseOption(levelSelect, 'P0');
    setIpdApiClient({ request: vi.fn().mockResolvedValue({ data: {
      items: [{ userId: '402', name: '示例甲', source: 'directory' }], total: 1, source: 'directory',
    } }) } as any);
    fireEvent.focus(assigneeInput);
    fireEvent.click(await screen.findByRole('option', { name: '示例甲' }));
    expect(submitBtn.disabled).toBe(false);

    await act(async () => {
      submitBtn.click();
    });

    expect(onBulkEdit).toHaveBeenCalledWith({
      entityType: 'tasks',
      ids: [11, 12],
      patch: {
        status: 'in_progress',
        priority: 'P0',
        assigneeName: '示例甲',
        assigneeUserId: '402',
      },
    });
    expect(onCompleted).toHaveBeenCalledWith(mockResult);
    expect(container.querySelector('[data-testid="bulk-feedback"]')?.textContent).toContain('已更新 2 项');

    const clearBtn = container.querySelector('[data-slot="batch-action-clear"]') as HTMLButtonElement;
    await act(async () => {
      clearBtn.click();
    });
    expect(onClearSelection).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClearSelection).toHaveBeenCalledTimes(2);
  });

  it('disables submission and shows warning when more than 100 items are selected', async () => {
    const ids = Array.from({ length: 101 }, (_, i) => i + 1);
    await act(async () => {
      root.render(
        React.createElement(BulkActionBar, {
          entityType: 'issues',
          selectedIds: ids,
          onClearSelection: vi.fn(),
        }),
      );
    });
    expect(container.querySelector('[data-testid="bulk-limit-warning"]')?.textContent).toContain('100');
    const submitBtn = container.querySelector('[data-testid="bulk-submit-btn"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });
});

describe('SavedViewsBar component', () => {
  const initialViews: SavedViewRecord[] = [
    {
      id: 1,
      ownerUserId: '101',
      scope: 'tasks',
      name: '高优进行中',
      filters: { priority: 'P0', status: 'in_progress' },
      sort: { field: 'plannedEnd', direction: 'asc' },
      isPinned: true,
      isDefault: true,
      lockVersion: 1,
      createdAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z',
    },
  ];

  it('applies saved views, creates a new saved view, toggles pin, and deletes a view', async () => {
    const onApplyView = vi.fn();
    const createdView: SavedViewRecord = {
      id: 2,
      ownerUserId: '101',
      scope: 'tasks',
      name: '阻塞待清零',
      filters: { status: 'blocked' },
      sort: null,
      isPinned: true,
      isDefault: false,
      lockVersion: 1,
      createdAt: '2026-12-10T02:00:00.000Z',
      updatedAt: '2026-12-10T02:00:00.000Z',
    };
    const onSaveView = vi.fn().mockResolvedValue(createdView);
    const onDeleteView = vi.fn().mockResolvedValue({ deletedId: 1, scope: 'tasks' });

    await act(async () => {
      root.render(
        React.createElement(SavedViewsBar, {
          scope: 'tasks',
          currentFilters: { status: 'blocked' },
          activeViewId: null,
          initialViews,
          onApplyView,
          onSaveView,
          onDeleteView,
        }),
      );
    });

    // Click existing view to apply
    const selectBtn = container.querySelector('[data-testid="saved-view-select-1"]') as HTMLButtonElement;
    await act(async () => {
      selectBtn.click();
    });
    expect(onApplyView).toHaveBeenCalledWith(initialViews[0]);

    // Open save form and create a new view
    const openSaveBtn = container.querySelector('[data-testid="saved-view-open-save-btn"]') as HTMLButtonElement;
    await act(async () => {
      openSaveBtn.click();
    });
    const nameInput = container.querySelector('[data-testid="saved-view-name-input"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, '阻塞待清零');
    });
    const submitBtn = container.querySelector('[data-testid="saved-view-submit-btn"]') as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });

    expect(onSaveView).toHaveBeenCalledWith({
      scope: 'tasks',
      name: '阻塞待清零',
      filters: { status: 'blocked' },
      sort: null,
      isPinned: true,
      isDefault: false,
    });
    expect(container.querySelector('[data-testid="saved-view-chip-2"]')).not.toBeNull();

    // Delete view #1
    const deleteBtn = container.querySelector('[data-testid="saved-view-delete-1"]') as HTMLButtonElement;
    await act(async () => {
      deleteBtn.click();
    });
    expect(onDeleteView).toHaveBeenCalledWith(1);
    expect(container.querySelector('[data-testid="saved-view-chip-1"]')).toBeNull();
  });

  it('[P2-3] clears stale view chips immediately when switching scope', async () => {
    let resolveIssuesFetch!: (rows: SavedViewRecord[]) => void;
    const onFetchViews = vi.fn().mockImplementation((scope: string) => {
      if (scope === 'tasks') return Promise.resolve(initialViews);
      return new Promise<SavedViewRecord[]>((resolve) => {
        resolveIssuesFetch = resolve;
      });
    });

    await act(async () => {
      root.render(
        React.createElement(SavedViewsBar, {
          scope: 'tasks',
          currentFilters: {},
          onFetchViews,
          onApplyView: vi.fn(),
        }),
      );
    });
    expect(container.querySelector('[data-testid="saved-view-chip-1"]')).not.toBeNull();

    // Switch scope to 'issues' while async load is still pending -> stale 'tasks' chip MUST clear immediately
    await act(async () => {
      root.render(
        React.createElement(SavedViewsBar, {
          scope: 'issues',
          currentFilters: {},
          onFetchViews,
          onApplyView: vi.fn(),
        }),
      );
    });
    expect(container.querySelector('[data-testid="saved-view-chip-1"]')).toBeNull();

    await act(async () => {
      resolveIssuesFetch([
        {
          id: 9,
          ownerUserId: '101',
          scope: 'issues',
          name: 'S0 严重缺陷',
          filters: { severity: 'S0' },
          sort: null,
          isPinned: true,
          isDefault: false,
          lockVersion: 1,
          createdAt: '2026-12-10T03:00:00.000Z',
          updatedAt: '2026-12-10T03:00:00.000Z',
        },
      ]);
    });
    expect(container.querySelector('[data-testid="saved-view-chip-9"]')).not.toBeNull();
  });
});

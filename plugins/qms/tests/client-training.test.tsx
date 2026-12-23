// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import {
  QMS_TRAINING_DOC_SOURCE_LABELS,
  QMS_TRAINING_TASK_STATUS_LABELS,
  type QmsTrainingMatrixRow,
  type QmsTrainingTaskRecord,
} from '../src/shared/types';
import { TrainingPage } from '../src/client/pages/TrainingPage';

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (typeof Element !== 'undefined') {
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = () => {};
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = () => {};
    }
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }
  }
});

const TASK_PENDING: QmsTrainingTaskRecord = {
  id: 301,
  docId: 701,
  docCode: 'SOP-IQC-101',
  docName: '隔爆壳体来料检验作业指导书',
  docVersion: 'V2.1',
  source: 'qms_sop',
  effectiveAt: '2026-12-01T08:00:00.000Z',
  changeSummary: '收紧隔爆接合面平面度抽检频次与判定标准',
  publishedByName: '林文控',
  assigneeUserId: '12',
  status: 'pending',
  dueAt: '2026-12-30T08:00:00.000Z',
  signedAt: null,
  signedByUserId: null,
  signedByName: '',
  ackNote: '',
  rowVersion: 1,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
};

const TASK_SIGNED: QmsTrainingTaskRecord = {
  ...TASK_PENDING,
  id: 302,
  docId: 702,
  docCode: 'DWG-EX-202',
  docName: '矿用声光信号主机装配受控图档',
  docVersion: 'V1.3',
  source: 'plm_drawing',
  status: 'signed',
  signedAt: '2026-12-05T09:30:00.000Z',
  signedByUserId: '12',
  signedByName: '张工',
  ackNote: '已核对最新图纸尺寸',
  rowVersion: 2,
};

const MATRIX_ROW_1: QmsTrainingMatrixRow = {
  docId: 701,
  docCode: 'SOP-IQC-101',
  docName: '隔爆壳体来料检验作业指导书',
  docVersion: 'V2.1',
  source: 'qms_sop',
  effectiveAt: '2026-12-01T08:00:00.000Z',
  changeSummary: '收紧隔爆接合面平面度抽检频次与判定标准',
  publishedByName: '林文控',
  publishedAt: '2026-12-01T08:00:00.000Z',
  totalAssignees: 10,
  signedCount: 7,
  pendingCount: 1,
  overdueCount: 2,
  completionRate: 70,
  tasks: [TASK_PENDING],
};

const MATRIX_ROW_2: QmsTrainingMatrixRow = {
  docId: 702,
  docCode: 'DWG-EX-202',
  docName: '矿用声光信号主机装配受控图档',
  docVersion: 'V1.3',
  source: 'plm_drawing',
  effectiveAt: '2026-12-02T08:00:00.000Z',
  changeSummary: '更新接线腔密封圈材质规格',
  publishedByName: '林文控',
  publishedAt: '2026-12-02T08:00:00.000Z',
  totalAssignees: 8,
  signedCount: 8,
  pendingCount: 0,
  overdueCount: 0,
  completionRate: 100,
  tasks: [TASK_SIGNED],
};

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('TrainingPage CollectionView migration (Q11 + Q12)', () => {
  it('renames first tab to 「我的签收」, initializes URL search, and supports status single-value facet, pagination, reset, and drawer open without nested buttons', async () => {
    window.history.replaceState({}, '', '/qms/training?search=SOP-IQC');
    const listTasks = vi.fn(async (params?: { page?: number; pageSize?: number; status?: string; search?: string }) => ({
      items: [TASK_PENDING, TASK_SIGNED],
      total: 45,
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 20,
    }));

    const { container } = render(
      <TrainingPage
        roleLabel="体系文控"
        capabilities={computeQmsCapabilities(['qms_doc_ctrl'])}
        api={{ listTasks }}
      />,
    );

    // First tab is renamed to 「我的签收」 (Q11)
    expect(screen.getByRole('tab', { name: '我的签收' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '我的待签' })).toBeNull();
    expect(screen.getByRole('tab', { name: '签收矩阵' })).toBeTruthy();

    await waitFor(() => {
      expect(listTasks).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'mine',
          search: 'SOP-IQC',
          page: 1,
          pageSize: 20,
        }),
        expect.any(AbortSignal),
      );
      expect(screen.getByText('SOP-IQC-101')).toBeTruthy();
    });

    // Zero nested <button> elements inside the tasks table
    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll('button button').length).toBe(0);

    // Clicking primary docCode opens Scheme B sign-off drawer
    const primaryBtn = screen.getByText('SOP-IQC-101').closest('button') as HTMLButtonElement;
    expect(primaryBtn).not.toBeNull();
    fireEvent.click(primaryBtn);
    await waitFor(() => {
      expect(screen.getByTestId('qms-training-sign-drawer')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '完成返回' }));
    await waitFor(() => {
      expect(screen.queryByTestId('qms-training-sign-drawer')).toBeNull();
    });

    // Navigate to page 2
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(listTasks).toHaveBeenLastCalledWith(
        expect.objectContaining({ scope: 'mine', page: 2, pageSize: 20 }),
        expect.any(AbortSignal),
      );
    });

    // Select status facet -> single value, resets page to 1
    fireEvent.click(document.querySelector('[data-filter="status"]') as HTMLElement);
    fireEvent.click(
      await waitFor(() =>
        screen.getByRole('option', { name: QMS_TRAINING_TASK_STATUS_LABELS.pending }),
      ),
    );
    await waitFor(() => {
      expect(listTasks).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scope: 'mine',
          status: 'pending',
          page: 1,
        }),
        expect.any(AbortSignal),
      );
    });

    // Selecting a second status normalizes to single latest value
    fireEvent.click(
      screen.getByRole('option', { name: QMS_TRAINING_TASK_STATUS_LABELS.overdue }),
    );
    await waitFor(() => {
      expect(listTasks).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scope: 'mine',
          status: 'overdue',
          page: 1,
        }),
        expect.any(AbortSignal),
      );
    });

    // Reset clears search & status filter and returns to page 1
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    await waitFor(() => {
      expect(listTasks).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scope: 'mine',
          search: undefined,
          status: undefined,
          page: 1,
        }),
        expect.any(AbortSignal),
      );
    });

    // Re-query DOM after reset before clicking non-primary action button
    fireEvent.click(screen.getByRole('button', { name: '查看凭证' }));
    await waitFor(() => {
      expect(screen.getByTestId('qms-training-signed-receipt')).toBeTruthy();
    });
  });

  it('migrates 「签收矩阵」 to CollectionView with source facet, pagination, reset, right-aligned numeric headers/cells, and zero nested buttons', async () => {
    const listTasks = vi.fn(async () => ({ items: [TASK_PENDING], total: 1, page: 1, pageSize: 20 }));
    const getMatrix = vi.fn(async (params?: { page?: number; pageSize?: number; source?: string; search?: string }) => ({
      items: [MATRIX_ROW_1, MATRIX_ROW_2],
      total: 42,
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 20,
    }));
    const exportEvidence = vi.fn(async () => ({
      exportedAt: '2026-12-15T10:00:00.000Z',
      docId: 701,
      totalRecords: 10,
      items: [],
    }));
    const listSubscriptions = vi.fn(async () => ({ items: [] }));

    const { container } = render(
      <TrainingPage
        roleLabel="质量管理员"
        capabilities={computeQmsCapabilities(['qms_admin'])}
        api={{ listTasks, getMatrix, exportEvidence, listSubscriptions }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SOP-IQC-101')).toBeTruthy();
    });

    // Switch to 「签收矩阵」 tab
    fireEvent.click(screen.getByRole('tab', { name: '签收矩阵' }));
    await waitFor(() => {
      expect(getMatrix).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, pageSize: 20 }),
        expect.any(AbortSignal),
      );
      expect(screen.getByText('70%')).toBeTruthy();
      expect(screen.getByText('100%')).toBeTruthy();
    });

    // Toolbar actions present
    expect(screen.getByRole('button', { name: /订阅矩阵配置/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /导出全量举证/ })).toBeTruthy();

    // Zero nested <button> elements inside the matrix table
    const table = container.querySelector('table') as HTMLTableElement;
    expect(table).not.toBeNull();
    expect(table.querySelectorAll('button button').length).toBe(0);

    // 4 numeric column headers explicitly right-aligned
    for (const label of ['应签人数', '已签人数', '逾期人数', '完成率']) {
      const th = screen.getByRole('columnheader', { name: label });
      expect(th.getAttribute('align')).toBe('right');
    }

    // Numeric cells have right alignment, tabular-nums, danger StatusPill for overdue > 0, and % unit
    const completionCell = screen.getByText('70%');
    expect(completionCell.className).toContain('tabular-nums');
    expect(completionCell.closest('td')?.getAttribute('align')).toBe('right');

    const overduePill = within(table).getByText('2');
    expect(overduePill.getAttribute('data-slot')).toBe('status-pill');
    expect(overduePill.getAttribute('data-tone')).toBe('danger');
    expect(overduePill.closest('td')?.getAttribute('align')).toBe('right');
    expect(overduePill.parentElement?.className).toContain('tabular-nums');

    // Pagination -> page 2
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(getMatrix).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 20 }),
        expect.any(AbortSignal),
      );
    });

    // Source pinned single-value facet -> resets page to 1
    fireEvent.click(document.querySelector('[data-filter="source"]') as HTMLElement);
    fireEvent.click(
      await waitFor(() =>
        screen.getByRole('option', { name: QMS_TRAINING_DOC_SOURCE_LABELS.plm_drawing }),
      ),
    );
    await waitFor(() => {
      expect(getMatrix).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: 'plm_drawing', page: 1 }),
        expect.any(AbortSignal),
      );
    });

    // Selecting a second source normalizes to single latest value
    fireEvent.click(
      screen.getByRole('option', { name: QMS_TRAINING_DOC_SOURCE_LABELS.qms_sop }),
    );
    await waitFor(() => {
      expect(getMatrix).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: 'qms_sop', page: 1 }),
        expect.any(AbortSignal),
      );
    });

    // Reset clears source filter and resets page to 1
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    await waitFor(() => {
      expect(getMatrix).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: undefined, search: undefined, page: 1 }),
        expect.any(AbortSignal),
      );
    });

    // Re-query DOM after reset and click row-level export button
    const exportButtons = screen.getAllByRole('button', { name: '导出举证' });
    fireEvent.click(exportButtons[0]!);
    await waitFor(() => {
      expect(exportEvidence).toHaveBeenCalledWith({ docId: 701 });
    });
  });

  it('recovers from errors via CollectionView onRetry with real AbortSignal on both tabs', async () => {
    let taskAttempt = 0;
    const taskSignals: (AbortSignal | undefined)[] = [];
    const listTasks = vi.fn(async (_params?: unknown, signal?: AbortSignal) => {
      taskAttempt += 1;
      taskSignals.push(signal);
      if (taskAttempt === 1) {
        throw new Error('培训任务接口暂时不可用');
      }
      return { items: [TASK_PENDING], total: 1, page: 1, pageSize: 20 };
    });

    let matrixAttempt = 0;
    const matrixSignals: (AbortSignal | undefined)[] = [];
    const getMatrix = vi.fn(async (_params?: unknown, signal?: AbortSignal) => {
      matrixAttempt += 1;
      matrixSignals.push(signal);
      if (matrixAttempt === 1) {
        throw new Error('签收矩阵聚合超时');
      }
      return { items: [MATRIX_ROW_1], total: 1, page: 1, pageSize: 20 };
    });

    render(
      <TrainingPage
        roleLabel="质量管理员"
        capabilities={computeQmsCapabilities(['qms_admin'])}
        api={{ listTasks, getMatrix }}
      />,
    );

    // First tab error -> click retry -> succeeds with a real AbortSignal
    const taskAlert = await screen.findByRole('alert');
    expect(taskAlert.textContent).toContain('培训任务接口暂时不可用');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => {
      expect(screen.getByText('SOP-IQC-101')).toBeTruthy();
    });
    expect(taskAttempt).toBe(2);
    expect(taskSignals[0]).toBeInstanceOf(AbortSignal);
    expect(taskSignals[1]).toBeInstanceOf(AbortSignal);

    // Switch to matrix tab -> error -> click retry -> succeeds with a real AbortSignal
    fireEvent.click(screen.getByRole('tab', { name: '签收矩阵' }));
    const matrixAlert = await screen.findByRole('alert');
    expect(matrixAlert.textContent).toContain('签收矩阵聚合超时');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => {
      expect(screen.getByText('70%')).toBeTruthy();
    });
    expect(matrixAttempt).toBe(2);
    expect(matrixSignals[0]).toBeInstanceOf(AbortSignal);
    expect(matrixSignals[1]).toBeInstanceOf(AbortSignal);
  });

  it('hides matrix tab and all management write actions for read-only qms_viewer role', async () => {
    const listTasks = vi.fn(async () => ({ items: [TASK_PENDING], total: 1, page: 1, pageSize: 20 }));
    const getMatrix = vi.fn(async () => ({ items: [MATRIX_ROW_1], total: 1, page: 1, pageSize: 20 }));

    render(
      <TrainingPage
        roleLabel="质量只读成员"
        capabilities={computeQmsCapabilities(['qms_viewer'])}
        api={{ listTasks, getMatrix }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SOP-IQC-101')).toBeTruthy();
    });

    expect(screen.getByRole('tab', { name: '我的签收' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '签收矩阵' })).toBeNull();
    expect(screen.queryByRole('button', { name: /补拉 PLM 图档发布/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /发布新版/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /订阅矩阵配置/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /导出全量举证/ })).toBeNull();
    expect(getMatrix).not.toHaveBeenCalled();
  });
});

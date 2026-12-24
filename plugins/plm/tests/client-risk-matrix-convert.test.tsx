// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import type { IpdRiskListResponse, IpdRiskRecord } from '../src/shared/ipd-ops';
import { chooseOption } from './rd-select';

afterEach(cleanup);

function data(): IpdRiskListResponse {
  const item: IpdRiskRecord = {
    id: 1, riskCode: 'R-1', projectId: 'A', title: '备件延误', riskLevel: 'medium', description: '',
    probability: 'high', impact: 'high', mitigationPlan: '提前采购', ownerName: '', dueDate: null,
    status: 'monitoring', sourceSystem: 'native', externalWorkItemId: null, externalItemType: null,
    lockVersion: 3, syncedAt: null, createdAt: '', updatedAt: '',
  };
  return {
    total: 4, openCount: 4, highRiskCount: 0,
    facets: {
      byLevel: { high: 0, medium: 4, low: 0 },
      byStatus: { monitoring: 4, mitigating: 0, triggered: 0, closed: 0 },
      bySourceSystem: { native: 4, meegle: 0 },
    },
    items: [
      item,
      { ...item, id: 2, riskCode: 'R-2', title: '备件短缺', probability: 'low', impact: 'low' },
      { ...item, id: 3, riskCode: 'R-3', title: '样品损耗', probability: null, impact: 'low' },
      { ...item, id: 4, riskCode: 'R-4', title: '验收延期', probability: 'low', impact: null },
    ],
  };
}

const button = (name: string) => screen.getByRole('button', { name });
const list = () => within(screen.getByRole('table', { name: '风险列表' }));
const drawer = () => within(document.querySelector<HTMLElement>('[data-ipd-ops-drawer="risk-drawer"]')!);

describe('项目风险矩阵与转项', () => {
  it('filters the ledger within the current search and separates both missing axes from low probability and impact', () => {
    render(<RisksView initialData={data()} />);
    const matrix = within(screen.getByRole('table', { name: '风险矩阵' }));
    expect(matrix.getAllByRole('button')).toHaveLength(9);
    fireEvent.click(button('发生概率高，影响程度高，1'));
    expect(list().getByText('备件延误')).toBeTruthy();
    expect(list().queryByText('备件短缺')).toBeNull();
    fireEvent.click(button('发生概率低，影响程度低，1'));
    expect(list().getByText('备件短缺')).toBeTruthy();
    expect(list().getAllByRole('row')).toHaveLength(2);
    fireEvent.click(button('未评估 2'));
    expect(list().getByText('样品损耗')).toBeTruthy();
    expect(list().getByText('验收延期')).toBeTruthy();
    expect(list().queryByText('备件短缺')).toBeNull();
    fireEvent.click(button('清除矩阵筛选'));
    expect(list().getAllByRole('row')).toHaveLength(5);
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索风险' }), { target: { value: '备件' } });
    expect(button('未评估 0')).toBeTruthy();
    fireEvent.click(button('发生概率高，影响程度高，1'));
    fireEvent.click(button('清除矩阵筛选'));
    expect(list().getAllByRole('row')).toHaveLength(3);
    fireEvent.click(button('重置'));
    expect(button('未评估 2')).toBeTruthy();
  });

  it('saves probability and impact independently from the risk level', async () => {
    const initialData = data();
    const save = vi.fn().mockResolvedValue(initialData.items[0]);
    render(<RisksView initialData={initialData} initialRiskId="1" onUpdateRisk={save} />);
    await chooseOption(drawer().getByRole('combobox', { name: '发生概率' }), 'medium');
    await chooseOption(drawer().getByRole('combobox', { name: '影响程度' }), '');
    fireEvent.click(drawer().getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(1, { probability: 'medium', impact: null, lockVersion: 3 }));
  });

  it.each(['list', 'drawer'])('converts from the %s once and shows the direct task link', async origin => {
    const initialData = data();
    const risk = { ...initialData.items[0], linkedTaskId: 12, linkedTaskCode: 'TSK-RISK-1', lockVersion: 4 };
    const convert = vi.fn().mockResolvedValue({ risk, task: { id: 12 }, alreadyConverted: false });
    render(<RisksView initialData={initialData} onConvertRisk={convert} />);
    if (origin === 'drawer') fireEvent.click(list().getByText(risk.title));
    const scope = origin === 'drawer' ? drawer() : within(list().getByText(risk.title).closest('tr')!);
    const trigger = scope.getByRole('button', { name: '转为处置任务' });
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    expect(convert).toHaveBeenCalledTimes(1);
    expect(convert).toHaveBeenCalledWith({ id: 1, projectId: 'A', lockVersion: 3 });
    expect((await scope.findByRole('link', { name: risk.linkedTaskCode })).getAttribute('href'))
      .toBe('/plm/ipd/tasks?taskCode=TSK-RISK-1');
    expect(scope.queryByRole('button', { name: '转为处置任务' })).toBeNull();
  });

  it('clears selection and converts just the selected rows via BulkActionBar', async () => {
    const initialData = data();
    const convert = vi.fn().mockImplementation(async ({ id }) => ({
      risk: { ...initialData.items[id - 1], linkedTaskId: id, linkedTaskCode: 'TSK-' + id },
    }));
    render(<RisksView initialData={initialData} onConvertRisk={convert} />);
    const select = (id: number) => fireEvent.click(screen.getByRole('checkbox', { name: '选择风险 R-' + id }));
    select(3);
    fireEvent.click(button('清除选择'));
    expect(screen.queryByText('批量转为处置任务')).toBeNull();
    select(1);
    select(2);
    fireEvent.click(button('批量转为处置任务'));
    await waitFor(() => expect(list().getByText('TSK-2')).toBeTruthy());
    expect(convert.mock.calls.map(([arg]) => arg.id)).toEqual([1, 2]);
    expect(screen.queryByText('批量转为处置任务')).toBeNull();
  });

  it('does not offer conversion to read-only users or for closed or unassigned risks', () => {
    const initialData = data();
    const { rerender } = render(<RisksView readOnly initialData={initialData} />);
    expect(screen.queryByText('转为处置任务')).toBeNull();
    rerender(<RisksView key="closed" initialData={{ ...initialData, items: [
      { ...initialData.items[0], status: 'closed' }, { ...initialData.items[1], projectId: null },
    ] }} />);
    expect(screen.queryByText('转为处置任务')).toBeNull();
  });

  it('uses standard CollectionView with SavedViewsBar presets and density toggle', () => {
    const base = data();
    const items: IpdRiskRecord[] = [
      { ...base.items[0], riskLevel: 'high', status: 'triggered' },
      { ...base.items[1], riskLevel: 'high', status: 'monitoring' },
      { ...base.items[2], riskLevel: 'low', status: 'closed' },
    ];
    const { container } = render(<RisksView initialData={{ ...base, total: 3, items }} />);
    const cv = container.querySelector<HTMLElement>('[data-slot="collection-view"]');
    expect(cv).toBeTruthy();
    expect(cv?.getAttribute('data-density')).toBe('comfortable');

    // Preset view bar switches scope and updates both table and matrix
    fireEvent.click(screen.getByRole('button', { name: /高风险/ }));
    expect(list().getByText('备件延误')).toBeTruthy();
    expect(list().getByText('备件短缺')).toBeTruthy();
    expect(list().queryByText('样品损耗')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /已触发/ }));
    expect(list().getByText('备件延误')).toBeTruthy();
    expect(list().queryByText('备件短缺')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /全部风险/ }));
    expect(list().getAllByRole('row')).toHaveLength(4);

    // Density toggle
    const densityBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-risk-density"]')!;
    fireEvent.click(densityBtn);
    expect(cv?.getAttribute('data-density')).toBe('compact');
  });
});

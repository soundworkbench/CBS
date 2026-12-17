// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectsView } from '../src/client/components/ProjectsView';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import type { RdProject } from '../src/shared/types';
import { weeklyMonday } from '../src/shared/weekly';
import { chooseOption } from './rd-select';

const project: RdProject = {
  id: 'P1', n: '样机评审', tpl: '产品开发流程', st: '开发', fin: 0, ln: '示例线', lv: '公司级',
  rt: 20, up: '2026-12-16', tst: 0, hasWf: 0, ws: null, rel: null, od: 0, source: 'meegle',
  weekly: { completed: '完成样机', nextPlan: '验证样机', risks: '物料延期', required: true }, lockVersion: 3,
};
function view(canWrite = true, projects = [project]) {
  const props = {
    projects, canWrite, roadmap: [], onClickProjectRow: vi.fn(), onWeeklySaved: vi.fn(),
    onChangeProjTab: vi.fn(), onChangeOvTpl: vi.fn(), onChangeRmLevel: vi.fn(), onChangeOvShowTest: vi.fn(),
  };
  render(<ProjectsView {...props} projTab="weekly" rmLevel="ALL" ovTpl="ALL" ovShowTest={false} />);
  return props;
}
afterEach(() => {
  cleanup();
  setIpdApiClient(null);
});

describe('周会看板', () => {
  it('按北京时间周一分周，跨年仍归属同一周', () => {
    expect(weeklyMonday(Date.parse('2027-01-03T15:59:59Z'))).toBe('2026-12-28');
    expect(weeklyMonday(Date.parse('2027-01-03T16:00:00Z'))).toBe('2027-01-04');
  });
  it('复用项目筛选，区分未填写和否，保留项目入口', async () => {
    const props = view(false, [project, { ...project, id: 'P2', n: '备料', weekly: { required: false } },
      { ...project, id: 'P3', n: '评估', weekly: undefined }]);
    expect(screen.getByRole('tabpanel', { name: '周会看板' })).toBeTruthy();
    expect(screen.getByText('物料延期')).toBeTruthy();
    expect(screen.queryByText('编辑周会')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: project.n }));
    expect(props.onClickProjectRow).toHaveBeenCalledWith(project);
    await chooseOption(screen.getByRole('combobox', { name: '筛选是否需要周会' }), 'no');
    expect(screen.queryByText(project.n)).toBeNull();
    expect(screen.getByText('备料')).toBeTruthy();
    expect(screen.queryByText('评估')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: 'P1' } });
    expect(screen.queryByText('备料')).toBeNull();
  });
  it('只提交变化项和打开编辑时的版本，允许清空文本与显式否', async () => {
    const request = vi.fn().mockResolvedValue({ data: { project: {
      weekly: { ...project.weekly, nextPlan: '试产', risks: null, required: false }, lockVersion: 4,
    } } });
    setIpdApiClient({ request } as any);
    const props = view();
    fireEvent.click(screen.getByText('编辑周会'));
    fireEvent.change(screen.getByRole('textbox', { name: '下周计划' }), { target: { value: ' 试产 ' } });
    fireEvent.change(screen.getByRole('textbox', { name: '风险及进展' }), { target: { value: '' } });
    await chooseOption(screen.getByRole('combobox', { name: '是否需要周会' }), 'no');
    fireEvent.click(screen.getByText('保存周会'));
    await waitFor(() => expect(props.onWeeklySaved).toHaveBeenCalledOnce());
    expect(request.mock.calls[0][0]).toMatchObject({ url: 'rdWorkbench:ipdProjectUpdate', method: 'post' });
    expect(request.mock.calls[0][0].data).toEqual({
      projectId: 'P1', expectedLockVersion: 3, weekly: { nextPlan: '试产', risks: null, required: false },
    });
    expect(screen.getByText('试产')).toBeTruthy();
  });
  it('冲突保留编辑内容，不以失败响应替换看板', async () => {
    const request = vi.fn().mockRejectedValue({ response: { status: 409, data: { message: '版本冲突' } } });
    setIpdApiClient({ request } as any);
    const props = view();
    fireEvent.click(screen.getByText('编辑周会'));
    const field = screen.getByRole('textbox', { name: '本周完成情况' }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '仍在验证' } });
    fireEvent.click(screen.getByText('保存周会'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(field.value).toBe('仍在验证');
    expect(props.onWeeklySaved).not.toHaveBeenCalled();
  });
  it('按当前项目读取历史，历史只读', async () => {
    const request = vi.fn().mockResolvedValue({ data: { items: [{ weekStart: '2026-12-07', completed: '上周验证' }] } });
    setIpdApiClient({ request } as any);
    view(false);
    fireEvent.click(screen.getByText('周会记录'));
    expect(await screen.findByText('上周验证')).toBeTruthy();
    expect(request.mock.calls[0][0]).toMatchObject({ url: 'rdWorkbench:ipdWeeklyHistory', params: { projectId: 'P1' } });
    expect(screen.queryByText('保存周会')).toBeNull();
  });
});

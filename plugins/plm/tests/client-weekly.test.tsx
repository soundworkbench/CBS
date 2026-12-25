// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectsWeeklyView } from '../src/client/components/ProjectsView';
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
    onChangeOvTpl: vi.fn(), onChangeRmLevel: vi.fn(), onChangeOvShowTest: vi.fn(),
  };
  render(<ProjectsWeeklyView {...props} rmLevel="ALL" ovTpl="ALL" ovShowTest={false} />);
  return props;
}
afterEach(() => {
  cleanup();
  setIpdApiClient(null);
});

describe('周会看板', () => {
  it('锁定项目列，多选偏好跨重新打开保留并可恢复默认', async () => {
    const show = () => fireEvent.keyDown(screen.getByRole('button', { name: '显示' }), { key: 'Enter' });
    view();
    await screen.findByText('物料延期');
    expect(screen.queryByRole('button', { name: '显示列' })).toBeNull();
    expect(document.querySelector('.rd-weekly-toolbar')).toBeNull();
    show();
    expect((await screen.findByRole('menuitemcheckbox', { name: '项目名称' })).getAttribute('aria-disabled')).toBe('true');
    for (const name of ['风险及进展', '操作']) fireEvent.click(screen.getByRole('menuitemcheckbox', { name }));
    await waitFor(() => {
      expect(screen.queryByText('物料延期')).toBeNull();
      expect(screen.queryByText('编辑周会')).toBeNull();
    });
    cleanup();
    view();
    await screen.findByText(project.n);
    expect(screen.queryByText('物料延期')).toBeNull();
    expect(screen.queryByText('编辑周会')).toBeNull();
    show();
    fireEvent.click(await screen.findByRole('menuitem', { name: '恢复默认列' }));
    expect(await screen.findByText('物料延期')).toBeTruthy();
    expect(await screen.findByText('编辑周会')).toBeTruthy();
  });
  it('按北京时间周一分周，跨年仍归属同一周', () => {
    expect(weeklyMonday(Date.parse('2027-01-03T15:59:59Z'))).toBe('2026-12-28');
    expect(weeklyMonday(Date.parse('2027-01-03T16:00:00Z'))).toBe('2027-01-04');
  });
  it('复用项目筛选，区分未填写和否，保留项目入口', async () => {
    const props = view(false, [project, { ...project, id: 'P2', n: '备料', weekly: { required: false } },
      { ...project, id: 'P3', n: '评估', weekly: undefined }]);
    expect(screen.getByRole('heading', { name: '项目周会' })).toBeTruthy();
    expect(await screen.findByText('物料延期')).toBeTruthy();
    expect(screen.queryByText('编辑周会')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: project.n }));
    expect(props.onClickProjectRow).toHaveBeenCalledWith(project);
    await chooseOption(screen.getByRole('combobox', { name: '筛选是否需要周会' }), 'no');
    await waitFor(() => {
      expect(screen.queryByText(project.n)).toBeNull();
      expect(screen.getByText('备料')).toBeTruthy();
      expect(screen.queryByText('评估')).toBeNull();
    });
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: 'P1' } });
    await waitFor(() => expect(screen.queryByText('备料')).toBeNull());
  });
  it('只提交变化项和打开编辑时的版本，允许清空文本与显式否', async () => {
    const request = vi.fn().mockResolvedValue({ data: { project: {
      weekly: { ...project.weekly, nextPlan: '试产', risks: null, required: false }, lockVersion: 4,
    } } });
    setIpdApiClient({ request } as any);
    const props = view();
    fireEvent.click(await screen.findByText('编辑周会'));
    fireEvent.change(screen.getByRole('textbox', { name: '下周计划' }), { target: { value: ' 试产 ' } });
    fireEvent.change(screen.getByRole('textbox', { name: '风险及进展' }), { target: { value: '' } });
    await chooseOption(screen.getByRole('combobox', { name: '是否需要周会' }), 'no');
    fireEvent.click(screen.getByText('保存周会'));
    await waitFor(() => expect(props.onWeeklySaved).toHaveBeenCalledOnce());
    expect(request.mock.calls[0][0]).toMatchObject({ url: 'plmWorkbench:ipdProjectUpdate', method: 'post' });
    expect(request.mock.calls[0][0].data).toEqual({
      projectId: 'P1', expectedLockVersion: 3, weekly: { nextPlan: '试产', risks: null, required: false },
    });
    expect(await screen.findByText('试产')).toBeTruthy();
  });
  it('冲突保留编辑内容，不以失败响应替换看板', async () => {
    const request = vi.fn().mockRejectedValue({ response: { status: 409, data: { message: '版本冲突' } } });
    setIpdApiClient({ request } as any);
    const props = view();
    fireEvent.click(await screen.findByText('编辑周会'));
    const field = screen.getByRole('textbox', { name: '本周完成情况' }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '仍在验证' } });
    fireEvent.click(screen.getByText('保存周会'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(field.value).toBe('仍在验证');
    expect(props.onWeeklySaved).not.toHaveBeenCalled();
  });
  it('按所选周和项目取快照，统计与筛选不混入本周数据，支持前进与返回', async () => {
    const request = vi.fn().mockResolvedValue({ data: { items: [
      { projectId: 'P1', completed: '上周联调', required: false },
    ] } });
    setIpdApiClient({ request } as any);
    view(true, [project, { ...project, id: 'P2', n: '无历史项目' }]);
    await screen.findAllByText('完成样机');
    const previous = weeklyMonday(Date.now() - 7 * 86400000);
    fireEvent.click(screen.getByText('上一周'));
    expect(await screen.findByText('上周联调')).toBeTruthy();
    expect(request.mock.calls[0][0]).toMatchObject({ url: 'plmWorkbench:ipdWeeklyHistory',
      params: { weekStart: previous, projectIds: JSON.stringify(['P1', 'P2']) } });
    expect(screen.getByText(previous + ' 当周')).toBeTruthy();
    expect(screen.getByText('需要周会 0 / 1')).toBeTruthy();
    expect(screen.queryByText('完成样机')).toBeNull();
    expect(screen.queryByText('编辑周会')).toBeNull();
    await chooseOption(screen.getByRole('combobox', { name: '筛选是否需要周会' }), 'yes');
    await waitFor(() => expect(screen.queryByText('上周联调')).toBeNull());
    fireEvent.click(screen.getByText('下一周'));
    await waitFor(() => expect(screen.getAllByText('完成样机')).toHaveLength(2));
    fireEvent.click(screen.getByText('上一周'));
    fireEvent.click(screen.getByText('回到本周'));
    expect(screen.getByText('需要周会 2 / 2')).toBeTruthy();
    expect(screen.queryByText('回到本周')).toBeNull();
  });
  it('同一抽屉切换历史和本周编辑时保留草稿', async () => {
    const request = vi.fn().mockResolvedValue({ data: { items: [
      { weekStart: '2026-12-07', completed: '上周验证', required: true },
    ] } });
    setIpdApiClient({ request } as any);
    view();
    fireEvent.click(await screen.findByText('编辑周会'));
    const sheet = screen.getByRole('dialog', { name: '周会详情' });
    const input = () => screen.getByRole('textbox', { name: '下周计划' }) as HTMLTextAreaElement;
    fireEvent.change(input(), { target: { value: '暂存计划' } });
    fireEvent.keyDown(screen.getByRole('tab', { name: '历史周快照' }), { key: 'Enter' });
    expect(await screen.findByText('上周验证')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.keyDown(screen.getByRole('tab', { name: '本周编辑' }), { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBe(sheet);
    expect(input().value).toBe('暂存计划');
  });
  it('按当前项目读取历史，历史只读', async () => {
    const request = vi.fn().mockResolvedValue({ data: { items: [{ weekStart: '2026-12-07', completed: '上周验证' }] } });
    setIpdApiClient({ request } as any);
    view(false);
    fireEvent.click(await screen.findByText('周会记录'));
    expect(await screen.findByText('上周验证')).toBeTruthy();
    expect(request.mock.calls[0][0]).toMatchObject({ url: 'plmWorkbench:ipdWeeklyHistory', params: { projectId: 'P1' } });
    expect(screen.queryByText('保存周会')).toBeNull();
  });
});

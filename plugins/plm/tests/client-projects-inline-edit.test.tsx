// @vitest-environment jsdom
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ProjectsView } from '../src/client/components/ProjectsView';
import { fetchIpdEmployeeDirectory, updateIpdProject } from '../src/client/ipd/ipdEngineApi';
import type { UpdateIpdProjectResult } from '../src/client/ipd/ipdClientTypes';
import { PRE_RESEARCH_FLOW_TEMPLATE_KEY } from '../src/shared/projectStages';
import type { RdProject } from '../src/shared/types';
import './rd-select';

vi.mock('../src/client/ipd/ipdEngineApi', () => ({
  updateIpdProject: vi.fn(), fetchIpdEmployeeDirectory: vi.fn(),
}));
vi.mock('../src/client/admin-config/runtime', async importOriginal => ({
  ...await importOriginal<typeof import('../src/client/admin-config/runtime')>(),
  usePlatformLines: () => [{ code: 'demo', label: '动态示例线' }],
}));

const base: RdProject = {
  id: 'sample-a', n: '样例甲', lv: '产品线级', ln: '历史线', category: '进行中', lpdtRoleCode: '成员甲',
  templateKey: PRE_RESEARCH_FLOW_TEMPLATE_KEY, tpl: '预研开发', st: '立项', hasWf: 0, fin: 0, rt: 0, up: '',
  tst: 0, ws: null, rel: null, od: 0, source: 'meegle', lockVersion: 4,
};
const update = vi.mocked(updateIpdProject);
const directory = vi.mocked(fetchIpdEmployeeDirectory);
const open = vi.fn();

function Harness({ projects = [base], canWrite = true }: { projects?: RdProject[]; canWrite?: boolean }) {
  const [level, setLevel] = useState<'ALL' | '公司级' | '部门级'>('ALL');
  return <ProjectsView projects={projects} canWrite={canWrite} roadmap={[]} rmLevel={level} onChangeRmLevel={setLevel}
    ovTpl="ALL" ovShowTest={false} onChangeOvTpl={vi.fn()} onChangeOvShowTest={vi.fn()}
    projTab="list" onChangeProjTab={vi.fn()} onClickProjectRow={open} />;
}

beforeEach(() => {
  let project = {
    name: base.n, lineName: base.ln, isKeyProject: false, projectCategory: base.category,
    stage: base.st, lpdtRoleCode: base.lpdtRoleCode, lockVersion: 4, workItemId: base.id,
  };
  update.mockImplementation(async change => {
    project = {
      ...project, name: change.name ?? project.name, lineName: change.productLine ?? project.lineName,
      isKeyProject: change.isKeyProject ?? project.isKeyProject, projectCategory: change.projectCategory ?? project.projectCategory,
      stage: change.stage ?? project.stage, lpdtRoleCode: change.lpdtRoleCode ? '成员乙' : project.lpdtRoleCode,
      lockVersion: project.lockVersion + 1,
    };
    return { project } as UpdateIpdProjectResult;
  });
  directory.mockResolvedValue({
    items: [{ userId: 'user-b', name: '成员乙', source: 'directory' }, { name: '成员丙', source: 'directory' }],
    total: 2, source: 'directory',
  });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function rename(name: string) {
  fireEvent.click(screen.getByRole('button', { name: /编辑项目名称/ }));
  const input = screen.getByRole('textbox', { name: '项目名称' });
  fireEvent.change(input, { target: { value: name } });
  return input;
}

async function choose(label: string, value: string, expected?: string[]) {
  const button = await screen.findByRole('button', { name: '编辑' + label });
  fireEvent.click(button);
  const list = within(await screen.findByRole('listbox'));
  if (expected) expect(list.getAllByRole('option').map(o => o.textContent)).toEqual(expected);
  fireEvent.click(list.getByRole('option', { name: value }));
  await waitFor(() => expect(screen.getByRole('button', { name: '编辑' + label }).textContent).toBe(value));
}

describe('项目清单原地编辑', () => {
  it('公共研发任务的阶段下拉只允许三个模板阶段', async () => {
    render(<Harness projects={[{ ...base, templateKey: 'ipd_public_rd_task_v1', tpl: '公共研发任务流程', st: '启动' }]} />);
    await choose('阶段', '执行', ['启动', '执行', '收尾']);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ projectId: base.id, stage: '执行' }));
  });

  it('将等级与搜索叠加，支持历史等级、单选切换和全部', async () => {
    render(<Harness projects={[base, { ...base, id: 'b', n: '样例乙', lv: '公司级' }, { ...base, id: 'c', n: '无关' }]} />);
    await waitFor(() => expect(document.querySelectorAll('[data-open-proj]').length).toBe(3));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: '样例' } });
    fireEvent.click(screen.getByRole('button', { name: '项目等级' }));
    const names = () => Array.from(document.querySelectorAll('[data-open-proj]'))
      .sort((a, b) =>
        Number(a.closest('[role="row"]')?.getAttribute('row-index') ?? 0)
        - Number(b.closest('[role="row"]')?.getAttribute('row-index') ?? 0))
      .map(el => el.textContent);
    fireEvent.click(screen.getByRole('option', { name: /部门级/ }));
    await waitFor(() => expect(names()).toEqual(['样例甲']));
    fireEvent.click(screen.getByRole('option', { name: /公司级/ }));
    await waitFor(() => expect(names()).toEqual(['样例乙']));
    fireEvent.click(screen.getByRole('option', { name: /全部/ }));
    await waitFor(() => expect(names()).toEqual(['样例甲', '样例乙']));
  });

  it('依次保存六列，使用返回版本，按模板列出阶段，更新公司级计数且不打开详情', async () => {
    render(<Harness />);
    await screen.findByRole('button', { name: /编辑项目名称/ });
    expect(directory).not.toHaveBeenCalled();
    fireEvent.keyDown(rename('  更新名称  '), { key: 'Enter' });
    await screen.findByText('更新名称');
    await choose('产品线', '动态示例线', ['动态示例线', '公研', '历史线']);
    await choose('项目等级', '公司级');
    expect(screen.getByRole('button', { name: /^公司级重点/ }).textContent).toContain('1');
    await choose('项目状态', '维护中');
    await choose('阶段', '方案', ['立项', '方案', '原型']);
    fireEvent.click(screen.getByRole('combobox', { name: '编辑负责人' }));
    const search = await screen.findByPlaceholderText('搜索…');
    await screen.findByText('成员乙');
    fireEvent.change(search, { target: { value: '乙' } });
    await waitFor(() => expect(screen.queryByText('成员丙')).toBeNull());
    fireEvent.click(screen.getByText('成员乙'));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '编辑负责人' }).textContent).toBe('成员乙'));
    expect(directory).toHaveBeenCalledTimes(1);
    expect(update.mock.calls.map(([input]) => input)).toEqual([
      { name: '更新名称' }, { productLine: '动态示例线' }, { isKeyProject: true },
      { projectCategory: '维护中' }, { stage: '方案' }, { lpdtRoleCode: 'user-b' },
    ].map((change, index) => ({ ...change, localOnly: true, projectId: base.id, expectedLockVersion: index + 4 })));
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('更新名称'));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: base.id, lockVersion: 10 }));
  });

  it('Esc 取消，失焦保存，冲突保留原值并提示，重试不跳过版本', async () => {
    render(<Harness />);
    await screen.findByRole('button', { name: /编辑项目名称/ });
    fireEvent.keyDown(rename('取消修改'), { key: 'Escape' });
    expect(update).not.toHaveBeenCalled();
    update.mockRejectedValueOnce(new Error('版本冲突，请刷新'));
    fireEvent.blur(rename('冲突值'));
    expect((await screen.findByRole('alert')).textContent).toContain('版本冲突');
    expect(screen.getByText(base.n)).toBeTruthy();
    fireEvent.blur(rename('第二次保存'));
    expect(await screen.findByText('第二次保存')).toBeTruthy();
    expect(update.mock.calls.map(([input]) => input.expectedLockVersion)).toEqual([4, 4]);
    expect(open).not.toHaveBeenCalled();
  });

  it('只读成员保留详情入口，六列均无编辑控件', async () => {
    render(<Harness canWrite={false} />);
    const nameEl = await screen.findByText(base.n);
    const row = nameEl.closest('[role="row"]')! as HTMLElement;
    expect(within(row).queryAllByLabelText(/^编辑/)).toHaveLength(0);
    fireEvent.click(nameEl);
    expect(open).toHaveBeenCalledWith(base);
    expect(update).not.toHaveBeenCalled();
    expect(directory).not.toHaveBeenCalled();
  });
});

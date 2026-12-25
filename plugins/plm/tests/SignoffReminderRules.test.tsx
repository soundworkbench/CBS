// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { SignoffReminderRules } from '../src/client/collab-ops/SignoffReminderRules';

afterEach(cleanup);

it('saves the department switches independently of reminders and shows previews and delivery counts', async () => {
  const rule = { immediate: true, daily: true, workdaysOnly: true, dry_run: true, version: 7 };
  const log = { time: '2026-01-01T00:00:00Z', operator: '工程变更终审', ecrNo: 'ECR-1' };
  const request = vi.fn(async ({ data }) => ({ data: { data: {
    departmentEnabled: true, enabled: false, rule: data ?? rule, logs: [
      { ...log, id: '1', trigger: 'department', dry_run: true, departmentCount: 2, subject: '样品换料',
        departments: ['研发部', '测试部'] },
      { ...log, id: '2', trigger: 'delivery', dry_run: false, sent: 3, skipped: 0, failed: 1 },
      { ...log, id: '3', trigger: 'delivery', dry_run: true, suppressed: 1, sent: 0, skipped: 0, failed: 0 },
      { ...log, id: '4', trigger: 'department', dry_run: false, departmentCount: 1, subject: '旧记录' },
      { ...log, id: '5', trigger: 'daily', dry_run: false, pending: 3, suppressed: 1, queued: 1,
        missing_recipient_user_id: 1, sent: 0, skipped: 1, failed: 0 },
    ],
  } } }));
  const ui = render(<SignoffReminderRules client={{ request } as any} />);
  expect(await ui.findByRole('heading', { name: '工程变更签批后部门通告' })).toBeTruthy();
  expect(await ui.findByText(/ECR-1 · 样品换料 · 2 个部门/)).toBeTruthy();
  expect(ui.getByText(/2 个部门 · 研发部、测试部/)).toBeTruthy();
  expect(ui.getByText(/旧记录 · 1 个部门/)).toBeTruthy();
  expect(ui.getByText(/预演回执 1 · 发送 0/)).toBeTruthy();
  expect(ui.getByText(/待签 3 · 已抑制 1 · 排队中 1 · 未匹配账号 1/)).toBeTruthy();
  expect(ui.getByText(/ECR-1 · 发送 3 · 跳过 0 · 失败 1/)).toBeTruthy();
  fireEvent.click(ui.getByRole('switch', { name: '启用部门通告', checked: false }));
  fireEvent.click(ui.getByRole('switch', { name: '部门通告仅预演', checked: true }));
  expect(ui.getByText(/发送一次站内通告/)).toBeTruthy();
  fireEvent.click(ui.getByText('保存规则'));
  await ui.findByText('催办规则已保存');
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    url: 'plmWorkbench:plmEcrReminderConfigure',
    data: { ...rule, departmentNotice: { enabled: true, dry_run: false } },
  }));
  expect(ui.getByRole('switch', { name: '部门通告仅预演', checked: false })).toBeTruthy();
});

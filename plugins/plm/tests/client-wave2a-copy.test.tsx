// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessAuditLogsView, MembersRolesView, TrialAllowlistView, setAccessControlApiClient } from '../src/client/access-control';
import { clearSwrCache } from '../src/client/api/routeCache';
import { BusinessCaseSection } from '../src/client/commercial-loop/BusinessCaseSection';
import { RdWorkbenchApp } from '../src/client/components/RdWorkbenchApp';
import { GtmLaunchPanel } from '../src/client/gtm/GtmLaunchPanel';
import { createGtmApi } from '../src/client/gtm/gtmApi';
import { McpSettingsView } from '../src/client/mcp/McpSettingsView';
import { inspectOptions } from './rd-select';

vi.mock('../src/client/components/useWorkbenchData', () => ({
  useWorkbenchData: () => ({ snapshot: null, planning: null, authRequired: true }),
  useWorkbenchDismissListeners: () => {},
}));

afterEach(() => {
  cleanup();
  setAccessControlApiClient(null);
  clearSwrCache();
  vi.unstubAllGlobals();
});

function clientReturning(data: unknown) {
  return { request: vi.fn().mockResolvedValue({ data: { data } }) };
}

const labels = ['系统管理员', 'PMO 治理', 'PLM 管理员', '文控管理员', '研发成员', '只读观察者'];
const roleCodes = /\b(rd_builder|rd_pmo|plm_admin|doc_control|rd_member|rd_viewer|admin|root)\b/;

function closeDialog(dialog: HTMLElement) {
  const close = within(dialog).getByRole('button', { name: '关闭' });
  expect(
    close.dataset.variant === 'ghost' ||
    close.dataset.slot === 'dialog-close' ||
    close.classList.contains('sw-dialog-close') ||
    close.classList.contains('sw-modal-close'),
  ).toBe(true);
  expect(close.style.border).toBe('');
  const visibleText = Array.from(close.childNodes)
    .filter((node) => !(node instanceof HTMLElement && node.classList.contains('sr-only')))
    .map((node) => node.textContent ?? '')
    .join('')
    .trim();
  expect(visibleText).toBe('');
  expect(close.querySelector('svg.lucide-x')).not.toBeNull();
  fireEvent.click(close);
  expect(screen.queryByRole('dialog')).toBeNull();
}

describe('工作台文案与表单初始值', () => {
  it('MCP 旧入口说明统一顶栏位置和存量密钥兼容方式', () => {
    const client = clientReturning({ canManageTeam: true });
    render(<McpSettingsView apiClient={client} />);
    expect(screen.getByRole('heading', { name: 'MCP 接入' })).toBeTruthy();
    expect(screen.getByText(/顶部共享外壳的「MCP 接入」按钮/).textContent).toContain('/mcp');
    expect(screen.getByRole('alert').textContent).toMatch(/旧密钥已自动迁移.*无需换钥/);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(client.request).not.toHaveBeenCalled();
  });

  it('新建商业论证只保留已选项目，空字段提供输入提示', () => {
    const props = { items: [], comparison: null, busy: false, onCreate: vi.fn(), onFreeze: vi.fn(), onSelectProjectCode: vi.fn() };
    const view = render(<BusinessCaseSection {...props} selectedProjectCode="" />);
    fireEvent.click(screen.getByText('新建商业论证'));
    for (const label of ['项目代号', '产品线', '商业论证标题']) {
      const input = screen.getByLabelText<HTMLInputElement>(label);
      expect(input.value).toBe('');
      expect(input.placeholder).toContain(label);
    }
    view.unmount();
    render(<BusinessCaseSection {...props} selectedProjectCode="PRJ-02" />);
    fireEvent.click(screen.getByText('新建商业论证'));
    expect(screen.getByLabelText<HTMLInputElement>('项目代号').value).toBe('PRJ-02');
  });

  it('新建上市计划不预填产品线或日期，保存时仅使用实际输入', async () => {
    const api = {
      ...createGtmApi(null),
      listLaunchPlans: vi.fn().mockResolvedValue({ items: [], avg_readiness_score: 0, total_blocking_count: 0 }),
      upsertLaunchPlan: vi.fn().mockResolvedValue({}),
    };
    render(<GtmLaunchPanel api={api} />);
    await screen.findByText(/暂无上市计划记录/);
    fireEvent.click(screen.getByText('新建上市计划'));
    const line = screen.getByPlaceholderText<HTMLInputElement>('所属产品线');
    expect(line.value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('目标上市日期').value).toBe('');
    fireEvent.change(screen.getByPlaceholderText('计划编码'), { target: { value: 'LP-1' } });
    fireEvent.change(screen.getByPlaceholderText('上市计划标题'), { target: { value: '首发计划' } });
    fireEvent.click(screen.getByText('保存计划'));
    expect(screen.getByRole('alert').textContent).toContain('所属产品线');
    expect(api.upsertLaunchPlan).not.toHaveBeenCalled();
    fireEvent.change(line, { target: { value: ' 测量仪器 ' } });
    fireEvent.click(screen.getByText('保存计划'));
    await waitFor(() => expect(screen.queryByText('保存计划')).toBeNull());
    expect(api.upsertLaunchPlan).toHaveBeenCalledWith(expect.objectContaining({
      product_line: '测量仪器', target_ga_date: null,
    }));
  });

  it('未登录时显示通用工作台标题', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: { roles: [] } })));
    render(<RdWorkbenchApp initialNav="projects" />);
    expect(await screen.findByRole('heading', { name: '产品工作台' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '前往登录' })).toBeTruthy();
  });
});

describe('权限治理', () => {
  it('无管理权限时仅展示业务角色名', () => {
    const { container } = render(<>
      <MembersRolesView canManageAccess={false} currentUserId={null} />
      <TrialAllowlistView canManageAccess={false} />
      <AccessAuditLogsView canManageAccess={false} />
    </>);
    expect(screen.getAllByText(/系统管理员和宿主管理员/)).toHaveLength(3);
    expect(container.textContent).not.toMatch(roleCodes);
  });

  it('成员调整弹窗显示六种角色名称，可通过图标关闭', async () => {
    setAccessControlApiClient(clientReturning({
      items: [{ userId: '1', username: 'test-user', roles: ['rd_builder'], status: 'active' }],
      total: 1, roleCounts: { rd_builder: 1 },
    }));
    render(<MembersRolesView currentUserId="1" canManageAccess />);
    fireEvent.click(await screen.findByText('调整角色'));
    const dialog = screen.getByRole('dialog');
    for (const label of labels) expect(dialog.textContent).toContain(label);
    expect(dialog.textContent).not.toMatch(roleCodes);
    closeDialog(dialog);
  });

  it('白名单初始角色保留枚举值，菜单只显示角色名称，可通过图标关闭', async () => {
    setAccessControlApiClient(clientReturning({
      items: [], total: 0, summary: { total: 0, activeCount: 0, disabledCount: 0 },
    }));
    render(<TrialAllowlistView canManageAccess />);
    fireEvent.click(screen.getByText('开通试用准入'));
    const dialog = screen.getByRole('dialog');
    const select = within(dialog).getByRole('combobox', { name: '初始角色' });
    expect(select.dataset.value).toBe('rd_member');
    expect(select.textContent).toBe('研发成员');
    expect((await inspectOptions(select)).map(option => option.label)).toEqual(labels);
    closeDialog(dialog);
  });

  it('操作审计在表格与悬停详情中显示中文角色', async () => {
    setAccessControlApiClient(clientReturning({
      total: 1, items: [{
        id: '1', eventType: 'role_assigned', createdAt: '2026-01-01T12:00:00Z', actorRoleLabel: 'admin',
        beforeJson: { roles: ['rd_pmo', 'plm_admin', 'doc_control'] }, afterJson: { defaultRole: 'rd_member' },
      }],
    }));
    const { container } = render(<AccessAuditLogsView canManageAccess />);
    expect(await screen.findByText('宿主管理员')).toBeTruthy();
    expect(screen.getByTitle('角色：PMO 治理、PLM 管理员、文控管理员')).toBeTruthy();
    expect(screen.getByTitle('初始角色：研发成员')).toBeTruthy();
    expect(container.textContent).not.toMatch(roleCodes);
  });
});

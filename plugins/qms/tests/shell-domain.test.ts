import { describe, expect, it, beforeEach } from 'vitest';
import {
  hasContactData,
  workbenchRegistrationSchema,
} from '../../workbench-shell/src/shared/registration';
import {
  defaultRolesForAction,
  resolveQmsRoleLabel,
} from '../src/shared/roles';
import {
  clearQmsPendingCache,
  createQmsPendingCountAdapter,
  createQmsSearchAdapter,
  QMS_ROUTES,
  QMS_SHELL_DOMAIN,
  QMS_WORKBENCH_ICON,
  QMS_WORKBENCH_REGISTRATION,
} from '../src/shared/shell-domain';

describe('QMS_WORKBENCH_REGISTRATION contract & privacy', () => {
  beforeEach(() => {
    clearQmsPendingCache();
  });

  it('passes workbenchRegistrationSchema strict validation with expected metadata', () => {
    const parsed = workbenchRegistrationSchema.parse(QMS_WORKBENCH_REGISTRATION);
    expect(parsed.id).toBe('qms');
    expect(parsed.layoutMode).toBe('inset');
    expect(parsed.group).toBe('core-process');
    expect(parsed.basePath).toBe('/qms');
    expect(QMS_WORKBENCH_ICON).toBe('shield-check');
    expect(parsed.menus[0]?.icon).toBe('shield-check');
  });

  it('enforces <= 4 char labels on all 1st & 2nd level menus, linear icons on 1st level, and zero icons on 2nd level', () => {
    expect(QMS_SHELL_DOMAIN.menus).toHaveLength(4);
    for (const group of QMS_SHELL_DOMAIN.menus) {
      expect(Array.from(group.label).length).toBeLessThanOrEqual(4);
      expect(group.icon).toBeTruthy();
      expect(group.children.length).toBeGreaterThan(0);
      for (const child of group.children) {
        expect(Array.from(child.label).length).toBeLessThanOrEqual(4);
        expect('icon' in child).toBe(false);
      }
    }

    const leafPaths = QMS_SHELL_DOMAIN.menus.flatMap((m) => m.children.map((c) => c.path));
    expect(leafPaths).toEqual([
      QMS_ROUTES.dashboard,
      QMS_ROUTES.rma,
      QMS_ROUTES.inspections,
      QMS_ROUTES.ncr,
      QMS_ROUTES.capa,
      QMS_ROUTES.scar,
      QMS_ROUTES.supplierQuality,
      QMS_ROUTES.documents,
      QMS_ROUTES.training,
      QMS_ROUTES.audits,
    ]);
    expect(QMS_SHELL_DOMAIN.menus.find(menu => menu.label === '供应质量')?.children)
      .toContainEqual({ key: 'supplier-quality', label: '供应绩效', path: '/qms/supplier-quality' });
    expect(QMS_WORKBENCH_REGISTRATION.requiredRoles).toEqual(expect.arrayContaining(['qms_engineer', 'qms_auditor']));
  });

  it('retires standalone overview / 系统蓝图 personal settings entry in favor of shared /blueprint/qms', () => {
    expect(QMS_WORKBENCH_REGISTRATION.settings).toEqual([]);
    expect(
      QMS_WORKBENCH_REGISTRATION.settings?.some(
        (s) => s.key === 'overview' || s.label === '系统蓝图' || s.path === '/qms/overview',
      ),
    ).toBe(false);
  });

  it('maps every internal QMS role code to a Chinese business role label without leaking raw codes', () => {
    for (const role of defaultRolesForAction('workbench.access', 'inspection.read')) {
      const label = resolveQmsRoleLabel([role]);
      expect(label).not.toContain('qms_');
      expect(/[\u4e00-\u9fff]/.test(label)).toBe(true);
    }
  });

  it('searchAdapter filters out PII/contact info and honors AbortSignal timeout', async () => {
    const search = createQmsSearchAdapter({
      timeoutMs: 80,
      extraProvider: async (_q, signal) => {
        expect(signal.aborted).toBe(false);
        return [
          { id: 'qms:safe', label: '来料异常', path: '/qms/ncr', detail: '批次质检记录' },
          { id: 'qms:pii-email', label: '联系邮箱', path: '/qms/ncr', detail: 'qa@example.com' },
          { id: 'qms:pii-phone', label: '联系电话', path: '/qms/ncr', detail: '+1-555-010-9999' },
        ];
      },
    });

    const results = await search('不合格品');
    expect(results.some((r) => r.path === '/qms/ncr')).toBe(true);
    expect(results.some((r) => r.id === 'qms:pii-email')).toBe(false);
    expect(results.some((r) => r.id === 'qms:pii-phone')).toBe(false);
    for (const item of results) {
      expect(hasContactData(item.label)).toBe(false);
      expect(hasContactData(item.detail ?? '')).toBe(false);
    }

    // Contact-like query returns empty without calling provider.
    expect(await search('qa@example.com')).toEqual([]);

    // Pre-aborted signal rejects immediately.
    const aborted = new AbortController();
    aborted.abort(new Error('cancelled'));
    await expect(search('质量', aborted.signal)).rejects.toThrow();

    // Slow provider aborts on timeout.
    const slowSearch = createQmsSearchAdapter({
      timeoutMs: 50,
      extraProvider: (_q, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    });
    await expect(slowSearch('质量')).rejects.toThrow();
  });

  it('pendingCountAdapter caches results for short TTL and refreshes after expiry', async () => {
    let clock = 1_000;
    let calls = 0;
    const pending = createQmsPendingCountAdapter({
      ttlMs: 5_000,
      now: () => clock,
      fetcher: async () => {
        calls += 1;
        return {
          count: calls,
          items: [{ id: 'qms:ncr-open', label: '待评审不合格品', path: '/qms/ncr', count: calls }],
        };
      },
    });

    const first = await pending({ userId: 'u-101' });
    const second = await pending({ userId: 'u-101' });
    expect(first.count).toBe(1);
    expect(second.count).toBe(1);
    expect(calls).toBe(1);

    clock += 5_001;
    const third = await pending({ userId: 'u-101' });
    expect(third.count).toBe(2);
    expect(calls).toBe(2);
  });
});

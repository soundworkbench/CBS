import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { platformConfigRegistry } from '../../workbench-shell/src/shared/server-registry';
import {
  DEFAULT_PILOT_FIELD_POLICY, PILOT_FIELDS, normalizePilotFieldPolicy, resolvePilotFieldPermissions,
} from '../src/shared/doc-rma-pilot/field-policy';
import { createDocRmaPilotActions, DOC_RMA_PILOT_ACTION_NAMES } from '../src/server/doc-rma-pilot/actions';
import {
  ensurePilotPolicyRolesExist, loadPilotFieldPolicy, registerPilotFieldPolicy,
} from '../src/server/doc-rma-pilot/field-policy';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));

describe('试制岗位权限', () => {
  const all = [
    'create_and_base', 'production_order_and_status', 'planned_qty', 'built_qty',
    'passed_qty_and_notes', 'sw_versions', 'hw_version', 'mech_version', 'void_batch', 'manage_issues',
    'register_shortage', 'update_shortage_eta', 'apply_shortage_substitute', 'urge_shortage',
  ];
  it.each([
    { aliases: ['rd_pm', 'pdt_manager', 'project_manager'], fields: ['create_and_base', 'manage_issues', 'urge_shortage'] },
    { aliases: ['rd_pmc'], fields: ['production_order_and_status', 'planned_qty', 'built_qty', 'passed_qty_and_notes', 'manage_issues',
      'register_shortage', 'update_shortage_eta', 'apply_shortage_substitute', 'urge_shortage'] },
    { aliases: ['rd_production_mgr'], fields: ['planned_qty', 'built_qty', 'passed_qty_and_notes', 'manage_issues', 'register_shortage', 'urge_shortage'] },
    { aliases: ['qa_lead', 'quality_engineer', 'test_engineer'], fields: ['passed_qty_and_notes', 'sw_versions', 'manage_issues'] },
    { aliases: ['hw_engineer', 'hardware_engineer'], fields: ['hw_version', 'manage_issues'] },
    { aliases: ['me_engineer', 'structure_engineer'], fields: ['mech_version', 'manage_issues'] },
    { aliases: ['rd_eng_supervisor'], fields: ['void_batch', 'manage_issues', 'urge_shortage'] },
    { aliases: ['rd_buyer'], fields: ['update_shortage_eta'] },
    { aliases: ['root', 'admin', 'rd_admin', 'rd_builder', 'plm_admin'], fields: all },
  ])('默认权限匹配 $aliases', ({ aliases, fields }) => {
    expect(PILOT_FIELDS).toEqual(all);
    for (const role of aliases) {
      const result = resolvePilotFieldPermissions([role], DEFAULT_PILOT_FIELD_POLICY);
      for (const key of PILOT_FIELDS) {
        expect(result[key]).toBe(fields.includes(key));
        expect(Boolean(result.readOnlyHints[key])).toBe(!fields.includes(key));
      }
    }
  });

  it('升级完整旧配置，保留撤销项，拒绝残缺的新配置', () => {
    const legacy = Object.fromEntries(all.slice(0, 10).map(field => [field, []]));
    expect(normalizePilotFieldPolicy(legacy)).toEqual({ ...DEFAULT_PILOT_FIELD_POLICY, ...legacy });
    expect(() => normalizePilotFieldPolicy({ ...legacy, register_shortage: [] })).toThrow();
    expect(DEFAULT_PILOT_FIELD_POLICY.shortageFeishuNotifyEnabled).toBe(false);
  });

  it('多岗取并集，空授权不回填，提示随配置更新', () => {
    const custom = normalizePilotFieldPolicy({
      ...DEFAULT_PILOT_FIELD_POLICY, hw_version: [], void_batch: ['pmc', 'pm'],
    });
    expect(custom.void_batch).toEqual(['pm', 'pmc']);
    const result = resolvePilotFieldPermissions(['project_manager', 'test_engineer', 'hw_engineer'], custom);
    expect(PILOT_FIELDS.filter(key => result[key])).toEqual([
      'create_and_base', 'passed_qty_and_notes', 'sw_versions', 'void_batch', 'manage_issues', 'urge_shortage',
    ]);
    expect(result.readOnlyHints.hw_version).toContain('尚未分配');
    const viewer = resolvePilotFieldPermissions(['rd_viewer', 'unknown'], custom);
    expect(PILOT_FIELDS.some(key => viewer[key])).toBe(false);
    expect(viewer.readOnlyHints.void_batch).toContain('项目经理、PMC');
    expect(resolvePilotFieldPermissions(['admin'], custom).hw_version).toBe(false);
  });

  it('注册严格配置，拒绝额外字段、未知或重复岗位并支持注销', () => {
    const db = { sequelize: {} } as Database;
    const unregister = registerPilotFieldPolicy(db);
    const registry = platformConfigRegistry(db);
    const config = registry.get('plm', 'pilot_field_policy')!;
    expect(config.defaultValue).toEqual(DEFAULT_PILOT_FIELD_POLICY);
    expect(config.editableRoles).toEqual(expect.arrayContaining(['root', 'admin', 'rd_builder']));
    expect(config.editableRoles).not.toContain('rd_pmc');
    expect(config.readRoles).toContain('rd_pmc');
    expect(config.validate({})).toBe(false);
    expect(config.validate({ ...DEFAULT_PILOT_FIELD_POLICY, register_shortage: ['buyer'] })).toBe(false);
    expect(config.validate({ ...DEFAULT_PILOT_FIELD_POLICY, shortageFeishuNotifyEnabled: 1 })).toBe(false);
    for (const patch of [{ extra: true }, { void_batch: ['guest'] }, { planned_qty: ['test', 'test'] }, { built_qty: true }]) {
      expect(config.validate({ ...DEFAULT_PILOT_FIELD_POLICY, ...patch })).toBe(false);
    }
    unregister();
    expect(registry.get('plm', 'pilot_field_policy')).toBeUndefined();
  });

  it('事务外读取，缺表或无记录回落，其他数据库错误和损坏配置不放行', async () => {
    const query = vi.fn()
      .mockRejectedValueOnce({ original: { code: '42P01' } })
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{ payload: JSON.stringify({ ...DEFAULT_PILOT_FIELD_POLICY, void_batch: [] }) }]])
      .mockRejectedValueOnce({ code: '42501' })
      .mockResolvedValueOnce([[{ payload: {} }]]);
    const db = { sequelize: { query } } as unknown as Database;
    expect(await loadPilotFieldPolicy(db)).toEqual(DEFAULT_PILOT_FIELD_POLICY);
    expect(await loadPilotFieldPolicy(db)).toEqual(DEFAULT_PILOT_FIELD_POLICY);
    expect((await loadPilotFieldPolicy(db)).void_batch).toEqual([]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM wb_platform_configs'),
      { bind: ['plm', 'pilot_field_policy'] });
    await expect(loadPilotFieldPolicy(db)).rejects.toMatchObject({ code: '42501' });
    await expect(loadPilotFieldPolicy(db)).rejects.toThrow();
  });

  it('仅补齐缺失的岗位，不更新已存在的角色或授予配置权限', async () => {
    const existing = { name: 'rd_pmc', title: '现有岗位' };
    const records = [existing];
    const model = {
      findOne: async ({ where }: { where: { name: string } }) => records.find(role => role.name === where.name),
      create: vi.fn(async (role: typeof existing) => records.push(role)),
    };
    const db = { getCollection: (name: string) => name === 'roles' ? { model } : undefined } as unknown as Database;
    await ensurePilotPolicyRolesExist(db);
    await ensurePilotPolicyRolesExist(db);
    expect(model.create).toHaveBeenCalledTimes(4);
    expect(records).toMatchObject([
      { name: 'rd_pmc', title: '现有岗位' },
      { name: 'rd_production_mgr', title: '生产经理', default: false, allowConfigure: false },
      { name: 'rd_eng_supervisor', title: '工程主管', default: false, allowConfigure: false },
      { name: 'rd_buyer', title: '采购', default: false, allowConfigure: false },
      { name: 'quality_engineer', title: '质量/测试工程师', default: false, allowConfigure: false },
    ]);
  });

  it('只读动作仅按数据库岗位计算，不接受请求伪造的管理角色', async () => {
    const policy = normalizePilotFieldPolicy({ ...DEFAULT_PILOT_FIELD_POLICY, planned_qty: [] });
    const query = vi.fn().mockResolvedValue([[{ payload: policy }]]);
    const model = { findAll: vi.fn().mockResolvedValue([{ roleName: 'rd_pmc' }]) };
    const db = { sequelize: { query }, getCollection: () => ({ model }) } as unknown as Database;
    const { pilotFieldPolicyGet } = createDocRmaPilotActions(db);
    expect(DOC_RMA_PILOT_ACTION_NAMES).toContain('pilotFieldPolicyGet');
    const invoke = async (method: string) => {
      const ctx = {
        db, state: { currentUser: { id: 5, roles: ['admin'] }, currentRole: 'root' },
        request: { method, headers: { 'x-role': 'admin' } }, set: vi.fn(),
      } as unknown as ActionContext;
      await pilotFieldPolicyGet(ctx, async () => {});
      return ctx;
    };
    const first = await invoke('GET');
    expect(first.body).toEqual({ data: { policy, effective: resolvePilotFieldPermissions(['rd_pmc'], policy) } });
    expect(first.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    model.findAll.mockResolvedValue([{ roleName: 'rd_viewer' }]);
    expect((await invoke('GET')).body).toMatchObject({ data: { effective: { built_qty: false } } });
    expect((await invoke('POST')).status).toBe(405);
    expect(query).toHaveBeenCalledTimes(2);
  });
});

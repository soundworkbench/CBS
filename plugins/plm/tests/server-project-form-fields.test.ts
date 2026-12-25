import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: unknown) => c,
}));

import {
  RD_PROJECTS_ADDITIVE_FIELDS,
  applyIpdAdditiveSchemaMigration,
  createNativeProject,
  listIpdEmployeeDirectory,
  mapProjectRow,
  normalizeProjectCategory,
  seedIpdTemplatesAndPreReview,
  updateIpdProject,
} from '../src/server/ipd/index';
import { projectSchedules } from '../src/server/project-release';
import { buildSnapshotFromDb } from '../src/server/project-snapshot';
import {
  createSchemaEnforcingMockDb,
  PDT_ACTOR,
} from './server-ipd-engine-test-helpers';

async function setupDb() {
  const db = createSchemaEnforcingMockDb() as unknown as Database;
  await seedIpdTemplatesAndPreReview(db);
  return db;
}

describe('Issue #171 Server: Project form fields, Zero-PII employee directory, level linkage & category overdue', () => {
  it('validates product line, project level, project category, and zero-PII project manager on create & update', async () => {
    const db = await setupDb();

    // 1. Create with explicit 公司级 (even on grade B) and default category 进行中
    const created = await createNativeProject(
      db,
      {
        name: '数采网关 V2',
        lineName: '数采传感',
        grade: 'B',
        lpdtRoleCode: '陈明',
        isKeyProject: true,
        plannedReleaseDate: '2026-01-01',
      },
      PDT_ACTOR,
    );
    expect(created.project.lineName).toBe('数采传感');
    expect(created.project.lpdtRoleCode).toBe('陈明');
    expect(created.project.isKeyProject).toBe(true);
    expect(created.project.projectCategory).toBe('进行中');

    // 2. Reject invalid projectCategory
    await expect(
      createNativeProject(
        db,
        {
          name: '非法类别测试',
          lineName: '声像噪声',
          grade: 'A',
          projectCategory: '未知状态' as any,
        },
        PDT_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

    // 3. Reject PII in lpdtRoleCode (email, CN phone, Feishu open_id)
    const fakePmEmail = ['pm', 'example.com'].join('@');
    await expect(
      createNativeProject(
        db,
        {
          name: '邮箱拦截测试',
          lineName: '电声异响',
          grade: 'A',
          lpdtRoleCode: fakePmEmail,
        },
        PDT_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'PII_VIOLATION', status: 400 });

    const fakePhone = ['138', '0000', '8000'].join('');
    await expect(
      createNativeProject(
        db,
        {
          name: '手机拦截测试',
          lineName: '电声异响',
          grade: 'A',
          lpdtRoleCode: `林工 ${fakePhone}`,
        },
        PDT_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'PII_VIOLATION', status: 400 });

    const fakeOpenId = ['ou', '_', 'abcdef1234567890'].join('');
    await expect(
      updateIpdProject(
        db,
        {
          projectId: created.project.workItemId,
          expectedLockVersion: created.project.lockVersion,
          lpdtRoleCode: fakeOpenId,
        },
        PDT_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'PII_VIOLATION', status: 400 });

    // 4. Update projectCategory -> 已结项, isKeyProject -> false (部门级), lineName -> 声像噪声
    db.collection({ name: 'users', fields: [{ name: 'nickname', type: 'string' }] });
    await db.getCollection('users')!.model.create({ nickname: '林工' });
    const updated = await updateIpdProject(
      db,
      {
        projectId: created.project.workItemId,
        expectedLockVersion: created.project.lockVersion,
        lineName: '声像噪声',
        lpdtRoleCode: '林工',
        isKeyProject: false,
        projectCategory: '已结项',
      },
      PDT_ACTOR,
    );
    expect(updated.project.lineName).toBe('声像噪声');
    expect(updated.project.lpdtRoleCode).toBe('林工');
    expect(updated.project.isKeyProject).toBe(false);
    expect(updated.project.projectCategory).toBe('已结项');
    expect(updated.changedFields).toEqual(
      expect.arrayContaining(['line_name', 'lpdt_role_code', 'is_key_project', 'project_category']),
    );
  });

  it('links projectCategory=已结项 to overdue calculation (zero overdue) while keeping 进行中/维护中/已暂停 overdue-aware', async () => {
    const db = await setupDb();
    const nowMs = Date.parse('2026-12-17T08:00:00+08:00');

    const rows = [
      {
        work_item_id: 'NAT-CAT-OPEN',
        source: 'native',
        data_source: 'native',
        status: 'open',
        stage: '开发',
        project_category: '进行中',
        planned_release_date: '2026-12-07',
      },
      {
        work_item_id: 'NAT-CAT-MAINT',
        source: 'native',
        data_source: 'native',
        status: 'open',
        stage: '发布',
        project_category: '维护中',
        planned_release_date: '2026-12-07',
      },
      {
        work_item_id: 'NAT-CAT-PAUSED',
        source: 'native',
        data_source: 'native',
        status: 'open',
        stage: '验证',
        project_category: '已暂停',
        planned_release_date: '2026-12-07',
      },
      {
        work_item_id: 'NAT-CAT-CLOSED',
        source: 'native',
        data_source: 'native',
        status: 'open',
        stage: '发布',
        project_category: '已结项',
        planned_release_date: '2026-12-07',
      },
    ];

    const schedules = await projectSchedules(db, rows, [], nowMs);
    expect(schedules.get('NAT-CAT-OPEN')?.od).toBe(10);
    expect(schedules.get('NAT-CAT-MAINT')?.od).toBe(10);
    expect(schedules.get('NAT-CAT-PAUSED')?.od).toBe(10);
    expect(schedules.get('NAT-CAT-CLOSED')?.od).toBe(0);
  });

  it('projects lv=公司级/部门级 and category in snapshot', async () => {
    const db = await setupDb();
    await createNativeProject(
      db,
      {
        workItemId: 'NAT-SNAP-KEY',
        name: '公司级重点样机',
        lineName: '数采传感',
        grade: 'B',
        lpdtRoleCode: '周工',
        isKeyProject: true,
        projectCategory: '维护中',
      },
      PDT_ACTOR,
    );
    await createNativeProject(
      db,
      {
        workItemId: 'NAT-SNAP-DEPT',
        name: '部门级常规样机',
        lineName: '电声异响',
        grade: 'S',
        lpdtRoleCode: '赵工',
        isKeyProject: false,
        projectCategory: '已暂停',
      },
      PDT_ACTOR,
    );

    const snapshot = await buildSnapshotFromDb(db);
    expect(snapshot).toBeTruthy();
    const keyProj = snapshot!.projects.find((p) => p.id === 'NAT-SNAP-KEY');
    const deptProj = snapshot!.projects.find((p) => p.id === 'NAT-SNAP-DEPT');
    expect(keyProj?.lv).toBe('公司级');
    expect(keyProj?.category).toBe('维护中');
    expect(keyProj?.lpdtRoleCode).toBe('周工');
    expect(deptProj?.lv).toBe('部门级');
    expect(deptProj?.category).toBe('已暂停');
  });

  it('returns Zero-PII employee directory from users table with search and falls back safely to synced project members when empty', async () => {
    const fakePhone = ['139', '0000', '9999'].join('');
    const fakeOpenId = ['ou', '_', '9988776655443322'].join('');
    const fakeChenEmail = ['chen', 'example.com'].join('@');
    const fakeLinEmail = ['lin', 'example.com'].join('@');
    const fakeBadEmail = ['bad', 'example.com'].join('@');
    const fakeLeakEmail = ['leak', 'example.com'].join('@');

    // Case 1: Users directory populated (including dirty PII entries that must be stripped)
    const usersDb = {
      getCollection(name: string) {
        if (name === 'users') {
          return {
            model: {
              rawAttributes: { nickname: {}, email: {}, phone: {} },
              findAll: async () => [
                { nickname: '陈明', email: fakeChenEmail, phone: fakePhone },
                { nickname: '林工', email: fakeLinEmail },
                { nickname: 'root' },
                { nickname: fakeBadEmail },
                { nickname: fakePhone },
                { nickname: fakeOpenId },
              ],
            },
          };
        }
        return undefined;
      },
    } as any;

    const fullDir = await listIpdEmployeeDirectory(usersDb);
    expect(fullDir.source).toBe('directory');
    expect(fullDir.items.map((i) => i.name)).toEqual(['陈明', '林工']);
    expect(JSON.stringify(fullDir)).not.toContain('@');
    expect(JSON.stringify(fullDir)).not.toContain(fakePhone);
    expect(JSON.stringify(fullDir)).not.toContain(fakeOpenId);

    const searched = await listIpdEmployeeDirectory(usersDb, { search: '林' });
    expect(searched.items.map((i) => i.name)).toEqual(['林工']);

    // Case 2: Users directory empty -> fallback to synced project members (still Zero-PII)
    const fallbackDb = {
      getCollection(name: string) {
        if (name === 'users') {
          return { model: { findAll: async () => [] } };
        }
        if (name === 'rd_projects') {
          return {
            model: {
              findAll: async () => [
                { lpdt_role_code: '周工', raw_json: { roadmap: { owner: '孙工' } } },
                { lpdt_role_code: fakeLeakEmail },
              ],
            },
          };
        }
        if (name === 'rd_workflow_nodes') {
          return {
            model: {
              findAll: async () => [
                { owner_name: '吴工、周工', raw_json: { ow: ['吴工', fakeOpenId] } },
              ],
            },
          };
        }
        return undefined;
      },
    } as any;

    const fallback = await listIpdEmployeeDirectory(fallbackDb);
    expect(fallback.source).toBe('project_fallback');
    expect(fallback.items.map((i) => i.name)).toEqual(['孙工', '吴工', '周工']);
    expect(JSON.stringify(fallback)).not.toContain('@');
    expect(JSON.stringify(fallback)).not.toContain(fakeOpenId);
  });

  it('defines project_category as nullable without default and derives category from status/raw_json.project.fin when empty', () => {
    const field = RD_PROJECTS_ADDITIVE_FIELDS.find((f) => f.name === 'project_category');
    expect(field).toBeTruthy();
    expect(field?.allowNull).toBe(true);
    expect(field?.defaultValue).toBeUndefined();

    expect(normalizeProjectCategory(null, 'done', 1)).toBe('已结项');
    expect(normalizeProjectCategory(undefined, 'archived', 0)).toBe('已结项');
    expect(normalizeProjectCategory('', 'open', 1)).toBe('已结项');
    expect(normalizeProjectCategory('   ', 'open', '1')).toBe('已结项');
    expect(normalizeProjectCategory(null, 'open', 0)).toBe('进行中');
    expect(normalizeProjectCategory('维护中', 'done', 1)).toBe('维护中');

    const mappedDone = mapProjectRow({
      work_item_id: 'MG-DONE-NULL',
      name: '历史完结项目',
      status: 'done',
      project_category: null,
      raw_json: { project: { fin: 1 } },
    });
    expect(mappedDone.projectCategory).toBe('已结项');

    const mappedOpen = mapProjectRow({
      work_item_id: 'MG-OPEN-NULL',
      name: '历史在研项目',
      status: 'open',
      project_category: null,
      raw_json: { project: { fin: 0 } },
    });
    expect(mappedOpen.projectCategory).toBe('进行中');
  });

  it('backfills legacy finished projects on first migration, stays idempotent on repeated startups, and preserves manual category edits', async () => {
    const pg = new PGlite();
    try {
      // 1. Legacy database without project_category column (initial upgrade scenario)
      await pg.exec(`
        CREATE TABLE rd_projects (
          id BIGSERIAL PRIMARY KEY,
          work_item_id VARCHAR(120) NOT NULL UNIQUE,
          name VARCHAR(255) NOT NULL,
          status VARCHAR(32) NOT NULL DEFAULT 'open',
          raw_json JSONB
        );
        CREATE TABLE rd_workflow_nodes (
          id BIGSERIAL PRIMARY KEY,
          project_work_item_id VARCHAR(120) NOT NULL,
          node_key VARCHAR(120) NOT NULL
        );
        INSERT INTO rd_projects (work_item_id, name, status, raw_json) VALUES
          ('MG-DONE-1', '已完结同步项目 A', 'done', '{"project":{"fin":1}}'::jsonb),
          ('MG-DONE-2', '已完结同步项目 B', 'done', '{"project":{"fin":1}}'::jsonb),
          ('MG-ARCH-1', '已归档项目', 'archived', '{"project":{"fin":0}}'::jsonb),
          ('MG-FIN-ONLY', '仅 fin=1 项目', 'open', '{"project":{"fin":1}}'::jsonb),
          ('MG-OPEN-1', '在研同步项目', 'open', '{"project":{"fin":0}}'::jsonb);
      `);

      const pgAdapter = {
        sequelize: {
          getDialect: () => 'postgres',
          async query(sql: string) {
            const res = await pg.query(sql);
            return [res.rows, res];
          },
        },
      } as unknown as Database;

      // State 1: Initial legacy migration
      await applyIpdAdditiveSchemaMigration(pgAdapter);

      const queryCategories = async () => {
        const res = await pg.query<{ work_item_id: string; project_category: string | null }>(
          `SELECT work_item_id, project_category FROM rd_projects ORDER BY work_item_id`,
        );
        return Object.fromEntries(res.rows.map((r) => [r.work_item_id, r.project_category]));
      };

      expect(await queryCategories()).toEqual({
        'MG-ARCH-1': '已结项',
        'MG-DONE-1': '已结项',
        'MG-DONE-2': '已结项',
        'MG-FIN-ONLY': '已结项',
        'MG-OPEN-1': null,
      });

      // State 2: Repeated startup idempotency
      await applyIpdAdditiveSchemaMigration(pgAdapter);
      await applyIpdAdditiveSchemaMigration(pgAdapter);

      expect(await queryCategories()).toEqual({
        'MG-ARCH-1': '已结项',
        'MG-DONE-1': '已结项',
        'MG-DONE-2': '已结项',
        'MG-FIN-ONLY': '已结项',
        'MG-OPEN-1': null,
      });

      // State 3: Manual edits are preserved, while unedited legacy-defaulted rows are repaired
      await pg.exec(`
        -- User manually changed a finished project back to 进行中
        UPDATE rd_projects
        SET project_category = '进行中',
            local_edited_fields = '["project_category"]'::jsonb
        WHERE work_item_id = 'MG-DONE-1';

        -- User manually changed a finished project to 维护中
        UPDATE rd_projects
        SET project_category = '维护中',
            local_edited_fields = '["project_category"]'::jsonb
        WHERE work_item_id = 'MG-DONE-2';

        -- Simulate a row previously hit by NOT NULL DEFAULT '进行中' where only name was edited
        INSERT INTO rd_projects (work_item_id, name, status, raw_json, project_category, local_edited_fields)
        VALUES
          ('MG-LEGACY-DEFAULT-UNEDITED', '旧默认误填项目', 'done', '{"project":{"fin":1}}'::jsonb, '进行中', '["name"]'::jsonb),
          ('MG-MANUAL-PAUSED', '手工暂停归档项目', 'archived', '{"project":{"fin":1}}'::jsonb, '已暂停', '[]'::jsonb);
      `);

      await applyIpdAdditiveSchemaMigration(pgAdapter);

      expect(await queryCategories()).toEqual({
        'MG-ARCH-1': '已结项',
        'MG-DONE-1': '进行中',
        'MG-DONE-2': '维护中',
        'MG-FIN-ONLY': '已结项',
        'MG-LEGACY-DEFAULT-UNEDITED': '已结项',
        'MG-MANUAL-PAUSED': '已暂停',
        'MG-OPEN-1': null,
      });
    } finally {
      await pg.close();
    }
  }, 20_000);
});

import { describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { personName } from '../src/shared/ipd-ops/person';
import { ensureOrgDirectory } from '../src/server/plm/org-directory';
import { updateIpdIssue } from '../src/server/ipd-ops/issues-service';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';

vi.mock('@nocobase/database', () => ({ defineCollection: (spec: unknown) => spec }));

type Row = Record<string, any>;
const actor = { name: '周丁', userId: '10', ownerUserId: 10, roles: ['rd_member'] };

function createFixture(userRows: Array<{ id: number; nickname: string }>) {
  const rows: Record<string, Row[]> = {
    rd_projects: [{ work_item_id: 'P-ISSUE-1' }],
    rd_workbox_audit_logs: [],
    rd_ipd_issues: [],
  };
  const db: any = {
    getCollection(name: string) {
      if (name === 'users') {
        return { model: { findAll: async () => userRows } };
      }
      const list = rows[name];
      if (!list) return undefined;
      return {
        model: {
          findAll: async () => list,
          findOne: async ({ where }: Row) => list.find((r) => r.id === where.id),
          async create(fields: Row) {
            const row = { id: list.length + 1, ...fields };
            list.push(row);
            return row;
          },
          async update(fields: Row, { where }: Row) {
            const match = list.find((r) => Object.keys(where).every((k) => r[k] === where[k]));
            if (match) Object.assign(match, fields);
            return [Number(Boolean(match))];
          },
        },
      };
    },
  };
  return { db, issues: rows.rd_ipd_issues };
}

describe('Meegle 问题负责人多人解析、账号绑定与防覆盖保护', () => {
  it('提取多人 current_status_operator 真实姓名并用顿号拼接，同时通过目录与 users 唯一昵称回填首位 owner_user_id', async () => {
    const users = [
      { id: 10, nickname: '周丁' },
      { id: 11, nickname: '赵甲' },
      { id: 12, nickname: '钱乙' },
      { id: 13, nickname: '孙丙' },
      { id: 14, nickname: '同名甲' },
      { id: 15, nickname: '同名甲' },
    ];
    const { db, issues } = createFixture(users);
    const pg = new PGlite();
    db.sequelize = {
      getDialect: () => 'postgres',
      query: async (sql: string, opts?: { bind?: unknown[] }) => [
        (await pg.query(sql, opts?.bind)).rows,
      ],
    };

    try {
      await ensureOrgDirectory(db);
      await pg.exec(`
        CREATE TABLE users (id int, nickname text);
        CREATE TABLE rd_ipd_issues (id serial PRIMARY KEY, source_system text, external_work_item_id text);
        CREATE TABLE rd_meegle_writeback_outbox (id serial PRIMARY KEY, entity_type text, project_id text, operation text, status text, claim_token text);
        INSERT INTO users VALUES
          (10, '周丁'), (11, '赵甲'), (12, '钱乙'), (13, '孙丙'), (14, '同名甲'), (15, '同名甲');
        INSERT INTO rd_org_directory_members VALUES
          ('${'a'.repeat(64)}', '赵甲', '软件部', true, null),
          ('${'b'.repeat(64)}', '钱乙', '硬件部', true, '12'),
          ('${'c'.repeat(64)}', '孙丙', '测试部', true, null),
          ('${'d'.repeat(64)}', '周丁', '质量部', true, '10');
      `);

      // 场景 1a：current_status_operator 包含多人 + 重复人名 + 角色占位符，且 ownerName 误传了提交人
      await syncMeegleWorkItemsToDb(db, {
        issues: [
          {
            externalWorkItemId: '7227648393',
            externalItemType: '06',
            projectId: 'P-ISSUE-1',
            title: '多负责人缺陷同步',
            ownerName: '周丁',
            current_status_operator: ['硬件工程师', '赵甲', '钱乙', '赵甲', '孙丙', 'QA'],
          },
        ],
      });

      expect(issues[0]).toMatchObject({
        external_work_item_id: '7227648393',
        owner_name: '赵甲、钱乙、孙丙',
        // 赵甲在目录中 linked_user_id 为 null，但通过 users 唯一 nickname 自动回填为 11
        owner_user_id: '11',
        owner_department_name: '软件部',
      });
      // 前端共用的 personName 也完整保留多人顿号拼接结果
      expect(personName(issues[0].owner_name)).toBe('赵甲、钱乙、孙丙');

      // 场景 1b：首位负责人为重名无法唯一绑定账号时，自动回填下一位有唯一/已绑定账号的负责人 owner_user_id
      await syncMeegleWorkItemsToDb(db, {
        issues: [
          {
            externalWorkItemId: '7227648394',
            externalItemType: '10',
            projectId: 'P-ISSUE-1',
            title: '首位重名多人缺陷',
            currentStatusOperator: '同名甲、钱乙、孙丙',
          },
        ],
      });

      expect(issues[1]).toMatchObject({
        owner_name: '同名甲、钱乙、孙丙',
        owner_user_id: '12',
        owner_department_name: '硬件部',
      });

      // 场景 1c：通过 ownerMemberKeys 优先命中目录 member_key -> linked_user_id
      await syncMeegleWorkItemsToDb(db, {
        issues: [
          {
            externalWorkItemId: '7227648395',
            externalItemType: '06',
            projectId: 'P-ISSUE-1',
            title: '目录键绑定缺陷',
            ownerMemberKeys: ['b'.repeat(64), 'c'.repeat(64)],
          },
        ],
      });

      expect(issues[2]).toMatchObject({
        owner_name: '钱乙、孙丙',
        owner_user_id: '12',
        owner_department_name: '硬件部',
      });
    } finally {
      await pg.close();
    }
  });

  it('字段含角色名占位时优先取真实当前负责人，且纯角色名占位不覆盖已有真实负责人', async () => {
    const users = [
      { id: 11, nickname: '赵甲' },
      { id: 12, nickname: '钱乙' },
      { id: 13, nickname: '孙丙' },
    ];
    const { db, issues } = createFixture(users);

    // 1. ownerName 是角色占位名、current_status_operator 也是角色占位名 -> 回退取 current_owners 中的真实姓名
    await syncMeegleWorkItemsToDb(db, {
      issues: [
        {
          externalWorkItemId: '7215379306',
          externalItemType: '10',
          projectId: 'P-ISSUE-1',
          title: '角色占位回退真实负责人',
          ownerName: '硬件工程师',
          current_status_operator: ['研发代表', '测试人员'],
          current_owners: ['钱乙', '研发经理', '孙丙'],
        },
      ],
    });

    expect(issues[0]).toMatchObject({
      owner_name: '钱乙、孙丙',
      owner_user_id: '12',
    });

    // 2. 再次同步时仅传来纯角色占位符，不得清空或覆盖已有真实负责人
    await syncMeegleWorkItemsToDb(db, {
      issues: [
        {
          externalWorkItemId: '7215379306',
          externalItemType: '10',
          projectId: 'P-ISSUE-1',
          title: '角色占位回退真实负责人',
          ownerName: '软件工程师',
          currentStatusOperator: '产品经理',
        },
      ],
    });

    expect(issues[0]).toMatchObject({
      owner_name: '钱乙、孙丙',
      owner_user_id: '12',
    });

    // 3. 新建问题仅含角色占位符时，owner_name 留空且不绑定 owner_user_id
    await syncMeegleWorkItemsToDb(db, {
      issues: [
        {
          externalWorkItemId: '7215379307',
          externalItemType: '06',
          projectId: 'P-ISSUE-1',
          title: '仅角色占位新问题',
          ownerName: '研发负责人',
        },
      ],
    });

    expect(issues[1]).toMatchObject({
      owner_name: '',
    });
    expect(issues[1].owner_user_id ?? null).toBeNull();
  });

  it('工作台本地人工修改过负责人或存在 local_override 保护的问题在重同步时不被覆盖', async () => {
    const users = [
      { id: 10, nickname: '周丁' },
      { id: 11, nickname: '赵甲' },
      { id: 12, nickname: '钱乙' },
      { id: 13, nickname: '孙丙' },
    ];
    const { db, issues } = createFixture(users);

    // 首次同步入库
    await syncMeegleWorkItemsToDb(db, {
      issues: [
        {
          externalWorkItemId: '7227648999',
          externalItemType: '06',
          projectId: 'P-ISSUE-1',
          title: '本地改派保护缺陷',
          currentStatusOperator: ['赵甲', '钱乙'],
        },
      ],
    });
    expect(issues[0]).toMatchObject({
      owner_name: '赵甲、钱乙',
      owner_user_id: '11',
      lock_version: 1,
    });

    // 工作台本地人工修改负责人（写入 local_edited_fields 防覆盖标记）
    await updateIpdIssue(
      db,
      issues[0].id,
      { lockVersion: 1, ownerName: '孙丙', ownerUserId: '13' },
      actor,
    );
    expect(issues[0]).toMatchObject({
      owner_name: '孙丙',
      owner_user_id: '13',
      local_edited_fields: ['owner_name', 'owner_user_id'],
      lock_version: 2,
    });

    // 飞书重同步带来新多人负责人及显式清空，均不得覆盖本地修改
    await syncMeegleWorkItemsToDb(db, {
      issues: [
        {
          externalWorkItemId: '7227648999',
          externalItemType: '06',
          projectId: 'P-ISSUE-1',
          title: '本地改派保护缺陷',
          currentStatusOperator: ['赵甲', '钱乙', '周丁'],
        },
      ],
    });
    expect(issues[0]).toMatchObject({
      owner_name: '孙丙',
      owner_user_id: '13',
      lock_version: 3,
    });

    await syncMeegleWorkItemsToDb(db, {
      issues: [
        {
          externalWorkItemId: '7227648999',
          externalItemType: '06',
          projectId: 'P-ISSUE-1',
          title: '本地改派保护缺陷',
          ownerName: '',
          ownerUserId: null,
        },
      ],
    });
    expect(issues[0]).toMatchObject({
      owner_name: '孙丙',
      owner_user_id: '13',
      lock_version: 4,
    });

    // 额外验证 local_override 布尔保护标记
    issues[0].local_edited_fields = [];
    issues[0].local_override = true;
    await syncMeegleWorkItemsToDb(db, {
      issues: [
        {
          externalWorkItemId: '7227648999',
          externalItemType: '06',
          projectId: 'P-ISSUE-1',
          title: '本地改派保护缺陷',
          currentStatusOperator: ['赵甲'],
        },
      ],
    });
    expect(issues[0]).toMatchObject({
      owner_name: '孙丙',
      owner_user_id: '13',
      lock_version: 5,
    });
  });

  it('仍严格执行 Zero-PII 守卫，拒绝携带飞书个人 open_id 或 user_key 的同步载荷', async () => {
    const { db } = createFixture([{ id: 11, nickname: '赵甲' }]);
    const syntheticOpenId = ['ou', '1234567890abcdef'].join('_');
    await expect(
      syncMeegleWorkItemsToDb(db, {
        issues: [
          {
            externalWorkItemId: '7227649000',
            externalItemType: '06',
            projectId: 'P-ISSUE-1',
            title: '非法敏感字段拦截',
            feishu_open_id: syntheticOpenId,
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'PII_REJECTED' });
  });
});

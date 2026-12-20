import { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import { deliveryService } from '../../workbench-shell/src/server/notification-delivery';
import { notificationStore } from '../../workbench-shell/src/server/notification-store';
import { serverNotifications } from '../../workbench-shell/src/shared/notifications';
import { prepareDepartmentNotice } from '../src/server/plm/ecr-department-notice';
import { mapEcrRow } from '../src/server/plm/ecr-mapper';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

it('persists one suppressed shell receipt on replay without dispatching or scheduling an adapter', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE sw_notification_deliveries (
      id text PRIMARY KEY, dedupe_key text UNIQUE, channel text, domain text, event_type text, object_id text,
      actor_user_id text, recipient_user_id text, effective_recipient_user_id text, title text, summary text,
      action_url text, payload_json jsonb, status text, retry_count int, created_at timestamptz,
      sent_at timestamptz, next_attempt_at timestamptz, claim_id text, error_message text)`);
    const app = { resourceManager: {} };
    const approvedAt = '2026-01-01T00:00:00Z';
    const row = { ecr_no: 'ECR-1', title: '样品换料', notify_departments_json: ['研发部', '研发部', '测试部'],
      status: 'approved_pending_notify', notify_payload_json: { departmentNotice: approvedAt } };
    const audit = { findOne: async () => null, create: vi.fn(async () => ({})) };
    const db: any = {
      getCollection: (name: string) => ({ model: name === 'rd_plm_ecrs' ? { findOne: async () => row } : audit }),
      getRepository: (name: string) => name === 'users' ? { findOne: async () => ({ id: '8' }) }
        : { find: async () => [{ roleName: 'member' }] },
      sequelize: {
        transaction: pg.transaction.bind(pg),
        getDialect: () => 'postgres',
        query: async (sql: string, { transaction = pg, bind }: any) => (await transaction.query(sql, bind)).rows,
      },
    };
    deliveryService(app, db, notificationStore(db));
    const shell = serverNotifications(app);
    const external = vi.fn(async () => {});
    for (const channel of ['feishu', 'im_card', 'rd_ecr_preview']) shell.registerChannelAdapter(channel, external);
    const { deliver } = await prepareDepartmentNotice(db, {}, mapEcrRow(row), '8', approvedAt, app);
    await deliver!();
    await deliver!();
    expect(await shell.dispatchDue()).toEqual([]);
    expect(external).not.toHaveBeenCalled();
    expect((await pg.query('SELECT * FROM sw_notification_deliveries')).rows).toMatchObject([{
      status: 'suppressed', sent_at: null, next_attempt_at: null, retry_count: 0, effective_recipient_user_id: '8',
      payload_json: { ecrNo: 'ECR-1', dryRun: true, departmentCount: 2, departments: ['研发部', '测试部'] },
    }]);
    expect(audit.create).toHaveBeenLastCalledWith(expect.objectContaining({
      detail_json: expect.objectContaining({ suppressed: 1, failed: 0, sent: 0 }),
    }));
  } finally {
    await pg.close();
  }
});

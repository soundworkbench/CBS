import { describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { createQmsRestGuardMiddleware } from '../src/server/actions';
import {
  buildQmsAuditDdlStatements,
  MAX_PG_IDENTIFIER_BYTES,
  QMS_AUDIT_CONSTRAINT_NAMES,
  QMS_AUDIT_INDEX_NAMES,
  QMS_AUDIT_TRIGGER_NAMES,
  rejectQmsAuditMutation,
} from '../src/server/access-control';

describe('qms_audit_logs PostgreSQL DDL, PGlite immutability trigger & REST 403 guard', () => {
  it('keeps every PostgreSQL index, constraint, function, and trigger name strictly <= 55 bytes', () => {
    const identifiers = [
      ...QMS_AUDIT_INDEX_NAMES,
      ...QMS_AUDIT_CONSTRAINT_NAMES,
      ...QMS_AUDIT_TRIGGER_NAMES,
    ];
    for (const id of identifiers) {
      expect(Buffer.byteLength(id, 'utf8')).toBeLessThanOrEqual(MAX_PG_IDENTIFIER_BYTES);
    }
  });

  it('enforces append-only immutability via BEFORE UPDATE OR DELETE trigger in PGlite', async () => {
    const pg = new PGlite();
    try {
      const statements = buildQmsAuditDdlStatements();
      // Run twice to verify 100% DDL idempotency.
      for (const sql of statements) {
        await pg.exec(sql);
      }
      for (const sql of statements) {
        await pg.exec(sql);
      }

      const inserted = await pg.query<{ id: string }>(
        `INSERT INTO "qms_audit_logs" ("event_type", "actor_user_id", "actor_role_label", "entity_type", "entity_id", "reason")
         VALUES ('access_checked', 101, '质量管理员', 'workbench', 'qms', '初始化核验')
         RETURNING id`,
      );
      expect(inserted.rows).toHaveLength(1);
      const rowId = inserted.rows[0]!.id;

      await expect(
        pg.query(`UPDATE "qms_audit_logs" SET "reason" = 'tampered' WHERE "id" = $1`, [rowId]),
      ).rejects.toThrow(/append-only|UPDATE and DELETE are forbidden/i);

      await expect(
        pg.query(`DELETE FROM "qms_audit_logs" WHERE "id" = $1`, [rowId]),
      ).rejects.toThrow(/append-only|UPDATE and DELETE are forbidden/i);
    } finally {
      await pg.close();
    }
  }, 20_000);

  it('rejects service-level audit mutations with 403 AUDIT_IMMUTABLE', () => {
    expect(() => rejectQmsAuditMutation('update')).toThrow(/AUDIT|追加写入/);
    expect(() => rejectQmsAuditMutation('delete')).toThrow(/AUDIT|追加写入/);
  });

  it('blocks native REST access to qms_audit_logs (401 anonymous, 403 ordinary roles)', async () => {
    const db = {
      getCollection: (name: string) =>
        name === 'rolesUsers'
          ? { model: { findAll: vi.fn(async () => [{ roleName: 'qms_qe' }]) } }
          : null,
      getRepository: () => null,
    } as unknown as Database;

    const guard = createQmsRestGuardMiddleware(db);
    const next = vi.fn(async () => {});

    // Anonymous -> 401
    const anonCtx = {
      action: { resourceName: 'qms_audit_logs', actionName: 'list' },
      state: {},
      status: 200,
      body: undefined,
    } as unknown as ActionContext;
    await guard(anonCtx, next);
    expect(anonCtx.status).toBe(401);
    expect(next).not.toHaveBeenCalled();

    // Ordinary QMS role -> 403 on list/get/update/destroy
    for (const actionName of ['list', 'get', 'create', 'update', 'destroy']) {
      const userCtx = {
        action: { resourceName: 'qms_audit_logs', actionName },
        state: { currentUser: { id: 202, isGuest: false } },
        status: 200,
        body: undefined,
      } as unknown as ActionContext;
      await guard(userCtx, next);
      expect(userCtx.status).toBe(403);
    }
    expect(next).not.toHaveBeenCalled();
  });
});

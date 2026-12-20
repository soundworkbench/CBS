import type { Database } from '@nocobase/database';
import { insertTimestamps } from '../timestamps';
import { QMS_AUDIT_EVENT_TYPES, type QmsAuditEventType } from '../../shared/roles';
import type { TrustedQmsActor } from './auth-resolver';
import { QmsAccessError, redactPiiPayload, redactPiiText, sanitizePlainText, toPlainRow } from './errors';

export interface AppendQmsAuditInput {
  readonly eventType: QmsAuditEventType;
  readonly actor: Pick<TrustedQmsActor, 'numericUserId' | 'roleLabel'>;
  readonly entityType?: string;
  readonly entityId?: string;
  readonly beforeJson?: Record<string, unknown> | null;
  readonly afterJson?: Record<string, unknown> | null;
  readonly reason: string;
}

export interface QmsAuditLogItem {
  readonly id: string;
  readonly eventType: QmsAuditEventType;
  readonly actorUserId: string | null;
  readonly actorRoleLabel: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly beforeJson: Record<string, unknown> | null;
  readonly afterJson: Record<string, unknown> | null;
  readonly reason: string;
  readonly createdAt: string;
}

export function rejectQmsAuditMutation(operation: 'update' | 'delete'): never {
  throw new QmsAccessError(
    'AUDIT_IMMUTABLE',
    403,
    `审计日志仅允许追加写入，禁止执行 ${operation.toUpperCase()} 操作`,
  );
}

export function attachQmsAuditImmutabilityHooks(db: Database): void {
  const collection = db.getCollection?.('qms_audit_logs');
  const model = collection?.model as
    | {
        addHook?: (hookName: string, fn: () => never) => void;
      }
    | undefined;
  if (!model || typeof model.addHook !== 'function') return;
  model.addHook('beforeUpdate', () => rejectQmsAuditMutation('update'));
  model.addHook('beforeBulkUpdate', () => rejectQmsAuditMutation('update'));
  model.addHook('beforeDestroy', () => rejectQmsAuditMutation('delete'));
  model.addHook('beforeBulkDestroy', () => rejectQmsAuditMutation('delete'));
}

export async function appendQmsAuditLog(
  db: Database,
  entry: AppendQmsAuditInput,
  transaction?: unknown,
): Promise<string> {
  const eventType = QMS_AUDIT_EVENT_TYPES.includes(entry.eventType)
    ? entry.eventType
    : 'sensitive_action';
  const payload = {
    event_type: eventType,
    actor_user_id: entry.actor.numericUserId,
    actor_role_label: redactPiiText(entry.actor.roleLabel).slice(0, 120),
    entity_type: sanitizePlainText(entry.entityType ?? 'workbench').slice(0, 64) || 'workbench',
    entity_id: redactPiiText(entry.entityId ?? '').slice(0, 200),
    before_json: redactPiiPayload(entry.beforeJson ?? null),
    after_json: redactPiiPayload(entry.afterJson ?? null),
    reason: redactPiiText(entry.reason).slice(0, 500),
    created_at: new Date().toISOString(),
  };

  const auditCol = db.getCollection?.('qms_audit_logs');
  if (auditCol?.model && typeof auditCol.model.create === 'function') {
    const created = await auditCol.model.create(
      payload,
      transaction ? { transaction } : undefined,
    );
    const plain = toPlainRow(created);
    return plain.id !== undefined && plain.id !== null ? String(plain.id) : '';
  }

  if (db.sequelize && typeof db.sequelize.query === 'function') {
    const timestamps = await insertTimestamps(db, 'qms_audit_logs', transaction, 'created_at');
    const res = await db.sequelize.query(
      `INSERT INTO "qms_audit_logs" (
        "event_type", "actor_user_id", "actor_role_label", "entity_type", "entity_id",
        "before_json", "after_json", "reason", "created_at"${timestamps.columns}
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9${timestamps.values})
      RETURNING "id"`,
      {
        bind: [
          payload.event_type,
          payload.actor_user_id,
          payload.actor_role_label,
          payload.entity_type,
          payload.entity_id,
          payload.before_json ? JSON.stringify(payload.before_json) : null,
          payload.after_json ? JSON.stringify(payload.after_json) : null,
          payload.reason,
          payload.created_at,
        ],
        ...(transaction ? { transaction } : {}),
      } as Record<string, unknown>,
    );
    const rows = Array.isArray(res) && Array.isArray(res[0]) ? res[0] : Array.isArray(res) ? res : [];
    const first = rows[0] ? toPlainRow(rows[0]) : {};
    return first.id !== undefined && first.id !== null ? String(first.id) : '';
  }

  throw new QmsAccessError('AUDIT_UNAVAILABLE', 500, '审计日志存储不可用');
}

export async function listQmsAuditLogs(
  db: Database,
  options?: { limit?: number },
): Promise<QmsAuditLogItem[]> {
  const auditCol = db.getCollection?.('qms_audit_logs');
  if (!auditCol?.model || typeof auditCol.model.findAll !== 'function') {
    return [];
  }
  const limit = Math.min(100, Math.max(1, Math.trunc(options?.limit ?? 50)));
  const rows = await auditCol.model.findAll({
    limit,
    order: [['created_at', 'DESC']],
  });
  return rows.map((row: unknown) => {
    const plain = toPlainRow(row);
    const rawEvent = String(plain.event_type ?? 'sensitive_action');
    const eventType = (QMS_AUDIT_EVENT_TYPES as readonly string[]).includes(rawEvent)
      ? (rawEvent as QmsAuditEventType)
      : 'sensitive_action';
    return {
      id: String(plain.id ?? ''),
      eventType,
      actorUserId:
        plain.actor_user_id !== undefined && plain.actor_user_id !== null
          ? String(plain.actor_user_id)
          : null,
      actorRoleLabel: redactPiiText(String(plain.actor_role_label ?? '质量工作台成员')),
      entityType: sanitizePlainText(String(plain.entity_type ?? 'workbench')),
      entityId: redactPiiText(String(plain.entity_id ?? '')),
      beforeJson: redactPiiPayload(plain.before_json as Record<string, unknown> | null),
      afterJson: redactPiiPayload(plain.after_json as Record<string, unknown> | null),
      reason: redactPiiText(String(plain.reason ?? '')),
      createdAt: String(plain.created_at ?? plain.createdAt ?? ''),
    };
  });
}

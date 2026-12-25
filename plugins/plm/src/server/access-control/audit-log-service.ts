import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  ACCESS_AUDIT_EVENT_TYPES,
  type AccessAuditEventType,
  type AccessAuditLogRecord,
  type AccessAuditLogsListResponse,
} from '../../shared/access-control/index';
import {
  AccessControlError,
  assertNoSensitivePiiText,
  buildTxOpts,
  clampPagination,
  parseOptionalNumericId,
  redactPiiPayload,
  redactSensitivePiiText,
  requireAccessCollection,
  sanitizePlainText,
  toIsoTimestamp,
  toPlainRow,
  type AccessControlActor,
} from './errors';

export interface AccessAuditLogsListFilter {
  eventType?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface AuditPrivacy {
  validateReason(value: unknown): string;
  redactText(value: string): string;
}

function normalizeAuditText(text: string): string {
  return sanitizePlainText(text.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, ''));
}

const REDACTED_NAME = '[已脱敏]';

export async function loadAuditPrivacy(db: Database, transaction?: unknown): Promise<AuditPrivacy> {
  const users = requireAccessCollection(db, 'users');
  const rows = await users.model.findAll({ attributes: ['nickname'], raw: true, ...buildTxOpts(transaction) });
  const nicknames = rows.map((row) => toPlainRow(row).nickname)
    .filter((nickname): nickname is string => typeof nickname === 'string')
    .map(normalizeAuditText)
    .filter((nickname) => Array.from(nickname).length >= 2)
    .map((nickname) => nickname.toLowerCase());
  const names = [...new Set(nicknames)].sort((a, b) => b.length - a.length);
  const namesPattern = names.length
    ? new RegExp(names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'giu')
    : null;
  const containsName = (text: string) => {
    const lower = text.toLowerCase();
    return names.some((name) => lower.includes(name));
  };

  return {
    validateReason(value) {
      const text = sanitizePlainText(String(value ?? ''));
      if (containsName(normalizeAuditText(text))) {
        throw new AccessControlError(
          'PII_FORBIDDEN',
          400,
          '操作原因严禁包含成员真实姓名，请仅说明业务职责或变更缘由',
        );
      }
      const reason = text.slice(0, 500);
      assertNoSensitivePiiText(reason, '变更原因');
      return reason;
    },
    redactText(value) {
      const normalized = normalizeAuditText(value);
      if (!namesPattern || !containsName(normalized)) return redactSensitivePiiText(value);
      const redacted = normalized.replace(namesPattern, REDACTED_NAME);
      // Unicode lowercase can expand a character beyond the regex's case folding.
      return containsName(redacted) ? REDACTED_NAME : redactSensitivePiiText(redacted);
    },
  };
}

export interface AppendAuditEntryInput {
  eventType: AccessAuditEventType;
  actor: AccessControlActor;
  targetUserId?: string | number | null;
  targetIdentifier: string;
  beforeJson?: Record<string, unknown> | null;
  afterJson?: Record<string, unknown> | null;
  reason: string;
}

export async function appendAccessAuditLog(
  db: Database,
  entry: AppendAuditEntryInput,
  transaction: unknown,
  privacy: AuditPrivacy,
): Promise<string> {
  const auditCol = requireAccessCollection(db, 'rd_access_audit_logs');
  const { redactText } = privacy;
  const created = await auditCol.model.create({
    event_type: entry.eventType,
    actor_user_id: entry.actor.numericUserId,
    actor_role_label: redactText(entry.actor.roleLabel),
    target_user_id: parseOptionalNumericId(entry.targetUserId),
    target_identifier: redactText(sanitizePlainText(entry.targetIdentifier).slice(0, 200)),
    before_json: redactPiiPayload(entry.beforeJson ?? null, redactText),
    after_json: redactPiiPayload(entry.afterJson ?? null, redactText),
    reason: redactText(entry.reason),
    created_at: new Date().toISOString(),
  }, buildTxOpts(transaction));
  const plain = toPlainRow(created);
  return plain.id !== undefined && plain.id !== null ? String(plain.id) : '';
}

function parseJsonObjectOrNull(val: unknown): Record<string, unknown> | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

const LEGACY_RAW_ALLOWLIST_TARGET_RE = /^(email|feishu_open_id|employee_no):(.+)$/i;

function sanitizeAuditTargetIdentifier(raw: unknown): string {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  const legacyMatch = LEGACY_RAW_ALLOWLIST_TARGET_RE.exec(str);
  if (legacyMatch && !legacyMatch[2].startsWith('sha256:')) {
    const digest = createHash('sha256').update(str, 'utf8').digest('hex').slice(0, 12);
    return `allowlist:${legacyMatch[1].toLowerCase()}:sha256:${digest}`;
  }
  return str;
}

function mapAuditLogRow(row: unknown, { redactText }: AuditPrivacy): AccessAuditLogRecord {
  const p = toPlainRow(row);
  const rawBefore = parseJsonObjectOrNull(p.before_json);
  const rawAfter = parseJsonObjectOrNull(p.after_json);
  return {
    id: String(p.id ?? ''),
    eventType: (
      ACCESS_AUDIT_EVENT_TYPES.includes(p.event_type) ? p.event_type : 'sensitive_action'
    ) as AccessAuditLogRecord['eventType'],
    actorUserId:
      p.actor_user_id !== undefined && p.actor_user_id !== null ? String(p.actor_user_id) : null,
    actorRoleLabel: redactText(String(p.actor_role_label ?? '系统管理员')),
    targetUserId:
      p.target_user_id !== undefined && p.target_user_id !== null
        ? String(p.target_user_id)
        : null,
    targetIdentifier: redactText(sanitizeAuditTargetIdentifier(p.target_identifier)),
    beforeJson: redactPiiPayload(rawBefore, redactText) as Record<string, unknown> | null,
    afterJson: redactPiiPayload(rawAfter, redactText) as Record<string, unknown> | null,
    reason: redactText(String(p.reason ?? '')),
    createdAt: toIsoTimestamp(p.created_at ?? p.createdAt),
  };
}

export async function listAccessAuditLogs(
  db: Database,
  filter: AccessAuditLogsListFilter = {},
): Promise<AccessAuditLogsListResponse> {
  const col = requireAccessCollection(db, 'rd_access_audit_logs');
  const eventFilter = ACCESS_AUDIT_EVENT_TYPES.find(type => type === filter.eventType?.trim());
  const searchFilter = filter.search?.trim().toLowerCase() || '';
  const { page, pageSize, offset } = clampPagination(filter.page, filter.pageSize);

  if (!searchFilter) {
    // Match mapAuditLogRow's fallback for legacy or unknown event types, including NULL.
    const where = eventFilter === 'sensitive_action'
      ? { [Symbol.for('or')]: [
          { event_type: null },
          { event_type: { [Symbol.for('notIn')]: ACCESS_AUDIT_EVENT_TYPES.filter(type => type !== 'sensitive_action') } },
        ] }
      : eventFilter ? { event_type: eventFilter } : {};
    const [rows, total, privacy] = await Promise.all([
      col.model.findAll({
        where, order: [['created_at', 'DESC'], ['id', 'DESC']], limit: pageSize, offset, raw: true,
      }),
      col.model.count({ where }),
      loadAuditPrivacy(db),
    ]);
    return { items: rows.map(row => mapAuditLogRow(row, privacy)), total, page, pageSize };
  }

  // Search only the redacted representation, before slicing the matching page.
  const [rawRows, privacy] = await Promise.all([col.model.findAll(), loadAuditPrivacy(db)]);
  const items = rawRows.map(row => mapAuditLogRow(row, privacy)).filter(item =>
    (!eventFilter || item.eventType === eventFilter) && (
      item.targetIdentifier.toLowerCase().includes(searchFilter) ||
      item.actorRoleLabel.toLowerCase().includes(searchFilter) ||
      item.reason.toLowerCase().includes(searchFilter) ||
      item.targetUserId?.toLowerCase().includes(searchFilter)
    ),
  );

  items.sort((a, b) => {
    const timeDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;
    return (parseOptionalNumericId(b.id) ?? 0) - (parseOptionalNumericId(a.id) ?? 0);
  });

  return {
    items: items.slice(offset, offset + pageSize),
    total: items.length,
    page,
    pageSize,
  };
}

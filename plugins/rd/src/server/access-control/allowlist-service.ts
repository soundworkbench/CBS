import type { Database } from '@nocobase/database';
import {
  ALLOWLIST_IDENTIFIER_TYPES,
  ALLOWLIST_STATUSES,
  STANDARD_WORKBENCH_ROLES,
  isForbiddenPrivilegedRole,
  normalizeStandardRole,
  type AccessAllowlistEntryInput,
  type AccessAllowlistListResponse,
  type AccessAllowlistRecord,
  type AccessAllowlistToggleInput,
  type AccessAllowlistUpsertInput,
  type AccessAllowlistUpsertResult,
  type AllowlistIdentifierType,
  type AllowlistStatus,
  type StandardWorkbenchRole,
} from '../../shared/access-control/index';
import {
  AccessControlError,
  assertNoSensitivePiiText,
  buildTxOpts,
  clampPagination,
  extractAffectedRowCount,
  formatAllowlistAuditTargetRef,
  isUniqueConstraintError,
  normalizeIdentifierValue,
  parseIdentifierType,
  parseOptionalNumericId,
  parseSafeEntityId,
  requireAccessCollection,
  runInAccessTransaction,
  sanitizePlainText,
  toIsoTimestamp,
  toPlainRow,
  type AccessControlActor,
} from './errors';
import { appendAccessAuditLog, loadAuditPrivacy, type AuditPrivacy } from './audit-log-service';

const MAX_BATCH_ALLOWLIST_ENTRIES = 100;

export interface AccessAllowlistListFilter {
  identifierType?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

function mapAllowlistRow(row: unknown): AccessAllowlistRecord {
  const p = toPlainRow(row);
  const identifierType = (
    ALLOWLIST_IDENTIFIER_TYPES.includes(p.identifier_type) ? p.identifier_type : 'email'
  ) as AllowlistIdentifierType;
  const defaultRole = normalizeStandardRole(String(p.default_role ?? 'rd_member')) ?? 'rd_member';
  const status = (p.status === 'disabled' ? 'disabled' : 'active') as AllowlistStatus;
  return {
    id: String(p.id ?? ''),
    identifierType,
    identifierValue: String(p.identifier_value ?? ''),
    displayLabel: String(p.display_label ?? ''),
    defaultRole,
    status,
    note: String(p.note ?? ''),
    lockVersion: Number(p.lock_version ?? 1) || 1,
    updatedByUserId:
      p.updated_by_user_id !== undefined && p.updated_by_user_id !== null
        ? String(p.updated_by_user_id)
        : null,
    updatedByName: String(p.updated_by_name ?? '系统管理员'),
    createdAt: toIsoTimestamp(p.created_at ?? p.createdAt),
    updatedAt: toIsoTimestamp(p.updated_at ?? p.updatedAt),
  };
}

function validateDefaultRole(rawRole: unknown): StandardWorkbenchRole {
  if (rawRole === undefined || rawRole === null || String(rawRole).trim() === '') {
    return 'rd_member';
  }
  const roleStr = String(rawRole).trim();
  if (isForbiddenPrivilegedRole(roleStr)) {
    throw new AccessControlError(
      'PRIVILEGED_ROLE_FORBIDDEN',
      403,
      '安全护栏严禁将宿主特权角色 root / admin 设为白名单默认角色',
      { forbiddenRole: roleStr.toLowerCase() },
    );
  }
  const normalized = normalizeStandardRole(roleStr);
  if (!normalized) {
    throw new AccessControlError(
      'INVALID_DEFAULT_ROLE',
      400,
      `初始角色「${roleStr}」无效，仅允许选择标准 6 角色之一`,
      { allowedRoles: [...STANDARD_WORKBENCH_ROLES] },
    );
  }
  return normalized;
}

function validateAllowlistStatus(rawStatus: unknown, fallback: AllowlistStatus): AllowlistStatus {
  if (rawStatus === undefined || rawStatus === null || String(rawStatus).trim() === '') {
    return fallback;
  }
  const val = String(rawStatus).trim().toLowerCase();
  if ((ALLOWLIST_STATUSES as readonly string[]).includes(val)) {
    return val as AllowlistStatus;
  }
  throw new AccessControlError(
    'INVALID_ALLOWLIST_STATUS',
    400,
    '白名单状态仅支持 active（启用）或 disabled（停用）',
  );
}

function validateExpectedLockVersion(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AccessControlError('INVALID_LOCK_VERSION', 400, '乐观锁版本号必须为正整数');
  }
  return num;
}

export async function listAccessAllowlist(
  db: Database,
  filter: AccessAllowlistListFilter = {},
): Promise<AccessAllowlistListResponse> {
  const col = requireAccessCollection(db, 'rd_access_allowlist');
  const rawRows = await col.model.findAll();
  const allItems = (Array.isArray(rawRows) ? rawRows : []).map(mapAllowlistRow);

  const activeCount = allItems.filter((i) => i.status === 'active').length;
  const disabledCount = allItems.filter((i) => i.status === 'disabled').length;

  const typeFilter = filter.identifierType?.trim().toLowerCase() || '';
  const statusFilter = filter.status?.trim().toLowerCase() || '';
  const searchFilter = filter.search?.trim().toLowerCase() || '';

  let filtered = allItems;
  if (typeFilter && (ALLOWLIST_IDENTIFIER_TYPES as readonly string[]).includes(typeFilter)) {
    filtered = filtered.filter((i) => i.identifierType === typeFilter);
  }
  if (statusFilter === 'active' || statusFilter === 'disabled') {
    filtered = filtered.filter((i) => i.status === statusFilter);
  }
  if (searchFilter) {
    filtered = filtered.filter(
      (i) =>
        i.identifierValue.toLowerCase().includes(searchFilter) ||
        i.displayLabel.toLowerCase().includes(searchFilter) ||
        i.note.toLowerCase().includes(searchFilter) ||
        i.defaultRole.toLowerCase().includes(searchFilter),
    );
  }

  filtered.sort((a, b) => {
    const timeDiff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;
    return (parseOptionalNumericId(b.id) ?? 0) - (parseOptionalNumericId(a.id) ?? 0);
  });

  const { page, pageSize, offset } = clampPagination(filter.page, filter.pageSize);
  return {
    items: filtered.slice(offset, offset + pageSize),
    total: filtered.length,
    page,
    pageSize,
    summary: {
      total: allItems.length,
      activeCount,
      disabledCount,
    },
  };
}

async function upsertSingleAllowlistInTx(
  db: Database,
  col: ReturnType<typeof requireAccessCollection>,
  entry: AccessAllowlistEntryInput,
  reason: string,
  actor: AccessControlActor,
  tx: unknown,
  privacy: AuditPrivacy,
): Promise<{ record: AccessAllowlistRecord; created: boolean }> {
  const identifierType = parseIdentifierType(entry.identifierType);
  const identifierValue = normalizeIdentifierValue(identifierType, entry.identifierValue);
  const defaultRole = validateDefaultRole(entry.defaultRole);
  const displayLabel = sanitizePlainText(String(entry.displayLabel ?? '')).slice(0, 120);
  const note = sanitizePlainText(String(entry.note ?? '')).slice(0, 500);

  assertNoSensitivePiiText(displayLabel, '脱敏标签');
  assertNoSensitivePiiText(note, '白名单备注');

  const expectedLockVersion = validateExpectedLockVersion(entry.expectedLockVersion);
  const txOpts = buildTxOpts(tx);

  let existingRow: unknown = null;
  if (entry.id !== undefined && entry.id !== null && String(entry.id).trim() !== '') {
    const safeId = parseSafeEntityId(entry.id, '白名单条目 ID');
    const numericId = parseOptionalNumericId(safeId);
    existingRow = await col.model.findOne({
      where: { id: numericId ?? safeId },
      ...txOpts,
    });
    if (!existingRow) {
      throw new AccessControlError('ALLOWLIST_NOT_FOUND', 404, '未找到指定的试用白名单条目');
    }
  } else {
    existingRow = await col.model.findOne({
      where: { identifier_value: identifierValue },
      ...txOpts,
    });
  }

  const nowIso = new Date().toISOString();

  if (existingRow) {
    const current = mapAllowlistRow(existingRow);
    const nextStatus = validateAllowlistStatus(entry.status, current.status);
    const targetExpectedVersion = expectedLockVersion ?? current.lockVersion;

    if (expectedLockVersion !== undefined && expectedLockVersion !== current.lockVersion) {
      throw new AccessControlError(
        'LOCK_VERSION_CONFLICT',
        409,
        '该白名单条目已被其他管理员更新，请刷新后重试',
        { id: current.id, expected: expectedLockVersion, actual: current.lockVersion },
      );
    }

    const patch = {
      identifier_type: identifierType,
      identifier_value: identifierValue,
      display_label: displayLabel || current.displayLabel,
      default_role: defaultRole,
      status: nextStatus,
      note: entry.note !== undefined ? note : current.note,
      lock_version: targetExpectedVersion + 1,
      updated_by_user_id: actor.numericUserId,
      updated_by_name: actor.roleLabel,
      updated_at: nowIso,
    };

    const numericCurrentId = parseOptionalNumericId(current.id) ?? current.id;
    let updateRes: unknown;
    try {
      updateRes = await col.model.update(patch, {
        where: { id: numericCurrentId, lock_version: targetExpectedVersion },
        ...txOpts,
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AccessControlError(
          'DUPLICATE_ALLOWLIST_ENTRY',
          409,
          '准入标识值已存在于另一条白名单记录中',
          { identifierValue },
        );
      }
      throw err;
    }

    if (extractAffectedRowCount(updateRes) !== 1) {
      throw new AccessControlError(
        'LOCK_VERSION_CONFLICT',
        409,
        '该白名单条目在并发保存期间已被修改，请刷新后重试',
        { id: current.id, expectedLockVersion: targetExpectedVersion },
      );
    }

    const reloaded = await col.model.findOne({
      where: { id: numericCurrentId },
      ...txOpts,
    });
    const updatedRecord = reloaded ? mapAllowlistRow(reloaded) : mapAllowlistRow({ ...current, ...patch });

    const eventType =
      current.status !== 'disabled' && updatedRecord.status === 'disabled'
        ? 'allowlist_disabled'
        : 'allowlist_updated';

    await appendAccessAuditLog(
      db,
      {
        eventType,
        actor,
        targetIdentifier: formatAllowlistAuditTargetRef(updatedRecord),
        beforeJson: {
          identifierType: current.identifierType,
          defaultRole: current.defaultRole,
          status: current.status,
          displayLabel: current.displayLabel,
        },
        afterJson: {
          identifierType: updatedRecord.identifierType,
          defaultRole: updatedRecord.defaultRole,
          status: updatedRecord.status,
          displayLabel: updatedRecord.displayLabel,
        },
        reason: reason || (eventType === 'allowlist_disabled' ? '停用白名单条目' : '更新白名单配置'),
      },
      tx,
      privacy,
    );

    return { record: updatedRecord, created: false };
  }

  const nextStatus = validateAllowlistStatus(entry.status, 'active');
  let createdRow: unknown;
  try {
    createdRow = await col.model.create(
      {
        identifier_type: identifierType,
        identifier_value: identifierValue,
        display_label: displayLabel,
        default_role: defaultRole,
        status: nextStatus,
        note,
        lock_version: 1,
        updated_by_user_id: actor.numericUserId,
        updated_by_name: actor.roleLabel,
        created_at: nowIso,
        updated_at: nowIso,
      },
      txOpts,
    );
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new AccessControlError(
        'DUPLICATE_ALLOWLIST_ENTRY',
        409,
        '该准入标识已存在于白名单中，请刷新后更新',
        { identifierValue },
      );
    }
    throw err;
  }

  const createdRecord = mapAllowlistRow(createdRow);
  await appendAccessAuditLog(
    db,
    {
      eventType: 'allowlist_added',
      actor,
      targetIdentifier: formatAllowlistAuditTargetRef(createdRecord),
      beforeJson: null,
      afterJson: {
        identifierType: createdRecord.identifierType,
        defaultRole: createdRecord.defaultRole,
        status: createdRecord.status,
        displayLabel: createdRecord.displayLabel,
      },
      reason: reason || '新增试用白名单准入条目',
    },
    tx,
    privacy,
  );

  return { record: createdRecord, created: true };
}

export async function upsertAccessAllowlist(
  db: Database,
  input: AccessAllowlistUpsertInput,
  actor: AccessControlActor,
): Promise<AccessAllowlistUpsertResult> {
  const col = requireAccessCollection(db, 'rd_access_allowlist');

  const rawEntries: AccessAllowlistEntryInput[] = Array.isArray(input.entries)
    ? input.entries
    : [
        {
          id: input.id,
          identifierType: input.identifierType as AllowlistIdentifierType,
          identifierValue: String(input.identifierValue ?? ''),
          displayLabel: input.displayLabel,
          defaultRole: input.defaultRole,
          status: input.status,
          note: input.note,
          expectedLockVersion: input.expectedLockVersion,
          reason: input.reason,
        },
      ];

  if (rawEntries.length === 0 || rawEntries.length > MAX_BATCH_ALLOWLIST_ENTRIES) {
    throw new AccessControlError(
      'INVALID_ALLOWLIST_BATCH',
      400,
      `单次白名单提交条目数需在 1-${MAX_BATCH_ALLOWLIST_ENTRIES} 条之间`,
    );
  }

  return runInAccessTransaction(db, async (tx) => {
    const privacy = await loadAuditPrivacy(db, tx);
    const batchReason = privacy.validateReason(input.reason);
    const entries = rawEntries.map((entry) => ({
      entry,
      reason: entry.reason == null ? batchReason : privacy.validateReason(entry.reason),
    }));
    const items: AccessAllowlistRecord[] = [];
    let createdCount = 0;
    let updatedCount = 0;

    for (const { entry, reason } of entries) {
      const { record, created } = await upsertSingleAllowlistInTx(
        db,
        col,
        entry,
        reason,
        actor,
        tx,
        privacy,
      );
      items.push(record);
      if (created) createdCount += 1;
      else updatedCount += 1;
    }

    return {
      item: items[0],
      items,
      createdCount,
      updatedCount,
    };
  });
}

export async function toggleAccessAllowlistStatus(
  db: Database,
  input: AccessAllowlistToggleInput,
  actor: AccessControlActor,
): Promise<AccessAllowlistRecord> {
  const col = requireAccessCollection(db, 'rd_access_allowlist');
  const safeId = parseSafeEntityId(input.id, '白名单条目 ID');
  const numericId = parseOptionalNumericId(safeId);
  const expectedLockVersion = validateExpectedLockVersion(input.expectedLockVersion);
  return runInAccessTransaction(db, async (tx) => {
    const privacy = await loadAuditPrivacy(db, tx);
    const reason = privacy.validateReason(input.reason);
    const txOpts = buildTxOpts(tx);
    const existing = await col.model.findOne({
      where: { id: numericId ?? safeId },
      ...txOpts,
    });
    if (!existing) {
      throw new AccessControlError('ALLOWLIST_NOT_FOUND', 404, '未找到指定的试用白名单条目');
    }

    const current = mapAllowlistRow(existing);
    const targetVersion = expectedLockVersion ?? current.lockVersion;
    if (expectedLockVersion !== undefined && expectedLockVersion !== current.lockVersion) {
      throw new AccessControlError(
        'LOCK_VERSION_CONFLICT',
        409,
        '该白名单条目已被其他管理员修改，请刷新后重试',
        { id: current.id, expected: expectedLockVersion, actual: current.lockVersion },
      );
    }

    const nextStatus: AllowlistStatus =
      input.status !== undefined
        ? validateAllowlistStatus(input.status, current.status)
        : current.status === 'active'
          ? 'disabled'
          : 'active';

    const nowIso = new Date().toISOString();
    const updateRes = await col.model.update(
      {
        status: nextStatus,
        lock_version: targetVersion + 1,
        updated_by_user_id: actor.numericUserId,
        updated_by_name: actor.roleLabel,
        updated_at: nowIso,
      },
      {
        where: { id: numericId ?? safeId, lock_version: targetVersion },
        ...txOpts,
      },
    );

    if (extractAffectedRowCount(updateRes) !== 1) {
      throw new AccessControlError(
        'LOCK_VERSION_CONFLICT',
        409,
        '该白名单条目在并发切换状态期间已被修改，请刷新后重试',
        { id: current.id, expectedLockVersion: targetVersion },
      );
    }

    const reloaded = await col.model.findOne({
      where: { id: numericId ?? safeId },
      ...txOpts,
    });
    const updated = reloaded
      ? mapAllowlistRow(reloaded)
      : { ...current, status: nextStatus, lockVersion: targetVersion + 1, updatedAt: nowIso };

    const eventType = nextStatus === 'disabled' ? 'allowlist_disabled' : 'allowlist_updated';
    await appendAccessAuditLog(
      db,
      {
        eventType,
        actor,
        targetIdentifier: formatAllowlistAuditTargetRef(updated),
        beforeJson: { status: current.status },
        afterJson: { status: updated.status },
        reason: reason || (nextStatus === 'disabled' ? '一键停用飞书准入白名单' : '重新启用飞书准入白名单'),
      },
      tx,
      privacy,
    );

    return updated;
  });
}

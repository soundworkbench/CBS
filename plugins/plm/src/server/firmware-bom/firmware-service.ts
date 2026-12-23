import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  FIRMWARE_KINDS,
  FIRMWARE_LIFECYCLE_STATES,
  FIRMWARE_LIFECYCLE_TRANSITIONS,
  isValidFirmwareSemver,
  isValidSha256,
  normalizeSha256,
  type FirmwareKind,
  type FirmwareLifecycleState,
  type FirmwareListFilter,
  type FirmwareListResponse,
  type FirmwareReleaseRecord,
} from '../../shared/firmware-bom/index';
import {
  assertCasAffectedOne,
  assertFirmwareAuthenticated,
  assertFirmwareReleaseAuthorized,
  assertNoActiveDefaultShipCompats,
  buildLockTxOpts,
  buildTxOpts,
  FirmwareBomError,
  isUniqueConstraintError,
  runInTransaction,
  toIsoString,
  toPlain,
  writeFirmwareAudit,
  type FirmwareBomActor,
} from './errors';

const FirmwareUpsertSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  firmware_code: z.string().trim().min(1, '固件编码不能为空').max(120, '固件编码不能超过 120 字符'),
  version: z.string().trim().min(1, '固件版本不能为空').max(64, '固件版本不能超过 64 字符'),
  target_mcu: z.string().trim().min(1, '目标 MCU/处理器不能为空').max(120, '目标处理器不能超过 120 字符'),
  firmware_kind: z.enum(FIRMWARE_KINDS),
  file_name: z.string().trim().min(1, '镜像文件名不能为空').max(255, '镜像文件名不能超过 255 字符'),
  file_size_bytes: z.union([z.number(), z.string()]),
  sha256: z.string().trim().min(1, 'SHA-256 摘要不能为空'),
  vault_file_id: z.union([z.coerce.number().int().positive(), z.null()]).optional(),
  release_notes: z.string().max(4000, '版本变更说明不能超过 4000 字符').optional().default(''),
  expected_lock_version: z.coerce.number().int().positive().optional(),
});

const FirmwareTransitionSchema = z.object({
  id: z.coerce.number().int().positive('固件 ID 必须为正整数'),
  target_state: z.enum(FIRMWARE_LIFECYCLE_STATES),
  reason: z.string().trim().max(1000, '流转说明不能超过 1000 字符').optional().default(''),
  expected_lock_version: z.coerce.number().int().positive().optional(),
});

export function getFirmwareReleasesModel(db: Database) {
  const col = db.getCollection('rd_plm_firmware_releases');
  if (!col?.model) {
    throw new FirmwareBomError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_plm_firmware_releases 尚未注册',
    );
  }
  return col.model;
}

export function mapFirmwareReleaseRow(raw: unknown): FirmwareReleaseRecord {
  const p = toPlain(raw);
  const stateRaw = String(p.lifecycle_state ?? 'draft');
  const lifecycleState: FirmwareLifecycleState = (
    FIRMWARE_LIFECYCLE_STATES as readonly string[]
  ).includes(stateRaw)
    ? (stateRaw as FirmwareLifecycleState)
    : 'draft';

  const kindRaw = String(p.firmware_kind ?? 'mcu');
  const firmwareKind: FirmwareKind = (FIRMWARE_KINDS as readonly string[]).includes(kindRaw)
    ? (kindRaw as FirmwareKind)
    : 'mcu';

  const vaultIdRaw = p.vault_file_id;
  const vaultFileId =
    vaultIdRaw === null || vaultIdRaw === undefined || vaultIdRaw === ''
      ? null
      : Number(vaultIdRaw);

  return {
    id: Number(p.id),
    firmware_code: String(p.firmware_code ?? ''),
    version: String(p.version ?? ''),
    target_mcu: String(p.target_mcu ?? ''),
    firmware_kind: firmwareKind,
    file_name: String(p.file_name ?? ''),
    file_size_bytes: Number(p.file_size_bytes ?? 0),
    sha256: String(p.sha256 ?? '').toLowerCase(),
    vault_file_id: vaultFileId !== null && Number.isFinite(vaultFileId) ? vaultFileId : null,
    lifecycle_state: lifecycleState,
    release_notes: String(p.release_notes ?? ''),
    released_by_name: p.released_by_name ? String(p.released_by_name) : null,
    released_at: p.released_at ? toIsoString(p.released_at, '') || null : null,
    lock_version: Number(p.lock_version ?? 1),
    created_by_name: String(p.created_by_name ?? '研发工程师'),
    created_at: toIsoString(p.created_at ?? p.createdAt),
    updated_at: toIsoString(p.updated_at ?? p.updatedAt),
  };
}

function parseValidatedFileSize(raw: number | string): number {
  if (typeof raw === 'string' && raw.trim() === '') {
    throw new FirmwareBomError(
      'INVALID_FILE_SIZE',
      400,
      '镜像文件大小 (file_size_bytes) 不能为空，必须为非负安全整数',
      { file_size_bytes: raw },
    );
  }
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new FirmwareBomError(
      'INVALID_FILE_SIZE',
      400,
      '镜像文件大小 (file_size_bytes) 必须为非负安全整数',
      { file_size_bytes: raw },
    );
  }
  return num;
}

function validateFirmwareUpsertPayload(rawInput: unknown) {
  const parsed = FirmwareUpsertSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new FirmwareBomError(
      'INVALID_FIRMWARE_INPUT',
      400,
      `固件归档参数校验失败：${first?.message ?? '参数格式无效'}`,
      { issues: parsed.error.issues.slice(0, 6) },
    );
  }

  const data = parsed.data;
  if (!isValidFirmwareSemver(data.version)) {
    throw new FirmwareBomError(
      'INVALID_FIRMWARE_VERSION',
      400,
      `固件版本「${data.version}」不符合 SemVer 规范（示例：v2.4.1 或 2.4.1-rc.1）`,
      { version: data.version },
    );
  }

  if (!isValidSha256(data.sha256)) {
    throw new FirmwareBomError(
      'INVALID_SHA256',
      400,
      'SHA-256 校验摘要必须为严格 64 位十六进制字符串',
      { sha256Length: data.sha256.length },
    );
  }

  const fileSizeBytes = parseValidatedFileSize(data.file_size_bytes);

  return {
    id: data.id,
    firmware_code: data.firmware_code,
    version: data.version,
    target_mcu: data.target_mcu,
    firmware_kind: data.firmware_kind,
    file_name: data.file_name,
    file_size_bytes: fileSizeBytes,
    sha256: normalizeSha256(data.sha256),
    vault_file_id: data.vault_file_id ?? null,
    release_notes: data.release_notes ?? '',
    expected_lock_version: data.expected_lock_version,
  };
}

export async function listFirmwareReleases(
  db: Database,
  filter: FirmwareListFilter = {},
): Promise<FirmwareListResponse> {
  const model = getFirmwareReleasesModel(db);
  const rawRows = await model.findAll({
    order: [
      ['updated_at', 'DESC'],
      ['id', 'DESC'],
    ],
  });
  const allRecords = rawRows.map(mapFirmwareReleaseRow);

  const countsByState: Record<FirmwareLifecycleState, number> = {
    draft: 0,
    testing: 0,
    released: 0,
    obsolete: 0,
  };
  const mcuSet = new Set<string>();
  for (const rec of allRecords) {
    countsByState[rec.lifecycle_state] += 1;
    if (rec.target_mcu) mcuSet.add(rec.target_mcu);
  }

  const q = (filter.q ?? '').trim().toLowerCase();
  const kindFilter = filter.firmware_kind && filter.firmware_kind !== 'ALL' ? filter.firmware_kind : null;
  const stateFilter =
    filter.lifecycle_state && filter.lifecycle_state !== 'ALL' ? filter.lifecycle_state : null;
  const mcuFilter = (filter.target_mcu ?? '').trim().toLowerCase();
  const codeFilter = (filter.firmware_code ?? '').trim().toLowerCase();

  const filtered = allRecords.filter((rec) => {
    if (kindFilter && rec.firmware_kind !== kindFilter) return false;
    if (stateFilter && rec.lifecycle_state !== stateFilter) return false;
    if (mcuFilter && rec.target_mcu.toLowerCase() !== mcuFilter) return false;
    if (codeFilter && rec.firmware_code.toLowerCase() !== codeFilter) return false;
    if (q) {
      const hay = [
        rec.firmware_code,
        rec.version,
        rec.target_mcu,
        rec.file_name,
        rec.sha256,
        rec.release_notes,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const page = Math.max(1, Number(filter.page ?? 1) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(filter.pageSize ?? 50) || 50));
  const start = (page - 1) * pageSize;

  return {
    rows: filtered.slice(start, start + pageSize),
    total: filtered.length,
    countsByState,
    targetMcus: Array.from(mcuSet).sort(),
  };
}

export async function getFirmwareReleaseById(
  db: Database,
  id: number,
  options: { transaction?: unknown; forUpdate?: boolean } = {},
): Promise<FirmwareReleaseRecord> {
  const model = getFirmwareReleasesModel(db);
  const txOpts = options.forUpdate
    ? buildLockTxOpts(options.transaction)
    : buildTxOpts(options.transaction);
  const found = await model.findOne({ where: { id }, ...txOpts });
  if (!found) {
    throw new FirmwareBomError('FIRMWARE_NOT_FOUND', 404, `未找到固件归档记录 #${id}`, { id });
  }
  return mapFirmwareReleaseRow(found);
}

export async function upsertFirmwareRelease(
  db: Database,
  rawInput: unknown,
  actor: FirmwareBomActor,
): Promise<FirmwareReleaseRecord> {
  assertFirmwareAuthenticated(actor);
  const input = validateFirmwareUpsertPayload(rawInput);

  try {
    return await runInTransaction(db, async (tx) => {
      const model = getFirmwareReleasesModel(db);
      const nowIso = new Date().toISOString();

      if (input.id === undefined) {
        const duplicate = await model.findOne({
          where: { firmware_code: input.firmware_code, version: input.version },
          ...buildLockTxOpts(tx),
        });
        if (duplicate) {
          throw new FirmwareBomError(
            'FIRMWARE_VERSION_DUPLICATE',
            409,
            `固件 ${input.firmware_code} 版本 ${input.version} 已存在，禁止重复归档`,
            { firmware_code: input.firmware_code, version: input.version },
          );
        }

        const created = await model.create(
          {
            firmware_code: input.firmware_code,
            version: input.version,
            target_mcu: input.target_mcu,
            firmware_kind: input.firmware_kind,
            file_name: input.file_name,
            file_size_bytes: input.file_size_bytes,
            sha256: input.sha256,
            vault_file_id: input.vault_file_id,
            lifecycle_state: 'draft',
            release_notes: input.release_notes,
            released_by_name: null,
            released_at: null,
            lock_version: 1,
            created_by_name: actor.name,
            created_at: nowIso,
            updated_at: nowIso,
          },
          buildTxOpts(tx),
        );
        const mapped = mapFirmwareReleaseRow(created);
        await writeFirmwareAudit(
          db,
          {
            firmware_release_id: mapped.id,
            action: 'firmware_create',
            actor,
            detail_json: {
              firmware_code: mapped.firmware_code,
              version: mapped.version,
              firmware_kind: mapped.firmware_kind,
              target_mcu: mapped.target_mcu,
              sha256: mapped.sha256,
            },
          },
          tx,
        );
        return mapped;
      }

      // Edit existing firmware record inside SELECT ... FOR UPDATE + CAS
      const existing = await getFirmwareReleaseById(db, input.id, {
        transaction: tx,
        forUpdate: true,
      });

      if (existing.lifecycle_state === 'released' || existing.lifecycle_state === 'obsolete') {
        throw new FirmwareBomError(
          'FIRMWARE_IMMUTABLE',
          409,
          `固件 ${existing.firmware_code}@${existing.version} 已处于「${existing.lifecycle_state}」受控状态，严禁篡改镜像摘要、版本或文件名`,
          {
            id: existing.id,
            lifecycle_state: existing.lifecycle_state,
          },
        );
      }

      if (input.expected_lock_version === undefined) {
        throw new FirmwareBomError(
          'EXPECTED_LOCK_VERSION_REQUIRED',
          400,
          `编辑固件 ${existing.firmware_code}@${existing.version} 必须提供 expected_lock_version 以防并发覆盖`,
          { id: existing.id, current_lock_version: existing.lock_version },
        );
      }

      if (input.expected_lock_version !== existing.lock_version) {
        throw new FirmwareBomError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `固件 ${existing.firmware_code}@${existing.version} 已被并发修改（期望锁 v${input.expected_lock_version}，当前 v${existing.lock_version}）`,
          {
            expected: input.expected_lock_version,
            actual: existing.lock_version,
          },
        );
      }

      if (
        input.firmware_code !== existing.firmware_code ||
        input.version !== existing.version
      ) {
        const dup = await model.findOne({
          where: { firmware_code: input.firmware_code, version: input.version },
          ...buildLockTxOpts(tx),
        });
        if (dup && Number(toPlain(dup).id) !== existing.id) {
          throw new FirmwareBomError(
            'FIRMWARE_VERSION_DUPLICATE',
            409,
            `固件 ${input.firmware_code} 版本 ${input.version} 已存在，禁止重复归档`,
            { firmware_code: input.firmware_code, version: input.version },
          );
        }
      }

      const nextLock = existing.lock_version + 1;
      const res = await model.update(
        {
          firmware_code: input.firmware_code,
          version: input.version,
          target_mcu: input.target_mcu,
          firmware_kind: input.firmware_kind,
          file_name: input.file_name,
          file_size_bytes: input.file_size_bytes,
          sha256: input.sha256,
          vault_file_id: input.vault_file_id,
          release_notes: input.release_notes,
          lock_version: nextLock,
          updated_at: nowIso,
        },
        {
          where: {
            id: existing.id,
            lock_version: existing.lock_version,
            lifecycle_state: existing.lifecycle_state,
          },
          ...buildTxOpts(tx),
        },
      );
      assertCasAffectedOne(
        res,
        `固件 ${existing.firmware_code}@${existing.version}`,
        existing.lock_version,
      );

      const updated = await getFirmwareReleaseById(db, existing.id, { transaction: tx });
      await writeFirmwareAudit(
        db,
        {
          firmware_release_id: updated.id,
          action: 'firmware_update',
          actor,
          detail_json: {
            before: {
              firmware_code: existing.firmware_code,
              version: existing.version,
              file_name: existing.file_name,
              sha256: existing.sha256,
            },
            after: {
              firmware_code: updated.firmware_code,
              version: updated.version,
              file_name: updated.file_name,
              sha256: updated.sha256,
            },
            lock_version: updated.lock_version,
          },
        },
        tx,
      );
      return updated;
    });
  } catch (err) {
    if (err instanceof FirmwareBomError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new FirmwareBomError(
        'FIRMWARE_VERSION_DUPLICATE',
        409,
        `固件 ${input.firmware_code} 版本 ${input.version} 唯一键冲突`,
        { firmware_code: input.firmware_code, version: input.version },
      );
    }
    throw err;
  }
}

export async function transitionFirmwareLifecycle(
  db: Database,
  rawInput: unknown,
  actor: FirmwareBomActor,
): Promise<FirmwareReleaseRecord> {
  assertFirmwareAuthenticated(actor);
  const parsed = FirmwareTransitionSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new FirmwareBomError(
      'INVALID_TRANSITION_INPUT',
      400,
      `固件状态流转参数无效：${first?.message ?? '参数格式错误'}`,
      { issues: parsed.error.issues.slice(0, 6) },
    );
  }

  const { id, target_state, reason, expected_lock_version } = parsed.data;

  // Fail-closed RBAC: only rd_builder / admin / plm_admin may release or obsolete firmware
  if (target_state === 'released' || target_state === 'obsolete') {
    assertFirmwareReleaseAuthorized(
      actor,
      target_state === 'released' ? '发布受控固件' : '废止受控固件',
    );
  }

  return runInTransaction(db, async (tx) => {
    const model = getFirmwareReleasesModel(db);
    const current = await getFirmwareReleaseById(db, id, {
      transaction: tx,
      forUpdate: true,
    });

    if (expected_lock_version === undefined) {
      throw new FirmwareBomError(
        'EXPECTED_LOCK_VERSION_REQUIRED',
        400,
        `固件 ${current.firmware_code}@${current.version} 状态流转必须提供 expected_lock_version`,
        { id: current.id, current_lock_version: current.lock_version },
      );
    }

    if (expected_lock_version !== current.lock_version) {
      throw new FirmwareBomError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `固件 ${current.firmware_code}@${current.version} 乐观锁冲突（期望 v${expected_lock_version}，当前 v${current.lock_version}）`,
        { expected: expected_lock_version, actual: current.lock_version },
      );
    }

    const allowedNext = FIRMWARE_LIFECYCLE_TRANSITIONS[current.lifecycle_state];
    if (!allowedNext.includes(target_state)) {
      if (current.lifecycle_state === 'released' || current.lifecycle_state === 'obsolete') {
        throw new FirmwareBomError(
          'FIRMWARE_IMMUTABLE',
          409,
          `受控固件 ${current.firmware_code}@${current.version} 当前为「${current.lifecycle_state}」，严禁逆向流转至「${target_state}」`,
          {
            id: current.id,
            from_state: current.lifecycle_state,
            target_state,
          },
        );
      }
      throw new FirmwareBomError(
        'INVALID_LIFECYCLE_TRANSITION',
        409,
        `固件状态不允许从「${current.lifecycle_state}」直接流转至「${target_state}」（允许：${allowedNext.join(', ') || '无'}）`,
        {
          id: current.id,
          from_state: current.lifecycle_state,
          target_state,
          allowed: [...allowedNext],
        },
      );
    }

    // P0-1 Guardrail: block obsoleting a firmware that is still active default_ship on any board
    if (target_state === 'obsolete') {
      await assertNoActiveDefaultShipCompats(db, current, tx);
    }

    const nowIso = new Date().toISOString();
    const nextLock = current.lock_version + 1;
    const patch: Record<string, unknown> = {
      lifecycle_state: target_state,
      lock_version: nextLock,
      updated_at: nowIso,
    };
    if (target_state === 'released') {
      patch.released_by_name = actor.name;
      patch.released_at = nowIso;
    }

    const res = await model.update(patch, {
      where: {
        id: current.id,
        lock_version: current.lock_version,
        lifecycle_state: current.lifecycle_state,
      },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(
      res,
      `固件 ${current.firmware_code}@${current.version}`,
      current.lock_version,
    );

    const updated = await getFirmwareReleaseById(db, current.id, { transaction: tx });
    await writeFirmwareAudit(
      db,
      {
        firmware_release_id: updated.id,
        action: 'firmware_transition',
        actor,
        detail_json: {
          firmware_code: updated.firmware_code,
          version: updated.version,
          from_state: current.lifecycle_state,
          to_state: updated.lifecycle_state,
          reason,
          sha256: updated.sha256,
          lock_version: updated.lock_version,
        },
      },
      tx,
    );
    return updated;
  });
}

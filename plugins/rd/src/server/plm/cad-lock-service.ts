import type { Database } from '@nocobase/database';
import type {
  PlmCadLockResponse,
  PlmRevisionEntry,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  bumpPlmRevision,
  CadLockInputSchema,
  computePartLockLabel,
  mapCadRow,
  mapPartRow,
  parseJsonArray,
  PlmServiceError,
  toIso,
  toPlain,
  unwrapStateMachineResult,
} from './common';
import { evaluateCadLockTransition } from './state-machines';

// ==================== CAD Lock ====================

export async function toggleCadLock(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmCadLockResponse> {
  const parsed = CadLockInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_CAD_LOCK_INPUT', 400, '图档检入/检出参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const { sap, fileName, action, nextRev, note } = parsed.data;
  const nowIso = new Date(nowMs).toISOString();
  const today = nowIso.slice(0, 10);

  return db.sequelize.transaction(async (transaction: any) => {
    const lockOpt = {
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    };
    const partModel = db.getCollection('rd_plm_parts')!.model;
    const cadModel = db.getCollection('rd_plm_cad_files')!.model;

    const partRaw = await partModel.findOne({ where: { sap_code: sap }, ...lockOpt });
    if (!partRaw) {
      throw new PlmServiceError('PART_NOT_FOUND', 404, `未找到 SAP 料号：${sap}`);
    }
    const fileRaw = await cadModel.findOne({
      where: { sap_code: sap, file_name: fileName },
      ...lockOpt,
    });
    if (!fileRaw) {
      throw new PlmServiceError('CAD_FILE_NOT_FOUND', 404, `未找到图档：${fileName}`);
    }

    const partPlain = toPlain(partRaw);
    const filePlain = toPlain(fileRaw);
    const currentLockState = filePlain.lock_state === 'checked_out' ? 'checked_out' : 'controlled';

    const lockPlan = unwrapStateMachineResult(
      evaluateCadLockTransition({
        fileName,
        currentState: currentLockState,
        action,
        lockedByUserId: filePlain.locked_by_user_id ? String(filePlain.locked_by_user_id) : null,
        lockedByName: filePlain.locked_by ? String(filePlain.locked_by) : null,
        lockedAt: filePlain.locked_at ? toIso(filePlain.locked_at) : null,
        actor,
      }),
    );

    if (action === 'checkout') {
      if (lockPlan.isSameOwnerRefresh) {
        await cadModel.update(
          { note: note ?? filePlain.note },
          { where: { sap_code: sap, file_name: fileName }, transaction },
        );
      } else {
        await cadModel.update(
          {
            lock_state: 'checked_out',
            locked_by: actor.name,
            locked_by_user_id: actor.userId,
            locked_at: new Date(nowMs),
            note: note ?? filePlain.note,
          },
          { where: { sap_code: sap, file_name: fileName }, transaction },
        );
        filePlain.lock_state = 'checked_out';
        filePlain.locked_by = actor.name;
        filePlain.locked_by_user_id = actor.userId;
        filePlain.locked_at = nowIso;
        if (note) filePlain.note = note;
      }

      const allFilesRaw = await cadModel.findAll({ where: { sap_code: sap }, transaction });
      const mappedFiles = allFilesRaw.map((r) => mapCadRow(toPlain(r)));
      const nextLockLabel = computePartLockLabel(mappedFiles);
      const nextLifecycle = partPlain.lifecycle === '已发布' ? '变更中' : partPlain.lifecycle;

      await partModel.update(
        { lock_status: nextLockLabel, lifecycle: nextLifecycle },
        { where: { sap_code: sap }, transaction },
      );

      const updatedPart = mapPartRow(
        { ...partPlain, lock_status: nextLockLabel, lifecycle: nextLifecycle },
        mappedFiles,
      );
      const updatedFile = mappedFiles.find((f) => f.fileName === fileName) ?? mapCadRow(filePlain);
      return { ok: true as const, part: updatedPart, file: updatedFile };
    }

    // action === 'checkin' (ownership and state already validated by evaluateCadLockTransition)
    const prevRev = String(filePlain.version ?? 'A.1');
    const resolvedRev = nextRev?.trim() || bumpPlmRevision(prevRev);

    await cadModel.update(
      {
        lock_state: 'controlled',
        locked_by: null,
        locked_by_user_id: null,
        locked_at: null,
        version: resolvedRev,
        note: note ?? filePlain.note,
      },
      { where: { sap_code: sap, file_name: fileName }, transaction },
    );

    const allFilesRaw = await cadModel.findAll({ where: { sap_code: sap }, transaction });
    const mappedFiles = allFilesRaw.map((r) => mapCadRow(toPlain(r)));
    const nextLockLabel = computePartLockLabel(mappedFiles);

    const history: PlmRevisionEntry[] = parseJsonArray<PlmRevisionEntry>(partPlain.history_json);
    let nextPartRev = String(partPlain.rev ?? 'A.1');
    if (filePlain.category === 'native' && !resolvedRev.endsWith('-wip')) {
      nextPartRev = resolvedRev;
      history.push({
        rev: resolvedRev,
        date: today,
        summary: note?.trim() || `检入图档 ${fileName}（${prevRev} → ${resolvedRev}）`,
        actor: actor.name,
      });
    }

    await partModel.update(
      {
        lock_status: nextLockLabel,
        rev: nextPartRev,
        history_json: history,
      },
      { where: { sap_code: sap }, transaction },
    );

    const updatedPart = mapPartRow(
      { ...partPlain, lock_status: nextLockLabel, rev: nextPartRev, history_json: history },
      mappedFiles,
    );
    const updatedFile =
      mappedFiles.find((f) => f.fileName === fileName) ??
      mapCadRow({
        ...filePlain,
        lock_state: 'controlled',
        locked_by: null,
        locked_by_user_id: null,
        locked_at: null,
        version: resolvedRev,
      });
    return { ok: true as const, part: updatedPart, file: updatedFile };
  });
}

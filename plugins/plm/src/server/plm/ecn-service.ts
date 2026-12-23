import { randomUUID } from 'node:crypto';
import { appendAgentEvent } from '../ipd/agent-events';
import type { Database } from '@nocobase/database';
import type {
  PlmBom,
  PlmCreateEcnInput,
  PlmEcn,
  PlmEcnAction,
  PlmEcnStatus,
  PlmEcnStep,
  PlmEcnTransitionResponse,
  PlmEcnsFilter,
  PlmEcnsListResponse,
  PlmPart,
  PlmSapSyncJob,
  PlmSapSyncTargetType,
  PlmSapValidationCheck,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  createDefaultCcbSignoffs,
  CreateEcnInputSchema,
  generateNextEcnId,
  loadAllEcns,
  loadPartsBySapCodes,
  loadSeedBomsMap,
  mapEcnRow,
  PlmServiceError,
  SAP_MATERIAL_CODE_PATTERN,
  toPlain,
  unwrapStateMachineResult,
} from './common';
import { evaluateEcnTransition } from './state-machines';
import { prepareEcnNotice } from './ecr-review-service';

// ==================== ECN & SAP Validation (Targeted Queries) ====================

export function validateSapTargetFromLoaded(params: {
  targetType: PlmSapSyncTargetType;
  targetId: string;
  partsMap: Map<string, PlmPart>;
  ecn?: PlmEcn;
  bom?: PlmBom;
}): {
  targetLabel: string;
  targetParts: PlmPart[];
  checks: PlmSapValidationCheck[];
  ecn?: PlmEcn;
  bom?: PlmBom;
} {
  const { targetType, targetId, partsMap, ecn, bom } = params;
  const checks: PlmSapValidationCheck[] = [];
  let targetLabel = targetId;
  let targetParts: PlmPart[] = [];

  if (targetType === 'bom') {
    if (!bom) {
      throw new PlmServiceError('BOM_NOT_FOUND', 404, `未找到产品 EBOM：${targetId}`);
    }
    targetLabel = `${bom.productName} EBOM（${bom.id}）`;
    const missingSaps: string[] = [];
    for (const row of bom.rows) {
      const part = partsMap.get(row.sap);
      if (part) targetParts.push(part);
      else missingSaps.push(row.sap);
    }
    if (missingSaps.length > 0) {
      checks.push({
        code: 'SAP_CODE_FORMAT',
        label: 'BOM 物料主数据完整性',
        passed: false,
        severity: 'error',
        detail: `EBOM 中存在未建档料号：${missingSaps.join(', ')}`,
        affectedSaps: missingSaps,
      });
    }
  } else if (targetType === 'ecn') {
    if (!ecn) {
      throw new PlmServiceError('ECN_NOT_FOUND', 404, `未找到工程变更单：${targetId}`);
    }
    targetLabel = `${ecn.id} · ${ecn.title}`;
    const ecnApproved = ecn.status === '待推 SAP' || ecn.status === '已生效';
    checks.push({
      code: 'ECN_APPROVED',
      label: 'ECN 审批状态校验',
      passed: ecnApproved,
      severity: 'error',
      detail: ecnApproved
        ? `${ecn.id} 已完成 CCB 审批（当前状态：${ecn.status}）`
        : `${ecn.id} 当前状态为「${ecn.status}」，必须完成跨部门会签并审批通过后才可推 SAP`,
    });
    const missingSaps: string[] = [];
    for (const change of ecn.changes) {
      const part = partsMap.get(change.sap);
      if (part) targetParts.push(part);
      else missingSaps.push(change.sap);
    }
    if (missingSaps.length > 0) {
      checks.push({
        code: 'SAP_CODE_FORMAT',
        label: 'ECN 变更物料建档检查',
        passed: false,
        severity: 'error',
        detail: `ECN 引用了未建档料号：${missingSaps.join(', ')}`,
        affectedSaps: missingSaps,
      });
    }
  } else {
    const part = partsMap.get(targetId);
    if (!part) {
      throw new PlmServiceError('PART_NOT_FOUND', 404, `未找到 SAP 料号：${targetId}`);
    }
    targetLabel = `${part.sap} · ${part.name}`;
    targetParts = [part];
  }

  const uniqueParts = Array.from(new Map(targetParts.map((p) => [p.sap, p])).values());

  const invalidCodeSaps = uniqueParts
    .filter((p) => !SAP_MATERIAL_CODE_PATTERN.test(p.sap))
    .map((p) => p.sap);
  checks.push({
    code: 'SAP_CODE_FORMAT',
    label: 'SAP 料号编码规则',
    passed: invalidCodeSaps.length === 0,
    severity: 'error',
    detail:
      invalidCodeSaps.length === 0
        ? `涉及 ${uniqueParts.length} 项物料编码均符合标准 SAP 编码规范`
        : `存在不符合 SAP 编码规则的临时料号：${invalidCodeSaps.join(', ')}`,
    affectedSaps: invalidCodeSaps.length > 0 ? invalidCodeSaps : undefined,
  });

  const missingAvlSaps = uniqueParts
    .filter((p) => {
      if (p.category === '整机') return false;
      if (targetType === 'ecn') {
        return !p.avl.some((a) => a.status === 'approved' || a.status === 'pending_ecn');
      }
      return !p.avl.some((a) => a.status === 'approved');
    })
    .map((p) => p.sap);
  checks.push({
    code: 'AVL_COMPLETENESS',
    label: 'AVL 优选供应商完备性',
    passed: missingAvlSaps.length === 0,
    severity: 'error',
    detail:
      missingAvlSaps.length === 0
        ? '所有子件与元器件均具备有效 AVL 优选供应商条目'
        : `以下物料缺少已批准 AVL 供应商：${missingAvlSaps.join(', ')}`,
    affectedSaps: missingAvlSaps.length > 0 ? missingAvlSaps : undefined,
  });

  if (targetType === 'bom' || targetType === 'part') {
    const unreleasedSaps = uniqueParts
      .filter((p) => p.lifecycle !== '已发布')
      .map((p) => `${p.sap}(${p.lifecycle})`);
    checks.push({
      code: 'LIFECYCLE_RELEASED',
      label: '物料受控发布状态',
      passed: unreleasedSaps.length === 0,
      severity: 'error',
      detail:
        unreleasedSaps.length === 0
          ? `全部 ${uniqueParts.length} 项物料均已处于「已发布」受控态`
          : `存在未发布或在途变更物料，严禁未审批直推 SAP：${unreleasedSaps.join('、')}`,
      affectedSaps: uniqueParts.filter((p) => p.lifecycle !== '已发布').map((p) => p.sap),
    });
  }

  const lockedSaps = uniqueParts
    .filter((p) => p.files.some((f) => f.lockState === 'checked_out'))
    .map((p) => p.sap);
  checks.push({
    code: 'CAD_LOCK_CLEAR',
    label: 'CAD 图档检出锁检查',
    passed: lockedSaps.length === 0,
    severity: 'error',
    detail:
      lockedSaps.length === 0
        ? '关联原生 CAD/ECAD 图档均已检入受控'
        : `以下物料存在尚未检入的检出锁定图档：${lockedSaps.join(', ')}`,
    affectedSaps: lockedSaps.length > 0 ? lockedSaps : undefined,
  });

  return { targetLabel, targetParts: uniqueParts, checks, ecn, bom };
}

export async function listEcns(
  db: Database,
  filter: PlmEcnsFilter = {},
): Promise<PlmEcnsListResponse> {
  const ecns = await loadAllEcns(db);
  const q = (filter.q ?? '').trim().toLowerCase();
  const tool = (filter.tool ?? '').trim().toLowerCase();

  const items = ecns.filter((ecn) => {
    if (filter.status && ecn.status !== filter.status) return false;
    if (tool && tool !== 'all' && !ecn.tool.toLowerCase().includes(tool)) return false;
    if (q) {
      const hit =
        ecn.id.toLowerCase().includes(q) ||
        ecn.title.toLowerCase().includes(q) ||
        ecn.feishuLink.toLowerCase().includes(q) ||
        ecn.owner.toLowerCase().includes(q) ||
        ecn.changes.some(
          (c) => c.sap.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q),
        );
      if (!hit) return false;
    }
    return true;
  });

  return { total: items.length, items };
}

export async function createEcn(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  outerTransaction?: unknown,
): Promise<PlmEcn> {
  const parsed = CreateEcnInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_ECN_INPUT', 400, '工程变更单字段校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data as PlmCreateEcnInput;
  const nowIso = new Date(nowMs).toISOString();
  const today = nowIso.slice(0, 10);
  const year = today.slice(0, 4);

  const run = async (transaction: unknown): Promise<PlmEcn> => {
    const txOpts = { transaction };
    const [existingEcns, partsMap] = await Promise.all([
      loadAllEcns(db, transaction),
      loadPartsBySapCodes(
        db,
        data.changes.map((c) => c.sap),
        transaction,
      ),
    ]);
    const ecnId = generateNextEcnId(existingEcns, year);

    const impactedProducts = new Set<string>();
    for (const change of data.changes) {
      const part = partsMap.get(change.sap);
      if (part) {
        for (const prod of part.usedIn) impactedProducts.add(prod);
      }
    }
    const impact =
      data.impact && data.impact.length > 0
        ? data.impact
        : [
            impactedProducts.size > 0
              ? `Where-Used 反查影响 ${impactedProducts.size} 款产品：${Array.from(impactedProducts).join(' / ')}`
              : `涉及 ${data.changes.length} 项物料变更，待 CCB 评估产线影响`,
          ];

    const submitImmediately = data.submitImmediately !== false;
    const status: PlmEcnStatus = submitImmediately ? '评审中' : '草稿';
    const steps: PlmEcnStep[] = submitImmediately
      ? [
          { name: '研发发起', state: 'done', actor: actor.name, at: nowIso },
          { name: '技术审核', state: 'done', actor: actor.name, at: nowIso },
          { name: '跨部门会签', state: 'doing' },
          { name: '批准推 SAP', state: 'wait' },
        ]
      : [
          { name: '研发发起', state: 'doing', actor: actor.name, at: nowIso },
          { name: '技术审核', state: 'wait' },
          { name: '跨部门会签', state: 'wait' },
          { name: '批准推 SAP', state: 'wait' },
        ];

    const ecnModel = db.getCollection('rd_plm_ecns')!.model;
    const partModel = db.getCollection('rd_plm_parts')!.model;

    const created = await ecnModel.create(
      {
        ecn_no: ecnId,
        title: data.title,
        status,
        tool: data.tool,
        owner_name: actor.name,
        initiator_user_id: actor.userId,
        ecn_date: today,
        switch_mode: data.switchMode,
        feishu_proj_id: data.feishuProjId ?? null,
        feishu_link: data.feishuLink?.trim() || 'PLM 工程变更协同',
        sap_sync: submitImmediately ? '待批准后推送 SAP' : '草稿未提交',
        impact_json: impact,
        changes_json: data.changes,
        steps_json: steps,
        ccb_signoffs_json: createDefaultCcbSignoffs(),
        effective_batch_or_wo: null,
        closed_verified_at: null,
        source_ecr_no: data.sourceEcrNo ?? null,
      },
      txOpts,
    );

    if (submitImmediately) {
      for (const change of data.changes) {
        const part = partsMap.get(change.sap);
        if (part && part.lifecycle === '已发布') {
          await partModel.update(
            { lifecycle: '变更中', sap_sync_status: `待 ${ecnId}` },
            { where: { sap_code: part.sap }, ...txOpts },
          );
        }
      }
    }

    const ecn = mapEcnRow(toPlain(created));
    if (submitImmediately) await recordEcnSubmission(db, transaction, ecn);
    return ecn;
  };

  if (outerTransaction) {
    return run(outerTransaction);
  }
  return db.sequelize.transaction(run);
}

function recordEcnSubmission(db: Database, transaction: unknown, ecn: PlmEcn) {
  return appendAgentEvent(db, transaction, ecn.feishuProjId ?? '', 'ecn', {
    event_type: 'ecn_submitted', payload_json: { ecn_no: ecn.id },
  });
}

export async function transitionEcn(
  db: Database,
  ecnId: string,
  action: PlmEcnAction,
  actor: WorkbenchActor,
  comment?: string,
  nowMs = Date.now(),
  overrideReason?: string,
): Promise<PlmEcnTransitionResponse> {
  const cleanId = ecnId.trim();
  const nowIso = new Date(nowMs).toISOString();
  const today = nowIso.slice(0, 10);

  const { response, deliver } = await db.sequelize.transaction(async (transaction: any) => {
    const txOpts = { transaction };
    const ecnModel = db.getCollection('rd_plm_ecns')!.model;
    const partModel = db.getCollection('rd_plm_parts')!.model;
    const bomModel = db.getCollection('rd_plm_bom_rows')!.model;
    const sapModel = db.getCollection('rd_plm_sap_jobs')!.model;

    const lockedEcnRow = await ecnModel.findOne({
      where: { ecn_no: cleanId },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!lockedEcnRow) {
      throw new PlmServiceError('ECN_NOT_FOUND', 404, `未找到工程变更单：${cleanId}`);
    }

    const ecn = mapEcnRow(toPlain(lockedEcnRow));
    const changeSaps = ecn.changes.map((c) => c.sap);
    const partsMap = await loadPartsBySapCodes(db, changeSaps, transaction);

    const updatedParts: PlmPart[] = [];
    let sapJob: PlmSapSyncJob | undefined;

    const transitionPlan = unwrapStateMachineResult(
      evaluateEcnTransition({
        ecnId: ecn.id,
        currentStatus: ecn.status,
        action,
        initiatorUserId: ecn.initiatorUserId,
        actor,
        overrideReason,
        // Preserve legacy HTTP 409 conflict status for existing API consumers
        illegalTransitionStatus: 409,
      }),
    );

    if (action === 'submit') {
      if (transitionPlan.fromStatus === '已驳回') ecn.ccbSignoffs = createDefaultCcbSignoffs();
      ecn.status = transitionPlan.nextStatus;
      ecn.sapSync = '待批准后推送 SAP';
      ecn.steps = [
        { name: ecn.steps[0]?.name ?? '研发发起', state: 'done', actor: actor.name, at: nowIso, comment },
        { name: ecn.steps[1]?.name ?? '技术审核', state: 'done', actor: actor.name, at: nowIso },
        { name: ecn.steps[2]?.name ?? '跨部门会签', state: 'doing' },
        { name: ecn.steps[3]?.name ?? '批准推 SAP', state: 'wait' },
      ];
      for (const change of ecn.changes) {
        const part = partsMap.get(change.sap);
        if (part) {
          part.lifecycle = '变更中';
          part.sapSyncStatus = `待 ${ecn.id}`;
          part.updatedAt = nowIso;
          await partModel.update(
            { lifecycle: part.lifecycle, sap_sync_status: part.sapSyncStatus },
            { where: { sap_code: part.sap }, ...txOpts },
          );
          updatedParts.push(part);
        }
      }
    } else if (action === 'approve') {
      const finalComment = [comment?.trim() || 'CCB 会签通过', transitionPlan.sodAuditNote]
        .filter(Boolean)
        .join(' · ');
      ecn.status = transitionPlan.nextStatus;
      ecn.sapSync = '审批通过 · 等待 SAP 对账写入';
      ecn.steps = [
        { ...(ecn.steps[0] ?? { name: '研发发起' }), state: 'done' },
        { ...(ecn.steps[1] ?? { name: '技术审核' }), state: 'done' },
        {
          ...(ecn.steps[2] ?? { name: '跨部门会签' }),
          state: 'done',
          actor: actor.name,
          at: nowIso,
          comment: finalComment,
        },
        { ...(ecn.steps[3] ?? { name: '批准推 SAP' }), state: 'doing' },
      ];
    } else if (action === 'reject') {
      const activeIndex = transitionPlan.fromStatus === '评审中' ? 2 : 3;
      ecn.status = transitionPlan.nextStatus;
      ecn.sapSync = '已驳回 · 变更已挂起';
      ecn.steps = ecn.steps.map((step, idx) => {
        if (idx === activeIndex) {
          return {
            ...step,
            state: 'rejected',
            actor: actor.name,
            at: nowIso,
            comment: comment ?? '评审驳回，请补充材料后重新提交',
          };
        }
        if (idx > activeIndex) return { ...step, state: 'wait' };
        return step;
      });
    } else if (action === 'push_sap') {
      const validation = validateSapTargetFromLoaded({
        targetType: 'ecn',
        targetId: ecn.id,
        partsMap,
        ecn,
      });
      const passed = validation.checks.every((c) => c.severity !== 'error' || c.passed);
      if (!passed) {
        throw new PlmServiceError(
          'SAP_VALIDATION_FAILED',
          422,
          `ECN ${ecn.id} 未通过 SAP 抛转前校验，请先处理未检入图档或物料规范问题`,
          { checks: validation.checks },
        );
      }

      ecn.status = transitionPlan.nextStatus;
      ecn.sapSync = '已加入 SAP 抛转队列';
      ecn.steps = [
        { ...(ecn.steps[0] ?? { name: '研发发起' }), state: 'done' },
        { ...(ecn.steps[1] ?? { name: '技术审核' }), state: 'done' },
        { ...(ecn.steps[2] ?? { name: '跨部门会签' }), state: 'done' },
        {
          name: '已同步 SAP',
          state: 'done',
          actor: actor.name,
          at: nowIso,
          comment: comment ?? '通过预检并加入 SAP ERP 抛转队列',
        },
      ];

      const affectedSaps = new Set<string>();
      for (const change of ecn.changes) {
        affectedSaps.add(change.sap);
        const part = partsMap.get(change.sap);
        if (part) {
          part.lifecycle = '已发布';
          part.sapSyncStatus = '队列中';
          if (change.toRev && change.toRev !== part.rev) {
            part.rev = change.toRev;
          }
          part.avl = part.avl.map((s) =>
            s.status === 'pending_ecn' ? { ...s, status: 'approved' } : s,
          );
          part.history.push({
            rev: part.rev,
            date: today,
            summary: `${ecn.id} 审批发布并推送 SAP`,
            actor: actor.name,
            ecnId: ecn.id,
          });
          part.updatedAt = nowIso;
          await partModel.update(
            {
              lifecycle: part.lifecycle,
              sap_sync_status: part.sapSyncStatus,
              rev: part.rev,
              avl_json: part.avl,
              history_json: part.history,
            },
            { where: { sap_code: part.sap }, ...txOpts },
          );
          updatedParts.push(part);
        }
      }

      const [allEcns, seedBoms] = await Promise.all([
        loadAllEcns(db, transaction),
        loadSeedBomsMap(db, transaction),
      ]);

      const stillOpenSaps = new Set<string>();
      for (const other of allEcns) {
        if (
          other.id !== ecn.id &&
          (other.status === '草稿' || other.status === '评审中' || other.status === '待推 SAP')
        ) {
          for (const ch of other.changes) stillOpenSaps.add(ch.sap);
        }
      }

      for (const bom of Object.values(seedBoms)) {
        let touched = false;
        for (const row of bom.rows) {
          if (affectedSaps.has(row.sap) && !stillOpenSaps.has(row.sap) && row.diff !== 'same') {
            row.diff = 'same';
            row.diffTxt = undefined;
            touched = true;
            await bomModel.update(
              { diff_type: 'same', diff_text: null },
              { where: { product_id: bom.id, sap_code: row.sap }, ...txOpts },
            );
          }
        }
        if (touched) {
          const remainingChanges = bom.rows.filter((r) => r.diff !== 'same').length;
          const nextSapStatus =
            remainingChanges === 0
              ? `${bom.baseRev.split('（')[0]} 已入 SAP 队列 · 无待发布变更`
              : `${bom.baseRev.split('（')[0]} 已同步 SAP · ${remainingChanges} 项变更待发布`;
          await bomModel.update(
            { sap_status: nextSapStatus },
            { where: { product_id: bom.id }, ...txOpts },
          );
        }
      }

      const jobNo = `sap_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      sapJob = {
        id: jobNo,
        targetType: 'ecn',
        targetId: ecn.id,
        targetLabel: validation.targetLabel,
        mode: 'queue',
        status: 'queued',
        passed: true,
        checks: validation.checks,
        requestedBy: actor.name,
        requestedAt: nowIso,
        completedAt: null,
        sapDocNo: null,
        message: `${ecn.id} 已通过预检并进入 SAP ERP 抛转队列`,
      };
      await sapModel.create(
        {
          job_no: sapJob.id,
          target_type: sapJob.targetType,
          target_id: sapJob.targetId,
          target_label: sapJob.targetLabel,
          mode: sapJob.mode,
          status: sapJob.status,
          passed: true,
          checks_json: sapJob.checks,
          requested_by: sapJob.requestedBy,
          requested_at: new Date(nowMs),
          completed_at: null,
          sap_doc_no: null,
          message: sapJob.message,
        },
        txOpts,
      );
    }

    ecn.updatedAt = nowIso;
    await ecnModel.update(
      {
        status: ecn.status,
        sap_sync: ecn.sapSync,
        steps_json: ecn.steps,
        ...(action === 'submit' && transitionPlan.fromStatus === '已驳回' && { ccb_signoffs_json: ecn.ccbSignoffs }),
      },
      { where: { ecn_no: ecn.id }, ...txOpts },
    );

    if (action === 'submit') await recordEcnSubmission(db, transaction, ecn);
    const deliver = action === 'approve'
      ? await prepareEcnNotice(db, transaction, ecn, actor.userId, 'approved', nowMs) : undefined;
    return { response: { ok: true as const, ecn, updatedParts, sapJob }, deliver };
  });
  await deliver?.();
  return response;
}

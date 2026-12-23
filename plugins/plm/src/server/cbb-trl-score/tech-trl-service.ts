import type { Database } from '@nocobase/database';
import {
  CBB_TRL_DEFAULT_NPI_TARGET,
  CBB_TRL_HARD_NPI_BASELINE,
  TECH_DOMAINS,
  TRL_RISK_FLAGS,
  computeTrlRiskFlag,
  isTrlBlockedForNpi,
  type ProjectTrlBottleneckResult,
  type TechTrlAssessmentRecord,
  type TechTrlCreateInput,
  type TechTrlListResponse,
  type TechTrlUpdateInput,
  type TrlRiskFlag,
} from '../../shared/cbb-trl-score/index';
import {
  CbbTrlScoreError,
  assertNoSensitivePii,
  buildTxOpts,
  extractAffectedRowCount,
  getOptionalModel,
  isUniqueConstraintError,
  parseNumericUserId,
  requireCbbTrlCollection,
  runInCbbTrlTransaction,
  sanitizePlainText,
  toIsoTimestamp,
  toPlainRow,
  validateControlledOwnerRole,
  type CbbTrlScoreActor,
} from './errors';
import {
  assertValidTrlTransitionAndEvidence,
  buildEvidenceText,
  mapTrlRow,
  parseLinkedProjectCodes,
  parseTechCode,
  parseTechDomain,
  parseTrlInteger,
} from './trl-validation';

export interface TechTrlListFilter {
  techDomain?: string;
  riskFlag?: string;
  projectCode?: string;
  search?: string;
}

export interface AssertProjectTrlReadyOptions {
  /** Defaults to true (fail-closed): PDCP requires at least one linked core-tech TRL record. */
  requireLinkedTech?: boolean;
  transaction?: unknown;
}

export async function listTechTrlAssessments(
  db: Database,
  filter: TechTrlListFilter = {},
): Promise<TechTrlListResponse> {
  const col = requireCbbTrlCollection(db, 'rd_tech_trl_assessments');
  const rawRows = await col.model.findAll();
  const allItems = (Array.isArray(rawRows) ? rawRows : []).map(mapTrlRow);

  const domainFilter = filter.techDomain?.trim() || null;
  const riskFilter = filter.riskFlag?.trim() || null;
  const projectFilter = filter.projectCode?.trim().toLowerCase() || null;
  const searchFilter = filter.search?.trim().toLowerCase() || null;

  let filtered = allItems;
  if (domainFilter && (TECH_DOMAINS as readonly string[]).includes(domainFilter)) {
    filtered = filtered.filter((item) => item.techDomain === domainFilter);
  }
  if (riskFilter && (TRL_RISK_FLAGS as readonly string[]).includes(riskFilter)) {
    filtered = filtered.filter((item) => item.riskFlag === riskFilter);
  }
  if (projectFilter) {
    filtered = filtered.filter((item) =>
      item.linkedProjectCodes.some((code) => code.toLowerCase() === projectFilter),
    );
  }
  if (searchFilter) {
    filtered = filtered.filter(
      (item) =>
        item.techCode.toLowerCase().includes(searchFilter) ||
        item.techName.toLowerCase().includes(searchFilter) ||
        item.evidenceSummary.toLowerCase().includes(searchFilter) ||
        item.linkedProjectCodes.some((c) => c.toLowerCase().includes(searchFilter)),
    );
  }

  const riskOrder: Record<TrlRiskFlag, number> = {
    blocked_low_trl: 0,
    needs_pre_research: 1,
    ready_for_npi: 2,
  };
  filtered.sort(
    (a, b) =>
      riskOrder[a.riskFlag] - riskOrder[b.riskFlag] ||
      a.currentTrl - b.currentTrl ||
      a.techCode.localeCompare(b.techCode),
  );

  const readyForNpi = filtered.filter((i) => i.riskFlag === 'ready_for_npi').length;
  const needsPreResearch = filtered.filter((i) => i.riskFlag === 'needs_pre_research').length;
  const blockedLowTrl = filtered.filter((i) => i.riskFlag === 'blocked_low_trl').length;
  const avgTrl =
    filtered.length > 0
      ? Math.round((filtered.reduce((s, i) => s + i.currentTrl, 0) / filtered.length) * 10) / 10
      : 0;

  return {
    total: filtered.length,
    summary: {
      total: filtered.length,
      readyForNpi,
      needsPreResearch,
      blockedLowTrl,
      avgTrl,
    },
    items: filtered,
  };
}

export async function getTechTrlAssessment(
  db: Database,
  lookup: { id?: number; techCode?: string },
): Promise<TechTrlAssessmentRecord> {
  const col = requireCbbTrlCollection(db, 'rd_tech_trl_assessments');
  let row: unknown = null;

  if (lookup.id !== undefined && Number.isInteger(lookup.id) && lookup.id > 0) {
    row = await col.model.findOne({ where: { id: lookup.id } });
  } else if (lookup.techCode && lookup.techCode.trim()) {
    row = await col.model.findOne({ where: { tech_code: lookup.techCode.trim() } });
  } else {
    throw new CbbTrlScoreError('INVALID_LOOKUP', 400, '请提供有效的评估记录 ID 或核心技术编码');
  }

  if (!row) {
    throw new CbbTrlScoreError('TRL_NOT_FOUND', 404, '未找到对应的核心技术 TRL 评估记录');
  }
  return mapTrlRow(row);
}

export async function createTechTrlAssessment(
  db: Database,
  input: TechTrlCreateInput,
  actor: CbbTrlScoreActor,
): Promise<TechTrlAssessmentRecord> {
  const col = requireCbbTrlCollection(db, 'rd_tech_trl_assessments');

  const techCode = parseTechCode(input.techCode);
  const techName = sanitizePlainText(String(input.techName ?? '')).slice(0, 200);
  if (!techName) {
    throw new CbbTrlScoreError('INVALID_TECH_NAME', 400, '核心技术名称不能为空');
  }
  assertNoSensitivePii(techName, '核心技术名称');

  const techDomain = parseTechDomain(input.techDomain);
  const currentTrl = parseTrlInteger(input.currentTrl, '当前 TRL 等级');
  const targetTrlForNpi =
    input.targetTrlForNpi === undefined
      ? CBB_TRL_DEFAULT_NPI_TARGET
      : parseTrlInteger(input.targetTrlForNpi, 'NPI 立项准入目标 TRL');

  const evidenceSummary = buildEvidenceText(input.evidenceSummary, input.reportRef);
  const hasReportRef = Boolean(sanitizePlainText(String(input.reportRef ?? '')));
  assertValidTrlTransitionAndEvidence({
    previousTrl: null,
    nextTrl: currentTrl,
    evidenceSummary,
    hasReportRef,
    evidenceExplicitlyProvided: Boolean(evidenceSummary),
  });

  const linkedProjectCodes = parseLinkedProjectCodes(input.linkedProjectCodes);
  const ownerName = validateControlledOwnerRole(input.ownerName);

  const riskFlag = computeTrlRiskFlag(currentTrl, targetTrlForNpi);
  const nowIso = new Date().toISOString();
  const assessedAt = input.assessedAt ? toIsoTimestamp(input.assessedAt) : nowIso;

  return runInCbbTrlTransaction(db, async (tx) => {
    const existing = await col.model.findOne({
      where: { tech_code: techCode },
      ...buildTxOpts(tx),
    });
    if (existing) {
      throw new CbbTrlScoreError(
        'DUPLICATE_TECH_CODE',
        409,
        `核心技术编码 ${techCode} 已存在，请勿重复创建`,
        { techCode },
      );
    }

    try {
      const created = await col.model.create(
        {
          tech_code: techCode,
          tech_name: techName,
          tech_domain: techDomain,
          current_trl: currentTrl,
          target_trl_for_npi: targetTrlForNpi,
          evidence_summary: evidenceSummary,
          linked_project_codes_json: linkedProjectCodes,
          risk_flag: riskFlag,
          owner_name: ownerName,
          assessed_at: assessedAt,
          lock_version: 1,
          updated_by_name: actor.name,
          updated_by_user_id: actor.numericUserId,
          created_at: nowIso,
          updated_at: nowIso,
        },
        buildTxOpts(tx),
      );
      return mapTrlRow(created);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new CbbTrlScoreError(
          'DUPLICATE_TECH_CODE',
          409,
          `核心技术编码 ${techCode} 已存在，请勿重复创建`,
          { techCode },
        );
      }
      throw err;
    }
  });
}

export async function updateTechTrlAssessment(
  db: Database,
  input: TechTrlUpdateInput,
  actor: CbbTrlScoreActor,
): Promise<TechTrlAssessmentRecord> {
  const col = requireCbbTrlCollection(db, 'rd_tech_trl_assessments');
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new CbbTrlScoreError('INVALID_ID', 400, '请提供有效的核心技术评估记录 ID');
  }
  if (
    input.expectedLockVersion !== undefined &&
    input.expectedLockVersion !== null &&
    (!Number.isInteger(input.expectedLockVersion) || input.expectedLockVersion <= 0)
  ) {
    throw new CbbTrlScoreError('INVALID_LOCK_VERSION', 400, '乐观锁版本号必须为正整数');
  }

  return runInCbbTrlTransaction(db, async (tx) => {
    const existingRow = await col.model.findOne({
      where: { id },
      ...buildTxOpts(tx),
    });
    if (!existingRow) {
      throw new CbbTrlScoreError('TRL_NOT_FOUND', 404, '未找到对应的核心技术 TRL 评估记录');
    }

    const current = mapTrlRow(existingRow);
    const expectedVersion =
      input.expectedLockVersion !== undefined && input.expectedLockVersion !== null
        ? input.expectedLockVersion
        : current.lockVersion;

    if (expectedVersion !== current.lockVersion) {
      throw new CbbTrlScoreError(
        'LOCK_VERSION_CONFLICT',
        409,
        '该 TRL 评估记录已被他人更新，请刷新后重试',
        { expected: expectedVersion, actual: current.lockVersion },
      );
    }

    const nextName =
      input.techName !== undefined
        ? sanitizePlainText(String(input.techName)).slice(0, 200)
        : current.techName;
    if (!nextName) {
      throw new CbbTrlScoreError('INVALID_TECH_NAME', 400, '核心技术名称不能为空');
    }
    assertNoSensitivePii(nextName, '核心技术名称');

    const nextDomain =
      input.techDomain !== undefined ? parseTechDomain(input.techDomain) : current.techDomain;
    const nextCurrentTrl =
      input.currentTrl !== undefined
        ? parseTrlInteger(input.currentTrl, '当前 TRL 等级')
        : current.currentTrl;
    const nextTargetTrl =
      input.targetTrlForNpi !== undefined
        ? parseTrlInteger(input.targetTrlForNpi, 'NPI 立项准入目标 TRL')
        : current.targetTrlForNpi;

    const evidenceExplicitlyProvided =
      input.evidenceSummary !== undefined || input.reportRef !== undefined;
    const nextEvidence = evidenceExplicitlyProvided
      ? buildEvidenceText(
          input.evidenceSummary !== undefined ? input.evidenceSummary : current.evidenceSummary,
          input.reportRef,
        )
      : current.evidenceSummary;
    const hasReportRef = Boolean(sanitizePlainText(String(input.reportRef ?? '')));

    assertValidTrlTransitionAndEvidence({
      previousTrl: current.currentTrl,
      nextTrl: nextCurrentTrl,
      evidenceSummary: nextEvidence,
      hasReportRef,
      evidenceExplicitlyProvided,
    });

    const nextLinkedProjects =
      input.linkedProjectCodes !== undefined
        ? parseLinkedProjectCodes(input.linkedProjectCodes)
        : current.linkedProjectCodes;

    const nextOwner =
      input.ownerName !== undefined
        ? validateControlledOwnerRole(input.ownerName)
        : current.ownerName;

    const nextRiskFlag = computeTrlRiskFlag(nextCurrentTrl, nextTargetTrl);
    const nowIso = new Date().toISOString();
    const nextAssessedAt =
      input.assessedAt !== undefined
        ? toIsoTimestamp(input.assessedAt)
        : input.currentTrl !== undefined || input.targetTrlForNpi !== undefined
          ? nowIso
          : current.assessedAt;

    const nextLockVersion = expectedVersion + 1;
    const patch = {
      tech_name: nextName,
      tech_domain: nextDomain,
      current_trl: nextCurrentTrl,
      target_trl_for_npi: nextTargetTrl,
      evidence_summary: nextEvidence,
      linked_project_codes_json: nextLinkedProjects,
      risk_flag: nextRiskFlag,
      owner_name: nextOwner,
      assessed_at: nextAssessedAt,
      lock_version: nextLockVersion,
      updated_by_name: actor.name,
      updated_by_user_id: actor.numericUserId,
      updated_at: nowIso,
    };

    // Strict atomic CAS update: WHERE id = ? AND lock_version = ?; MUST affect exactly 1 row!
    const updateRes = await col.model.update(patch, {
      where: { id, lock_version: expectedVersion },
      ...buildTxOpts(tx),
    });
    const affected = extractAffectedRowCount(updateRes);
    if (affected !== 1) {
      throw new CbbTrlScoreError(
        'LOCK_VERSION_CONFLICT',
        409,
        '该 TRL 评估记录在并发写入期间已被修改或删除，请刷新后重试',
        { id, expectedLockVersion: expectedVersion, affected },
      );
    }

    const reloaded = await col.model.findOne({ where: { id }, ...buildTxOpts(tx) });
    if (!reloaded) {
      throw new CbbTrlScoreError(
        'LOCK_VERSION_CONFLICT',
        409,
        '更新后未能读回最新 TRL 评估记录，请刷新核验',
        { id },
      );
    }
    return mapTrlRow(reloaded);
  });
}

export async function deleteTechTrlAssessment(
  db: Database,
  id: number,
): Promise<{ deleted: true; id: number; techCode: string }> {
  const col = requireCbbTrlCollection(db, 'rd_tech_trl_assessments');
  if (!Number.isInteger(id) || id <= 0) {
    throw new CbbTrlScoreError('INVALID_ID', 400, '请提供有效的核心技术评估记录 ID');
  }

  return runInCbbTrlTransaction(db, async (tx) => {
    const existing = await col.model.findOne({ where: { id }, ...buildTxOpts(tx) });
    if (!existing) {
      throw new CbbTrlScoreError('TRL_NOT_FOUND', 404, '未找到对应的核心技术 TRL 评估记录');
    }
    const mapped = mapTrlRow(existing);
    if (typeof col.model.destroy !== 'function') {
      throw new CbbTrlScoreError('DELETE_UNAVAILABLE', 503, '数据表删除操作不可用');
    }
    const destroyRes = await col.model.destroy({
      where: { id, lock_version: mapped.lockVersion },
      ...buildTxOpts(tx),
    });
    if (extractAffectedRowCount(destroyRes) !== 1) {
      throw new CbbTrlScoreError(
        'LOCK_VERSION_CONFLICT',
        409,
        '核心技术 TRL 评估记录删除未生效（已被并发修改或已删除）',
        { id },
      );
    }
    return { deleted: true, id: mapped.id, techCode: mapped.techCode };
  });
}

async function resolveProjectMatchTokens(
  db: Database,
  projectRef: string | number,
  transaction?: unknown,
): Promise<{ displayCode: string; matchTokensLower: Set<string> }> {
  const rawStr = sanitizePlainText(String(projectRef ?? '')).slice(0, 128);
  if (!rawStr) {
    throw new CbbTrlScoreError(
      'INVALID_PROJECT_CODE',
      400,
      '请提供有效的项目编码、项目 ID 或整机料号以执行 TRL 短板反查',
    );
  }
  assertNoSensitivePii(rawStr, '项目/整机编码');

  const tokens = new Set<string>([rawStr.toLowerCase()]);
  let displayCode = rawStr;

  const projectsModel = getOptionalModel(db, 'rd_projects');
  if (projectsModel && typeof projectsModel.findOne === 'function') {
    const txOpts = buildTxOpts(transaction);
    const numId = parseNumericUserId(rawStr);
    let found: unknown = null;
    if (numId !== null) {
      found = await projectsModel.findOne({ where: { id: numId }, ...txOpts });
    }
    if (!found) {
      found = await projectsModel.findOne({ where: { work_item_id: rawStr }, ...txOpts });
    }
    if (found) {
      const p = toPlainRow(found);
      const idStr = p.id !== undefined && p.id !== null ? String(p.id).trim() : '';
      const wi = typeof p.work_item_id === 'string' ? p.work_item_id.trim() : '';
      const code = typeof p.project_code === 'string' ? p.project_code.trim() : '';
      if (idStr) tokens.add(idStr.toLowerCase());
      if (wi) {
        tokens.add(wi.toLowerCase());
        displayCode = wi;
      }
      if (code) {
        tokens.add(code.toLowerCase());
        displayCode = code;
      }
    }
  }

  return { displayCode, matchTokensLower: tokens };
}

/**
 * Reverse-lookup by project or product code to evaluate the lowest dependent TRL
 * (wooden-barrel check) against hard NPI baseline `>= Math.max(6, target_trl)`.
 */
export async function getProjectTrlBottleneck(
  db: Database,
  projectRef: string | number,
  options: { transaction?: unknown } = {},
): Promise<ProjectTrlBottleneckResult> {
  const { displayCode, matchTokensLower } = await resolveProjectMatchTokens(
    db,
    projectRef,
    options.transaction,
  );
  const col = requireCbbTrlCollection(db, 'rd_tech_trl_assessments');
  const rawRows = await col.model.findAll(buildTxOpts(options.transaction));

  const technologies = (Array.isArray(rawRows) ? rawRows : [])
    .map(mapTrlRow)
    .filter((item) =>
      item.linkedProjectCodes.some((code) => matchTokensLower.has(code.toLowerCase())),
    )
    .sort((a, b) => a.currentTrl - b.currentTrl || a.techCode.localeCompare(b.techCode));

  if (technologies.length === 0) {
    return {
      projectCode: displayCode,
      linkedCount: 0,
      minTrl: null,
      maxTargetTrl: null,
      effectiveNpiBaseline: CBB_TRL_HARD_NPI_BASELINE,
      npiBlocked: false,
      missingRequiredAssessment: true,
      overallStatus: 'no_linked_tech',
      recommendation: `项目/产品「${displayCode}」暂未关联核心技术 TRL 评估记录，请在 PDCP/CDCP 评审前补齐核心技术成熟度核验清单。`,
      bottleneckTechnologies: [],
      blockedTechnologies: [],
      preResearchTechnologies: [],
      technologies: [],
    };
  }

  const minTrl = Math.min(...technologies.map((t) => t.currentTrl));
  const maxTargetTrl = Math.max(...technologies.map((t) => t.targetTrlForNpi));
  const effectiveNpiBaseline = Math.max(CBB_TRL_HARD_NPI_BASELINE, maxTargetTrl);
  const bottleneckTechnologies = technologies.filter((t) => t.currentTrl === minTrl);
  // Hard NPI floor + sustained evidence: blocks when TRL < Math.max(6, target) OR evidence is missing!
  const blockedTechnologies = technologies.filter(
    (t) => isTrlBlockedForNpi(t.currentTrl, t.targetTrlForNpi) || !t.hasValidEvidence,
  );
  const preResearchTechnologies = technologies.filter((t) => t.riskFlag === 'needs_pre_research');
  const npiBlocked = blockedTechnologies.length > 0;

  let overallStatus: ProjectTrlBottleneckResult['overallStatus'];
  let recommendation: string;

  if (npiBlocked) {
    overallStatus = 'blocked_low_trl';
    const codes = blockedTechnologies
      .map(
        (t) =>
          `${t.techCode}(TRL ${t.currentTrl}/硬基线 ${t.effectiveNpiMinTrl}${t.hasValidEvidence ? '' : '·缺有效证据'})`,
      )
      .join('、');
    recommendation = `木桶短板核验触发立项阻断：最低成熟度 TRL ${minTrl}，存在 ${blockedTechnologies.length} 项未达量产准入条件（TRL ≥ 6 且具完整有效验证依据）的核心技术（${codes}），严禁带病导入量产 NPI 项目。`;
  } else {
    overallStatus = 'ready_for_npi';
    recommendation = `所依赖 ${technologies.length} 项核心技术全部达到量产准入硬基线且验证证据齐全（木桶短板 TRL ${minTrl} ≥ TRL ${effectiveNpiBaseline}），满足 PDCP 立项评审护栏要求。`;
  }

  return {
    projectCode: displayCode,
    linkedCount: technologies.length,
    minTrl,
    maxTargetTrl,
    effectiveNpiBaseline,
    npiBlocked,
    missingRequiredAssessment: false,
    overallStatus,
    recommendation,
    bottleneckTechnologies,
    blockedTechnologies,
    preResearchTechnologies,
    technologies,
  };
}

/**
 * Mandatory server-side PDCP/NPI admission assertion exported for host IPD gate transactions.
 */
export async function assertProjectTrlReadyForNpi(
  db: Database,
  projectId: string | number,
  options: AssertProjectTrlReadyOptions = {},
): Promise<ProjectTrlBottleneckResult> {
  const requireLinkedTech = options.requireLinkedTech ?? true;
  const result = await getProjectTrlBottleneck(db, projectId, {
    transaction: options.transaction,
  });

  if (result.linkedCount === 0 && requireLinkedTech) {
    throw new CbbTrlScoreError(
      'TRL_REQUIRED_LINK_MISSING',
      409,
      `项目「${result.projectCode}」尚未关联任何核心技术 TRL 评估记录，PDCP 量产立项准入被拒绝`,
      { projectCode: result.projectCode, linkedCount: 0 },
    );
  }

  if (result.npiBlocked) {
    throw new CbbTrlScoreError(
      'TRL_NPI_ADMISSION_BLOCKED',
      409,
      result.recommendation,
      {
        projectCode: result.projectCode,
        minTrl: result.minTrl,
        effectiveNpiBaseline: result.effectiveNpiBaseline,
        blockedTechCodes: result.blockedTechnologies.map((t) => t.techCode),
        missingEvidenceTechCodes: result.blockedTechnologies
          .filter((t) => !t.hasValidEvidence)
          .map((t) => t.techCode),
      },
    );
  }

  return result;
}

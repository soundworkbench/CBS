import type { Database } from '@nocobase/database';
import type {
  DrawingDiffKind,
  DrawingDiffSessionRecord,
  DrawingDiffSummaryPayload,
  DrawingFileSnapshotMeta,
  PdfMetaDiffSummary,
  VersionProgression,
} from '../../shared/drawing-diff/index';
import {
  type DrawingDiffActor,
  DrawingDiffError,
  isDocControlActor,
  requireCollection,
  toIsoString,
  toPlain,
} from './errors';

export interface VaultFileAccessDecision {
  allowed: boolean;
  signoffComplete: boolean;
  reason: string;
  packageCode: string | null;
}

export function inferDrawingKindFromFile(file: Record<string, any>): DrawingDiffKind {
  const name = String(file.file_name ?? '').toLowerCase();
  const fmt = String(file.cad_format ?? '').toLowerCase();
  const cat = String(file.file_category ?? '').toLowerCase();
  if (fmt === 'dxf' || name.endsWith('.dxf')) return 'dxf_2d';
  if (
    name.endsWith('.brd') ||
    name.endsWith('.pcbdoc') ||
    name.endsWith('.gbr') ||
    cat === 'gerber'
  ) {
    return 'ecad_pcb';
  }
  if (
    name.endsWith('.dsn') ||
    name.endsWith('.schdoc') ||
    name.endsWith('.net') ||
    name.endsWith('.bom')
  ) {
    return 'ecad_sch';
  }
  return 'pdf_2d';
}

export function buildControlledPreviewUrl(fileNumericId: number): string {
  return `/api/plmWorkbench:drawingDiffPreview?file_id=${fileNumericId}`;
}

function evaluateSignoffStateFromMaps(
  fileRow: Record<string, any>,
  pkgMap: Map<string, Record<string, any>> | null,
  signoffMap: Map<string, Array<Record<string, any>>> | null,
  actor: DrawingDiffActor,
  allowDocControlBypass: boolean,
): VaultFileAccessDecision {
  const pkgCode =
    typeof fileRow.drawing_package_id === 'string' && fileRow.drawing_package_id.trim()
      ? fileRow.drawing_package_id.trim()
      : null;
  const fileLocked = fileRow.signoff_locked === true;

  if (!pkgCode && !fileLocked) {
    return { allowed: true, signoffComplete: true, reason: 'unrestricted', packageCode: null };
  }

  let signoffComplete = false;
  let reason = 'signoff_locked_without_package';

  if (pkgCode) {
    if (!pkgMap) {
      reason = 'package_table_unavailable';
    } else {
      const pkg = pkgMap.get(pkgCode);
      if (!pkg) {
        reason = 'package_not_found_fail_closed';
      } else {
        const lockActive = pkg.sign_before_download !== false || fileLocked;
        if (!lockActive) {
          signoffComplete = true;
          reason = 'package_lock_disabled';
        } else {
          const status = String(pkg.status ?? 'draft');
          if (status !== 'approved' && status !== 'released') {
            reason = `package_status_${status}`;
          } else if (!signoffMap) {
            reason = 'signoff_table_unavailable';
          } else {
            const signoffs = signoffMap.get(pkgCode) ?? [];
            const pkgRound = Math.max(0, Number(pkg.signoff_round ?? 0));
            const currentRound =
              pkgRound > 0
                ? signoffs.filter((s) => Number(s.round ?? 1) === pkgRound)
                : signoffs.length > 0
                  ? signoffs.filter(
                      (s) =>
                        Number(s.round ?? 1) ===
                        Math.max(...signoffs.map((x) => Number(x.round ?? 1))),
                    )
                  : [];
            const allApproved =
              currentRound.length > 0 &&
              currentRound.every((s) => String(s.decision ?? '') === 'approved');
            if (allApproved) {
              signoffComplete = true;
              reason = 'fully_signed_unlocked';
            } else {
              reason = 'incomplete_signoff';
            }
          }
        }
      }
    }
  }

  if (signoffComplete) {
    return { allowed: true, signoffComplete: true, reason, packageCode: pkgCode };
  }
  if (allowDocControlBypass && isDocControlActor(actor)) {
    return {
      allowed: true,
      signoffComplete: false,
      reason: 'doc_control_privileged',
      packageCode: pkgCode,
    };
  }
  return { allowed: false, signoffComplete: false, reason, packageCode: pkgCode };
}

/**
 * Bulk-authorizes a batch of `rd_plm_files` rows in at most 2 DB queries (packages + signoffs),
 * eliminating N+1 serial queries (P2-3) while enforcing identical fail-closed lock semantics.
 */
export async function batchAuthorizeVaultFiles(
  db: Database,
  fileRows: readonly Record<string, any>[],
  actor: DrawingDiffActor,
): Promise<Map<number, VaultFileAccessDecision>> {
  const result = new Map<number, VaultFileAccessDecision>();
  const pkgCodes = new Set<string>();
  for (const row of fileRows) {
    const code =
      typeof row.drawing_package_id === 'string' && row.drawing_package_id.trim()
        ? row.drawing_package_id.trim()
        : null;
    if (code) pkgCodes.add(code);
  }

  let pkgMap: Map<string, Record<string, any>> | null = null;
  let signoffMap: Map<string, Array<Record<string, any>>> | null = null;

  if (pkgCodes.size > 0) {
    const codeList = Array.from(pkgCodes);
    const pkgCol = db.getCollection('rd_plm_drawing_packages');
    if (pkgCol?.model) {
      const pkgRows = await pkgCol.model.findAll({ where: { package_code: codeList } });
      pkgMap = new Map();
      for (const r of pkgRows) {
        const plain = toPlain(r);
        if (plain.package_code) pkgMap.set(String(plain.package_code), plain);
      }
    }
    const signoffCol = db.getCollection('rd_plm_package_signoffs');
    if (signoffCol?.model) {
      const signoffRows = await signoffCol.model.findAll({ where: { package_id: codeList } });
      signoffMap = new Map();
      for (const r of signoffRows) {
        const plain = toPlain(r);
        const pid = String(plain.package_id ?? '');
        if (!pid) continue;
        const arr = signoffMap.get(pid) ?? [];
        arr.push(plain);
        signoffMap.set(pid, arr);
      }
    }
  }

  for (const row of fileRows) {
    const id = Number(row.id);
    result.set(id, evaluateSignoffStateFromMaps(row, pkgMap, signoffMap, actor, true));
  }
  return result;
}

export async function isVaultFileSignoffUnlocked(
  db: Database,
  fileRow: Record<string, any>,
  actor: DrawingDiffActor,
): Promise<VaultFileAccessDecision> {
  const map = await batchAuthorizeVaultFiles(db, [fileRow], actor);
  return (
    map.get(Number(fileRow.id)) ?? {
      allowed: false,
      signoffComplete: false,
      reason: 'unknown',
      packageCode: null,
    }
  );
}

/**
 * Strict signoff-completion check WITHOUT doc-control bypass (P1-1):
 * Prevents copying controlled drawing filenames, coordinates, or markup comments into
 * public `rd_ipd_issues` / `rd_plm_quality_issues` / `rd_plm_ecrs` before full signoff.
 */
export async function assertDrawingSignoffCompleteForExternalShare(
  db: Database,
  fileRow: Record<string, any>,
  actor: DrawingDiffActor,
): Promise<void> {
  const decision = await isVaultFileSignoffUnlocked(db, fileRow, actor);
  if (!decision.signoffComplete) {
    throw new DrawingDiffError(
      'DRAWING_SIGNOFF_REQUIRED_FOR_CONVERSION',
      403,
      `受控图纸（id=${Number(fileRow.id)}）所属发布包尚未全员会签放行，禁止将审图批注外发转入公共缺陷或 ECR 台账，请待会签完成后再执行转单`,
      {
        file_id: Number(fileRow.id),
        reason: 'signoff_required',
      },
    );
  }
}

export async function loadAndAuthorizeVaultFile(
  db: Database,
  fileNumericId: number,
  actor: DrawingDiffActor,
): Promise<Record<string, any>> {
  const filesCol = requireCollection(db, 'rd_plm_files');
  const raw = await filesCol.model.findOne({ where: { id: fileNumericId } });
  if (!raw) {
    throw new DrawingDiffError(
      'FILE_NOT_FOUND',
      404,
      `未在受控电子仓中找到图档记录（id=${fileNumericId}）`,
      { file_id: fileNumericId },
    );
  }
  const file = toPlain(raw);
  const access = await isVaultFileSignoffUnlocked(db, file, actor);
  if (!access.allowed) {
    throw new DrawingDiffError(
      'DRAWING_SIGNOFF_LOCKED',
      403,
      `受控图纸（id=${fileNumericId}）所属发布包尚未全员会签通过，遵循先签后下核验规则，禁止非文控成员通过比对接口访问源文件`,
      { file_id: fileNumericId, reason: 'signoff_locked' },
    );
  }
  return file;
}

export function toFileSnapshotMeta(raw: Record<string, any>): DrawingFileSnapshotMeta {
  const sha = String(raw.sha256 ?? '');
  return {
    id: Number(raw.id),
    file_id: String(raw.file_id ?? ''),
    file_name: String(raw.file_name ?? ''),
    sap_code: String(raw.sap_code ?? ''),
    doc_master_id: raw.doc_master_id != null ? String(raw.doc_master_id) : null,
    drawing_no: raw.drawing_no != null ? String(raw.drawing_no) : null,
    version: String(raw.version ?? 'A.1'),
    major_rev: String(raw.major_rev ?? 'A'),
    minor_iter: Number(raw.minor_iter ?? 1),
    lifecycle: String(raw.lifecycle ?? 'WIP'),
    size_bytes: Number(raw.size_bytes ?? 0),
    sha256_short: sha.length > 16 ? `${sha.slice(0, 12)}…` : sha,
    drawing_package_id: raw.drawing_package_id != null ? String(raw.drawing_package_id) : null,
    signoff_locked: raw.signoff_locked === true,
  };
}

function compareMajorRev(a: string, b: string): number {
  const ca = a.trim().toUpperCase();
  const cb = b.trim().toUpperCase();
  if (ca.length !== cb.length) return ca.length - cb.length;
  return ca.localeCompare(cb);
}

export function evaluateVersionChain(
  baseFile: DrawingFileSnapshotMeta,
  compFile: DrawingFileSnapshotMeta,
  baseSha: string,
  compSha: string,
  basePageCount: number | null = null,
  comparePageCount: number | null = null,
): { chain: PdfMetaDiffSummary; warnings: string[] } {
  const warnings: string[] = [];
  const sameDocMaster = Boolean(
    (baseFile.doc_master_id && baseFile.doc_master_id === compFile.doc_master_id) ||
      (baseFile.drawing_no && baseFile.drawing_no === compFile.drawing_no),
  );
  const sameSapCode = Boolean(baseFile.sap_code && baseFile.sap_code === compFile.sap_code);

  let progression: VersionProgression = 'cross_document';
  if (baseFile.id === compFile.id) {
    progression = 'same';
    warnings.push('基准版与新版指向同一图档记录，差异结果为空');
  } else if (sameDocMaster || sameSapCode) {
    const maj = compareMajorRev(baseFile.major_rev, compFile.major_rev);
    if (maj < 0 || (maj === 0 && baseFile.minor_iter < compFile.minor_iter)) {
      progression = 'upgrade';
    } else if (maj > 0 || (maj === 0 && baseFile.minor_iter > compFile.minor_iter)) {
      progression = 'downgrade';
      warnings.push(`对比版（${compFile.version}）低于基准版（${baseFile.version}），请确认版本方向`);
    } else {
      progression = 'same';
    }
  } else {
    warnings.push('两份图档分属不同文档主对象与料号，当前为跨图档工程比对');
  }

  if (basePageCount !== null && comparePageCount !== null && basePageCount !== comparePageCount) {
    warnings.push(`两版 PDF 页数发生变化（基准 ${basePageCount} 页 → 新版 ${comparePageCount} 页）`);
  }

  const pageHint = Math.max(1, basePageCount ?? 1, comparePageCount ?? 1);

  return {
    chain: {
      same_doc_master: sameDocMaster,
      same_sap_code: sameSapCode,
      version_progression: progression,
      size_delta_bytes: compFile.size_bytes - baseFile.size_bytes,
      sha256_changed: Boolean(baseSha && compSha) ? baseSha !== compSha : baseFile.id !== compFile.id,
      page_count_hint: pageHint,
      base_page_count: basePageCount,
      compare_page_count: comparePageCount,
    },
    warnings,
  };
}

export function mapDiffSessionRow(raw: Record<string, any>): DrawingDiffSessionRecord {
  let summary = raw.diff_summary_json;
  if (typeof summary === 'string') {
    try {
      summary = JSON.parse(summary);
    } catch {
      summary = {};
    }
  }
  return {
    id: Number(raw.id),
    base_file_id: Number(raw.base_file_id),
    compare_file_id: Number(raw.compare_file_id),
    drawing_kind: String(raw.drawing_kind ?? 'pdf_2d') as DrawingDiffKind,
    diff_summary_json: (summary ?? {}) as DrawingDiffSummaryPayload,
    created_by_user_id: Number(raw.created_by_user_id ?? 0),
    created_by_name: String(raw.created_by_name ?? '研发工程师'),
    created_at: toIsoString(raw.created_at ?? raw.createdAt),
  };
}

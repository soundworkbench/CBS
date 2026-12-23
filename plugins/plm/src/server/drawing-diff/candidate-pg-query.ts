import type { Database } from '@nocobase/database';
import type {
  DrawingCandidateFile,
  DrawingCompareCandidatesResponse,
  DrawingDiffKind,
} from '../../shared/drawing-diff/index';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import { type DrawingDiffActor, isDocControlActor } from './errors';
import { batchAuthorizeVaultFiles } from './vault-access-guard';

function escapeSqlLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Production PostgreSQL SQL pushdown for candidate search & kind filtering (P2-3 + P1-1):
 * Pushes `drawing_kind`, `sap_code`, `q` (ILIKE), and non-doc-control signoff lock guard
 * directly into parameterized SQL so searching row #2,001+ returns on Page 1 with zero oracle.
 */
export async function tryListCandidatesPostgresPushdown(
  db: Database,
  filter: {
    q: string;
    sapFilter: string;
    kindFilter: DrawingDiffKind | null;
    page: number;
    pageSize: number;
    cursor?: number;
  },
  actor: DrawingDiffActor,
  candidateAttributes: readonly string[],
  buildRedactedCandidate: (file: Record<string, any>, allowed: boolean) => DrawingCandidateFile,
): Promise<DrawingCompareCandidatesResponse | null> {
  const filesCol = db.getCollection('rd_plm_files');
  if (!isPostgresDb(db) || typeof (filesCol?.model as any)?.getTableName !== 'function') {
    return null;
  }

  const clauses: string[] = [];
  const params: unknown[] = [];
  const addParam = (val: unknown) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (filter.kindFilter === 'dxf_2d') {
    clauses.push(`(LOWER(COALESCE(f.cad_format, '')) = 'dxf' OR LOWER(f.file_name) LIKE '%.dxf')`);
  } else if (filter.kindFilter === 'ecad_pcb') {
    clauses.push(
      `(LOWER(f.file_name) LIKE '%.brd' OR LOWER(f.file_name) LIKE '%.pcbdoc' OR LOWER(f.file_name) LIKE '%.gbr' OR LOWER(COALESCE(f.file_category, '')) = 'gerber')`,
    );
  } else if (filter.kindFilter === 'ecad_sch') {
    clauses.push(
      `(LOWER(f.file_name) LIKE '%.dsn' OR LOWER(f.file_name) LIKE '%.schdoc' OR LOWER(f.file_name) LIKE '%.net' OR LOWER(f.file_name) LIKE '%.bom')`,
    );
  } else if (filter.kindFilter === 'pdf_2d') {
    clauses.push(
      `(LOWER(COALESCE(f.cad_format, '')) <> 'dxf' AND LOWER(f.file_name) NOT LIKE '%.dxf' AND LOWER(f.file_name) NOT LIKE '%.brd' AND LOWER(f.file_name) NOT LIKE '%.pcbdoc' AND LOWER(f.file_name) NOT LIKE '%.gbr' AND LOWER(COALESCE(f.file_category, '')) <> 'gerber' AND LOWER(f.file_name) NOT LIKE '%.dsn' AND LOWER(f.file_name) NOT LIKE '%.schdoc' AND LOWER(f.file_name) NOT LIKE '%.net' AND LOWER(f.file_name) NOT LIKE '%.bom')`,
    );
  }

  const effectiveRoundSql = `(CASE
    WHEN COALESCE(p.signoff_round, 0) > 0 THEN p.signoff_round
    ELSE (
      SELECT MAX(COALESCE(s_max.round, 1))
      FROM rd_plm_package_signoffs s_max
      WHERE s_max.package_id = p.package_code
    )
  END)`;

  const hasTextSearch = Boolean(filter.q || filter.sapFilter);
  if (hasTextSearch && !isDocControlActor(actor)) {
    clauses.push(`(
      (COALESCE(f.drawing_package_id, '') = '' AND COALESCE(f.signoff_locked, FALSE) = FALSE)
      OR (
        COALESCE(f.drawing_package_id, '') <> ''
        AND EXISTS (
          SELECT 1 FROM rd_plm_drawing_packages p
          WHERE p.package_code = f.drawing_package_id
            AND (
              (p.sign_before_download = FALSE AND COALESCE(f.signoff_locked, FALSE) = FALSE)
              OR (
                p.status IN ('approved', 'released')
                AND EXISTS (
                  SELECT 1 FROM rd_plm_package_signoffs s
                  WHERE s.package_id = p.package_code
                    AND COALESCE(s.round, 1) = ${effectiveRoundSql}
                    AND s.decision = 'approved'
                )
                AND NOT EXISTS (
                  SELECT 1 FROM rd_plm_package_signoffs s
                  WHERE s.package_id = p.package_code
                    AND COALESCE(s.round, 1) = ${effectiveRoundSql}
                    AND COALESCE(s.decision, '') <> 'approved'
                )
              )
            )
        )
      )
    )`);
  }

  if (filter.sapFilter) {
    const p = addParam(`%${escapeSqlLike(filter.sapFilter)}%`);
    clauses.push(`LOWER(COALESCE(f.sap_code, '')) LIKE ${p} ESCAPE '\\'`);
  }
  if (filter.q) {
    const p = addParam(`%${escapeSqlLike(filter.q)}%`);
    clauses.push(
      `(LOWER(COALESCE(f.file_name, '')) LIKE ${p} ESCAPE '\\' OR LOWER(COALESCE(f.sap_code, '')) LIKE ${p} ESCAPE '\\' OR LOWER(COALESCE(f.file_id, '')) LIKE ${p} ESCAPE '\\' OR LOWER(COALESCE(f.drawing_no, '')) LIKE ${p} ESCAPE '\\')`,
    );
  }

  const sqlOffset = filter.cursor !== undefined ? filter.cursor : (filter.page - 1) * filter.pageSize;
  const limitParam = addParam(filter.pageSize + 1);
  const offsetParam = addParam(sqlOffset);
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const cols = candidateAttributes.map((c) => `f."${c}"`).join(', ');

  const rawRows = await runPgSelect<Record<string, any>>(
    db,
    `SELECT ${cols} FROM "rd_plm_files" f ${whereSql} ORDER BY f."id" DESC LIMIT ${limitParam} OFFSET ${offsetParam}`,
    params,
  );
  const hasMore = rawRows.length > filter.pageSize;
  const pageFiles = rawRows.slice(0, filter.pageSize);
  const authDecisions = await batchAuthorizeVaultFiles(db, pageFiles, actor);
  const rows = pageFiles.map((file) =>
    buildRedactedCandidate(file, authDecisions.get(Number(file.id))?.allowed === true),
  );
  const nextCursor = hasMore ? sqlOffset + rows.length : null;
  const total = hasMore ? sqlOffset + rows.length + 1 : sqlOffset + rows.length;
  return { rows, total, page: filter.page, pageSize: filter.pageSize, hasMore, nextCursor };
}

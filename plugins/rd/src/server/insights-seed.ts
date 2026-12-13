import type { Database } from '@nocobase/database';
import type {
  InsightCategory,
  InsightSeverity,
  InsightSourceSystem,
  InsightStatus,
} from '../shared/types';
import { isPostgresDb } from './sap-plm-service';

export interface SeedInsightRow {
  issue_code: string;
  title: string;
  category: InsightCategory;
  severity: InsightSeverity;
  source_system: InsightSourceSystem;
  product_line: string;
  model_code: string;
  sap_code: string;
  description: string;
  suggested_action: string;
  assignee_name: string;
  status: InsightStatus;
  resolution_note: string;
  due_date: string;
  updated_by: string;
}

// Generated categorical fixtures. No imported finding, real product or customer data.
export function buildVerifiedInsightsSeedRows(): SeedInsightRow[] {
  const groups: Array<[string, number, InsightCategory, InsightSeverity]> = [
    ['TREE', 23, 'product_tree_gap', 'P0'], ['BOM', 17, 'sap_bom_gap', 'P1'],
    ['MAP', 2, 'marketing_sap_code', 'P1'], ['LINE', 7, 'cross_line_mismatch', 'P1'],
    ['REUSE', 5, 'cbb_opportunity', 'P2'],
  ];
  return groups.flatMap(([prefix, count, category, severity]) =>
    Array.from({ length: count }, (_, i): SeedInsightRow => {
      const id = String(i + 1).padStart(3, '0');
      const review = prefix === 'TREE';
      return {
        issue_code: 'INS-' + prefix + '-' + id,
        title: '示例问题 ' + prefix + ' ' + id, category, severity: prefix === 'MAP' && !i ? 'P0' : prefix === 'MAP' ? 'P1' : prefix === 'LINE' ? 'P2' : severity,
        source_system: 'SAP×营销×规划', product_line: '示例' + (i % 3),
        model_code: prefix === 'TREE' && !i ? 'NODE-001' : prefix === 'MAP' && !i ? 'NODE-002' : 'ITEM-' + prefix + '-' + id,
        sap_code: prefix === 'MAP' && !i ? '5011000064' : '5010000' + id,
        description: '示例材料 ' + id, suggested_action: '核对来源', assignee_name: '',
        status: review ? 'verifying' : 'open', resolution_note: review ? '示例数据已更新，等待复核' : '',
        due_date: '2031-12-31', updated_by: 'system',
      };
    }));
}

const CREATE_INSIGHTS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS rd_insights_issues (
  id BIGSERIAL PRIMARY KEY,
  issue_code VARCHAR(255) NOT NULL UNIQUE,
  title VARCHAR(500) NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'product_tree_gap',
  severity VARCHAR(32) NOT NULL DEFAULT 'P1',
  source_system VARCHAR(64) NOT NULL DEFAULT 'SAP×营销×规划',
  product_line VARCHAR(128),
  model_code VARCHAR(128),
  sap_code VARCHAR(128),
  description TEXT,
  suggested_action TEXT,
  assignee_name VARCHAR(128),
  status VARCHAR(32) NOT NULL DEFAULT 'open',
  resolution_note TEXT,
  due_date VARCHAR(32),
  updated_by VARCHAR(128),
  updated_by_user_id VARCHAR(255),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  "updatedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW()
)`;

function isUniqueConstraintError(err: unknown): boolean {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return false;
  const name = String(e.name ?? '');
  const code = String(e.code ?? e.original?.code ?? e.parent?.code ?? '');
  const msg = String(e.message ?? '');
  return (
    name === 'SequelizeUniqueConstraintError' ||
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    /unique constraint|duplicate key/i.test(msg)
  );
}

/**
 * Idempotently seeds verified 2031-12-10 three-way audit findings into rd_insights_issues.
 * Uses ON CONFLICT (issue_code) DO NOTHING on Postgres (and code-set existence check on mock DB)
 * so user edits, assignee updates, and status transitions are NEVER overwritten on restart!
 */
export async function seedInsightsIssues(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ inserted: number; totalSeedSpec: number }> {
  const col = db.getCollection('rd_insights_issues');
  if (!col) {
    return { inserted: 0, totalSeedSpec: 0 };
  }

  const seedRows = buildVerifiedInsightsSeedRows();
  const now = new Date();

  if (isPostgresDb(db)) {
    try {
      await db.sequelize.query(CREATE_INSIGHTS_TABLE_SQL);
      await db.sequelize.query(
        'ALTER TABLE rd_insights_issues ADD COLUMN IF NOT EXISTS updated_by_user_id VARCHAR(255)',
      );
    } catch (err) {
      logger?.warn?.(
        `[@soundworkbench/plugin-rd] Ensure rd_insights_issues table warning: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    let inserted = 0;
    for (const row of seedRows) {
      try {
        const res = await db.sequelize.query(
          `INSERT INTO rd_insights_issues (
            issue_code, title, category, severity, source_system,
            product_line, model_code, sap_code, description, suggested_action,
            assignee_name, status, resolution_note, due_date, updated_by,
            created_at, updated_at, "createdAt", "updatedAt"
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10,
            $11, $12, $13, $14, $15,
            $16, $16, $16, $16
          )
          ON CONFLICT (issue_code) DO NOTHING
          RETURNING issue_code`,
          {
            bind: [
              row.issue_code,
              row.title,
              row.category,
              row.severity,
              row.source_system,
              row.product_line,
              row.model_code,
              row.sap_code,
              row.description,
              row.suggested_action,
              row.assignee_name,
              row.status,
              row.resolution_note,
              row.due_date,
              row.updated_by,
              now,
            ],
          },
        );
        const returned = Array.isArray(res) && Array.isArray(res[0]) ? res[0] : [];
        if (returned.length > 0) inserted++;
      } catch (err) {
        if (!isUniqueConstraintError(err)) {
          logger?.warn?.(
            `[@soundworkbench/plugin-rd] Seed insight ${row.issue_code} skipped: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
    if (inserted > 0) {
      logger?.info?.(
        `[@soundworkbench/plugin-rd] Seeded ${inserted}/${seedRows.length} rd_insights_issues rows (ON CONFLICT DO NOTHING).`,
      );
    }
    return { inserted, totalSeedSpec: seedRows.length };
  }

  // Non-Postgres / in-memory test DB path: check existing issue_code set, never overwrite user changes
  const existingRows = await col.model.findAll();
  const existingCodes = new Set<string>(
    existingRows.map((r: any) => {
      const plain = typeof r.toJSON === 'function' ? r.toJSON() : r;
      return String(plain.issue_code ?? '');
    }),
  );

  let inserted = 0;
  for (const row of seedRows) {
    if (existingCodes.has(row.issue_code)) continue;
    try {
      await col.model.create({
        ...row,
        created_at: now,
        updated_at: now,
      });
      existingCodes.add(row.issue_code);
      inserted++;
    } catch (err) {
      if (!isUniqueConstraintError(err)) throw err;
    }
  }
  if (inserted > 0) {
    logger?.info?.(
      `[@soundworkbench/plugin-rd] Seeded ${inserted}/${seedRows.length} rd_insights_issues rows.`,
    );
  }
  return { inserted, totalSeedSpec: seedRows.length };
}

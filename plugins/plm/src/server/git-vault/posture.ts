import type { Database } from '@nocobase/database';
import { runPgSelect } from '../sap-plm-service';
import { appendGitVaultAudit, GitVaultError, type GitVaultActor } from './errors';
import { checkGitVaultEngine, normalizeSpaceKey } from './git-plumbing';
import type { GitVaultServiceOptions } from './service';

const POSTURE_ROLES = new Set(['rd_builder', 'doc_control', 'plm_admin']);

interface ProductInventory {
  productKey: string;
  productName: string;
  totalCount: number;
  plaintextCount: number;
  pendingEncryptedCount: number;
}

// The same content can have several index entries. Classify each file once,
// using the most restrictive flag. An absent index is not proof of plaintext.
const INVENTORY_SQL = `
  WITH content AS (
    SELECT oid_sha256, bool_or(is_encrypted_legacy) AS encrypted
    FROM rd_plm_vault_oid_index
    WHERE $1::text IS NULL OR space_key = $1
    GROUP BY oid_sha256
  )
  SELECT COALESCE(NULLIF(trim(p.product_code), ''), '') AS "productKey",
         COALESCE(MAX(NULLIF(trim(p.product_name), '')), NULLIF(trim(p.product_code), ''), '未归属产品') AS "productName",
         count(*)::int AS "totalCount",
         count(*) FILTER (WHERE c.encrypted IS FALSE)::int AS "plaintextCount",
         count(*) FILTER (WHERE c.encrypted IS TRUE)::int AS "pendingEncryptedCount"
  FROM rd_plm_files f
  LEFT JOIN rd_plm_drawing_packages p ON p.package_code = f.drawing_package_id
  LEFT JOIN content c ON c.oid_sha256 = lower(f.sha256)
  WHERE $1::text IS NULL OR p.product_code = $1
  GROUP BY NULLIF(trim(p.product_code), '')
  ORDER BY "pendingEncryptedCount" DESC, "productKey"`;

interface SecurityEvent {
  id: string;
  createdAt: string;
  actorRoleLabel: string;
  action: string;
  reason: string;
}

interface PostureCounts {
  totalIndexedOids: number;
  legacyEncryptedOids: number;
  activeExclusiveLocks: number;
  publishedBaselines: number;
  blockedEncryptedUploads: number;
  blockedCrossPackageOids: number;
  blockedUploads7d: number;
  recentSecurityEvents: SecurityEvent[];
}

// Only project the fields used by the ledger. Audit snapshots can contain
// storage paths, object identifiers or lock tokens.
const SECURITY_SQL = `
  WITH denials AS (
    SELECT id, created_at, actor_role_label, after_json->>'action' AS action,
           after_json->>'reason' AS reason
    FROM rd_access_audit_logs
    WHERE event_type = 'sensitive_action'
      AND after_json->>'action' LIKE 'plmVault%'
      AND after_json->>'allowed' = 'false'
      AND created_at <= now()
      AND ($1::text IS NULL OR COALESCE(after_json->>'spaceKey', split_part(target_identifier, ':', 1)) = $1)
  ), recent AS (
    SELECT id::text AS id, created_at AS "createdAt", actor_role_label AS "actorRoleLabel", action, reason
    FROM denials ORDER BY created_at DESC, denials.id DESC LIMIT 20
  ), uploads AS (
    SELECT created_at FROM denials WHERE action = 'plmVaultCommitFile' AND reason = 'encrypted_header_blocked'
  )
  SELECT count(*)::int AS "totalIndexedOids",
         count(*) FILTER (WHERE is_encrypted_legacy)::int AS "legacyEncryptedOids",
         (SELECT count(*)::int FROM rd_plm_vault_locks
          WHERE status = 'active' AND ($1::text IS NULL OR space_key = $1)) AS "activeExclusiveLocks",
         (SELECT count(*)::int FROM rd_plm_vault_merge_requests
          WHERE status = 'published' AND ($1::text IS NULL OR space_key = $1)) AS "publishedBaselines",
         (SELECT count(*)::int FROM denials
          WHERE action = 'plmVaultOidAccess' AND reason = 'cross_package_oid_denied') AS "blockedCrossPackageOids",
         (SELECT count(*)::int FROM uploads) AS "blockedEncryptedUploads",
         (SELECT count(*)::int FROM uploads WHERE created_at >= now() - interval '168 hours') AS "blockedUploads7d",
         COALESCE((SELECT jsonb_agg(recent ORDER BY "createdAt" DESC, id::bigint DESC) FROM recent), '[]') AS "recentSecurityEvents"
  FROM rd_plm_vault_oid_index
  WHERE $1::text IS NULL OR space_key = $1`;

function summarizeInventory(rows: ProductInventory[], blockedUploads7d: number) {
  let totalFiles = 0;
  let plaintextReadyCount = 0;
  let encryptedPendingCount = 0;
  const byProduct = rows.map(row => {
    totalFiles += row.totalCount;
    plaintextReadyCount += row.plaintextCount;
    encryptedPendingCount += row.pendingEncryptedCount;
    return {
      ...row,
      unverifiedCount: row.totalCount - row.plaintextCount - row.pendingEncryptedCount,
      readyRate: row.totalCount ? row.plaintextCount / row.totalCount : null,
    };
  });
  return {
    totalFiles, plaintextReadyCount, encryptedPendingCount, blockedUploads7d, byProduct,
    unverifiedCount: totalFiles - plaintextReadyCount - encryptedPendingCount,
    readyRate: totalFiles ? plaintextReadyCount / totalFiles : null,
  };
}

export async function getVaultPosture(
  db: Database,
  query: { spaceKey?: string },
  actor: GitVaultActor,
  opts: GitVaultServiceOptions = {},
) {
  if (!actor.rolesVerifiedFromDb || !actor.effectiveRoles.some(role => POSTURE_ROLES.has(role.trim().toLowerCase()))) {
    await appendGitVaultAudit(db, actor, 'plmVaultPosture', 'global',
      { allowed: false, reason: 'admin_required' }, '无权查看受控仓安全台账');
    throw new GitVaultError('ADMIN_REQUIRED', 403, '当前角色无权查看受控仓安全台账');
  }
  const spaceKey = query.spaceKey?.trim() ? normalizeSpaceKey(query.spaceKey) : null;
  const [rows, [counts], engine] = await Promise.all([
    runPgSelect<ProductInventory>(db, INVENTORY_SQL, [spaceKey]),
    runPgSelect<PostureCounts>(db, SECURITY_SQL, [spaceKey]),
    checkGitVaultEngine(opts.env, opts.gitBin),
  ]);
  if (!counts) throw new GitVaultError('POSTURE_UNAVAILABLE', 503, '安全统计暂不可用');
  const { blockedUploads7d, recentSecurityEvents, ...metrics } = counts;
  await appendGitVaultAudit(db, actor, 'plmVaultPosture', spaceKey ?? 'global',
    { allowed: true, spaceKey }, '查看受控仓安全台账');
  return {
    engine: {
      available: engine.available, configured: engine.configured, gitAvailable: engine.gitAvailable,
      gitVersion: engine.gitVersion, reason: engine.reason,
    },
    spaceKey,
    metrics: { ...metrics, controlledPlainOids: metrics.totalIndexedOids - metrics.legacyEncryptedOids },
    inventorySummary: summarizeInventory(rows, blockedUploads7d),
    recentSecurityEvents,
  };
}

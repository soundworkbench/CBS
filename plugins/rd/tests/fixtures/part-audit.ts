// NocoBase creates these columns before the additive migration runs.
export const strictPartAudit = `ALTER TABLE rd_plm_part_audit_logs
  ALTER COLUMN "createdAt" DROP DEFAULT, ALTER COLUMN "createdAt" SET NOT NULL,
  ALTER COLUMN "updatedAt" DROP DEFAULT, ALTER COLUMN "updatedAt" SET NOT NULL,
  ALTER COLUMN changed_at DROP DEFAULT, ALTER COLUMN changed_at SET NOT NULL`;

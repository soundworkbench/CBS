import type { Database } from '@nocobase/database';
import { computeWorkbenchCapabilities } from '../../shared/access-control';
import { parseVaultFileNote } from '../../shared/plm/vault';

export function vaultVisibility(roles: readonly string[]) {
  const { canViewConfidentialVault, canViewBom } = computeWorkbenchCapabilities(roles).capabilities;
  const accepts = (row: Record<string, unknown>) => {
    if (canViewConfidentialVault) return true;
    const { confidentiality } = parseVaultFileNote(row.note, String(row.file_name ?? ''));
    return confidentiality !== 'secret' && (canViewBom || confidentiality !== 'pending_review');
  };
  // Apply the same exclusions before PostgreSQL counts and paginates the visible set.
  const excluded = '秘密|绝密|机密|secret|confidential(?!ity)' + (canViewBom ? '' : '|待核|pending[ _-]?review');
  const predicate = canViewConfidentialVault ? ''
    : `concat_ws(' ', note, file_name) !~* '${excluded}'`;
  return { accepts, predicate };
}

type Operation = 'plmVaultDownload' | 'plmVaultPreview' | 'plmVaultRelease' | 'plmReleasePkgCreate'
  | 'plmReleasePkgDownload' | 'plmReleasePkgFileDownload' | 'plmReleasePkgRevoke';

export async function auditVault(db: Database, action: Operation, allowed: boolean, transaction?: any) {
  const model = db.getCollection('rd_access_audit_logs')?.model;
  if (!model?.create) return;
  await model.create({
    event_type: 'sensitive_action',
    actor_role_label: 'PLM',
    target_identifier: action,
    after_json: { action, allowed },
    reason: allowed ? 'allowed' : 'denied',
    created_at: new Date(),
  }, { transaction });
}

import type { Database } from '@nocobase/database';
import { authorizePackageFileDownload } from '../drawing-pkg/drawing-package-workflow';
import { downloadVaultFile } from '../plm/vault-version-service';
import { runPgSelect } from '../sap-plm-service';
import { fail, type Actor } from './common';

export type VaultRenderer = {
  version: string;
  render: (data: Buffer, kind: 'step_3d' | 'pdf_2d') => Promise<{ bytes: Buffer; mime: string }>;
};

export async function releasedSource(db: Database, actor: Actor, sap: string, fileId: string, tx?: unknown) {
  const [file] = await runPgSelect(db, `SELECT file_id,file_category,version,sha256,drawing_package_id,stamped_storage_path
    FROM rd_plm_files WHERE file_id=$1 AND sap_code=$2 AND lifecycle='已发布' AND is_latest
    AND NOT signoff_locked AND file_category IN ('pdf_2d','step_3d')
    AND storage_key <> '' AND storage_key NOT LIKE 'seed/%' ${tx ? 'FOR SHARE' : ''}`, [fileId, sap], tx);
  if (!file) fail(403, 'SOURCE_RESTRICTED', '图档未发布或已失效');
  let digest = file.sha256;
  if (file.drawing_package_id) {
    const grant = await authorizePackageFileDownload(db, file.drawing_package_id, fileId, actor);
    if (grant.package.status !== 'released') fail(403, 'SIGNOFF_REQUIRED', '图纸包尚未签发');
    if (file.stamped_storage_path) digest = grant.file.stamped_sha256;
  }
  if (!digest || !/^[a-f0-9]{64}$/.test(digest)) fail(403, 'INVALID_DIGEST', '图档摘要无效');
  return { source_file_id: fileId, source_version: file.version, source_sha256: digest, kind: file.file_category };
}

export async function eligible(db: Database, actor: Actor, image: Record<string, any>, tx?: unknown) {
  if (image.source !== 'vault_drawing') return true;
  try {
    const source = await releasedSource(db, actor, image.sap_code, image.source_file_id, tx);
    return source.source_version === image.source_version && source.source_sha256 === image.source_sha256;
  } catch {
    return false;
  }
}

export async function derive(db: Database, actor: Actor, sap: string, fileId: string, renderer?: VaultRenderer) {
  const source = await releasedSource(db, actor, sap, fileId);
  if (!renderer) return null;
  const verified = await downloadVaultFile(db, fileId, true, process.env, actor);
  if (verified.file.sha256 !== source.source_sha256) fail(409, 'STALE_SOURCE', '图档版本已变更');
  return { ...source, renderer_version: renderer.version, ...await renderer.render(verified.buffer, source.kind) };
}

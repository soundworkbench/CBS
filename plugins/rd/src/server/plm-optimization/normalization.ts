import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { audit, code, fail, type Actor } from '../plm-media/common';
import { runPgSelect } from '../sap-plm-service';
import { runInTransaction } from '../bom-substitute/errors';

// Keep SI prefixes case-sensitive. Only current, independently approved specifications
// participate. A raw description or a draft is not evidence of interchangeability.
export const approvedParts = `SELECT p.sap_code,p.name,p.eng_lock_version,p.preferred_grade,
  s.spec_normalized,s.revision,s.lifecycle_status,s.category_path,
  md5(jsonb_build_array(s.taxonomy_standard,s.category_path,trim(s.spec_normalized),
    s.package_case,s.mounting_type,COALESCE(NULLIF(p.base_unit,''),p.unit))::text) AS cluster_key
  FROM rd_plm_parts p JOIN rd_plm_part_specs s ON s.sap_code=p.sap_code
  WHERE s.superseded_at IS NULL AND s.cleansing_status='approved' AND trim(s.spec_normalized)<>''
    AND NOT p.sap_deletion_flag AND COALESCE(p.lifecycle,'') NOT LIKE '已停用%'
    AND p.preferred_grade IS DISTINCT FROM '停产禁选'`;

const grouped = `SELECT cluster_key,min(spec_normalized) AS spec,min(category_path) AS category,
  md5(jsonb_agg(jsonb_build_array(sap_code,revision,eng_lock_version) ORDER BY sap_code)::text) AS version,
  jsonb_agg(jsonb_build_object('sap_code',sap_code,'name',name,'lifecycle',lifecycle_status,
    'decision',CASE preferred_grade WHEN '优选' THEN 'Preferred' WHEN '慎用' THEN 'NRND' END)
    ORDER BY sap_code) AS members
  FROM parts GROUP BY cluster_key HAVING count(*)>1`;

export type Page = { q: string; page: number; pageSize: number; filter: string };
export async function clusters(db: Database, { q, page, pageSize, filter }: Page) {
  const rows = await runPgSelect(db, `
    WITH parts AS (${approvedParts}), groups AS (${grouped})
    SELECT g.*,count(*) OVER()::int AS total FROM groups g
    WHERE EXISTS (SELECT 1 FROM parts p WHERE p.cluster_key=g.cluster_key AND
      concat_ws(' ',p.sap_code,p.name,p.spec_normalized,p.category_path) ILIKE '%' || $1 || '%')
    AND ($2='' OR ($2='pending' AND NOT members @> '[{"decision":"Preferred"}]')
      OR ($2='preferred' AND members @> '[{"decision":"Preferred"}]'))
    ORDER BY spec,cluster_key LIMIT $3 OFFSET $4`, [q,filter,pageSize,(page-1)*pageSize]);
  return { items: rows, total: rows[0]?.total ?? 0 };
}

const hash = z.string().regex(/^[a-f0-9]{32}$/);
const decision = z.object({ cluster_key: hash, version: hash, preferred_sap_code: code }).strict();

export async function applyDecision(db: Database, actor: Actor, body: unknown) {
  const input = decision.parse(body);
  return runInTransaction(db, async tx => {
    const parts = await runPgSelect(db, `${approvedParts} AND
      p.sap_code IN (SELECT sap_code FROM (${approvedParts}) a WHERE cluster_key=$1)
      ORDER BY p.sap_code FOR UPDATE OF p,s`, [input.cluster_key],tx);
    const [current] = await runPgSelect(db,
      `WITH parts AS (SELECT * FROM (${approvedParts}) a WHERE cluster_key=$1) ${grouped}`,
      [input.cluster_key],tx);
    const selected = parts.find(p => p.sap_code === input.preferred_sap_code);
    if (!selected || current?.version !== input.version || parts.length !== current.members.length ||
        parts.some(p => p.cluster_key !== input.cluster_key)) {
      fail(409,'STALE_CLUSTER','规格组已变化，请刷新后重试');
    }
    if (['NRND','Obsolete','LastTimeBuy'].includes(selected.lifecycle_status)) {
      fail(409,'INACTIVE_PART','该器件的生命周期不允许优选');
    }
    for (const p of parts) {
      const preferred = p === selected;
      const grade = preferred ? '优选' : '慎用';
      const [saved] = await runPgSelect(db, `UPDATE rd_plm_parts SET preferred_grade=$2,
        eng_lock_version=eng_lock_version+1 WHERE sap_code=$1 AND eng_lock_version=$3 RETURNING eng_lock_version`,
      [p.sap_code,grade,p.eng_lock_version],tx);
      if (!saved) fail(409,'STALE_PART','物料已变化，请刷新后重试');
      await runPgSelect(db, `INSERT INTO rd_plm_part_normalization_decisions
        (cluster_key,sap_code,preferred_sap_code,decision,spec_revision,lock_version,actor_user_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [p.cluster_key,p.sap_code,selected.sap_code,preferred ? 'Preferred' : 'NRND',p.revision,saved.eng_lock_version,actor.userId],tx);
      await audit(db,tx,actor,p.sap_code,'规格归一优选',
        { preferred_grade:p.preferred_grade,lock_version:p.eng_lock_version },
        { preferred_grade:grade,lock_version:saved.eng_lock_version });
    }
    return { preferred: selected.sap_code, nrnd: parts.length - 1 };
  });
}

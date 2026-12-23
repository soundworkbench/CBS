import { catalogText } from '../part-selector/projection';

// Use complete model tokens as bound keys. A material number already assigned
// to another part must never be treated as a model alias.
export function productModels(name: unknown, productType: unknown) {
  if (!['FERT','HALB','9001','9002'].includes(String(productType))) return [];
  const tokens = catalogText(name,512).toUpperCase().match(/[A-Z0-9_]+/g) ?? [];
  return [...new Set(tokens.filter(token => /^[A-Z0-9]{5,80}$/.test(token) && /[A-Z]/.test(token)))].slice(0,12);
}

export const modelDocument = `f.file_category IN ('step_3d','native_cad','pdf_2d')
  AND f.lifecycle='已发布' AND f.is_latest IS DISTINCT FROM false
  AND NOT EXISTS (SELECT 1 FROM rd_plm_parts other WHERE other.sap_code=f.sap_code)`;

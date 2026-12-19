// Re-export canonical PLM domain types from the single source of truth
export type * from '../../shared/plm/index.js';

import { DEFAULT_PRODUCT_TYPE_LABELS } from '../../shared/plm/parts.js';

// ==================== Client-Only UI View-State Types ====================

export interface ClientPlmBomSelection {
  mode?: 'sap' | 'seed';
  productId: string;
  material?: string;
  plant?: string;
  bomKey?: string;
  label?: string;
}

// ==================== SAP Material Type UI Badge Helper ====================

const learnedSapTypeLabels: Record<string, string> = {};

export function registerSapTypeLabels(labels?: Record<string, string | undefined> | null): void {
  if (!labels) return;
  for (const [rawCode, rawLabel] of Object.entries(labels)) {
    const code = rawCode.trim().toUpperCase();
    const label = rawLabel?.trim();
    if (code && label && label !== code) {
      learnedSapTypeLabels[code] = label;
    }
  }
}

export function getSapTypeMeta(productType?: string, configuredLabel?: string): {
  code: string;
  shortLabel: string;
  label: string;
  className: string;
} | null {
  const code = (productType ?? '').trim().toUpperCase();
  if (!code) return null;
  const kind = ['FERT', 'HALB', 'HAWA', 'ROH'].includes(code) ? code.toLowerCase() : 'other';
  const label = configuredLabel?.trim() || learnedSapTypeLabels[code];
  const shortLabel = label && label !== code ? label : DEFAULT_PRODUCT_TYPE_LABELS[code]
    ?? (/^9\d{3}$/.test(code) ? '自定义物料' : code);
  return {
    code, shortLabel,
    label: shortLabel.toUpperCase().includes(code) ? shortLabel : `${code} ${shortLabel}`,
    className: `plm-sap-type plm-sap-type--${kind}`,
  };
}

export function formatBomCategoryLabel(
  category?: string,
  productType?: string,
  configuredLabel?: string,
): string {
  const cat = (category ?? '').trim();
  const sapType = getSapTypeMeta(productType, configuredLabel);
  if (!sapType) return cat || '—';
  if (!cat) return sapType.label;

  const catUpper = cat.toUpperCase();
  if (catUpper === sapType.code || catUpper === sapType.label.toUpperCase() || cat === sapType.shortLabel) {
    return sapType.label;
  }
  if (catUpper.startsWith(`${sapType.code} `) || catUpper.includes(sapType.code)) {
    if (sapType.shortLabel !== '自定义物料' && cat.includes('自定义物料')) {
      return sapType.label;
    }
    return cat;
  }
  return `${cat} · ${sapType.label}`;
}

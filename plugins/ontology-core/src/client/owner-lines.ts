import organization from '../../../../org/default/organization.json';

export type OwnerLineLabelValue = string | { zh?: string; en?: string };
export type OwnerLineLabelMap = Record<string, OwnerLineLabelValue>;

interface OrgConfigWithOwnerLines {
  ownerLineLabels?: OwnerLineLabelMap;
}

const BARE_ENGLISH_ABBREV_RE = /^[A-Za-z]{2,4}$/;
const DEFAULT_UNCONFIGURED_ZH = '未配置产线';

export function isBareEnglishAbbreviation(value: string): boolean {
  return BARE_ENGLISH_ABBREV_RE.test(value.trim());
}

function readWindowOwnerLineLabels(): OwnerLineLabelMap | undefined {
  const scope = globalThis as { __WORKBENCH_ORG__?: OrgConfigWithOwnerLines };
  const labels = scope.__WORKBENCH_ORG__?.ownerLineLabels;
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return undefined;
  return labels;
}

function readOrgJsonOwnerLineLabels(): OwnerLineLabelMap | undefined {
  const labels = (organization as OrgConfigWithOwnerLines).ownerLineLabels;
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return undefined;
  return labels;
}

function pickLocalizedLabel(entry: OwnerLineLabelValue | undefined, chinese: boolean): string | undefined {
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    return trimmed || undefined;
  }
  if (entry && typeof entry === 'object') {
    const preferred = chinese ? entry.zh : entry.en;
    if (typeof preferred === 'string' && preferred.trim()) return preferred.trim();
    const fallback = chinese ? entry.en : entry.zh;
    if (typeof fallback === 'string' && fallback.trim()) return fallback.trim();
  }
  return undefined;
}

function lookupInMap(map: OwnerLineLabelMap | undefined, key: string, chinese: boolean): string | undefined {
  if (!map) return undefined;
  if (Object.hasOwn(map, key)) {
    const direct = pickLocalizedLabel(map[key], chinese);
    if (direct) return direct;
  }
  const lowered = key.toLowerCase();
  for (const [candidate, entry] of Object.entries(map)) {
    if (candidate.trim().toLowerCase() === lowered) {
      const matched = pickLocalizedLabel(entry, chinese);
      if (matched) return matched;
    }
  }
  return undefined;
}

export function resolveOwnerLineLabels(): OwnerLineLabelMap {
  return {
    ...(readOrgJsonOwnerLineLabels() ?? {}),
    ...(readWindowOwnerLineLabels() ?? {}),
  };
}

export function formatOwnerLine(
  value: string | null | undefined,
  chinese: boolean,
  options?: { emptyLabel?: string; labels?: OwnerLineLabelMap },
): string {
  const emptyLabel = options?.emptyLabel ?? (chinese ? '未指定产线' : 'Unassigned');
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return emptyLabel;

  // Priority: explicit override > window.__WORKBENCH_ORG__.ownerLineLabels > organization.json ownerLineLabels > neutral fallback
  const resolved = lookupInMap(options?.labels, raw, chinese)
    ?? lookupInMap(readWindowOwnerLineLabels(), raw, chinese)
    ?? lookupInMap(readOrgJsonOwnerLineLabels(), raw, chinese);

  if (resolved) return resolved;

  if (chinese && isBareEnglishAbbreviation(raw)) {
    return DEFAULT_UNCONFIGURED_ZH;
  }

  return raw;
}

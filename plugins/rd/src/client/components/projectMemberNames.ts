import type { RdSnapshotResponse } from '../../shared/types';

const PII_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PII_PHONE_RE = /(?:^|[^\d])(?:\+?86[- ]?)?1[3-9]\d{9}(?:$|[^\d])/;
const PII_FEISHU_ID_RE = /\b(?:ou|on)_[A-Za-z0-9]{10,}\b/;
const PII_MEEGLE_KEY_RE = /\b7[0-9]{18}\b/;

const IGNORED_NAMES = new Set([
  'root', 'admin', 'administrator', 'guest', 'anonymous',
  'nocobase', 'system', '待分配', '未分配', 'pdt',
]);

export function sanitizeManagerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.length > 64) return null;
  if (IGNORED_NAMES.has(trimmed.toLowerCase())) return null;
  if (
    PII_EMAIL_RE.test(trimmed) ||
    PII_PHONE_RE.test(trimmed) ||
    PII_FEISHU_ID_RE.test(trimmed) ||
    PII_MEEGLE_KEY_RE.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

export function extractSnapshotMemberNames(snapshot?: RdSnapshotResponse | null): string[] {
  if (!snapshot) return [];
  const seen = new Map<string, string>();
  const add = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    for (const token of raw.split(/[、,，;；/]+/)) {
      const clean = sanitizeManagerName(token);
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.set(clean.toLowerCase(), clean);
      }
    }
  };
  for (const proj of snapshot.projects ?? []) add(proj.lpdtRoleCode);
  for (const rm of snapshot.roadmap ?? []) add(rm.owner);
  for (const wf of Object.values(snapshot.workflows ?? {})) {
    for (const node of wf.nodes ?? []) {
      for (const owner of node.ow ?? []) add(owner);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

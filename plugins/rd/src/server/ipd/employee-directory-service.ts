import type { Database } from '@nocobase/database';
import { scanZeroPiiStrict } from '../pii-guard';
import { isPostgresDb } from '../sap-plm-service';
import { parseJsonArray, parseJsonObject, toPlainRow } from './ipd-error';

export type EmployeeDirectorySource = 'directory' | 'project_fallback';

export interface EmployeeDirectoryItem {
  name: string;
  source: EmployeeDirectorySource;
}

export interface EmployeeDirectoryResponse {
  items: EmployeeDirectoryItem[];
  total: number;
  source: EmployeeDirectorySource | 'empty';
}

const IGNORED_NAMES = new Set([
  'root',
  'admin',
  'administrator',
  'guest',
  'anonymous',
  'nocobase',
  'system',
  '待分配',
  '未分配',
  'pdt',
]);

/**
 * Sanitizes a display name so ONLY pure human names / non-PII labels are exposed.
 * Strictly strips emails, phone numbers, Feishu open_id/union_id, and Meegle user keys.
 */
export function sanitizeEmployeeDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.length > 64) return null;
  if (IGNORED_NAMES.has(trimmed.toLowerCase())) return null;
  if (scanZeroPiiStrict(trimmed).length > 0) return null;
  return trimmed;
}

function splitOwnerTokens(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[、,，;；/]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

async function readUsersDirectoryNames(db: Database): Promise<string[]> {
  const names: string[] = [];

  if (isPostgresDb(db)) {
    try {
      const colCheck = (await db.sequelize.query(
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'users'
            AND column_name = 'nickname'`,
      )) as [Array<{ column_name?: string }>, unknown];
      const cols = Array.isArray(colCheck?.[0]) ? colCheck[0] : [];
      if (cols.length > 0) {
        const res = (await db.sequelize.query(
          `SELECT DISTINCT "nickname"
             FROM "public"."users"
            WHERE "nickname" IS NOT NULL
              AND BTRIM("nickname") <> ''
            ORDER BY "nickname" ASC
            LIMIT 500`,
        )) as [Array<{ nickname?: unknown }>, unknown];
        const rows = Array.isArray(res?.[0]) ? res[0] : [];
        for (const row of rows) {
          const clean = sanitizeEmployeeDisplayName(row?.nickname);
          if (clean) names.push(clean);
        }
        return names;
      }
    } catch {
      // Fall through to ORM lookup
    }
  }

  const usersCol = db.getCollection?.('users');
  if (usersCol?.model && typeof usersCol.model.findAll === 'function') {
    try {
      const attrs = usersCol.model.rawAttributes;
      const queryAttrs = attrs && 'nickname' in attrs ? ['nickname'] : undefined;
      const rows = (await usersCol.model.findAll(
        queryAttrs ? { attributes: queryAttrs } : undefined,
      )) as unknown[];
      for (const item of rows) {
        const plain = toPlainRow(item);
        const clean = sanitizeEmployeeDisplayName(plain.nickname);
        if (clean) names.push(clean);
      }
    } catch {
      // Ignore unavailable users collection
    }
  }

  return names;
}

async function readSyncedProjectMemberFallbackNames(db: Database): Promise<string[]> {
  const names: string[] = [];

  const projCol = db.getCollection?.('rd_projects');
  if (projCol?.model && typeof projCol.model.findAll === 'function') {
    try {
      const rows = (await projCol.model.findAll({
        limit: 500,
      })) as unknown[];
      for (const item of rows) {
        const plain = toPlainRow(item);
        for (const token of splitOwnerTokens(plain.lpdt_role_code)) {
          const clean = sanitizeEmployeeDisplayName(token);
          if (clean) names.push(clean);
        }
        const rawJson = parseJsonObject<Record<string, unknown>>(plain.raw_json);
        const rm = parseJsonObject<Record<string, unknown>>(rawJson?.roadmap);
        for (const token of splitOwnerTokens(rm?.owner)) {
          const clean = sanitizeEmployeeDisplayName(token);
          if (clean) names.push(clean);
        }
      }
    } catch {
      // Ignore unavailable rd_projects table
    }
  }

  const nodeCol = db.getCollection?.('rd_workflow_nodes');
  if (nodeCol?.model && typeof nodeCol.model.findAll === 'function') {
    try {
      const rows = (await nodeCol.model.findAll({
        limit: 1000,
      })) as unknown[];
      for (const item of rows) {
        const plain = toPlainRow(item);
        for (const token of splitOwnerTokens(plain.owner_name)) {
          const clean = sanitizeEmployeeDisplayName(token);
          if (clean) names.push(clean);
        }
        const rawJson = parseJsonObject<Record<string, unknown>>(plain.raw_json);
        for (const ow of parseJsonArray<unknown>(rawJson?.ow)) {
          const clean = sanitizeEmployeeDisplayName(ow);
          if (clean) names.push(clean);
        }
      }
    } catch {
      // Ignore unavailable rd_workflow_nodes table
    }
  }

  return names;
}

/**
 * Strictly Zero-PII read-only employee directory for Project Manager selection.
 * Never reads or returns emails, phone numbers, open_id, union_id, or employee numbers.
 * Falls back to distinct synced project member names when the org user directory is empty.
 */
export async function listIpdEmployeeDirectory(
  db: Database,
  options: { search?: string | null; limit?: number } = {},
): Promise<EmployeeDirectoryResponse> {
  const search = typeof options.search === 'string' ? options.search.trim().toLowerCase() : '';
  const limit = Math.max(1, Math.min(200, Number(options.limit ?? 100) || 100));

  const dirNames = await readUsersDirectoryNames(db);
  const seen = new Map<string, EmployeeDirectoryItem>();
  let source: EmployeeDirectoryResponse['source'] = 'empty';

  if (dirNames.length > 0) {
    source = 'directory';
    for (const name of dirNames) {
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, { name, source: 'directory' });
    }
  } else {
    const fallbackNames = await readSyncedProjectMemberFallbackNames(db);
    if (fallbackNames.length > 0) {
      source = 'project_fallback';
      for (const name of fallbackNames) {
        const key = name.toLowerCase();
        if (!seen.has(key)) seen.set(key, { name, source: 'project_fallback' });
      }
    }
  }

  let items = Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  if (search) {
    items = items.filter((item) => item.name.toLowerCase().includes(search));
  }

  const total = items.length;
  return {
    items: items.slice(0, limit),
    total,
    source,
  };
}

import { isRequestCancellation } from '@soundworkbench/workbench-kit';
import { readHostGet, type HostReadFn } from './nocobase-api.js';

export type PlmReadAction = 'snapshot' | 'ipdWeeklyHistory';

export const WEEKLY_HISTORY_CHUNK_SIZE = 40;

export interface WeeklyContent {
  completed: string | null;
  nextPlan: string | null;
  risks: string | null;
  required: boolean | null;
}

export interface WeeklyProjectItem {
  id: string;
  name: string;
  owner: string;
  stage: string;
  line: string;
  status: string;
  overdueDays: number;
  weekly: WeeklyContent;
}

export interface PlmWeeklySnapshot {
  today: string;
  fetchedAt: string;
  sourceStatus: string;
  projects: WeeklyProjectItem[];
}

export class PlmWeeklyReadError extends Error {
  constructor(readonly status: number, message = '项目周会数据读取失败') {
    super(message);
    this.name = 'PlmWeeklyReadError';
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }
}

const REDACT_PATTERNS = [
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu,
  /(?<!\d)1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g,
  /(?<!\d)(?:\(0\d{2,3}\)|0\d{2,3}[ -])\s*[2-9]\d{6,7}(?!\d)/g,
  /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX](?!\d)/gi,
  /\b(?:ou|on)_[a-z\d]{10,}\b/gi,
];

function sanitizeText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  let cleaned = trimmed;
  for (const pattern of REDACT_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[已脱敏]');
  }
  return cleaned;
}

function sanitizeLabel(value: unknown): string {
  return sanitizeText(value) ?? '';
}

function normalizeWeekly(raw: unknown): WeeklyContent {
  if (!raw || typeof raw !== 'object') {
    return { completed: null, nextPlan: null, risks: null, required: null };
  }
  const source = raw as Record<string, unknown>;
  return {
    completed: sanitizeText(source.completed),
    nextPlan: sanitizeText(source.nextPlan),
    risks: sanitizeText(source.risks),
    required: typeof source.required === 'boolean' ? source.required : null,
  };
}

export function utcMondayFromDate(input: Date | number | string): string {
  let ms: number;
  if (typeof input === 'number') {
    ms = input;
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00Z` : trimmed);
  } else {
    ms = input.getTime();
  }
  const base = Number.isFinite(ms) ? new Date(ms) : new Date();
  const offset = (base.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() - offset));
  return monday.toISOString().slice(0, 10);
}

export function isUtcMonday(dateText: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return false;
  const ms = Date.parse(`${dateText}T00:00:00Z`);
  if (!Number.isFinite(ms)) return false;
  const date = new Date(ms);
  return date.toISOString().slice(0, 10) === dateText && date.getUTCDay() === 1;
}

export function shiftUtcWeek(weekStart: string, deltaWeeks: number): string {
  const normalized = isUtcMonday(weekStart) ? weekStart : utcMondayFromDate(weekStart);
  const ms = Date.parse(`${normalized}T00:00:00Z`) + deltaWeeks * 7 * 86_400_000;
  return utcMondayFromDate(ms);
}

async function readPlmJson(
  action: PlmReadAction,
  params: Record<string, string>,
  signal?: AbortSignal,
  readHost: HostReadFn = readHostGet,
): Promise<Record<string, unknown>> {
  if (action !== 'snapshot' && action !== 'ipdWeeklyHistory') {
    throw new PlmWeeklyReadError(0, '仅允许调用只读周会接口');
  }
  let response: Response;
  try {
    response = await readHost(`plmWorkbench:${action}`, params, signal);
  } catch (error) {
    if (isRequestCancellation(error)) throw error;
    throw new PlmWeeklyReadError(0, '网络连接异常，请稍后重试。');
  }
  signal?.throwIfAborted();
  if (!response.ok) {
    throw new PlmWeeklyReadError(
      response.status,
      response.status === 403 ? '无权访问研发项目周会' : '项目周会数据读取失败，请稍后重试。',
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new PlmWeeklyReadError(0, '项目周会数据解析失败，请稍后重试。');
  }
  signal?.throwIfAborted();
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new PlmWeeklyReadError(0, '项目周会数据格式异常。');
  }
  let record = body as Record<string, unknown>;
  if (record.error || record.errors || record.ok === false || record.success === false) {
    throw new PlmWeeklyReadError(0, '项目周会数据读取失败，请稍后重试。');
  }
  if (Object.hasOwn(record, 'data') && record.data && typeof record.data === 'object' && !Array.isArray(record.data)) {
    record = record.data as Record<string, unknown>;
    if (record.error || record.errors || record.ok === false || record.success === false) {
      throw new PlmWeeklyReadError(0, '项目周会数据读取失败，请稍后重试。');
    }
  }
  return record;
}

export async function fetchPlmWeeklySnapshot(
  signal?: AbortSignal,
  readHost?: HostReadFn,
): Promise<PlmWeeklySnapshot> {
  const payload = await readPlmJson('snapshot', { view: 'projects' }, signal, readHost);
  const roadmapOwners = new Map<string, string>();
  if (Array.isArray(payload.roadmap)) {
    for (const item of payload.roadmap) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      const owner = sanitizeLabel(entry.owner);
      if (id && owner) roadmapOwners.set(id, owner);
    }
  }

  const projects: WeeklyProjectItem[] = [];
  if (Array.isArray(payload.projects)) {
    for (const item of payload.projects) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const id = typeof row.id === 'string' ? row.id.trim() : '';
      const name = sanitizeLabel(row.n);
      if (!id || !name) continue;
      const owner = roadmapOwners.get(id) || sanitizeLabel(row.lpdtRoleCode);
      const overdueRaw = typeof row.od === 'number' && Number.isFinite(row.od) && row.od > 0 ? Math.round(row.od) : 0;
      projects.push({
        id,
        name,
        owner,
        stage: sanitizeLabel(row.st),
        line: sanitizeLabel(row.ln),
        status: sanitizeLabel(row.category ?? row.status),
        overdueDays: overdueRaw,
        weekly: normalizeWeekly(row.weekly),
      });
    }
  }

  const today = typeof payload.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.today)
    ? payload.today
    : new Date().toISOString().slice(0, 10);
  const fetchedAt = typeof payload.fetchedAt === 'string' ? payload.fetchedAt : '';
  const sourceStatus = typeof payload.sourceStatus === 'string' ? payload.sourceStatus : '';

  return { today, fetchedAt, sourceStatus, projects };
}

export async function fetchPlmWeeklyHistory(
  weekStart: string,
  projectIds: readonly string[],
  signal?: AbortSignal,
  readHost?: HostReadFn,
): Promise<Map<string, WeeklyContent>> {
  const monday = isUtcMonday(weekStart) ? weekStart : utcMondayFromDate(weekStart);
  const uniqueIds = Array.from(new Set(projectIds.map(id => id.trim()).filter(Boolean)));
  const merged = new Map<string, WeeklyContent>();
  if (!uniqueIds.length) return merged;

  for (let offset = 0; offset < uniqueIds.length; offset += WEEKLY_HISTORY_CHUNK_SIZE) {
    signal?.throwIfAborted();
    const chunk = uniqueIds.slice(offset, offset + WEEKLY_HISTORY_CHUNK_SIZE);
    const payload = await readPlmJson(
      'ipdWeeklyHistory',
      { weekStart: monday, projectIds: JSON.stringify(chunk) },
      signal,
      readHost,
    );
    if (Array.isArray(payload.items)) {
      for (const item of payload.items) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const projectId = typeof record.projectId === 'string' ? record.projectId.trim() : '';
        if (!projectId) continue;
        merged.set(projectId, normalizeWeekly(record));
      }
    }
  }
  return merged;
}

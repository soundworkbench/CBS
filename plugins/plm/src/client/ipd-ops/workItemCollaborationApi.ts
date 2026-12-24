import type { APIClientLike } from '@nocobase/client';
import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { buildAuthHeaders } from '../part-selector/partSelectorApi';
import type {
  IpdLinkEntityType,
  WorkItemHistoryResponse,
} from '../../shared/ipd-ops/index';
import { IpdOpsApiError } from './ipdOpsApi';

export const WORK_ITEM_ATTACHMENT_DOMAIN = 'rd_work_items';
export const MAX_DOC_LINKS = 20;
export const MAX_WORK_ITEM_ATTACHMENTS = 20;
export const MAX_WORK_ITEM_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_WORK_ITEM_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

let activeCollabClient: APIClientLike | null = null;
const localPreviewCache = new Map<string, string>();

export function setWorkItemCollabApiClient(client: APIClientLike | null): void {
  activeCollabClient = client;
}

registerTransport(setWorkItemCollabApiClient);

function getAuthHeaders(): Record<string, string> {
  return buildAuthHeaders(activeCollabClient, { role: 'storage' });
}

function unwrapData<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in (payload as Record<string, unknown>) &&
    (payload as Record<string, unknown>).data !== undefined
  ) {
    return (payload as Record<string, unknown>).data as T;
  }
  return payload as T;
}

/** Client-side mirror of shared `isSafeDocUrl` without pulling `zod` into the bundle. */
export function isSafeClientDocUrl(value: string): boolean {
  if (/[\s\\\u0000-\u001f\u007f]/.test(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const { protocol, hostname, username, password } = new URL(value);
    return (protocol === 'https:' || protocol === 'http:') && !!hostname && !username && !password;
  } catch {
    return false;
  }
}

export async function fetchWorkItemHistory(
  entityType: IpdLinkEntityType,
  entityId: number,
  page: { limit?: number; offset?: number } = {},
): Promise<WorkItemHistoryResponse> {
  const params: Record<string, unknown> = {
    entityType,
    entityId,
    ...(page.limit !== undefined ? { limit: page.limit } : {}),
    ...(page.offset !== undefined ? { offset: page.offset } : {}),
  };

  if (activeCollabClient && typeof activeCollabClient.request === 'function') {
    try {
      const res = await activeCollabClient.request({
        url: 'plmWorkbench:ipdWorkItemHistory',
        method: 'get',
        params,
      });
      return unwrapData<WorkItemHistoryResponse>(res.data);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const message = err?.response?.data?.error?.message || err?.response?.data?.message || err?.message || `加载历史失败 (${status})`;
      throw new IpdOpsApiError(status, 'HISTORY_LOAD_FAILED', message);
    }
  }

  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
  }
  const response = await fetch(`/api/plmWorkbench:ipdWorkItemHistory?${search.toString()}`, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json', ...getAuthHeaders() },
  });
  let raw: unknown = null;
  try {
    raw = await response.json();
  } catch {
    raw = null;
  }
  if (!response.ok) {
    const msg = (raw as any)?.error?.message || (raw as any)?.message || `加载历史失败 (${response.status})`;
    throw new IpdOpsApiError(response.status, 'HISTORY_LOAD_FAILED', msg);
  }
  return unwrapData<WorkItemHistoryResponse>(raw);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('无法读取图片内容'));
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export async function uploadWorkItemImage(
  entityType: 'task' | 'issue',
  entityId: number,
  file: File,
): Promise<{ id: string; previewUrl: string }> {
  if (!ALLOWED_WORK_ITEM_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_WORK_ITEM_IMAGE_TYPES)[number])) {
    throw new Error('仅支持 JPG、PNG、WebP 格式图片');
  }
  if (!file.size || file.size > MAX_WORK_ITEM_IMAGE_BYTES) {
    throw new Error('单张图片大小须在 5 MB 以内');
  }

  const dataUrl = await readFileAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(',');
  const contentBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const filename = (file.name || `image.${file.type.slice(6)}`).replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 180);
  const payload = {
    domain: WORK_ITEM_ATTACHMENT_DOMAIN,
    entityType,
    entityId: String(entityId),
    filename,
    mimeType: file.type,
    contentBase64,
    visibility: 'domain',
  };

  let registered: { id?: string } | null = null;
  if (activeCollabClient && typeof activeCollabClient.request === 'function') {
    const res = await activeCollabClient.request({
      url: 'workbenchShell:attachmentsRegister',
      method: 'post',
      data: payload,
    });
    registered = unwrapData<{ id?: string }>(res.data);
  } else {
    const response = await fetch('/api/workbenchShell:attachmentsRegister', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload),
    });
    let raw: unknown = null;
    try {
      raw = await response.json();
    } catch {
      raw = null;
    }
    if (!response.ok) {
      const msg = (raw as any)?.error?.message || (raw as any)?.message || `图片上传失败 (${response.status})`;
      throw new Error(msg);
    }
    registered = unwrapData<{ id?: string }>(raw);
  }

  if (!registered?.id) throw new Error('图片上传未返回有效附件编号');
  if (localPreviewCache.size >= 100) {
    const firstKey = localPreviewCache.keys().next().value;
    if (firstKey) localPreviewCache.delete(firstKey);
  }
  localPreviewCache.set(registered.id, dataUrl);
  return { id: registered.id, previewUrl: dataUrl };
}

export async function fetchWorkItemImageUrl(
  id: string,
  signal?: AbortSignal,
): Promise<{ url: string; revoke: boolean }> {
  const cached = localPreviewCache.get(id);
  if (cached) return { url: cached, revoke: false };

  let blob: Blob;
  if (activeCollabClient && typeof activeCollabClient.request === 'function') {
    const res = await activeCollabClient.request<Blob>({
      url: 'workbenchShell:attachmentsGet',
      method: 'get',
      params: { id },
      responseType: 'blob',
      signal,
    } as any);
    blob = res.data;
  } else {
    const response = await fetch(`/api/workbenchShell:attachmentsGet?id=${encodeURIComponent(id)}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: getAuthHeaders(),
      signal,
    });
    if (!response.ok) throw new Error('附件加载失败');
    blob = await response.blob();
  }
  return { url: URL.createObjectURL(blob), revoke: true };
}

export async function deleteWorkItemAttachmentBestEffort(id: string): Promise<void> {
  try {
    if (activeCollabClient && typeof activeCollabClient.request === 'function') {
      await activeCollabClient.request({
        url: 'workbenchShell:attachmentsDelete',
        method: 'post',
        data: { id },
      });
    } else {
      await fetch('/api/workbenchShell:attachmentsDelete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ id }),
      });
    }
  } catch {
    // Referenced attachments stay immutable on the server; detaching from the record suffices.
  }
}

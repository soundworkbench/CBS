import { buildAuthHeaders } from '../part-selector/partSelectorApi';
import { getIpdOpsApiClient } from './ipdOpsApi';

export const WORK_ITEM_ATTACHMENT_DOMAIN = 'rd_work_items';
export const MAX_WORK_ITEM_DOC_LINKS = 20;
export const MAX_WORK_ITEM_ATTACHMENTS = 20;
export const MAX_WORK_ITEM_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_WORK_ITEM_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export type WorkItemAttachmentEntityType = 'task' | 'issue';

/** Client-side mirror of shared isSafeDocUrl without importing zod into the client bundle. */
export function isSafeWorkItemDocUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (/[\s\\\u0000-\u001f\u007f]/.test(trimmed) || !/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      Boolean(parsed.hostname) &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('无法读取图片文件'));
    };
    reader.onerror = () => reject(new Error('无法读取图片文件'));
    reader.readAsDataURL(file);
  });
}

function unwrapShellPayload<T>(payload: unknown): T {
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

function getShellAuthHeaders(): Record<string, string> {
  return buildAuthHeaders(getIpdOpsApiClient(), { role: 'storage' });
}

export async function uploadWorkItemAttachment(
  entityType: WorkItemAttachmentEntityType,
  entityId: number,
  file: File,
): Promise<{ id: string; dataUrl: string }> {
  const mimeType = file.type;
  if (!ALLOWED_WORK_ITEM_IMAGE_TYPES.includes(mimeType as (typeof ALLOWED_WORK_ITEM_IMAGE_TYPES)[number])) {
    throw new Error('仅支持 PNG、JPEG、WebP 格式图片');
  }
  if (!file.size || file.size > MAX_WORK_ITEM_IMAGE_BYTES) {
    throw new Error('单张图片大小须在 5 MB 以内');
  }
  const dataUrl = await readImageFileAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('图片编码解析失败');
  }
  const contentBase64 = dataUrl.slice(commaIdx + 1);
  const filename = (file.name || `image.${mimeType.slice(6)}`).replace(/[\\/\u0000-\u001f\u007f]/g, '_').slice(0, 180);
  const payload = {
    domain: WORK_ITEM_ATTACHMENT_DOMAIN,
    entityType,
    entityId: String(entityId),
    filename,
    mimeType,
    contentBase64,
    visibility: 'domain',
  };

  const client = getIpdOpsApiClient();
  let result: { id?: string } | null = null;
  if (client && typeof client.request === 'function') {
    const res = await client.request({
      url: 'workbenchShell:attachmentsRegister',
      method: 'post',
      data: payload,
    });
    result = unwrapShellPayload<{ id?: string }>(res.data);
  } else {
    const res = await fetch('/api/workbenchShell:attachmentsRegister', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...getShellAuthHeaders(),
      },
      body: JSON.stringify(payload),
    });
    const raw = await res.json().catch(() => null);
    if (!res.ok) {
      const errMsg =
        (raw && typeof raw === 'object' && typeof (raw as any).message === 'string' && (raw as any).message) ||
        `图片上传失败 (${res.status})`;
      throw new Error(errMsg);
    }
    result = unwrapShellPayload<{ id?: string }>(raw);
  }

  if (!result?.id) {
    throw new Error('图片上传失败，未返回附件标识');
  }
  return { id: String(result.id), dataUrl };
}

export async function fetchWorkItemAttachmentBlobUrl(
  id: string,
  signal?: AbortSignal,
): Promise<string> {
  const client = getIpdOpsApiClient();
  let blob: Blob;
  if (client && typeof client.request === 'function') {
    const res = await client.request<Blob>({
      url: 'workbenchShell:attachmentsGet',
      method: 'get',
      params: { id },
      responseType: 'blob',
    });
    blob = res.data;
  } else {
    const res = await fetch(`/api/workbenchShell:attachmentsGet?id=${encodeURIComponent(id)}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: getShellAuthHeaders(),
      signal,
    });
    if (!res.ok) {
      throw new Error(`附件加载失败 (${res.status})`);
    }
    blob = await res.blob();
  }
  return URL.createObjectURL(blob);
}

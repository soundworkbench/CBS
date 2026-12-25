/**
 * API helpers for IPD Project Docs Workspace, Inline Deliverable Preview,
 * Stage Batch Submit, and Stage ZIP Download.
 */

import {
  getIpdApiClient,
  getIpdAuthHeaders,
  IpdApiError,
  requestIpdAction,
} from './ipdEngineApi.js';
import type {
  BatchSubmitStageResultDto,
  DeliverablePreviewResult,
  ProjectDocsListResultDto,
  StageDeliverableReviewFilter,
  StageDeliverableReviewsResultDto,
} from './ipdClientTypes.js';

export interface FetchProjectDocsListParams {
  projectId: string;
  stage?: string;
  onlyUploaded?: boolean;
  q?: string;
  includeContent?: boolean;
}

export async function fetchIpdProjectDocsList(
  params: FetchProjectDocsListParams,
  signal?: AbortSignal,
): Promise<ProjectDocsListResultDto> {
  const query: Record<string, unknown> = { projectId: params.projectId };
  if (params.stage) query.stage = params.stage;
  if (params.onlyUploaded !== undefined) query.onlyUploaded = String(params.onlyUploaded);
  if (params.q && params.q.trim()) query.q = params.q.trim();
  if (params.includeContent !== undefined) query.includeContent = String(params.includeContent);
  return requestIpdAction<ProjectDocsListResultDto>({
    action: 'ipdProjectDocsList',
    method: 'GET',
    params: query,
    signal,
  });
}

export interface FetchStageDeliverableReviewsParams {
  projectId: string;
  stageKey?: string;
  filter?: StageDeliverableReviewFilter;
}

export async function fetchIpdStageDeliverableReviews(
  params: FetchStageDeliverableReviewsParams,
  signal?: AbortSignal,
): Promise<StageDeliverableReviewsResultDto> {
  const query: Record<string, unknown> = { projectId: params.projectId };
  if (params.stageKey) query.stageKey = params.stageKey;
  if (params.filter) query.filter = params.filter;
  return requestIpdAction<StageDeliverableReviewsResultDto>({
    action: 'ipdStageDeliverableReviews',
    method: 'GET',
    params: query,
    signal,
  });
}

export function buildIpdDeliverablePreviewUrl(params: {
  projectId: string;
  deliverableId: number | string;
  attachmentId?: string;
}): string {
  const qs = new URLSearchParams({
    projectId: params.projectId,
    deliverableId: String(params.deliverableId),
  });
  if (params.attachmentId) qs.set('attachmentId', params.attachmentId);
  return `/api/plmWorkbench:ipdDeliverablePreview?${qs.toString()}`;
}

function parseDispositionFilename(header: string | null | undefined, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = /filename="([^"]+)"/i.exec(header);
  return plainMatch?.[1]?.trim() || fallback;
}

function isTextMime(contentType: string): boolean {
  const lower = contentType.toLowerCase();
  return (
    lower.startsWith('text/markdown') ||
    lower.startsWith('text/plain') ||
    lower.startsWith('text/csv')
  );
}

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('读取预览文本失败'));
    reader.readAsText(blob, 'utf-8');
  });
}

export async function fetchIpdDeliverablePreview(
  params: {
    projectId: string;
    deliverableId: number | string;
    attachmentId?: string;
    fallbackFilename?: string;
  },
  signal?: AbortSignal,
): Promise<DeliverablePreviewResult> {
  const fallbackName = params.fallbackFilename || 'document';
  const query: Record<string, string> = {
    projectId: params.projectId,
    deliverableId: String(params.deliverableId),
  };
  if (params.attachmentId) query.attachmentId = params.attachmentId;

  const client = getIpdApiClient();
  let blob: Blob;
  let contentType = 'application/octet-stream';
  let dispositionHeader = '';

  if (client?.request) {
    try {
      const response = await client.request<Blob | string>({
        url: 'plmWorkbench:ipdDeliverablePreview',
        method: 'get',
        params: query,
        responseType: 'blob',
        signal,
      });
      const headers = (response as { headers?: Record<string, string> }).headers ?? {};
      contentType = String(headers['content-type'] ?? headers['Content-Type'] ?? contentType);
      dispositionHeader = String(headers['content-disposition'] ?? headers['Content-Disposition'] ?? '');
      if (response.data instanceof Blob) {
        blob = response.data;
        if (blob.type && contentType === 'application/octet-stream') contentType = blob.type;
      } else {
        const textData = typeof response.data === 'string' ? response.data : JSON.stringify(response.data ?? '');
        if (contentType === 'application/octet-stream') contentType = 'text/plain; charset=utf-8';
        blob = new Blob([textData], { type: contentType });
      }
    } catch (err: unknown) {
      const errObj = err as { response?: { status?: number }; status?: number; message?: string };
      const status = Number(errObj?.response?.status ?? errObj?.status ?? 500);
      throw new IpdApiError(status, `PREVIEW_HTTP_${status}`, errObj?.message || `文档预览加载失败 (${status})`);
    }
  } else {
    const res = await fetch(buildIpdDeliverablePreviewUrl(params), {
      credentials: 'include',
      headers: getIpdAuthHeaders(),
      signal,
    });
    if (!res.ok) {
      throw new IpdApiError(res.status, `PREVIEW_HTTP_${res.status}`, `文档预览加载失败 (${res.status})`);
    }
    contentType = res.headers.get('content-type') || contentType;
    dispositionHeader = res.headers.get('content-disposition') || '';
    blob = await res.blob();
  }

  const disposition: 'inline' | 'attachment' = /^attachment/i.test(dispositionHeader.trim())
    ? 'attachment'
    : 'inline';
  const filename = parseDispositionFilename(dispositionHeader, fallbackName);
  const text = disposition === 'inline' && isTextMime(contentType)
    ? await readBlobText(blob)
    : undefined;

  return { blob, contentType, disposition, filename, text };
}

export async function batchSubmitIpdStageDeliverables(input: {
  projectId: string;
  stage?: string;
  deliverableIds?: Array<number | string>;
}): Promise<BatchSubmitStageResultDto> {
  return requestIpdAction<BatchSubmitStageResultDto>({
    action: 'ipdStageDeliverablesBatchSubmit',
    method: 'POST',
    data: input,
  });
}

export async function downloadIpdStageDeliverablesZip(params: {
  projectId: string;
  stage: string;
  filename?: string;
}): Promise<void> {
  const client = getIpdApiClient();
  let blob: Blob;
  let dispositionHeader = '';
  const query = { projectId: params.projectId, stage: params.stage };

  if (client?.request) {
    try {
      const response = await client.request<Blob>({
        url: 'plmWorkbench:ipdStageDeliverablesZip',
        method: 'get',
        params: query,
        responseType: 'blob',
      });
      const headers = (response as { headers?: Record<string, string> }).headers ?? {};
      dispositionHeader = String(headers['content-disposition'] ?? headers['Content-Disposition'] ?? '');
      blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data as unknown as BlobPart], { type: 'application/zip' });
    } catch (err: unknown) {
      const errObj = err as { response?: { status?: number }; status?: number; message?: string };
      const status = Number(errObj?.response?.status ?? errObj?.status ?? 500);
      throw new IpdApiError(status, `ZIP_HTTP_${status}`, errObj?.message || `阶段文档打包下载失败 (${status})`);
    }
  } else {
    const qs = new URLSearchParams(query).toString();
    const res = await fetch(`/api/plmWorkbench:ipdStageDeliverablesZip?${qs}`, {
      credentials: 'include',
      headers: getIpdAuthHeaders(),
    });
    if (!res.ok) {
      throw new IpdApiError(res.status, `ZIP_HTTP_${res.status}`, `阶段文档打包下载失败 (${res.status})`);
    }
    dispositionHeader = res.headers.get('content-disposition') || '';
    blob = await res.blob();
  }

  const downloadName = parseDispositionFilename(
    dispositionHeader,
    params.filename || `${params.projectId}-${params.stage}-docs.zip`,
  );
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = downloadName;
  link.click();
  setTimeout(() => {
    if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(link.href);
  }, 1000);
}

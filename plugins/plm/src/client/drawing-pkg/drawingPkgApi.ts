import { readBlobAsBase64 } from '../plm/vault/vaultShared';
import type { PlmVaultUploadInitInput, PlmVaultUploadInitResponse } from '../../shared/plm/index';
import type { ListDrawingPackagesFilter } from '../../shared/drawing-pkg/list';
import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import type { APIClientLike } from '@nocobase/client';
import type {
  DrawingUploadTarget,
  CreateDrawingPackageInput,
  DecideSignoffInput,
  DrawingPackage,
  DrawingPackageDetailResponse,
  DrawingPackagesListResponse,
  OrganizeCraftFoldersInput,
  PackageSignoff,
  ReleaseDrawingPackageResponse,
  SubmitSignoffInput,
} from '../../shared/drawing-pkg/index.js';

let activeDrawingPkgApiClient: APIClientLike | null = null;

export function setDrawingPkgApiClient(client: APIClientLike | null): void {
  activeDrawingPkgApiClient = client;
}

export class DrawingPkgApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DrawingPkgApiError';
    this.status = status;
    this.code = code;
  }
}

export interface DrawingPkgApiClientConfig {
  baseUrl?: string;
  token?: string;
  role?: string;
  authenticator?: string;
  fetcher?: typeof fetch;
}

function resolveEffectiveBaseUrl(config?: DrawingPkgApiClientConfig): string {
  if (config?.baseUrl) return config.baseUrl.replace(/\/$/, '');
  const clientBase = (activeDrawingPkgApiClient as any)?.axios?.defaults?.baseURL;
  if (typeof clientBase === 'string' && clientBase.trim()) {
    return clientBase.trim().replace(/\/$/, '');
  }
  return '/api';
}

function buildAuthHeaders(config?: DrawingPkgApiClientConfig): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  let token = config?.token?.trim() ?? '';
  let role = config?.role?.trim() ?? '';
  let authenticator = config?.authenticator?.trim() ?? '';

  try {
    if (!token) {
      const clientToken = (activeDrawingPkgApiClient as any)?.auth?.getToken?.();
      if (typeof clientToken === 'string' && clientToken.trim()) token = clientToken.trim();
    }
    if (!role) {
      const clientRole = (activeDrawingPkgApiClient as any)?.auth?.getRole?.();
      if (typeof clientRole === 'string' && clientRole.trim()) role = clientRole.trim();
    }
    if (!authenticator) {
      const clientAuth =
        (activeDrawingPkgApiClient as any)?.auth?.getAuthenticator?.() ??
        (activeDrawingPkgApiClient as any)?.auth?.authenticator;
      if (typeof clientAuth === 'string' && clientAuth.trim()) authenticator = clientAuth.trim();
    }
  } catch {
    // ignore client auth accessor errors
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!token) token = window.localStorage.getItem('NOCOBASE_TOKEN') ?? '';
    if (!role) role = window.localStorage.getItem('NOCOBASE_ROLE') ?? '';
    if (!authenticator) {
      authenticator = window.localStorage.getItem('NOCOBASE_AUTH_AUTHENTICATOR') ?? '';
    }
  }

  if (token) headers.Authorization = `Bearer ${token}`;
  if (role) headers['X-Role'] = role;
  if (authenticator) headers['X-Authenticator'] = authenticator;
  return headers;
}

function unwrapPayload<T>(payload: unknown): T {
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

function extractApiError(
  status: number,
  body: unknown,
  fallbackMessage: string,
): DrawingPkgApiError {
  const obj = body && typeof body === 'object' ? (body as Record<string, any>) : null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    `HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    fallbackMessage;
  return new DrawingPkgApiError(status, code, message);
}

async function callDrawingPkgAction<T>(
  action: string,
  options: {
    method?: 'GET' | 'POST';
    query?: Record<string, string | undefined>;
    body?: unknown;
    config?: DrawingPkgApiClientConfig;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  if (!options.config?.fetcher && !options.config?.baseUrl && activeDrawingPkgApiClient?.request) {
    const cleanParams: Record<string, string> = {};
    if (options.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined && v !== '') cleanParams[k] = v;
      }
    }
    try {
      const res = await activeDrawingPkgApiClient.request({
        url: `plmWorkbench:${action}`,
        method: method.toLowerCase(),
        params: Object.keys(cleanParams).length > 0 ? cleanParams : undefined,
        data: method === 'POST' ? (options.body ?? {}) : undefined,
      });
      return unwrapPayload<T>(res?.data ?? res);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const data = err?.response?.data ?? err?.data ?? { message: err?.message };
      throw extractApiError(status, data, `请求 /api/plmWorkbench:${action} 失败`);
    }
  }

  const baseUrl = resolveEffectiveBaseUrl(options.config);
  const search = new URLSearchParams();
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined && v !== '') search.set(k, v);
    }
  }
  const qs = search.toString();
  const url = `${baseUrl}/plmWorkbench:${action}${qs ? `?${qs}` : ''}`;

  const headers = buildAuthHeaders(options.config);
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  const doFetch = options.config?.fetcher ?? fetch;
  const response = await doFetch(url, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
    credentials: 'same-origin',
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!response.ok) {
    throw extractApiError(response.status, parsed, `请求 /api/plmWorkbench:${action} 失败`);
  }

  return unwrapPayload<T>(parsed);
}

export async function fetchDrawingPackages(
  filter: ListDrawingPackagesFilter = {},
  config?: DrawingPkgApiClientConfig,
): Promise<DrawingPackagesListResponse> {
  return callDrawingPkgAction<DrawingPackagesListResponse>('drawingPkgList', {
    method: 'GET',
    query: {
      ...filter,
      limit: filter.limit?.toString(),
      offset: filter.offset?.toString(),
    },
    config,
  });
}

export async function fetchDrawingPackageDetail(
  packageCode: string,
  config?: DrawingPkgApiClientConfig,
): Promise<DrawingPackageDetailResponse> {
  return callDrawingPkgAction<DrawingPackageDetailResponse>('drawingPkgDetail', {
    method: 'GET',
    query: { package_code: packageCode },
    config,
  });
}

export async function createDrawingPackageApi(
  input: CreateDrawingPackageInput,
  config?: DrawingPkgApiClientConfig,
): Promise<DrawingPackage> {
  return callDrawingPkgAction<DrawingPackage>('drawingPkgCreate', {
    method: 'POST',
    body: input,
    config,
  });
}

export interface DrawingFileUpload {
  file: File;
  productCode: string;
  drawing: DrawingUploadTarget;
}

export async function uploadDrawingFile(
  { file, productCode, drawing }: DrawingFileUpload,
  config?: DrawingPkgApiClientConfig,
): Promise<void> {
  if (!file.size || file.size > 50 * 1024 * 1024) {
    throw new Error('请选择非空且不超过 50 MiB 的图档');
  }
  const chunkSize = 2 * 1024 * 1024;
  const input: PlmVaultUploadInitInput = {
    sapCode: productCode, fileName: file.name, fileCategory: 'native_cad',
    totalSize: file.size, totalChunks: Math.ceil(file.size / chunkSize), drawing,
  };
  const session = await callDrawingPkgAction<PlmVaultUploadInitResponse>('plmVaultUploadInit', {
    method: 'POST', body: input, config,
  });
  const { uploadId } = session;
  for (let chunkIndex = 0; chunkIndex < input.totalChunks; chunkIndex++) {
    const start = chunkIndex * chunkSize;
    const chunkBase64 = await readBlobAsBase64(file.slice(start, start + chunkSize));
    await callDrawingPkgAction('plmVaultUploadChunk', {
      method: 'POST', body: { uploadId, chunkIndex, chunkBase64 }, config,
    });
  }
  await callDrawingPkgAction('plmVaultUploadComplete', {
    method: 'POST', body: { uploadId }, config,
  });
}

export async function organizeCraftFoldersApi(
  input: OrganizeCraftFoldersInput,
  config?: DrawingPkgApiClientConfig,
): Promise<DrawingPackage> {
  return callDrawingPkgAction<DrawingPackage>('drawingPkgOrganizeFolders', {
    method: 'POST',
    body: input,
    config,
  });
}

export async function submitDrawingPkgSignoffApi(
  input: SubmitSignoffInput,
  config?: DrawingPkgApiClientConfig,
): Promise<{ package: DrawingPackage; signoffs: PackageSignoff[] }> {
  return callDrawingPkgAction<{ package: DrawingPackage; signoffs: PackageSignoff[] }>(
    'drawingPkgSubmitSignoff',
    {
      method: 'POST',
      body: input,
      config,
    },
  );
}

export async function decideDrawingPkgSignoffApi(
  input: DecideSignoffInput,
  config?: DrawingPkgApiClientConfig,
): Promise<{ package: DrawingPackage; signoff: PackageSignoff; signoffs: PackageSignoff[] }> {
  return callDrawingPkgAction<{
    package: DrawingPackage;
    signoff: PackageSignoff;
    signoffs: PackageSignoff[];
  }>('drawingPkgDecideSignoff', {
    method: 'POST',
    body: input,
    config,
  });
}

export async function releaseDrawingPackageApi(
  packageCode: string,
  config?: DrawingPkgApiClientConfig,
): Promise<ReleaseDrawingPackageResponse> {
  return callDrawingPkgAction<ReleaseDrawingPackageResponse>('drawingPkgRelease', {
    method: 'POST',
    body: { package_code: packageCode },
    config,
  });
}

export function buildStampedPdfDownloadUrl(
  packageCode: string,
  fileId: string,
  baseUrl = '/api',
): string {
  const qs = new URLSearchParams({
    package_code: packageCode,
    file_id: fileId,
  });
  return `${baseUrl.replace(/\/$/, '')}/plmWorkbench:drawingPkgDownload?${qs.toString()}`;
}

export async function downloadDrawingFileBlob(
  packageCode: string,
  fileId: string,
  config?: DrawingPkgApiClientConfig,
): Promise<{ blob: Blob; contentType: string }> {
  const url = buildStampedPdfDownloadUrl(packageCode, fileId, resolveEffectiveBaseUrl(config));
  const headers = buildAuthHeaders(config);
  const doFetch = config?.fetcher ?? fetch;
  const response = await doFetch(url, {
    method: 'GET',
    headers,
    credentials: 'same-origin',
  });

  if (!response.ok) {
    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { message: text };
      }
    }
    throw extractApiError(response.status, parsed, '下载受控图纸文件失败');
  }

  const blob = await response.blob();
  const contentType = response.headers.get('content-type') || blob.type || 'application/octet-stream';
  return { blob, contentType };
}

export function requestDrawingPreview(packageCode: string, fileId: string, query: URLSearchParams,
  signal: AbortSignal, config?: DrawingPkgApiClientConfig) {
  const url = buildStampedPdfDownloadUrl(packageCode, fileId, resolveEffectiveBaseUrl(config));
  return (config?.fetcher ?? fetch)(url + '&' + query, {
    method: 'GET', headers: buildAuthHeaders(config), credentials: 'same-origin', signal,
  });
}

registerTransport(setDrawingPkgApiClient);

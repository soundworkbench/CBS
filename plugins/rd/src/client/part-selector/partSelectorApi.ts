import type { APIClientLike } from '@nocobase/client';
import type {
  CompanyPart, ExternalPartRef, PartDetail, PartDuplicate, PartImportResult, PartSearchOptions, PartSearchResult,
} from '../../shared/part-selector';

export interface PartSelectorApi {
  search(keyword: string, options?: PartSearchOptions): Promise<PartSearchResult>;
  detail(sapCode: string): Promise<PartDetail>;
  similar(sapCode: string, parameterKeys: string[]): Promise<CompanyPart[]>;
  checkDuplicate(ref: ExternalPartRef): Promise<PartDuplicate | null>;
  importNew(ref: ExternalPartRef): Promise<PartImportResult>;
  importAvl(ref: ExternalPartRef, sapCode: string): Promise<PartImportResult>;
}

function responseData<T>(body: T | { data: T }): T {
  return body && typeof body === 'object' && 'data' in body ? body.data : body as T;
}

function responseMessage(body: unknown, fallback: string): string {
  const value = body as { message?: unknown; error?: { message?: unknown }; errors?: Array<{ message?: unknown }> } | null;
  const message = value?.error?.message ?? value?.message ?? value?.errors?.[0]?.message;
  return typeof message === 'string' ? message : fallback;
}

export function createPartSelectorApi(client?: APIClientLike): PartSelectorApi {
  async function post<T>(action: string, data: object): Promise<T> {
    const url = `rdWorkbench:${action}`;
    if (client) {
      try {
        const response = await client.request({ url, method: 'post', data });
        return responseData(response.data as T);
      } catch (error) {
        const response = (error as { response?: { data?: unknown } })?.response;
        throw new Error(responseMessage(response?.data, '器件选型请求失败，请重试'));
      }
    }
    const bearer = typeof window !== 'undefined' ? window.localStorage.getItem('NOCOBASE_TOKEN') : null;
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    const response = await fetch(`/api/${url}`, {
      method: 'POST', credentials: 'same-origin', headers, body: JSON.stringify(data),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(responseMessage(payload, '器件选型请求失败，请重试'));
    return responseData<T>(payload);
  }

  return {
    search: (keyword, options) => post('partSelectorSearch', { keyword, ...options }),
    detail: (sapCode) => post('partSelectorDetail', { sapCode }),
    similar: (sapCode, parameterKeys) => post('partFindSimilarByParams', { sapCode, parameterKeys }),
    checkDuplicate: (ref) => post('partSelectorCheckDuplicate', ref),
    importNew: (ref) => post('importAsNewPartRequest', ref),
    importAvl: (ref, sapCode) => post('importAsAvlCandidate', { ...ref, sapCode }),
  };
}

export const partSelectorApi = createPartSelectorApi();

export function partDetailHash(sapCode: string): string {
  return `#plm/parts/${encodeURIComponent(sapCode)}`;
}

export function parsePartDetailHash(hash: string): string | null {
  const match = /^#plm\/parts\/([^/]+)$/.exec(hash);
  if (!match) return null;
  try {
    const code = decodeURIComponent(match[1]);
    return code.length <= 120 && /^[\p{L}\p{N}][\p{L}\p{N} ._/+()#-]*$/u.test(code) ? code : null;
  } catch {
    return null;
  }
}

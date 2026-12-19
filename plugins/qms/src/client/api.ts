import type { QmsCapabilities } from '../shared/roles';

export interface QmsAccessProfile {
  readonly userId: string;
  readonly roleLabel: string;
  readonly capabilities: QmsCapabilities;
  readonly canAccess: boolean;
}

export interface QmsBlueprintPayload {
  readonly html: string;
}

export class QmsClientApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'QmsClientApiError';
    this.status = status;
    this.code = code;
  }
}

async function parseErrorResponse(response: Response): Promise<QmsClientApiError> {
  try {
    const payload = (await response.json()) as {
      error?: { code?: string; message?: string };
      code?: string;
      message?: string;
    };
    const code = String(payload?.error?.code ?? payload?.code ?? 'REQUEST_FAILED');
    const message = String(
      payload?.error?.message ?? payload?.message ?? '请求未能完成，请稍后重试',
    );
    return new QmsClientApiError(response.status, code, message);
  } catch {
    const fallback =
      response.status === 401
        ? '请先登录后再访问质量工作台'
        : response.status === 403
          ? '当前账号暂无访问该内容的权限'
          : '服务暂时不可用，请稍后重试';
    return new QmsClientApiError(response.status, 'REQUEST_FAILED', fallback);
  }
}

export async function fetchQmsAccess(signal?: AbortSignal): Promise<QmsAccessProfile> {
  const response = await fetch('/api/qmsWorkbench:access', {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const data = (await response.json()) as QmsAccessProfile;
  return data;
}

export async function fetchQmsSystemBlueprint(signal?: AbortSignal): Promise<QmsBlueprintPayload> {
  const response = await fetch('/api/qmsWorkbench:systemBlueprint', {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const data = (await response.json()) as QmsBlueprintPayload;
  if (!data || typeof data.html !== 'string' || !data.html.trim()) {
    throw new QmsClientApiError(502, 'INVALID_BLUEPRINT', '系统蓝图返回内容为空，请稍后重试');
  }
  return data;
}

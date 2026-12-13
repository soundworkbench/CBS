import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { IntelIntakeError } from './errors';
import {
  assertNoIntelFormulaInjection,
  assertNoIntelPii,
  INSIGHT_MAX_IMPORT_ROWS,
  normalizeAndGuardIntelItems,
  parseControlledIntelBatch,
  parseIntelCsvText,
  type NormalizedIntelImportItem,
} from './import-guards';
import {
  createSsrfSafeLookup,
  defaultDnsLookup,
  INSIGHT_FETCH_TIMEOUT_MS,
  INSIGHT_MAX_RESPONSE_BYTES,
  isExplicitLoopbackHost,
  isLoopbackIp,
  isPrivateOrRestrictedIp,
  resolveAndAssertPublicIps,
  validateInsightEndpointTarget,
  validateInsightEndpointUrl,
  validateSafeSourceUrl,
  type DnsLookupFn,
  type InsightAdapterEnv,
  type ValidatedInsightTarget,
} from './ssrf-guard';

export {
  assertNoIntelFormulaInjection,
  assertNoIntelPii,
  createSsrfSafeLookup,
  INSIGHT_FETCH_TIMEOUT_MS,
  INSIGHT_MAX_IMPORT_ROWS,
  INSIGHT_MAX_RESPONSE_BYTES,
  isExplicitLoopbackHost,
  isLoopbackIp,
  isPrivateOrRestrictedIp,
  normalizeAndGuardIntelItems,
  parseControlledIntelBatch,
  parseIntelCsvText,
  resolveAndAssertPublicIps,
  validateInsightEndpointTarget,
  validateInsightEndpointUrl,
  validateSafeSourceUrl,
  type DnsLookupFn,
  type InsightAdapterEnv,
  type NormalizedIntelImportItem,
  type ValidatedInsightTarget,
};

export interface InsightAdapterDeps {
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  env?: InsightAdapterEnv;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface InsightFetchOutput {
  configured: boolean;
  endpointHost: string | null;
  items: NormalizedIntelImportItem[];
  message: string;
}

function makeTimeoutError(timeoutMs: number): IntelIntakeError {
  return new IntelIntakeError('UPSTREAM_TIMEOUT', 504, `上游洞察中心只读拉取超时（>${timeoutMs}ms）`);
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal, timeoutMs: number): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(makeTimeoutError(timeoutMs));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(makeTimeoutError(timeoutMs));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<string> {
  if (signal.aborted) throw makeTimeoutError(timeoutMs);

  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new IntelIntakeError(
        'UPSTREAM_RESPONSE_TOO_LARGE',
        502,
        `上游洞察中心响应体积 (${declared}B) 超过 2MB 上限，已中止读取`,
      );
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        let step: ReadableStreamReadResult<Uint8Array>;
        try {
          step = await raceWithAbort(reader.read(), signal, timeoutMs);
        } catch (err) {
          await reader.cancel('Upstream read timed out').catch(() => undefined);
          throw err;
        }
        if (step.done) break;
        if (step.value) {
          total += step.value.byteLength;
          if (total > maxBytes) {
            await reader.cancel('Response exceeded 2MB safety cap').catch(() => undefined);
            throw new IntelIntakeError(
              'UPSTREAM_RESPONSE_TOO_LARGE',
              502,
              '上游洞察中心流式响应体积超过 2MB 安全上限，已中止读取',
            );
          }
          chunks.push(step.value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
  }

  const text = await raceWithAbort(response.text(), signal, timeoutMs);
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new IntelIntakeError(
      'UPSTREAM_RESPONSE_TOO_LARGE',
      502,
      '上游洞察中心响应体积超过 2MB 安全上限',
    );
  }
  return text;
}

/**
 * Native Node `http`/`https` GET transport with connect-time `createSsrfSafeLookup`
 * pinned directly into socket creation (defeating DNS rebinding), TLS SNI preserved,
 * 3xx redirects strictly blocked, 2MB body cap, and end-to-end AbortSignal timeout.
 */
function pinnedNodeHttpGet(
  url: URL,
  headers: Record<string, string>,
  opts: {
    dnsLookup: DnsLookupFn;
    allowLoopback: boolean;
    requireLoopbackOnly: boolean;
    maxBytes: number;
    signal: AbortSignal;
    timeoutMs: number;
  },
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal.aborted) {
      reject(makeTimeoutError(opts.timeoutMs));
      return;
    }

    let settled = false;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      opts.signal.removeEventListener('abort', onAbort);
      reject(err);
    };
    const finishOk = (res: { status: number; text: string }) => {
      if (settled) return;
      settled = true;
      opts.signal.removeEventListener('abort', onAbort);
      resolve(res);
    };

    const isHttps = url.protocol === 'https:';
    const cleanHost = url.hostname.replace(/^\[|\]$/g, '');
    const enforceLoopbackOnly = opts.requireLoopbackOnly || !isHttps;
    const lookup = createSsrfSafeLookup(opts.dnsLookup, opts.allowLoopback, enforceLoopbackOnly);
    const requestOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname: cleanHost,
      port: url.port ? Number(url.port) : isHttps ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      // Isolate from process-wide keep-alive globalAgent so idle sockets can NEVER bypass lookup
      agent: false,
      headers: {
        ...headers,
        Connection: 'close',
      },
      lookup,
      ...(isHttps && net.isIP(cleanHost) === 0 ? { servername: cleanHost } : {}),
    };

    const req = (isHttps ? https.request : http.request)(requestOptions, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.destroy();
        finishErr(
          new IntelIntakeError('SSRF_REDIRECT_BLOCKED', 502, '上游洞察中心返回重定向，已按 SSRF 护栏拦截'),
        );
        return;
      }

      const contentLen = res.headers['content-length'];
      if (typeof contentLen === 'string') {
        const declared = Number.parseInt(contentLen, 10);
        if (Number.isFinite(declared) && declared > opts.maxBytes) {
          res.destroy();
          finishErr(
            new IntelIntakeError(
              'UPSTREAM_RESPONSE_TOO_LARGE',
              502,
              `上游洞察中心响应体积 (${declared}B) 超过 2MB 上限，已中止读取`,
            ),
          );
          return;
        }
      }

      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.byteLength;
        if (total > opts.maxBytes) {
          res.destroy();
          finishErr(
            new IntelIntakeError(
              'UPSTREAM_RESPONSE_TOO_LARGE',
              502,
              '上游洞察中心流式响应体积超过 2MB 安全上限，已中止读取',
            ),
          );
          return;
        }
        chunks.push(buf);
      });
      res.on('end', () => {
        finishOk({ status, text: Buffer.concat(chunks).toString('utf8') });
      });
      res.on('error', (err) => {
        if (opts.signal.aborted) {
          finishErr(makeTimeoutError(opts.timeoutMs));
        } else {
          finishErr(
            new IntelIntakeError('UPSTREAM_FETCH_FAILED', 502, `上游响应流读取失败：${err.message}`),
          );
        }
      });
    });

    const onAbort = () => {
      req.destroy();
      finishErr(makeTimeoutError(opts.timeoutMs));
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });

    req.on('error', (err) => {
      if (err instanceof IntelIntakeError) {
        finishErr(err);
      } else if (opts.signal.aborted) {
        finishErr(makeTimeoutError(opts.timeoutMs));
      } else {
        finishErr(
          new IntelIntakeError(
            'UPSTREAM_FETCH_FAILED',
            502,
            `上游洞察中心拉取失败（可能存在非法重定向或网络不可达）：${err.message}`,
          ),
        );
      }
    });
    req.end();
  });
}

/**
 * Read-only upstream Insight Center HTTP/MCP fetch adapter.
 * When `INSIGHT_CENTER_ENDPOINT` is not configured, honestly degrades with `{ configured: false, items: [] }`
 * and NEVER fabricates external data.
 */
export async function fetchFromInsightCenter(
  options: { limit?: number } = {},
  deps: InsightAdapterDeps = {},
): Promise<InsightFetchOutput> {
  const env = deps.env ?? process.env;
  const rawEndpoint = String(env.INSIGHT_CENTER_ENDPOINT ?? '').trim();
  if (!rawEndpoint) {
    return {
      configured: false,
      endpointHost: null,
      items: [],
      message: '未配置上游洞察中心只读端点（INSIGHT_CENTER_ENDPOINT），未拉取外部数据',
    };
  }

  const dnsLookup = deps.dnsLookup ?? defaultDnsLookup;
  const validatedTarget = await validateInsightEndpointTarget(rawEndpoint, env, dnsLookup);
  const validatedUrl = validatedTarget.url;
  const allowLoopbackAtConnect = validatedTarget.allowLoopbackAtConnect;
  const requireLoopbackOnly = validatedTarget.requireLoopbackOnly || validatedUrl.protocol === 'http:';
  if (options.limit && Number.isInteger(options.limit) && options.limit > 0) {
    validatedUrl.searchParams.set('limit', String(Math.min(options.limit, INSIGHT_MAX_IMPORT_ROWS)));
  }

  const timeoutMs = deps.timeoutMs ?? INSIGHT_FETCH_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? INSIGHT_MAX_RESPONSE_BYTES;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'SoundWorkbench-RD-Workbench-IntelAdapter/1.0 (read-only)',
  };
  const token = String(env.INSIGHT_CENTER_TOKEN ?? '').trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('INSIGHT_FETCH_TIMEOUT')), timeoutMs);

  let rawText: string;
  try {
    if (deps.fetchImpl) {
      let response: Response;
      try {
        response = await deps.fetchImpl(validatedUrl.toString(), {
          method: 'GET',
          headers,
          redirect: 'error',
          signal: controller.signal,
        });
      } catch (err: any) {
        if (
          controller.signal.aborted ||
          err?.name === 'AbortError' ||
          /timeout/i.test(String(err?.message ?? ''))
        ) {
          throw makeTimeoutError(timeoutMs);
        }
        throw new IntelIntakeError(
          'UPSTREAM_FETCH_FAILED',
          502,
          `上游洞察中心拉取失败（可能存在非法重定向或网络不可达）：${err instanceof Error ? err.message : '未知错误'}`,
        );
      }

      if (response.status >= 300 && response.status < 400) {
        throw new IntelIntakeError('SSRF_REDIRECT_BLOCKED', 502, '上游洞察中心返回重定向，已按 SSRF 护栏拦截');
      }
      if (!response.ok) {
        throw new IntelIntakeError(
          'UPSTREAM_HTTP_ERROR',
          502,
          `上游洞察中心返回异常状态码 HTTP ${response.status}`,
        );
      }
      rawText = await readResponseTextWithLimit(response, maxBytes, controller.signal, timeoutMs);
    } else {
      const res = await pinnedNodeHttpGet(validatedUrl, headers, {
        dnsLookup,
        allowLoopback: allowLoopbackAtConnect,
        requireLoopbackOnly,
        maxBytes,
        signal: controller.signal,
        timeoutMs,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new IntelIntakeError(
          'UPSTREAM_HTTP_ERROR',
          502,
          `上游洞察中心返回异常状态码 HTTP ${res.status}`,
        );
      }
      rawText = res.text;
    }
  } finally {
    // Timer stays active through the ENTIRE response body read (anti-slowloris)
    clearTimeout(timer);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new IntelIntakeError('UPSTREAM_INVALID_JSON', 502, '上游洞察中心返回内容不是合法 JSON');
  }

  const rawArray = Array.isArray(parsedJson)
    ? parsedJson
    : Array.isArray((parsedJson as any)?.items)
      ? (parsedJson as any).items
      : Array.isArray((parsedJson as any)?.data)
        ? (parsedJson as any).data
        : null;

  if (!rawArray) {
    throw new IntelIntakeError('UPSTREAM_INVALID_SHAPE', 502, '上游洞察中心响应缺少有效数组载荷');
  }

  const rows = rawArray.filter(
    (item: unknown): item is Record<string, unknown> =>
      Boolean(item) && typeof item === 'object' && !Array.isArray(item),
  );
  const items = normalizeAndGuardIntelItems([], rows, 'insight_center_mcp', '上游洞察中心同步');

  return {
    configured: true,
    endpointHost: validatedUrl.host,
    items,
    message: `已从洞察中心（${validatedUrl.host}）拉取 ${items.length} 条情报`,
  };
}

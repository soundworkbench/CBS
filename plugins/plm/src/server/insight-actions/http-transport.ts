import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { createSsrfSafeLookup, type DnsLookupFn } from '../intel-intake/ssrf-guard';
import { InsightActionsError } from './errors';

export function makeTimeoutError(timeoutMs: number): InsightActionsError {
  return new InsightActionsError(
    'UPSTREAM_TIMEOUT',
    504,
    `洞察中心 Data API 请求超时（>${timeoutMs}ms）`,
  );
}

export function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal, timeoutMs: number): Promise<T> {
  if (signal.aborted) return Promise.reject(makeTimeoutError(timeoutMs));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(makeTimeoutError(timeoutMs));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

export async function readResponseWithLimit(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<string> {
  const declaredLen = response.headers?.get?.('content-length');
  if (declaredLen) {
    const parsed = Number.parseInt(declaredLen, 10);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      throw new InsightActionsError(
        'UPSTREAM_RESPONSE_TOO_LARGE',
        502,
        `洞察中心响应体积 (${parsed}B) 超过 2 MiB 上限，已中止读取`,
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
          void reader.cancel().catch(() => undefined);
          throw err;
        }
        if (step.done) break;
        if (step.value) {
          total += step.value.byteLength;
          if (total > maxBytes) {
            void reader.cancel().catch(() => undefined);
            throw new InsightActionsError(
              'UPSTREAM_RESPONSE_TOO_LARGE',
              502,
              '洞察中心流式响应体积超过 2 MiB 安全上限，已中止读取',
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
    throw new InsightActionsError(
      'UPSTREAM_RESPONSE_TOO_LARGE',
      502,
      '洞察中心响应体积超过 2 MiB 上限',
    );
  }
  return text;
}

export function pinnedHttpGet(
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
    const lookup = createSsrfSafeLookup(
      opts.dnsLookup,
      opts.allowLoopback,
      opts.requireLoopbackOnly || !isHttps,
    );
    const reqOpts: https.RequestOptions = {
      protocol: url.protocol,
      hostname: cleanHost,
      port: url.port ? Number(url.port) : isHttps ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      agent: false,
      headers: { ...headers, Connection: 'close' },
      lookup,
      ...(isHttps && net.isIP(cleanHost) === 0 ? { servername: cleanHost } : {}),
    };

    const req = (isHttps ? https.request : http.request)(reqOpts, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.destroy();
        finishErr(
          new InsightActionsError(
            'SSRF_REDIRECT_BLOCKED',
            502,
            '洞察中心返回 3xx 重定向，为防止令牌泄露与 SSRF 已拦截',
          ),
        );
        return;
      }
      const lenHeader = res.headers['content-length'];
      if (typeof lenHeader === 'string') {
        const declared = Number.parseInt(lenHeader, 10);
        if (Number.isFinite(declared) && declared > opts.maxBytes) {
          res.destroy();
          finishErr(
            new InsightActionsError(
              'UPSTREAM_RESPONSE_TOO_LARGE',
              502,
              `洞察中心响应体积 (${declared}B) 超过 2 MiB 上限，已中止读取`,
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
            new InsightActionsError(
              'UPSTREAM_RESPONSE_TOO_LARGE',
              502,
              '洞察中心流式响应体积超过 2 MiB 上限',
            ),
          );
          return;
        }
        chunks.push(buf);
      });
      res.on('end', () => finishOk({ status, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () =>
        finishErr(
          opts.signal.aborted
            ? makeTimeoutError(opts.timeoutMs)
            : new InsightActionsError('UPSTREAM_FETCH_FAILED', 502, '上游响应流失败'),
        ),
      );
    });

    const onAbort = () => {
      req.destroy();
      finishErr(makeTimeoutError(opts.timeoutMs));
    };
    opts.signal.addEventListener('abort', onAbort, { once: true });
    req.on('error', (err) => {
      if (err instanceof InsightActionsError) finishErr(err);
      else if (opts.signal.aborted) finishErr(makeTimeoutError(opts.timeoutMs));
      else {
        finishErr(
          new InsightActionsError('UPSTREAM_FETCH_FAILED', 502, '洞察中心连接失败'),
        );
      }
    });
    req.end();
  });
}

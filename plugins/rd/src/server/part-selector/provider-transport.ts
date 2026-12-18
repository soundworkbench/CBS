import { lookup } from 'node:dns';
import { Agent, request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { PartProvider } from '../../shared/part-selector';
import { object } from './projection';

const API_HOSTS: Record<PartProvider, readonly string[]> = {
  digikey: ['api.digikey.com', 'sandbox-api.digikey.com'],
  mouser: ['api.mouser.com'],
  lcsc: ['api.lcsc.com'],
};

export const MAX_PROVIDER_BYTES = 1024 * 1024;
const PROVIDER_TIMEOUT_MS = 5000;

export function providerUrl(provider: PartProvider, raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash
    || !API_HOSTS[provider].includes(url.hostname)) {
    throw new Error('外部接口地址核验失败');
  }
  return url;
}

const blocked = new BlockList();
for (const [range, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) blocked.addSubnet(range, prefix, 'ipv4');
blocked.addSubnet('2001::', 23, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');

const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

export function isPublicProviderAddress(address: string, family: number): boolean {
  if (isIP(address) !== family) return false;
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && globalIpv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

const directAgent = new Agent({
  keepAlive: false,
  maxSockets: 12,
  lookup(host, options, callback) {
    lookup(host, { all: true, family: options.family, hints: options.hints }, (error, addresses) => {
      const publicAddresses = addresses?.filter(({ address, family }) => isPublicProviderAddress(address, family));
      if (error || !publicAddresses?.length) {
        callback(error ?? new Error('外部接口地址核验失败'), '');
      } else if (options.all) {
        callback(null, publicAddresses);
      } else {
        callback(null, publicAddresses[0].address, publicAddresses[0].family);
      }
    });
  },
});

export type ProviderTransport = (url: URL, options: {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
}) => Promise<{ status: number; headers?: Record<string, string | undefined>; body: AsyncIterable<Uint8Array> }>;

const directTransport: ProviderTransport = (url, options) => new Promise((resolve, reject) => {
  const req = request(url, {
    agent: directAgent,
    method: options.method,
    headers: { ...options.headers, 'Accept-Encoding': 'identity' },
    signal: options.signal,
  }, (res) => {
    const status = res.statusCode ?? 0;
    if (status < 200 || status >= 300 || Number(res.headers['content-length']) > MAX_PROVIDER_BYTES) {
      res.destroy();
      if (status === 429 || status === 430) {
        resolve({ status, headers: { 'retry-after': res.headers['retry-after'] }, body: res });
        return;
      }
      reject(new Error('外部接口响应核验失败'));
      return;
    }
    resolve({ status, body: res, headers: {
      'retry-after': res.headers['retry-after'],
      'x-ratelimit-remaining': res.headersDistinct['x-ratelimit-remaining']?.[0],
      'x-ratelimit-reset': res.headersDistinct['x-ratelimit-reset']?.[0],
    } });
  });
  req.on('error', reject);
  req.end(options.body);
});

export async function providerResponse(
  provider: PartProvider,
  rawUrl: string,
  options: Omit<Parameters<ProviderTransport>[1], 'signal'>,
  transport = directTransport,
  timeoutMs = PROVIDER_TIMEOUT_MS,
) {
  const url = providerUrl(provider, rawUrl);
  const controller = new AbortController();
  const timeoutError = new Error('外部接口请求超时');
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = async () => {
      const res = await transport(url, { ...options, signal: controller.signal });
      if (res.status === 429 || res.status === 430) {
        return { status: res.status, headers: res.headers ?? {}, bytes: Buffer.alloc(0) };
      }
      if (res.status < 200 || res.status >= 300) throw new Error('外部接口响应核验失败');
      const chunks: Uint8Array[] = [];
      let total = 0;
      for await (const chunk of res.body) {
        total += chunk.byteLength;
        if (total > MAX_PROVIDER_BYTES) {
          controller.abort();
          throw new Error('外部接口响应超出上限');
        }
        chunks.push(chunk);
      }
      return { status: res.status, headers: res.headers ?? {}, bytes: Buffer.concat(chunks, total) };
    };
    return await Promise.race([
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(timeoutError);
        }, timeoutMs);
      }),
      response(),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

export async function providerJson(...args: Parameters<typeof providerResponse>): Promise<Record<string, unknown>> {
  const res = await providerResponse(...args);
  if (res.status >= 300) throw new Error('外部接口响应核验失败');
  return object(JSON.parse(res.bytes.toString('utf8')));
}

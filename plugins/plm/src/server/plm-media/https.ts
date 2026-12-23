import { lookup } from 'node:dns';
import { request } from 'node:https';
import { isPublicProviderAddress } from '../part-selector/provider-transport';
import { MAX_BYTES, raster } from './raster';

export class CatalogRateLimit extends Error {}

export type Http = (url: URL, options: {
  headers: Record<string, string>; body?: string; limit: number;
}) => Promise<{ status: number; headers: Record<string, string | undefined>; bytes: Buffer }>;

// Resolve once at socket connection, never follow redirects or use a shared/proxy agent.
export const directHttps: Http = (url, options) => new Promise((resolve, reject) => {
  const req = request(url, {
    method: options.body === undefined ? 'GET' : 'POST', agent: false,
    signal: AbortSignal.timeout(8000), headers: { ...options.headers, 'Accept-Encoding': 'identity' },
    lookup(host, opts, cb) {
      lookup(host, { all: true, family: opts.family }, (error, addresses) => {
        if (error || !addresses?.length || !addresses.every(a => isPublicProviderAddress(a.address, a.family))) {
          cb(new Error('目录地址不可用'), '');
        } else if (opts.all) cb(null, addresses);
        else cb(null, addresses[0].address, addresses[0].family);
      });
    },
  }, async res => {
    try {
      const status = res.statusCode ?? 0;
      if ((status >= 300 && status < 400 && status !== 304) || Number(res.headers['content-length']) > options.limit) {
        throw new Error('目录响应不符合要求');
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of res) {
        size += chunk.length;
        if (size > options.limit) throw new Error('目录响应过大');
        chunks.push(chunk);
      }
      resolve({ status, bytes: Buffer.concat(chunks), headers: Object.fromEntries(
        Object.entries(res.headers).filter(([,v]) => typeof v === 'string')) as Record<string,string> });
    } catch (error) {
      res.destroy();
      reject(error);
    }
  });
  req.on('error', reject);
  req.end(options.body);
});

const officialHosts = ['digikey.com', 'mouser.com', 'lcsc.com'];
export function officialPhoto(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      !officialHosts.some(domain => url.hostname.endsWith('.' + domain))) return null;
    return url.href;
  } catch { return null; }
}

export async function fetchPhoto(raw: string, http: Http = directHttps) {
  const url = officialPhoto(raw);
  if (!url) throw new Error('图片来源未授权');
  const result = await http(new URL(url), { headers: {}, limit: MAX_BYTES });
  if (result.status === 429 || result.status === 430) throw new CatalogRateLimit();
  if (result.status !== 200) throw new Error('图片下载失败');
  return raster(result.bytes, result.headers['content-type'] ?? '');
}

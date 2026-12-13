import { lookup as nodeDnsLookup } from 'node:dns/promises';
import net from 'node:net';
import { IntelIntakeError } from './errors';

export const INSIGHT_FETCH_TIMEOUT_MS = 5_000;
export const INSIGHT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2MB

const DEFAULT_ALLOWED_HOSTS = ['example.com'] as const;

const BLOCKED_META_HOSTNAMES = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  '169.254.169.254',
]);

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export interface InsightAdapterEnv {
  INSIGHT_CENTER_ENDPOINT?: string;
  INSIGHT_CENTER_TOKEN?: string;
  INSIGHT_CENTER_ALLOWED_HOSTS?: string;
  INSIGHT_CENTER_ALLOW_LOCALHOST?: string;
}

export function defaultDnsLookup(
  hostname: string,
): Promise<Array<{ address: string; family: number }>> {
  return nodeDnsLookup(hostname, { all: true, verbatim: true });
}

function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number.parseInt(part, 10);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

/**
 * Expands any valid IPv6 string (including `::` shorthand and trailing IPv4 dotted-quads
 * like `::ffff:127.0.0.1` or `64:ff9b::169.254.169.254`) into 8 canonical 16-bit hextets.
 */
function expandIpv6Hextets(ip: string): number[] | null {
  const zoneIdx = ip.indexOf('%');
  const raw = (zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip).toLowerCase();
  if (!raw) return null;

  let normalized = raw;
  const lastColon = raw.lastIndexOf(':');
  if (lastColon >= 0 && raw.slice(lastColon + 1).includes('.')) {
    const oct = parseIpv4Octets(raw.slice(lastColon + 1));
    if (!oct) return null;
    const hi = ((oct[0] << 8) | oct[1]).toString(16);
    const lo = ((oct[2] << 8) | oct[3]).toString(16);
    normalized = `${raw.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseGroups = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(':');
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(Number.parseInt(p, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseGroups(doubleColonParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseGroups(doubleColonParts[0]!);
  const right = parseGroups(doubleColonParts[1]!);
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function hextetsToIpv4(h6: number, h7: number): string {
  return `${(h6 >> 8) & 0xff}.${h6 & 0xff}.${(h7 >> 8) & 0xff}.${h7 & 0xff}`;
}

export function isLoopbackIp(ip: string): boolean {
  const clean = stripBrackets(ip.trim()).toLowerCase();
  if (net.isIPv6(clean)) {
    const h = expandIpv6Hextets(clean);
    if (!h) return false;
    // ::1
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] === 1) {
      return true;
    }
    // ::ffff:127.0.0.0/104
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
      return ((h[6]! >> 8) & 0xff) === 127;
    }
    return false;
  }
  const oct = parseIpv4Octets(clean);
  return oct !== null && oct[0] === 127;
}

/**
 * Classifies whether an IPv4 or IPv6 address (including IPv6 transition/tunnel prefixes:
 * NAT64 `64:ff9b::/96`, deprecated IPv4-compatible `::/96`, 6to4 `2002::/16`, Teredo `2001::/32`,
 * IPv4-mapped `::ffff:0:0/96`, IPv4-translated `::ffff:0:0:0/96`) is private or restricted.
 */
export function isPrivateOrRestrictedIp(ip: string, allowLoopback = false): boolean {
  const clean = stripBrackets(ip.trim()).toLowerCase();
  if (!clean) return true;

  if (net.isIPv6(clean)) {
    const h = expandIpv6Hextets(clean);
    if (!h) return true;
    const [h0, h1, h2, h3, h4, h5, h6, h7] = h as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];

    // :: unspecified
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 && h6 === 0 && h7 === 0) {
      return true;
    }
    // ::1 loopback
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 && h6 === 0 && h7 === 1) {
      return !allowLoopback;
    }
    // ::ffff:0:0/96 IPv4-mapped
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
      return isPrivateOrRestrictedIp(hextetsToIpv4(h6, h7), allowLoopback);
    }
    // ::/96 deprecated IPv4-compatible (e.g. ::7f00:1) & ::ffff:0:0:0/96 IPv4-translated
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true;
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) return true;
    // 64:ff9b::/96 & 64:ff9b:1::/48 NAT64 prefixes
    if (h0 === 0x0064 && h1 === 0xff9b) return true;
    // 100::/64 Discard-Only
    if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
    // 2001::/32 Teredo & 2001:db8::/32 Documentation
    if (h0 === 0x2001 && (h1 === 0x0000 || h1 === 0x0db8)) return true;
    // 2002::/16 6to4
    if (h0 === 0x2002) return true;
    // fc00::/7 Unique Local, fe80::/10 Link-Local, fec0::/10 Site-Local, ff00::/8 Multicast
    if ((h0 & 0xfe00) === 0xfc00) return true;
    if ((h0 & 0xffc0) === 0xfe80) return true;
    if ((h0 & 0xffc0) === 0xfec0) return true;
    if ((h0 & 0xff00) === 0xff00) return true;

    return false;
  }

  const oct = parseIpv4Octets(clean);
  if (!oct) return true;
  const [a, b] = oct;

  if (a === 169 && b === 254) return true;
  if (a === 127) return !allowLoopback;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function parseAllowedHosts(env?: InsightAdapterEnv): string[] {
  const raw = String(env?.INSIGHT_CENTER_ALLOWED_HOSTS ?? '').trim();
  if (!raw) return [...DEFAULT_ALLOWED_HOSTS];
  const hosts = raw
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/^\*\./, ''))
    .filter(Boolean);
  return hosts.length > 0 ? hosts : [...DEFAULT_ALLOWED_HOSTS];
}

function isHostInAllowlist(hostname: string, allowlist: readonly string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowlist.some((allowed) => lower === allowed || lower.endsWith(`.${allowed}`));
}

/**
 * Validates `source_url` stored on `rd_intel_signals`: strictly `https://` public URL or empty/null.
 */
export function validateSafeSourceUrl(rawUrl: unknown): string | null {
  if (rawUrl === undefined || rawUrl === null) return null;
  if (typeof rawUrl !== 'string') {
    throw new IntelIntakeError('INVALID_SOURCE_URL', 400, '来源链接必须是合法的 HTTPS 字符串');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.length > 1024) {
    throw new IntelIntakeError('INVALID_SOURCE_URL', 400, '来源链接长度不能超过 1024 字符');
  }
  if (/[\r\n\t\0]/.test(trimmed)) {
    throw new IntelIntakeError('INVALID_SOURCE_URL', 400, '来源链接包含非法控制字符');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new IntelIntakeError('INVALID_SOURCE_URL', 400, '来源链接格式无效，仅允许 https:// 协议');
  }

  if (parsed.protocol !== 'https:') {
    throw new IntelIntakeError(
      'INVALID_SOURCE_URL',
      400,
      `来源链接仅允许 https:// 协议，已拦截：${parsed.protocol}`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new IntelIntakeError('INVALID_SOURCE_URL', 400, '来源链接禁止携带嵌入式凭据');
  }

  const host = stripBrackets(parsed.hostname.toLowerCase());
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    BLOCKED_META_HOSTNAMES.has(host)
  ) {
    throw new IntelIntakeError(
      'SSRF_URL_BLOCKED',
      400,
      `来源链接目标主机 ${host || '(empty)'} 命中 SSRF 内网/元数据安全护栏，已拦截`,
    );
  }
  if (net.isIP(host) !== 0 && isPrivateOrRestrictedIp(host, false)) {
    throw new IntelIntakeError(
      'SSRF_URL_BLOCKED',
      400,
      `来源链接目标 IP ${host} 属于内网或元数据地址，已拦截`,
    );
  }
  return parsed.toString();
}

/**
 * Resolves and validates EVERY returned IP address against SSRF rules.
 * When `requireLoopbackOnly` is true (local HTTP/loopback debug targets), EVERY resolved
 * address MUST be an actual loopback IP (`127.0.0.0/8` or `::1`), rejecting both public IPs
 * and mixed `[loopback, non-loopback]` responses so plaintext HTTP never leaves loopback.
 */
export async function resolveAndAssertPublicIps(
  hostname: string,
  dnsLookup: DnsLookupFn,
  allowLoopback = false,
  requireLoopbackOnly = false,
): Promise<Array<{ address: string; family: number }>> {
  const cleanHost = stripBrackets(hostname.trim()).toLowerCase();
  const ipVer = net.isIP(cleanHost);
  if (ipVer !== 0) {
    if (requireLoopbackOnly) {
      if (!isLoopbackIp(cleanHost)) {
        throw new IntelIntakeError(
          'SSRF_LOOPBACK_ONLY_VIOLATION',
          400,
          `本地联调模式仅允许连接真实回环地址，已拦截非回环 IP (${cleanHost})`,
        );
      }
      return [{ address: cleanHost, family: ipVer }];
    }
    if (isPrivateOrRestrictedIp(cleanHost, allowLoopback && isLoopbackIp(cleanHost))) {
      throw new IntelIntakeError(
        'SSRF_DNS_REBIND_BLOCKED',
        400,
        `目标 IP (${cleanHost}) 属于受限内网/元数据地址，已拦截`,
      );
    }
    return [{ address: cleanHost, family: ipVer }];
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dnsLookup(cleanHost);
  } catch {
    throw new IntelIntakeError(
      'INSIGHT_ENDPOINT_DNS_FAILED',
      502,
      `上游洞察中心域名 ${cleanHost} DNS 解析失败，拒绝回退放行`,
    );
  }
  if (!Array.isArray(resolved) || resolved.length === 0) {
    throw new IntelIntakeError(
      'INSIGHT_ENDPOINT_DNS_FAILED',
      502,
      `上游洞察中心域名 ${cleanHost} 未返回任何有效解析地址`,
    );
  }

  for (const record of resolved) {
    if (requireLoopbackOnly) {
      if (!isLoopbackIp(record.address)) {
        throw new IntelIntakeError(
          'SSRF_LOOPBACK_ONLY_VIOLATION',
          400,
          `本地联调目标 ${cleanHost} 解析到非回环 IP (${record.address})，禁止明文 HTTP 外发，已拦截`,
        );
      }
      continue;
    }
    if (isPrivateOrRestrictedIp(record.address, allowLoopback && isLoopbackIp(record.address))) {
      throw new IntelIntakeError(
        'SSRF_DNS_REBIND_BLOCKED',
        400,
        `上游域名 ${cleanHost} 解析到受限内网/元数据 IP (${record.address})，已拦截`,
      );
    }
  }
  return resolved;
}

/**
 * Creates a connect-time Node `net.LookupFunction` that runs SSRF IP validation on EVERY
 * TCP socket dial, preventing DNS rebinding between URL validation and socket connection.
 */
export function createSsrfSafeLookup(
  dnsLookup: DnsLookupFn = defaultDnsLookup,
  allowLoopback = false,
  requireLoopbackOnly = false,
): net.LookupFunction {
  return (hostname, options, callback) => {
    const opts = typeof options === 'object' && options !== null ? options : {};
    const wantAll = Boolean((opts as { all?: boolean }).all);
    const requestedFamily = (opts as { family?: number }).family;

    void resolveAndAssertPublicIps(hostname, dnsLookup, allowLoopback, requireLoopbackOnly).then(
      (records) => {
        const filtered =
          requestedFamily === 4 || requestedFamily === 6
            ? records.filter((r) => r.family === requestedFamily)
            : records;
        const chosen = filtered.length > 0 ? filtered : records;
        if (wantAll) {
          (callback as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
            null,
            chosen,
          );
        } else {
          const first = chosen[0]!;
          (callback as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
            null,
            first.address,
            first.family,
          );
        }
      },
      (err) => {
        (callback as (err: Error) => void)(err instanceof Error ? err : new Error(String(err)));
      },
    );
  };
}

export function isExplicitLoopbackHost(hostname: string): boolean {
  const clean = stripBrackets(hostname.trim()).toLowerCase();
  if (!clean) return false;
  if (clean === 'localhost' || clean.endsWith('.localhost')) return true;
  return net.isIP(clean) !== 0 && isLoopbackIp(clean);
}

export interface ValidatedInsightTarget {
  url: URL;
  /**
   * True ONLY when `INSIGHT_CENTER_ALLOW_LOCALHOST=true` AND the target URL itself
   * explicitly names a loopback host (`localhost` / `*.localhost` / `127.*` / `[::1]`).
   * Public allowlisted domains NEVER receive loopback exemption at connect time.
   */
  allowLoopbackAtConnect: boolean;
  /**
   * True for explicit loopback/HTTP debug targets: connect-time lookup MUST reject
   * any non-loopback or mixed resolution so plaintext HTTP never exits loopback.
   */
  requireLoopbackOnly: boolean;
}

/**
 * Validates upstream `INSIGHT_CENTER_ENDPOINT` with strict SSRF guardrails and returns
 * target-scoped connect policy so public domains never inherit loopback exemption.
 */
export async function validateInsightEndpointTarget(
  rawEndpoint: string,
  env: InsightAdapterEnv = process.env,
  dnsLookup: DnsLookupFn = defaultDnsLookup,
): Promise<ValidatedInsightTarget> {
  const trimmed = rawEndpoint.trim();
  if (!trimmed || /[\r\n\t\0]/.test(trimmed)) {
    throw new IntelIntakeError('SSRF_ENDPOINT_BLOCKED', 400, '上游洞察中心端点 URL 非法');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new IntelIntakeError('SSRF_ENDPOINT_BLOCKED', 400, '上游洞察中心端点 URL 解析失败');
  }

  if (parsed.username || parsed.password) {
    throw new IntelIntakeError('SSRF_ENDPOINT_BLOCKED', 400, '上游端点禁止包含嵌入式账号密码');
  }

  const allowLocalhostEnv = String(env.INSIGHT_CENTER_ALLOW_LOCALHOST ?? '').toLowerCase() === 'true';
  const host = stripBrackets(parsed.hostname.toLowerCase());
  const isExplicitLoopback = isExplicitLoopbackHost(host);
  const allowLoopbackAtConnect = allowLocalhostEnv && isExplicitLoopback;

  if (parsed.protocol !== 'https:') {
    if (!(allowLoopbackAtConnect && parsed.protocol === 'http:')) {
      throw new IntelIntakeError(
        'SSRF_ENDPOINT_BLOCKED',
        400,
        `上游洞察中心端点仅允许 https:// 协议，已拦截 ${parsed.protocol}`,
      );
    }
  }

  if (BLOCKED_META_HOSTNAMES.has(host) || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new IntelIntakeError(
      'SSRF_ENDPOINT_BLOCKED',
      400,
      `上游洞察中心端点主机 ${host} 命中元数据/内网域护栏，已拦截`,
    );
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrRestrictedIp(host, allowLoopbackAtConnect)) {
      throw new IntelIntakeError(
        'SSRF_ENDPOINT_BLOCKED',
        400,
        `上游洞察中心端点 IP ${host} 命中 SSRF 内网/元数据黑名单，已拦截`,
      );
    }
    if (!allowLoopbackAtConnect && !isHostInAllowlist(host, parseAllowedHosts(env))) {
      throw new IntelIntakeError(
        'SSRF_HOST_NOT_ALLOWED',
        400,
        `上游洞察中心端点主机 ${host} 不在受控白名单域名内，已拦截`,
      );
    }
    return {
      url: parsed,
      allowLoopbackAtConnect,
      requireLoopbackOnly: allowLoopbackAtConnect || parsed.protocol === 'http:',
    };
  }

  if (host === 'localhost' || host.endsWith('.localhost')) {
    if (!allowLoopbackAtConnect) {
      throw new IntelIntakeError(
        'SSRF_ENDPOINT_BLOCKED',
        400,
        '上游洞察中心端点禁止指向 localhost（未启用受控本地联调开关）',
      );
    }
    await resolveAndAssertPublicIps(host, dnsLookup, true, true);
    return { url: parsed, allowLoopbackAtConnect: true, requireLoopbackOnly: true };
  }

  const allowlist = parseAllowedHosts(env);
  if (!isHostInAllowlist(host, allowlist)) {
    throw new IntelIntakeError(
      'SSRF_HOST_NOT_ALLOWED',
      400,
      `上游洞察中心端点域名 ${host} 不在受控白名单内（允许：${allowlist.join(', ')}）`,
    );
  }

  // Public allowlisted domains MUST NEVER resolve to loopback/private IPs
  await resolveAndAssertPublicIps(host, dnsLookup, false, false);
  return { url: parsed, allowLoopbackAtConnect: false, requireLoopbackOnly: false };
}

/**
 * Validates upstream `INSIGHT_CENTER_ENDPOINT` with strict SSRF guardrails:
 * HTTPS-only (unless controlled localhost env override for explicit loopback target only),
 * host allowlist, private/metadata/IPv6-transition IP block, and DNS resolution verification.
 */
export async function validateInsightEndpointUrl(
  rawEndpoint: string,
  env: InsightAdapterEnv = process.env,
  dnsLookup: DnsLookupFn = defaultDnsLookup,
): Promise<URL> {
  const target = await validateInsightEndpointTarget(rawEndpoint, env, dnsLookup);
  return target.url;
}

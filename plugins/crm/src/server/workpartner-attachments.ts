import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { LeadError, strictInput } from './lead-input';

export interface PartnerAttachment {
  url: string;
  name: string | null;
}

export interface StoredAttachment {
  reference: string;
  type: string;
}

// Reserved. An implementation exchanges the links for short-lived signed ones, checks each with checkedSource and
// copies the content through serverAttachments. Until the upstream signer exists, nothing is wired here.
export type AttachmentTransfer = (files: PartnerAttachment[], userId: string) => Promise<StoredAttachment[]>;

export function parseAttachments(raw: unknown): PartnerAttachment[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 10) throw new LeadError(400, 'INVALID_ARGUMENTS');
  return raw.map(item => {
    const { url, name = null } = strictInput(item, ['url', 'name']);
    if (typeof url !== 'string' || url.length > 2_048 || (name !== null && (typeof name !== 'string' || name.length > 200))) {
      throw new LeadError(400, 'INVALID_ARGUMENTS');
    }
    return { url, name };
  });
}

const closed = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) closed.addSubnet(net, prefix, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
// Ranges inside the global block that lead back to an embedded or reserved address.
const reservedV6 = new BlockList();
for (const [net, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  reservedV6.addSubnet(net, prefix, 'ipv6');
}

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !closed.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !reservedV6.check(address, 'ipv6');
}

type Resolver = (host: string) => Promise<{ address: string }[]>;

// The caller has to connect to one of the returned addresses instead of resolving the name again, and must not follow
// a redirect. Otherwise a second answer of the name server could still lead inside.
export async function checkedSource(raw: string, allowedHosts: readonly string[],
  resolve: Resolver = host => lookup(host, { all: true })) {
  const refuse = () => new LeadError(400, 'ATTACHMENT_SOURCE_FORBIDDEN');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw refuse();
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !allowedHosts.includes(url.hostname)) throw refuse();
  const addresses = (await resolve(url.hostname)).map(item => item.address);
  if (!addresses.length || !addresses.every(isPublicAddress)) throw refuse();
  return { url, addresses, redirect: 'error' as const };
}

import type { Json } from '../server/sync/contracts';

export function verifiedSpecCount(specs: Json | undefined) {
  if (!Array.isArray(specs)) return 0;
  return specs.filter((spec) => spec && typeof spec === 'object' && !Array.isArray(spec) && spec.verification === 'verified').length;
}

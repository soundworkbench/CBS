export function canonicalHubLocation({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>) {
  const path = pathname.replace(/^\/(?:overview|hub-workbench)(?=\/|$)/, '/hub');
  return (/^\/hub(?:\/|$)/.test(path) ? path : '/hub') + search + hash;
}

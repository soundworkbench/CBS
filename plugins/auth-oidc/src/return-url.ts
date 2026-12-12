const validationOrigin = 'https://example.invalid';

export function localReturnUrl(value?: string | null): URL | undefined {
  const path = value?.trim();
  if (!path?.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(path)) return;
  const url = new URL(path, validationOrigin);
  if (url.origin === validationOrigin && !url.pathname.startsWith('//')) return url;
}

export function relativeReturnUrl(url: URL): string {
  return url.pathname + url.search + url.hash;
}

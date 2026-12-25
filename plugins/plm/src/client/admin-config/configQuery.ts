type ConfigParam = 'section' | 'template' | 'focus';

export function configParam(key: ConfigParam) {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(key);
}

export function setConfigParam(key: 'section' | 'template', value: string) {
  const url = new URL(window.location.href);
  if (url.searchParams.get(key) === value) return;
  url.searchParams.set(key, value);
  if (key === 'section' && value !== 'governance' && url.searchParams.get('focus') === 'review-references') {
    url.searchParams.delete('focus');
  }
  window.history.replaceState(window.history.state, '', url);
}

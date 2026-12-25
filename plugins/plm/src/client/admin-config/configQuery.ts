type ConfigParam = 'section' | 'template' | 'focus';

export function configParam(key: ConfigParam) {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(key);
}

export function setConfigParam(key: 'section' | 'template', value: string | null) {
  const url = new URL(window.location.href);
  if (value === null) url.searchParams.delete(key);
  else url.searchParams.set(key, value);
  if (key === 'section' && value !== 'governance' && url.searchParams.get('focus') === 'review-references') {
    url.searchParams.delete('focus');
  }
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
}

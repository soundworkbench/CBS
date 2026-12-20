import type { WorkbenchDomain } from '../shared/registration';

const recentErrors: string[] = [];
let subscribers = 0;
const sensitive = /bearer|cookie|authorization|secret|passw(?:or)?d|token|(?:api|private|access|signing)[_ -]?key|\bkey\s*[:=]|密钥|密码|@|%[a-f\d]{2}|\d{10,}|[\w-]{32,}/i;

function record(value: unknown) {
  const message = value instanceof Error ? value.message : value;
  if (typeof message !== 'string' || !message) return;
  const safe = message.replace(/[?#][^\s]*/g, '');
  recentErrors.push(sensitive.test(safe) ? '[redacted]' : safe.slice(0, 200));
  if (recentErrors.length > 10) recentErrors.shift();
}

const onError = (event: ErrorEvent) => record(event.message || event.error);
const onRejection = (event: PromiseRejectionEvent) => record(event.reason);

export function listenForFeedbackErrors() {
  if (++subscribers === 1) {
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
  }
  return () => {
    if (--subscribers) return;
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    recentErrors.length = 0;
  };
}

export function collectFeedbackContext(currentDomain: WorkbenchDomain, theme: string) {
  const path = window.location.pathname;
  return {
    path: sensitive.test(path) ? '[redacted]' : path.slice(0, 512),
    workbenchTitle: currentDomain.displayTitle || currentDomain.shortName,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    theme, userAgent: navigator.userAgent.slice(0, 512), recentErrors: [...recentErrors],
  };
}

import { fileURLToPath } from 'node:url';

const shell = fileURLToPath(new URL('../../../plugins/workbench-shell/src/client/WorkbenchShell.tsx', import.meta.url));

// The shared shell owns both navigation handlers, but only exposes the native
// registry-only implementation. Give the standalone host one override point.
export function shellPrefetch() {
  return {
    name: 'workbench-web-shell-prefetch',
    enforce: 'pre',
    transform(source, id) {
      if (id.split('?')[0] !== shell) return null;
      const binding = 'const prefetch = usePrefetch(domains, registrations, api);';
      if (!source.includes(binding)) this.error('Review the web prefetch bridge after WorkbenchShell changes');
      return source.replace(binding,
        'const nativePrefetch = usePrefetch(domains, registrations, api); const prefetch = api.onPrefetch ?? nativePrefetch;');
    },
  };
}

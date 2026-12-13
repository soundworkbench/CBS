// The shell publishes UI aliases before either optional AMD bundle exists.
// Keep provider IDs dynamic so a single-file shell build cannot inline AG.
type Providers = {
  'ag-grid-community': typeof import('ag-grid-community')
  'ag-grid-react': typeof import('ag-grid-react')
  'ag-charts-community': typeof import('ag-charts-community')
}
type Loader<T> = (ids: string[], ready: (provider: T) => void, fail: (error: unknown) => void) => void

export function loadProvider<K extends keyof Providers>(id: K): Promise<Providers[K]> {
  const host = globalThis as unknown as { requirejs?: Loader<Providers[K]>; define?: { amd?: unknown }; require?: Loader<Providers[K]> }
  const load = host.requirejs ?? (host.define?.amd && host.require)
  if (typeof load === 'function') return new Promise((resolve, reject) => load([id], resolve, reject))
  return import(/* @vite-ignore */ id)
}

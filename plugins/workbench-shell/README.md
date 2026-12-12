# Workbench Shell

The NocoBase 2.2.57 shell owns the sidebar, business switcher, global search, inbox,
settings drawer and account menu. The host replaces the legacy `/my` and `/workbench`
entries with an authorized default and preserves the query and fragment. The server
selects a valid user preference, then a configured role landing, then the operations
workbench or the first available domain. An empty grant set shows a permission notice.

## Register a workbench

Declare one registration and use it from both entry points. In the server plugin's `load()`, call `serverWorkbenchRegistry(this.app).register(registration)` and save the returned unregister function for disable. In the client call `workbenchRegistry.register(registration)` before mounting pages. Bundled consumers share the browser singleton at `window.__SW_WORKBENCH_SHELL__`; the registration bridge can initialize it before the shell loads. The server registry is isolated by host application and determines visibility, including visibility of browser adapters.

Use a unique domain ID, a canonical route base, optional legacy route bases, up to seven top-level menus and any required roles. Register page routes under the canonical base in the host router. Legacy redirects preserve the remaining path, query and fragment. Menu and adapter destinations must stay within the canonical base. The ontology plugin provides an example. Supply optional search and pending adapters when a domain needs custom data; each adapter must enforce its usual access rules at its data source. Register adapters on the server or browser to avoid duplicate counts.

`GET /api/workbenchShell:bootstrap` returns allowed workbenches, home, preferences and pending items. `GET /api/workbenchShell:search?q=...` returns read-only matches from authorized search sources. `POST /api/workbenchShell:preferences` updates the caller's native preferences. To change the catalog labels, role landing order or theme, supply `org/active/organization.json` at build time.

Run `npm run check:all` from the repository root to build and verify all release archives.

## Shared navigation and settings

The shell renders `WorkbenchSidebarNav` for every layout. Pass declarative data through the
same registration on the server and client. A menu can specify a group title, a Lucide icon
key, an alert color, a count and up to 30 text links. Selecting a child reveals its parent.
Users can expand several sections independently.

```ts
const registration = {
  id: 'sample', shortName: 'Sample', group: 'strategy', basePath: '/sample',
  menus: [{
    key: 'cases', label: 'Cases', group: 'Operations', icon: 'folder', path: '/sample',
    children: [{ key: 'open', label: 'Open', path: '/sample/open', alert: 'orange', badge: 2 }],
  }],
  settings: [
    { key: 'defaults', label: 'Defaults', path: '/sample/defaults' },
    { key: 'policy', label: 'Policy', scope: 'system', path: '/sample/policy', requiredRoles: ['root'] },
  ],
} satisfies WorkbenchRegistration
```

Settings default to the current workbench. System entries appear across workbenches when
the owner domain and entry are both granted. Each domain may provide up to 20 entries.
Keep keys and paths unique across menus, children and settings. Enforce access to each
destination and its underlying actions in the owning plugin.

The gear also contains the user's default home and theme. The shell restores theme from
the current authenticated bootstrap and synchronizes the document theme. Desktop collapse
persists under `sw.shell.sidebar.collapsed`. The mobile drawer is independent.

## Host navigation

The host router owns history. Use its navigate method or an ordinary same-origin link under
an authorized domain. Explicit new tabs, downloads, modified clicks, external destinations
and handled clicks retain their native behavior. Keep local business state in the route,
subscribe to host location changes, abort outstanding reads on unmount and leave document
titles to the shell. The existing portal slot remains available to older installations. Do not programmatically toggle shared preferences from page effects.

Only the bootstrap GET retries transport errors. Attempts time out after five seconds and
retry after one, two and four seconds. Online events can accelerate a pending retry.
Role and identity changes invalidate the previous session. The component sources and
attributions live in packages/workbench-kit. The plugin LICENSE includes the full notices.

## Display freshness in the browser

The mounted shell exposes an optional read-only field on the existing browser registry.
It is for presentation only. Never use this client-side signal for server authorization.

```ts
interface WorkbenchIdentityV1 {
  readonly capture: () => (() => boolean) | null
  readonly subscribe: (listener: () => void) => () => void
}
```

Read `window.__SW_WORKBENCH_SHELL__?.identityV1` and subscribe before checking readiness.
Capture once per operation. A null result means the shell cannot confirm its current display.
Call the same returned function before sending, after each await, and before rendering or
writing cached results. False is permanent for that handle. Drop stale results, cancel pending
work and wait for a new ready notification. A listener receives no data. Check readiness
again on notifications and unsubscribe on unmount. Also verify route and request ownership.
Old hosts may lack this field. Do not treat missing support as proof of freshness.

The check only observes state already visible to this page. It cannot establish atomicity
with another browser process. Domain adapters must check their own deferred operations,
including any asynchronous request middleware they use.

## Reusing the confirmed viewer

Read `workbenchRegistry.viewerV1?.getSnapshot()` on entry and subscribe with
`viewerV1.subscribe` for subsequent changes. A null snapshot means the shell is
unconfirmed. The frozen snapshot contains the viewer key, active server roles,
permitted menu and settings paths, and the original bootstrap. Older servers may
omit roles. Keep server checks for every operation.

Create one cache and draft store per business module so they survive page unmounts.
Pass the same captured viewer to every call for an operation. Its signal aborts on
identity loss and its `isCurrent()` check then remains false. Discard local results
after unmount or invalidation. Never persist a snapshot or transfer it across logins.

```ts
const cache = createViewerCache<Page>()
const drafts = createViewerDraftStore<string>()

async function enter(viewer: WorkbenchViewer, path: string) {
  const page = cache.get(viewer, path)
  if (page) renderPage(page)
  const next = await cache.refresh(viewer, path, signal => loadPage(path, signal))
  if (viewer.isCurrent() && routeIsActive(path)) renderPage(next)
}
```

Register a browser-only `async prefetch(path)` when the registry advertises
`supportsPrefetch`. Use the same cache key and read as the destination page.
The shell throttles hover and focus per path. Keep prefetch read-only and silent.

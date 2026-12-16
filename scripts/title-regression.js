// Run inside a real HTML document with production React and the packaged AMD clients.
const cases = [];
const whitespace = ['double space', 'tab'];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const active = new Set();
let callbacks = 0;
let capped = 0;
window.MutationObserver = class extends MutationObserver {
  constructor(callback) {
    super((records, observer) => {
      // A broken observer can starve every timer. Fail safely even on old archives.
      if (active.has(observer) && ++callbacks >= 32) {
        capped++;
        observer.disconnect();
      } else callback(records, observer);
    });
  }
  observe(target, options) {
    if (target === document.head) active.add(this);
    super.observe(target, options);
  }
  disconnect() {
    active.delete(this);
    super.disconnect();
  }
};

const h = React.createElement;
const zh = config.locale === 'zh-CN';
const brand = config.brandName.replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '');
const standalone = zh ? '数智底座' : 'Ontology Workbench';
const listeners = new Set();
const router = {
  state: { location },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  navigate(path) {
    history.pushState(null, '', path);
    listeners.forEach(fn => fn());
  },
};
const providers = [];
const routes = {};
const domains = [
  { id: 'platform', shortName: 'Platform', displayTitle: standalone },
  { id: 'rd', shortName: 'Development', displayTitle: 'Research' },
  ...['  ', '\t'].flatMap((space, i) => [
    { id: 'display' + i, shortName: 'Fallback', displayTitle: 'Example' + space + 'Name' },
    { id: 'short' + i, shortName: 'Example' + space + 'Name' },
  ]),
].map(domain => ({ ...domain, basePath: '/' + domain.id, menus: [], group: 'enabling', layoutMode: 'inset' }));
const app = {
  addProvider(component) { providers.push(component); },
  addComponents() {},
  pm: { get() {} },
  router: { router, add(_, { path, Component }) { routes[path] = Component; } },
  apiClient: {
    auth: { getToken: () => 'fixture', getRole: () => 'ontology_reader' },
    async request({ url }) {
      const data = url === 'workbenchShell:bootstrap'
        ? { domains, defaultLandingPath: '/rd', preferences: { theme: 'light', favorites: [], defaultHome: null },
          pending: { count: 0, items: [] } }
        : url === 'ontologyWorkbench:session' ? { actor: { roles: ['ontology_reader'] } } : { items: [] };
      return { data: { data } };
    },
  },
};
for (const name of ['auth-oidc', 'workbench-shell', 'ontology-core']) await new modules[name].default(app).load();

function NativePage({ delayed }) {
  React.useLayoutEffect(() => {
    if (!delayed) { document.title = 'Admin'; return; }
    const timer = setTimeout(() => { document.title = 'Delayed admin'; }, 10);
    return () => clearTimeout(timer);
  }, [delayed]);
  return null;
}
function Outlet() {
  const path = React.useSyncExternalStore(router.subscribe, () => location.pathname);
  if (path.startsWith('/platform')) return h(routes['/platform/*']);
  if (path.startsWith('/admin/')) return h(NativePage, { delayed: path.endsWith('delayed') });
  return null;
}

async function checkWhitespace(name, start, expected) {
  callbacks = capped = 0;
  let timers = 0;
  const stop = start();
  await wait(40);
  const initial = document.title;
  await new Promise(resolve => setTimeout(() => { timers++; document.title = 'Loading...'; resolve(); }, 10));
  await wait(40);
  const settled = callbacks;
  await new Promise(resolve => setTimeout(() => { timers++; resolve(); }, 40));
  const raw = document.querySelector('title').textContent;
  const pass = !capped && initial === expected && document.title === expected && raw === expected &&
    callbacks === settled && callbacks > 0 && timers === 2 && active.size === 1;
  stop?.();
  cases.push({ name, initial, raw, callbacks, timers, capped, pass: pass && (!stop || (!active.size && document.title === 'Initial')) });
}
router.navigate('/signin');
for (const [i, space] of ['  ', '\t'].entries()) {
  document.title = 'Initial';
  await checkWhitespace('brand / ' + whitespace[i], () => modules['auth-oidc'].enhanceLoginBranding('Example' + space + 'Name'),
    'Sign in - Example Name');
}

const container = document.getElementById('root');
const root = ReactDOM.createRoot(container);
router.navigate('/admin/native');
root.render(providers.reduceRight((child, Provider) => h(Provider, null, child), h(Outlet)));
await wait(100);
for (const { id } of domains.slice(2)) {
  const label = id.startsWith('display') ? 'displayTitle' : 'shortName';
  await checkWhitespace(label + ' / ' + whitespace[Number(id.at(-1))],
    () => router.navigate('/' + id), 'Example Name - ' + brand);
}

for (const source of ['/platform', '/platform/audit']) {
  for (const [target, expected, count] of [
    ['/admin/native', 'Admin', 0], ['/admin/delayed', 'Delayed admin', 0],
    ['/rd', (zh ? '产品工作台' : 'Research') + ' - ' + brand, 1],
    ['/signin', (zh ? '登录' : 'Sign in') + ' - ' + brand, 1],
  ]) {
    callbacks = capped = 0;
    router.navigate(source);
    await wait(80);
    const previous = [...active];
    const initial = document.title;
    const mounted = !!container.querySelector(source.endsWith('audit') ? '.ont-audit, .ont-empty' : '.ont-empty');
    router.navigate(target);
    await wait(80);
    const stale = previous.filter(observer => active.has(observer)).length;
    cases.push({ name: source + ' → ' + target, initial, actual: document.title, stale, active: active.size,
      pass: mounted && initial === standalone + ' - ' + brand && document.title === expected &&
        previous.length === 1 && !stale && active.size === count && !capped });
  }
}
root.unmount();
cases.push({ name: 'provider cleanup', active: active.size, subscriptions: listeners.size, pass: !active.size && !listeners.size });

for (const changed of [false, true]) {
  document.title = 'Original';
  router.navigate('/platform');
  const isolated = ReactDOM.createRoot(container);
  isolated.render(h(routes['/platform/*']));
  await wait(80);
  const initial = document.title;
  if (changed) document.title = 'Other owner';
  isolated.unmount();
  cases.push({ name: changed ? 'standalone handoff' : 'standalone restore', initial, actual: document.title,
    pass: initial === standalone && document.title === (changed ? 'Other owner' : 'Original') && active.size === 0 });
}
const report = { react: React.version, brand, cases };
await fetch('/results', { method: 'POST', body: JSON.stringify(report) });
const summary = document.querySelector('pre');
summary.textContent = cases.map(test => [test.pass ? 'PASS' : 'FAIL', test.name.padEnd(38), test.actual ?? test.raw ?? '',
  test.callbacks === undefined ? '' : 'callbacks: ' + test.callbacks].join('  ')).join('\n');
summary.id = 'complete';

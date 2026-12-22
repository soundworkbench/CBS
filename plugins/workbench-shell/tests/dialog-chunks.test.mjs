import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import { expect, it, vi } from 'vitest';
import { compileScopedStyles } from '../../../scripts/build-workbench-plugin.mjs';

const require = createRequire(import.meta.url);
const plugin = fileURLToPath(new URL('..', import.meta.url));
const read = file => readFileSync(join(plugin, file), 'utf8');
const shell = '@soundworkbench/plugin-workbench-shell';
const host = 'https://app.example.test/static/plugins/' + shell + '/dist/client/';

it('provides collection styles at startup and loads only the requested AMD dialog with host React', async () => {
  // jsdom does not parse all the nested Tailwind rules. Compare the actual text to the compiler output.
  const virtualConsole = new VirtualConsole();
  const errors = [];
  virtualConsole.on('jsdomError', error => {
    if (error.type !== 'css parsing') errors.push(error.message);
  });
  const { window } = new JSDOM('<main></main>', {
    runScripts: 'outside-only', url: host, pretendToBeVisual: true, virtualConsole,
  });
  const { document } = window;
  const requests = [];
  try {
    window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    window.HTMLElement.prototype.scrollIntoView = () => {};
    for (const name of ['react', 'react-dom']) {
      const file = join(dirname(require.resolve(name)), 'umd', name + '.production.min.js');
      window.eval(readFileSync(file, 'utf8'));
    }
    window.eval(readFileSync(require.resolve('requirejs/require.js'), 'utf8'));
    window.define('react', [], () => window.React);
    window.define('react-dom', [], () => window.ReactDOM);
    window.define('react-router-dom', [], () => ({}));
    window.define('@nocobase/client', [], () => ({ Plugin: class {}, useCurrentUserContext: () => ({}) }));
    window.requirejs.load = (context, id, url) => {
      const name = id.split('/').at(-1);
      const source = read('dist/client/chunks/' + name + '.js');
      const hash = createHash('sha256').update(source).digest('hex');
      expect(url).toBe(host + 'chunks/' + name + '.js?hash=test&wb=' + hash);
      requests.push(name);
      window.eval(source);
      context.completeLoad(id);
    };
    Object.defineProperty(document, 'currentScript', { value: { src: host + 'index.js?hash=test' } });
    window.eval(read('dist/client/index.js'));
    const [provider, kit] = await new Promise((resolve, reject) => {
      window.requirejs([shell, '@soundworkbench/workbench-kit'], (...modules) => resolve(modules), reject);
    });
    expect(kit.CollectionView).toBeTypeOf('function');
    expect(kit).toBe(provider.sharedRuntime['@soundworkbench/workbench-kit']);
    const session = {
      viewerKey: '1', roles: ['admin'], defaultLandingPath: '/rd',
      domains: [{ id: 'rd', shortName: 'RD', basePath: '/rd', group: 'core-process', menus: [] }],
      preferences: { theme: 'dark', favorites: [], defaultHome: null }, pending: { count: 0, items: [] },
    };
    const api = {
      adminListRoles: async () => ({ items: [], groups: {} }),
      adminListMembers: async () => ({ items: [], total: 0 }),
      mcpListKeys: async () => ({ items: [], total: 0, activeCount: 0 }),
    };
    const root = window.ReactDOM.createRoot(document.querySelector('main'));
    root.render(window.React.createElement(provider.WorkbenchShell, { session, api, location: '/rd', locale: 'zh-CN' }));
    const find = selector => vi.waitFor(() => {
      const node = document.querySelector(selector);
      expect(node, selector).toBeTruthy();
      return node;
    });
    const css = (await find('.sw-shell-root style')).textContent;
    const base = join(plugin, 'src/client');
    const compiled = await compileScopedStyles({
      raw: read('src/client/styles.css'), base, scope: '.sw-shell-root',
      sourceDirs: [base, join(plugin, '../../packages/workbench-kit/src')],
    });
    expect(css.startsWith(compiled)).toBe(true);
    for (const selector of ['.sw-cv-toolbar', '.sw-cv-table th[aria-sort]', '.sw-rc-view-modified',
      '.sw-rc-tree', '.sw-rc-card', '.sw-rc-kanban', '.sw-rc-filter', '.sw-rc-bulk', '.sw-detail-drawer']) {
      expect(css.includes(selector), selector).toBe(true);
    }
    expect(css.includes('.sw-rc-composer')).toBe(false);
    // Skip jsdom's repeated attempts to parse unsupported CSS while exercising the dialogs.
    document.querySelector('.sw-shell-root style').disabled = true;
    const expected = [];
    for (const [name, label, selector] of [
      ['admin', '系统管理', '.sw-admin-dialog'], ['mcp', 'MCP 接入', '.sw-mcp-dialog'],
      ['feedback', '问题反馈', '.sw-feedback-dialog'], ['feedback', '问题反馈', '.sw-feedback-dialog'],
    ]) {
      document.querySelector('.sw-nav-user').click();
      await find('.sw-user-menu');
      expect(requests).toEqual(expected);
      Array.from(document.querySelectorAll('.sw-user-menu button')).find(b => b.textContent === label).click();
      const dialog = await find(selector);
      if (!expected.includes(name)) expected.push(name);
      expect(requests).toEqual(expected);
      dialog.querySelector('.sw-modal-close').click();
      await vi.waitFor(() => expect(document.querySelector(selector)).toBeNull());
    }
    root.unmount();
    expect(errors).toEqual([]);
  } finally {
    window.close();
  }
}, 30000);

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import * as React from 'react';
import * as ReactDOM from 'react-dom';

// Resolve the actual shell AMD providers from the tracked archive when present,
// or fall back to the locally built workbench-shell client bundle.
export function shellProviders() {
  const dir = '../workbench-shell/dist-tar';
  const built = '../workbench-shell/dist/client/index.js';
  const archives = existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith('.tgz')) : [];
  let source: string;
  if (archives.length > 0) {
    if (archives.length !== 1) throw Error('Expected a single shell archive');
    source = execFileSync('tar', ['-xOf', dir + '/' + archives[0], 'package/dist/client/index.js'], { encoding: 'utf8' });
  } else if (existsSync(built)) {
    source = readFileSync(built, 'utf8');
  } else {
    throw Error('Expected a single shell archive or built workbench-shell client');
  }
  const modules: Record<string, any> = {
    react: React, 'react-dom': ReactDOM, '@nocobase/client': { Plugin: class {} }, 'react-router-dom': {},
  };
  const agProviders: Record<string, unknown> = {
    'ag-grid-community': {
      AllCommunityModule: {},
      themeQuartz: { withParams: () => ({}) },
    },
    'ag-grid-react': {
      AgGridReact: (props: {
        rowData?: any[];
        pinnedBottomRowData?: any[];
        columnDefs?: any[];
        getRowId?: (params: { data: any }) => string;
        onGridReady?: (event: { api: any }) => void;
      }) => {
        const readyRef = React.useRef(false);
        React.useEffect(() => {
          if (!readyRef.current) {
            readyRef.current = true;
            props.onGridReady?.({
              api: {
                isDestroyed: () => false,
                redrawRows() {},
                forEachNode() {},
                getSelectedRows: () => [],
                getColumnState: () => [],
              },
            });
          }
        }, []);
        const renderRows = (rows: any[], prefix: string) =>
          rows.map((row, rowIndex) => {
            const id = props.getRowId ? props.getRowId({ data: row }) : String(rowIndex);
            return React.createElement(
              'div',
              { key: `${prefix}-${id}`, role: 'row', 'row-id': id, 'row-index': String(rowIndex) },
              (props.columnDefs ?? []).map((col: any, colIndex: number) => {
                const key = col.colId ?? col.field ?? String(colIndex);
                const value = row?.[col.colId ?? col.field];
                const content = col.cellRenderer
                  ? col.cellRenderer({ data: row, value })
                  : String(value ?? '');
                return React.createElement('div', { key, 'data-col': key }, content);
              }),
            );
          });
        return React.createElement(
          'div',
          { 'data-testid': 'ag-grid-amd-stub' },
          ...renderRows(props.rowData ?? [], 'row'),
          ...(props.pinnedBottomRowData?.length ? renderRows(props.pinnedBottomRowData, 'pinned') : []),
        );
      },
    },
  };
  const requirejs = (
    ids: string[],
    done: (...args: any[]) => void,
    fail?: (error: unknown) => void,
  ) => {
    try {
      done(...ids.map((id) => {
        if (Object.hasOwn(agProviders, id)) return agProviders[id];
        if (Object.hasOwn(modules, id)) return modules[id];
        throw new Error(`Unknown AMD provider: ${id}`);
      }));
    } catch (error) {
      fail?.(error);
    }
  };
  const define = Object.assign((id: string, deps: string[], factory: (...args: any[]) => any) => {
    modules[id] = factory(...deps.map(dep => modules[dep]));
  }, { amd: true });
  let shellRegistry: unknown;
  const shellWindow = typeof window !== 'undefined' ? new Proxy(window, {
    get(target, prop) {
      if (prop === '__SW_WORKBENCH_SHELL__') return shellRegistry;
      const value = Reflect.get(target, prop, target);
      // Preserve DOM constructor prototypes so native property descriptors remain available.
      if (typeof prop === 'string' && /^[A-Z]/.test(prop)) return value;
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(target, prop, value) {
      if (prop === '__SW_WORKBENCH_SHELL__') {
        shellRegistry = value;
        return true;
      }
      return Reflect.set(target, prop, value);
    },
  }) : undefined;
  vm.runInNewContext(source, {
    define, requirejs, require: requirejs, console, setTimeout, clearTimeout, URL, TextEncoder, TextDecoder, AbortController,
    ...(shellWindow ? { window: shellWindow, document, navigator, HTMLElement, Node, DocumentFragment, HTMLFormElement,
      Element, HTMLInputElement, Event, CustomEvent, MouseEvent, queueMicrotask, performance,
      getComputedStyle, MutationObserver, requestAnimationFrame, cancelAnimationFrame, ResizeObserver } : {}),
  });
  return {
    '@soundworkbench/plugin-workbench-shell': modules['@soundworkbench/plugin-workbench-shell'],
    'lucide-react': modules['lucide-react'],
    '@soundworkbench/workbench-kit/viewer': modules['@soundworkbench/workbench-kit/viewer'],
    '@soundworkbench/workbench-kit': modules['@soundworkbench/workbench-kit'],
    ...(modules['@soundworkbench/workbench-kit/grid']
      ? { '@soundworkbench/workbench-kit/grid': modules['@soundworkbench/workbench-kit/grid'] }
      : {}),
    '@radix-ui/react-dialog': modules['@radix-ui/react-dialog'],
    '@radix-ui/react-select': modules['@radix-ui/react-select'],
    '@soundworkbench/workbench-kit/patterns': modules['@soundworkbench/workbench-kit/patterns'],
  };
}

export function deployment() {
  const base = '/suite/static/plugins/@soundworkbench/plugin-plm/dist/client/';
  const paths: Record<string, string> = {};
  const reset: string[] = [];
  const root = {
    document: { currentScript: { src: base + 'index.js?hash=demo' } },
    location: new URL('https://host.example/suite/rd'),
    requirejs: {
      config(config: { paths: Record<string, string> }) { Object.assign(paths, config.paths); },
      undef(id: string) { reset.push(id); },
    },
  };
  return { root, paths, reset, base };
}

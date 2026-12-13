import React from 'react';
import { Alert } from '@soundworkbench/workbench-kit';
import { loadPluginChunk } from '@soundworkbench/workbench-kit/chunk-loader';
import { Loading, errorMessage } from './api';

// Keep the resolved component available synchronously after a hover. A failed
// speculative load must not poison React.lazy's module record for the next visit.
function panel<Module, Props extends object>(id: string, pick: (module: Module) => React.ComponentType<Props>) {
  let loaded: React.ComponentType<Props> | undefined;
  let pending: Promise<void> | undefined;
  function preload() {
    return pending ??= loadPluginChunk<Module>(id).then(module => {
      loaded = pick(module);
    }).catch(error => {
      pending = undefined;
      throw error;
    });
  }
  function Panel(props: Props) {
    const [error, setError] = React.useState('');
    const [attempt, retry] = React.useReducer(n => n + 1, 0);
    const Component = loaded;
    React.useEffect(() => {
      if (Component) return;
      let live = true;
      void preload().then(() => { if (live) retry(); }, reason => {
        if (live) setError(errorMessage(reason));
      });
      return () => { live = false; };
    }, [attempt, Component]);
    if (Component) return <Component {...props} />;
    if (error) return <Alert variant="destructive" onRetry={() => { setError(''); retry(); }}>{error}</Alert>;
    return <Loading />;
  }
  return Object.assign(Panel, { preload });
}

export const AnnualWorkspace = panel('annual', (m: typeof import('./panels/AnnualWorkspace')) => m.AnnualWorkspace);
export const MarketsPanel = panel('markets', (m: typeof import('./panels/Markets')) => m.MarketsPanel);
export const ArchitecturePanel = panel('architecture', (m: typeof import('./panels/Architecture')) => m.ArchitecturePanel);
export const ProductsPanel = panel('catalog', (m: typeof import('./panels/Products')) => m.ProductsPanel);
export const TargetsPanel = panel('targets', (m: typeof import('./panels/Targets')) => m.TargetsPanel);
export const BudgetPanel = panel('budget', (m: typeof import('./panels/Budget')) => m.BudgetPanel);
export const MaterialMarkdown = panel('markdown', (m: typeof import('./ui/material-markdown')) => m.default);

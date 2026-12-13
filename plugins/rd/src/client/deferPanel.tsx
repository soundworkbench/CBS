import React, { Suspense, lazy, useState, type ComponentType, type ReactNode } from 'react';

class PanelBoundary extends React.Component<{ children: ReactNode; retry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <section role="alert">页面加载失败。<button type="button" onClick={this.props.retry}>重试</button></section>
      : this.props.children;
  }
}

// Keep drafts and authorization in the owning view. Retry only the failed panel.
export function deferPanel<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  function preload() {
    if (!pending) {
      pending = load().then(View => (ready = View)).catch(err => {
        pending = undefined;
        throw err;
      });
    }
    return pending;
  }
  function create() {
    // Pin the component type for the lifetime of this mount, including the
    // transition from Suspense to ready. Later mounts never need to suspend.
    const Loaded = ready;
    if (Loaded) return ({ input }: { input: P }) => <Loaded {...input} />;
    return lazy(async () => {
      const View = await preload();
      return { default: ({ input }: { input: P }) => <View {...input} /> };
    });
  }
  function DeferredPanel(props: P) {
    const [{ Panel, revision }, replace] = useState(() => ({ Panel: create(), revision: 0 }));
    return <PanelBoundary key={revision} retry={() => replace({ Panel: create(), revision: revision + 1 })}>
      <Suspense fallback={<div aria-live="polite" aria-busy="true" data-rd-panel-loading="" data-slot="skeleton" />}>
        <Panel input={props} />
      </Suspense>
    </PanelBoundary>;
  }
  return Object.assign(DeferredPanel, { preload });
}

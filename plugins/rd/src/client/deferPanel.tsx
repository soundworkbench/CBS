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
  const create = () => lazy(async () => {
    const View = await load();
    return { default: ({ input }: { input: P }) => <View {...input} /> };
  });
  const initial = create();
  return function DeferredPanel(props: P) {
    const [{ Panel, revision }, replace] = useState({ Panel: initial, revision: 0 });
    return <PanelBoundary key={revision} retry={() => replace({ Panel: create(), revision: revision + 1 })}>
      <Suspense fallback={<div aria-live="polite" aria-busy="true" data-rd-panel-loading="">正在加载…</div>}>
        <Panel input={props} />
      </Suspense>
    </PanelBoundary>;
  };
}

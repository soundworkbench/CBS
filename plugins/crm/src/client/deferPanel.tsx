import React, { Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { Button, WorkbenchLoading } from '@soundworkbench/workbench-kit/patterns';

class PanelBoundary extends React.Component<{ children: ReactNode; retry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <section role="alert" className="sw-crm-surface">
        <span>页面模块加载失败，请重试。</span>
        <Button size="sm" variant="outline" onClick={this.props.retry}>
          重试
        </Button>
      </section>
    ) : (
      this.props.children
    );
  }
}

export function deferPanel<P extends object>(
  load: () => Promise<ComponentType<P>>,
  message = '正在加载商机工作台…',
) {
  let ready: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;

  function preload() {
    if (!pending) {
      pending = load()
        .then(View => {
          ready = View;
          return View;
        })
        .catch(err => {
          pending = undefined;
          throw err;
        });
    }
    return pending;
  }

  function create() {
    const Loaded = ready;
    if (Loaded) {
      return ({ input }: { input: P }) => <Loaded {...input} />;
    }
    return React.lazy(async () => {
      const View = await preload();
      return { default: ({ input }: { input: P }) => <View {...input} /> };
    });
  }

  function DeferredPanel(props: P) {
    const [{ Panel, revision }, replace] = useState(() => ({ Panel: create(), revision: 0 }));
    return (
      <PanelBoundary
        key={revision}
        retry={() => replace({ Panel: create(), revision: revision + 1 })}
      >
        <Suspense fallback={<WorkbenchLoading message={message} />}>
          <Panel input={props} />
        </Suspense>
      </PanelBoundary>
    );
  }

  return Object.assign(DeferredPanel, { preload });
}

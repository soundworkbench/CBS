import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { DesignShowcaseView } from '@soundworkbench/workbench-kit/showcase';
import '@soundworkbench/workbench-kit/showcase.css';
import {
  workbenchRegistry,
  type WorkbenchViewer,
} from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import DesignStudioFrame, { parseStudioOrigin } from './DesignStudioFrame';

function subscribeViewer(listener: () => void): () => void {
  return workbenchRegistry.viewerV1?.subscribe(listener) ?? (() => {});
}

function getViewerSnapshot(): WorkbenchViewer | null {
  return workbenchRegistry.viewerV1?.getSnapshot() ?? null;
}

function RouterLocationSync() {
  const location = useLocation();
  const fullLocation = `${location.pathname}${location.search}${location.hash}`;
  const prevLocationRef = useRef<string | null>(null);

  useEffect(() => {
    if (prevLocationRef.current !== null && prevLocationRef.current !== fullLocation) {
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
    prevLocationRef.current = fullLocation;
  }, [fullLocation]);

  return null;
}

function RoutedDesignShowcase({
  viewer,
  studioOrigin,
}: {
  viewer: WorkbenchViewer | null;
  studioOrigin: string | null;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const isStudioPage = Boolean(studioOrigin) && params.get('page') === 'studio';
  const artifactId = params.get('artifact') || null;

  return (
    <div data-sw-view="components">
      {studioOrigin ? (
        <div className="sw-design-mode-bar" role="region" aria-label="设计工作台板块">
          <div className="sw-design-mode-tabs" role="tablist" aria-label="设计工作台板块切换">
            <button
              type="button"
              role="tab"
              aria-selected={!isStudioPage}
              className="sw-design-mode-tab"
              onClick={() => navigate('/design')}
            >
              线上组件与样板
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isStudioPage}
              className="sw-design-mode-tab"
              onClick={() => navigate('/design?page=studio')}
            >
              活体设计工坊
            </button>
          </div>
        </div>
      ) : null}

      {isStudioPage && studioOrigin ? (
        <DesignStudioFrame
          key={`${viewer?.viewerKey ?? 'anon'}:${studioOrigin}`}
          studioOrigin={studioOrigin}
          artifactId={artifactId}
          viewer={viewer}
        />
      ) : (
        <>
          <RouterLocationSync />
          <DesignShowcaseView />
        </>
      )}
    </div>
  );
}

export default function DesignShowcaseRoute() {
  const inRouter = useInRouterContext();
  const viewer = useSyncExternalStore(subscribeViewer, getViewerSnapshot, () => null);
  const designStudio = viewer?.bootstrap.designStudio;
  const studioOrigin = designStudio?.enabled ? parseStudioOrigin(designStudio.origin) : null;

  if (inRouter) {
    return <RoutedDesignShowcase viewer={viewer} studioOrigin={studioOrigin} />;
  }

  return (
    <div data-sw-view="components">
      <DesignShowcaseView />
    </div>
  );
}

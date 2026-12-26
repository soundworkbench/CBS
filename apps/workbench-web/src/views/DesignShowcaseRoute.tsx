import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { DesignShowcaseView } from '@soundworkbench/workbench-kit/showcase';
import '@soundworkbench/workbench-kit/showcase.css';
import { workbenchRegistry } from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import { DesignStudioFrame, parseHttpOrigin } from './DesignStudioFrame';
import './DesignStudioFrame.css';

function subscribeViewer(listener: () => void): () => void {
  return workbenchRegistry.viewerV1?.subscribe(listener) ?? (() => {});
}

function getViewerSnapshot() {
  return workbenchRegistry.viewerV1?.getSnapshot() ?? null;
}

function useDesignStudioOrigin(): string | null {
  const viewer = useSyncExternalStore(subscribeViewer, getViewerSnapshot, () => null);
  const config = viewer?.bootstrap.designStudio;
  if (!config?.enabled) return null;
  return parseHttpOrigin(config.origin);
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

function DesignRouteContent({ studioOrigin }: { studioOrigin: string | null }) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const isStudioPage = studioOrigin !== null && params.get('page') === 'studio';
  const artifactId = params.get('artifact') || null;

  return (
    <div className="sw-design-route" data-sw-view="components">
      <RouterLocationSync />
      {isStudioPage ? (
        <DesignStudioFrame
          expectedOrigin={studioOrigin}
          artifactId={artifactId}
          onFallbackToShowcase={() => navigate('/design?page=foundation')}
        />
      ) : (
        <DesignShowcaseView embedded />
      )}
    </div>
  );
}

export default function DesignShowcaseRoute() {
  const inRouter = useInRouterContext();
  const studioOrigin = useDesignStudioOrigin();

  if (!inRouter) {
    return (
      <div className="sw-design-route" data-sw-view="components">
        <DesignShowcaseView embedded />
      </div>
    );
  }

  return <DesignRouteContent studioOrigin={studioOrigin} />;
}

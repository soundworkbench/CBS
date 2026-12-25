import React, { useEffect, useRef } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { DesignShowcaseView } from '@soundworkbench/workbench-kit/showcase';
import '@soundworkbench/workbench-kit/showcase.css';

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

export default function DesignShowcaseRoute() {
  const inRouter = useInRouterContext();
  return (
    <div data-sw-view="components">
      {inRouter ? <RouterLocationSync /> : null}
      <DesignShowcaseView />
    </div>
  );
}

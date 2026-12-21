import React from 'react';
import { DesignShowcaseView } from '@soundworkbench/workbench-kit/showcase';
import '@soundworkbench/workbench-kit/showcase.css';

export default function DesignShowcaseRoute() {
  return (
    <div data-sw-view="components">
      <DesignShowcaseView />
    </div>
  );
}

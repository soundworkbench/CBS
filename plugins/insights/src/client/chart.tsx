import React from 'react';
import { createPortal } from 'react-dom';
import { WorkbenchChart, type WorkbenchChartProps } from '@soundworkbench/workbench-kit';
import { observeChartTheme } from './theme';

export function Chart({ label, options }: WorkbenchChartProps) {
  const host = React.useRef<HTMLDivElement>(null);
  const [target, setTarget] = React.useState<HTMLElement>();
  React.useLayoutEffect(() => {
    const element = host.current!;
    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    const surface = element.ownerDocument.createElement('div');
    surface.style.height = '100%';
    root.append(surface);
    const disconnect = observeChartTheme(element, surface);
    setTarget(surface);
    return () => { disconnect(); surface.remove(); };
  }, []);
  return <div className="cry-ins-chart" ref={host}>
    {target && createPortal(<WorkbenchChart label={label} options={options} height="100%" />, target)}
  </div>;
}

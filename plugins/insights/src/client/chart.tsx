import React from 'react';
import { WorkbenchChart, type WorkbenchChartProps } from '@soundworkbench/workbench-kit';
import { observeChartTheme } from './theme';

export function Chart({ label, options }: WorkbenchChartProps) {
  const [host, setHost] = React.useState<HTMLDivElement | null>(null);
  const config = React.useMemo(() => ({ ...options, styleContainer: host }), [options, host]);
  React.useLayoutEffect(() => {
    if (!host) return;
    const disconnect = observeChartTheme(host);
    return () => {
      disconnect();
      host.querySelectorAll('style[data-ag-charts]').forEach(style => style.remove());
    };
  }, [host]);
  return <div className="cry-ins-chart" ref={setHost}>
    {host && <WorkbenchChart label={label} options={config} height="100%" />}
  </div>;
}

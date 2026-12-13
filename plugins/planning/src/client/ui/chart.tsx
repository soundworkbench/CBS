import React, { useEffect, useRef } from 'react';
import { AgCharts as Charts, type AgCartesianChartOptions } from 'ag-charts-community';

export function AgCharts({ options }: { options: AgCartesianChartOptions }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!container.current) return;
    const chart = Charts.create({ ...options, container: container.current });
    return () => chart.destroy();
  }, [options]);
  return <div className="ag-charts-wrapper" ref={container} />;
}

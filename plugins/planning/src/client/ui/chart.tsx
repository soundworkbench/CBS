import React from 'react';
import type { AgCartesianChartOptions } from 'ag-charts-community';
import { WorkbenchChart } from '@soundworkbench/workbench-kit';

export function AgCharts({ options }: { options: AgCartesianChartOptions }) {
  return <WorkbenchChart label="三年收入目标图" options={options} height={254} />;
}

import type { AgChartTheme } from 'ag-charts-community';

export const chartThemes = {
  light: {
    baseTheme: 'ag-default',
    palette: { fills: ['#6d28d9', '#a1a1aa', '#52525b'] },
    params: {
      backgroundColor: '#ffffff', foregroundColor: '#18181b', subtleTextColor: '#52525b',
      axisColor: '#e4e4e7', gridLineColor: '#e4e4e7',
    },
  },
  dark: {
    baseTheme: 'ag-default-dark',
    palette: { fills: ['#c4b5fd', '#71717a', '#d4d4d8'] },
    params: {
      backgroundColor: '#1c1c1c', foregroundColor: '#fafafa', subtleTextColor: '#a3a3a3',
      axisColor: '#454545', gridLineColor: '#454545',
    },
  },
} satisfies Record<string, AgChartTheme>;

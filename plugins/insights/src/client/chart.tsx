import { chartThemes } from './theme';
import React from 'react';
import {
  AgCharts, BarSeriesModule, CartesianChartModule, CategoryAxisModule, LegendModule, ModuleRegistry, NumberAxisModule,
  type AgCartesianChartOptions, type AgChartInstance, type AgChartTheme,
} from 'ag-charts-community';

ModuleRegistry.registerModules([CartesianChartModule, BarSeriesModule, CategoryAxisModule, NumberAxisModule, LegendModule]);

function resolveChartTheme(host: HTMLElement, fallback: typeof chartThemes.light | typeof chartThemes.dark): AgChartTheme {
  // Canvas needs resolved colors. Use the same inherited tokens as the shadow grid.
  const style = getComputedStyle(host);
  const color = (name: string, defaultColor: string) => {
    const value = style.getPropertyValue(name).trim();
    return /^(#|rgba?\(|hsla?\()/.test(value) ? value : defaultColor;
  };
  const border = color('--cry-ins-border', fallback.params.gridLineColor);
  return {
    baseTheme: fallback.baseTheme,
    palette: { fills: [color('--sw-accent', fallback.palette.fills[0]), ...fallback.palette.fills.slice(1)] },
    params: {
      backgroundColor: color('--cry-ins-panel', fallback.params.backgroundColor),
      foregroundColor: color('--cry-ins-text', fallback.params.foregroundColor),
      subtleTextColor: color('--cry-ins-muted', fallback.params.subtleTextColor),
      gridLineColor: border, axisColor: border,
    },
  };
}

function readTheme() {
  const html = document.documentElement;
  return html.dataset.theme === 'dark' || html.classList.contains('dark') ? chartThemes.dark : chartThemes.light;
}

function subscribeTheme(update: () => void) {
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  return () => observer.disconnect();
}

export function Chart<T>({ options }: { options: AgCartesianChartOptions<T> }) {
  const host = React.useRef<HTMLDivElement>(null);
  const chart = React.useRef<{ instance: AgChartInstance; container: HTMLElement }>();
  const fallback = React.useSyncExternalStore(subscribeTheme, readTheme, () => chartThemes.light);

  React.useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const theme = resolveChartTheme(element, fallback);
    if (chart.current) {
      const { instance, container } = chart.current;
      void instance.update({ ...options, theme, container }).catch(console.error);
      return;
    }
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    const container = element.ownerDocument.createElement('div');
    container.style.height = '100%';
    shadow.append(container);
    chart.current = { instance: AgCharts.create({ ...options, theme, container }), container };
  }, [options, fallback]);

  React.useLayoutEffect(() => () => {
    chart.current?.instance.destroy();
    chart.current?.container.remove();
    chart.current = undefined;
  }, []);

  return <div className="cry-ins-chart" ref={host} />;
}

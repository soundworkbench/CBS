import React, { useMemo, useState } from 'react';
import { WorkbenchPageHeader, RouteTabs, Select } from './ui/page';
import { Card } from './ui/cards';
import { annualLink, annualPath, annualSection, mcpSettingsPath, planningDestination, planningMenus, planningPath } from '../shared/workbench';
import type { Unit } from '../shared/panels';
import scopedCss from '@planning/scoped-css';
import { ApiContext, DataState, planningApi, useData, type HostApiClient } from './api';
import { TargetsPanel } from './panels/Targets';
import { ArchitecturePanel } from './panels/Architecture';
import { ProductsPanel } from './panels/Products';
import { GrowthPanel } from './panels/Growth';
import { BudgetPanel } from './panels/Budget';
import { AnnualViews } from './panels/AnnualViews';
import { McpCredentials } from './panels/McpCredentials';
import { MarketsPanel } from './panels/Markets';
import { TechTreePanel } from './panels/TechTree';
import { AnnualWorkspace } from './panels/AnnualWorkspace';
import { PlanningTheme, usePlanningShell } from './shell-layout';

export interface Location { pathname: string; search: string; hash: string }

type MenuKey = typeof planningMenus[number]['key'];
function PlanningLayout({ shared, current, children }: React.PropsWithChildren<{
  shared: boolean; current?: MenuKey;
}>) {
  if (shared) return <>{children}</>;
  return <>
    <nav aria-label="规划工作台菜单" className="plan-tabs plan-link-tabs">
      {planningMenus.map(item => <a key={item.key} href={item.path}
        aria-current={item.key === current ? 'page' : undefined}>{item.label}</a>)}
    </nav>
    {children}
  </>;
}

function UnitPanel({ path, params, container, hash }: {
  path: string; params: URLSearchParams; container: HTMLElement; hash: string;
}) {
  const load = useData('units', undefined);
  const isQueue = path.startsWith(planningPath + '/budget') && params.get('status') === 'review';
  const queue = useData('annualQueue', undefined, isQueue);
  const legacyLine = path.startsWith(planningPath + '/budget/') ? path.split('/')[3] : '';
  const requested = params.get('line') || legacyLine;
  const [chosen, choose] = useState('');
  const growth = path === planningPath + '/growth' || (path === planningPath + '/targets' && params.get('tab') === 'growth');
  const target = path === planningPath + '/targets' && !growth;
  const sectionHash = annualSection(path, params, hash);
  if (!params.has('section') && sectionHash) params = new URLSearchParams([...params, ['section', sectionHash]]);
  const units = load.data ?? [];
  const requestedId = (chosen || requested).toUpperCase();
  const current = units.find((unit: Unit) => unit.id.toUpperCase() === requestedId) ??
    units.find((unit) => unit.aliases?.some((alias) => alias.toUpperCase() === requestedId)) ?? units[0];
  const targetLink = (showGrowth = false) => {
    const query = new URLSearchParams(params);
    query.set('line', current.id);
    if (showGrowth) query.set('tab', 'growth');
    else query.delete('tab');
    return planningPath + '/targets?' + query;
  };
  return <>
    <WorkbenchPageHeader title={target || growth ? '三年规划' : '预算编制'}
      description={target || growth ? '对比收入情景、财务目标与客户预测。' : '按规划单元填报预算、核对费用并保存阶段版本。'}
      actions={current && <div>规划单元 <Select label="规划单元" value={current.id} onValueChange={(next) => choose(next)}
        options={units.map(unit => ({ value: unit.id, label: unit.name }))} /></div>} />
    <DataState load={load}>{() => current ? <>
      {(target || growth) && <RouteTabs label="三年目标视图">
        <a href={targetLink()} aria-current={target ? 'page' : undefined}>三年目标</a>
        <a href={targetLink(true)} aria-current={growth ? 'page' : undefined}>增量路径</a>
      </RouteTabs>}
      {isQueue && <DataState load={queue}>{(items) => <Card title="年度评审队列">
        {items.length > 0 ? <ul>{items.map(({ line, name }) => <li key={line}>
          <a href={annualLink(line)}>{name}</a>
        </li>)}</ul> : <p className="plan-message" role="status" data-state="empty">暂无年度规划待评审。</p>}
      </Card>}</DataState>}
      {target && <TargetsPanel key={current.id} unit={current} />}
      {growth && <GrowthPanel key={current.id} unit={current} />}
      {path.startsWith(planningPath + '/budget') && <BudgetPanel key={current.id} unit={current} path={path} params={params} container={container} />}
    </> : <p className="plan-message" role="status" data-state="empty">暂无可用的规划单元。</p>}</DataState>
  </>;
}

export function installPlanningStyles() {
  const id = 'workbench-planning-workbench-styles';
  if (typeof document === 'undefined' || document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = scopedCss;
  document.head.append(style);
}

export function PlanningWorkbenchView({ client, location, navigate }: {
  client: HostApiClient; location: Location; navigate?(path: string): void;
}) {
  const [boundary, setBoundary] = useState<HTMLDivElement | null>(null);
  const api = useMemo(() => planningApi(client), [client]);
  // Reset all loaded data and open editors before rendering with a replacement client.
  const [session, setSession] = useState({ client, revision: 0 });
  if (session.client !== client) setSession({ client, revision: session.revision + 1 });
  React.useEffect(installPlanningStyles, []);
  const { shared, theme } = usePlanningShell(boundary);
  const destination = planningDestination(location.pathname, location.search, location.hash);
  const path = destination.split(/[?#]/, 1)[0];
  const annual = path.startsWith(annualPath + '/');
  const settings = path === mcpSettingsPath;
  React.useEffect(() => {
    if (shared) boundary?.closest('.sw-content')?.scrollTo?.(0, 0);
  }, [boundary, path, shared]);
  const menuPath = annual || path === annualPath ? planningPath : path === planningPath + '/growth' ? planningPath + '/targets' : path;
  const menu = planningMenus.find(({ path: route }) =>
    menuPath === route || (route !== planningPath && menuPath.startsWith(route + '/')));
  const params = new URLSearchParams(destination.split('#', 1)[0].split('?')[1]);
  const encodedLine = path.split('/')[3];
  let annualLine = encodedLine;
  if (annual) {
    try { annualLine = decodeURIComponent(encodedLine); } catch { annualLine = ''; }
  }
  const Main = shared ? 'div' : 'main';
  const content = <Main className="plan-main p-6 space-y-6" aria-label={shared ? undefined : menu?.label ?? '规划工作台'}>
    {settings && boundary && <McpCredentials />}
    {menu?.key === 'overview' && !annual && boundary && <AnnualViews container={boundary} params={params} navigate={navigate} />}
    {annual && boundary && (annualLine ? <AnnualWorkspace key={annualLine} line={annualLine} container={boundary}
      requested={annualSection(path, params, location.hash)} navigate={navigate} /> : <p role="alert">规划单元不存在</p>)}
    {menu?.key === 'architecture' && <ArchitecturePanel path={path} />}
    {menu?.key === 'catalog' && boundary && <ProductsPanel path={path} params={params} container={boundary} />}
    {menu?.key === 'tech' && <TechTreePanel />}
    {menu?.key === 'markets' && boundary && <MarketsPanel container={boundary} />}
    {boundary && (menu?.key === 'targets' || menu?.key === 'budget') &&
      <UnitPanel key={path + location.search} path={path} params={params} container={boundary} hash={location.hash} />}
    {!menu && !settings && <WorkbenchPageHeader title="页面不存在" description="请检查规划链接。"
      actions={<a href={planningPath}>返回规划工作台</a>} />}
  </Main>;
  return <ApiContext.Provider value={api}>
    <PlanningTheme.Provider value={theme}>
      <div className="wb-plan-root" data-theme={theme} data-layout={shared ? 'inset' : undefined} ref={setBoundary}>
        {(boundary || typeof document === 'undefined') && <PlanningLayout key={session.revision} shared={shared} current={menu?.key}>
          {content}
        </PlanningLayout>}
      </div>
    </PlanningTheme.Provider>
  </ApiContext.Provider>;
}

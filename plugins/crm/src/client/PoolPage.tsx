import React, { useState, useSyncExternalStore } from 'react';
import { WorkbenchTrendChart } from '@soundworkbench/workbench-kit';
import { Alert, Button, PageHeader, WorkbenchPage, WorkbenchTabs } from '@soundworkbench/workbench-kit/patterns';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { isReadOnlyCrmRole } from '../shared/roles';
import type { DealsPageProps } from './DealsPage';
import { fetchAccess, isPreviewSession, poolInsights, poolMetadata } from './api';
import { Metrics, usePoolRead } from './pool-helpers';
import { DomesticPool } from './components/DomesticPool';
import { PoolProtection } from './components/PoolProtection';
import { PoolGovernance } from './components/PoolGovernance';

async function bootstrap(signal: AbortSignal) {
  const [access, meta] = await Promise.all([fetchAccess(signal), poolMetadata(signal)]);
  if (!Array.isArray(access?.roles) || !Array.isArray(meta?.actions) || !meta.quota || !meta.policy) {
    throw new Error('Invalid pool metadata');
  }
  return { meta, access };
}

const insights = (signal: AbortSignal) => poolInsights({}, signal);
function Insights() {
  const { data, status } = usePoolRead(insights);
  if (!data) return status;
  const { activationRate, deals, protectedAtEnd, claimed, activated } = data.summary;
  return <section className="sw-crm-surface sw-crm-stack" aria-label="近 30 天公海洞察">
    <Metrics items={[
      ['激活率', activationRate == null ? '—' : (activationRate * 100).toFixed(1) + '%'],
      ['转活跃商机', deals], ['期末保护数', protectedAtEnd],
    ]} />
    <WorkbenchTrendChart type="bar" label="近 30 天认领与转化" height={155}
      data={[{ label: '认领', value: claimed }, { label: '激活', value: activated }, { label: '转活跃商机', value: deals }]} />
  </section>;
}

const views = [
  { key: 'pool', label: '国内公海' },
  { key: 'protection', label: '保护与温柔提醒' },
  { key: 'governance', label: '管理治理' },
] as const;

function PoolWorkspace({ onOpenBlueprint, onOpenAccount }: DealsPageProps) {
  const { data, status, reload } = usePoolRead(bootstrap);
  const [view, setView] = useState<typeof views[number]['key']>('pool');
  const [expanded, setExpanded] = useState(false);
  const [notice, setNotice] = useState('');
  const admin = data?.access.roles.includes('crm_admin');
  const roles = data?.access.roles ?? [];
  const readOnly = !data || data.access.readOnly || isPreviewSession() || (roles.length > 0 && roles.every(isReadOnlyCrmRole));
  const meta = data?.meta;
  const canInspect = meta?.actions.includes('pool.insights_read');
  function changed(message: string) {
    setNotice(message);
    reload();
  }
  return <WorkbenchPage className="sw-crm-pool">
    <PageHeader title="增量公海" badge={meta && <div className="sw-crm-segment">
      <WorkbenchTabs label="公海视图" value={view} items={admin ? views : views.slice(0, 2)}
        onChange={next => { setView(next); setNotice(''); }} />
    </div>} actions={<div className="sw-crm-inline-row">
      {meta && <span className="sw-crm-num">本月认领 {meta.quota.claimedThisMonth} / {meta.policy.monthlyClaimLimit}</span>}
      {canInspect && <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起洞察 ▴' : '展开洞察 ▾'}
      </Button>}
      <Button variant="outline" size="sm" onClick={onOpenBlueprint}>系统蓝图</Button>
    </div>} />
    {status}
    {notice && <Alert role="status">{notice}</Alert>}
    {expanded && canInspect && <Insights />}
    {meta && view === 'pool' && <DomesticPool meta={meta} readOnly={readOnly} changed={changed} />}
    {meta && view === 'protection' && <PoolProtection readOnly={readOnly} onOpenAccount={onOpenAccount} />}
    {data && admin && view === 'governance' &&
      <PoolGovernance meta={data.meta} access={data.access} readOnly={readOnly} changed={changed} />}
  </WorkbenchPage>;
}

const noop = () => () => {};
const noViewer = () => null;
export function PoolPage(props: DealsPageProps) {
  const store = workbenchRegistry.viewerV1;
  const viewer = useSyncExternalStore(store?.subscribe ?? noop, store?.getSnapshot ?? noViewer, noViewer);
  return <PoolWorkspace key={(viewer?.viewerKey ?? '') + (typeof window === 'undefined' ? '' : window.location.search)} {...props} />;
}

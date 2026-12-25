// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { OptimizationPanel } from '../src/client/plm-optimization';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';

afterEach(cleanup);
function setup(roles: string[], mode: 'deadstock' | 'normalization' = 'deadstock', financial = true) {
  const request = vi.fn(async ({url,params}: {url:string;params?:Record<string,unknown>}) => {
    const stock = {sap_code:'A',name:'库存件',total_stock_qty:'8',quality_qty:'2',unrestricted_qty:'6',
      aging_days:365,bom_usage_count:0,unit_cost:'24',stock_value:'192',currency:'CNY',lock_version:2};
    const target = {component:'B',name:'主料',parent:'P',qty:3,bom_row_id:'11',currency:'CNY',savings:'72',version:'v1'};
    const cluster = {category:'电容',spec:'100nF',version:'s1',cluster_key:'abc',
      members:[{sap_code:'A',name:'库存件',lifecycle:'NRND'},{sap_code:'B',name:'主料',lifecycle:'Active'}]};
    const item = url.endsWith('Clusters') ? cluster : params?.sap_code ? target : stock;
    return {status:200,data:{data:{canViewFinancials:financial,total:1,items:[item],
      valuations:[{currency:'CNY',totalDeadstockValue:192,substitutableValue:144}]}}};
  });
  render(<AccessControlProvider initialProfile={{userId:'7',roles,...computeWorkbenchCapabilities(roles,{rolesVerifiedFromDb:true})}}>
    <OptimizationPanel mode={mode} client={{request} as any} />
  </AccessControlProvider>);
  return request;
}

it.each([
  ['normalization','plmNormalizationClusters','优选状态','待优选','已优选','decisionStatus','pending,preferred'],
  ['deadstock','plmDeadstockList','呆滞条件','≥ 365 天','零 BOM','deadstockScope','365d,zero_bom'],
] as const)('sends multiple %s choices without the reserved filter parameter',async (mode,action,title,first,second,key,expected) => {
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
  const request = setup(['rd_engineer'],mode);
  const calls = () => request.mock.calls.filter(([req]) => req.url === 'plmWorkbench:' + action);
  fireEvent.click(await screen.findByRole('button',{name:title}));
  fireEvent.click(await screen.findByRole('option',{name:first}));
  fireEvent.click(screen.getByRole('option',{name:second}));
  await waitFor(() => expect(calls().at(-1)?.[0].params).toMatchObject({page:1,[key]:expected}));
  fireEvent.click(screen.getByRole('button',{name:'清空已选'}));
  await waitFor(() => expect(calls().at(-1)?.[0].params?.[key]).toBe(''));
  for (const [req] of calls()) expect(req.params).not.toHaveProperty('filter');
});

it('keeps financial fields out of the engineering table and drawer even on overcomplete responses',async () => {
  const request = setup(['rd_engineer']);
  fireEvent.click(await screen.findByRole('button',{name:'BOM 替代'}));
  fireEvent.click(await screen.findByRole('radio'));
  expect(request.mock.calls.find(([req]) => req.params?.sap_code === 'A')?.[0].params).not.toHaveProperty('filter');
  expect(document.body.textContent).not.toMatch(/单位成本|金额|呆滞总额|节省|CNY|192|144|72/);
  fireEvent.click(screen.getByRole('button',{name:'确认替代'}));
  await screen.findByText('已建立局部替代关系');
  expect(request).toHaveBeenCalledWith(expect.objectContaining({method:'post',url:'plmWorkbench:plmDeadstockSubstitute',
    data:{sap_code:'A',bom_row_id:'11',version:'v1',expected_lock_version:2}}));
});

it('renders CollectionView AG Grid engine with zero legacy cs-table for both modes', async () => {
  setup(['rd_engineer'], 'deadstock');
  await waitFor(() => expect(screen.getByText('库存件')).toBeTruthy());
  expect(document.querySelector('[data-slot="collection-view"]')).toBeTruthy();
  expect(document.querySelector('[data-slot="collection-grid-list"]')).toBeTruthy();
  expect(document.querySelector('.cs-table')).toBeNull();

  cleanup();
  setup(['rd_engineer'], 'normalization');
  await waitFor(() => expect(screen.getByText('100nF')).toBeTruthy());
  expect(document.querySelector('[data-slot="collection-view"]')).toBeTruthy();
  expect(document.querySelector('[data-slot="collection-grid-list"]')).toBeTruthy();
  expect(document.querySelector('.cs-table')).toBeNull();
});

it('requires server and local financial permission and keeps the finance viewer read-only',async () => {
  setup(['finance_viewer']);
  await waitFor(() => expect(screen.getByText('单位成本')).toBeTruthy());
  await waitFor(() => expect(screen.getByText('CNY 192')).toBeTruthy());
  fireEvent.click(await screen.findByRole('button',{name:'BOM 替代'}));
  expect(await screen.findByText(/预计节省.*CNY 72/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'确认替代'})).toBeNull();
  cleanup();
  setup(['finance_viewer'],'deadstock',false);
  await waitFor(() => expect(screen.getByText('库存件')).toBeTruthy());
  expect(document.body.textContent).not.toMatch(/单位成本|金额|CNY/);
});

it('prevents NRND selection and submits only the chosen code and original group version',async () => {
  const request = setup(['rd_engineer'],'normalization');
  fireEvent.click(await screen.findByRole('button',{name:'选择优选料'}));
  const radios = screen.getAllByRole('radio') as HTMLInputElement[];
  expect(radios[0].disabled).toBe(true);
  fireEvent.click(radios[1]);
  fireEvent.click(screen.getByRole('button',{name:'确认优选'}));
  await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({url:'plmWorkbench:plmNormalizationApply',
    data:{cluster_key:'abc',version:'s1',preferred_sap_code:'B'}})));
});

it('formats deadstock summary valuations to at most 2 decimals with thousands separators for financial roles and hides them for engineers',async () => {
  const request = vi.fn(async () => ({
    status:200,
    data:{data:{canViewFinancials:true,total:3,aged180:2,aged365:1,zeroBom:1,items:[],
      valuations:[{currency:'CNY',totalDeadstockValue:10431032.15678,substitutableValue:234567.89123}]}},
  }));
  render(<AccessControlProvider initialProfile={{userId:'8',roles:['finance_viewer'],...computeWorkbenchCapabilities(['finance_viewer'],{rolesVerifiedFromDb:true})}}>
    <OptimizationPanel mode="deadstock" client={{request} as any} />
  </AccessControlProvider>);
  expect(await screen.findByText(/呆滞总额 CNY 10,431,032\.16 · 可替代金额 CNY 234,567\.89/)).toBeTruthy();
  expect(document.body.textContent).not.toContain('10,431,032.15678');

  cleanup();
  render(<AccessControlProvider initialProfile={{userId:'9',roles:['rd_engineer'],...computeWorkbenchCapabilities(['rd_engineer'],{rolesVerifiedFromDb:true})}}>
    <OptimizationPanel mode="deadstock" client={{request} as any} />
  </AccessControlProvider>);
  await screen.findByText(/全部呆滞 3/);
  expect(document.body.textContent).not.toMatch(/呆滞总额|可替代金额|10,431,032|CNY/);
});

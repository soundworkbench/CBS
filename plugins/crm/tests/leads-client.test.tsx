import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LeadsPage } from '../src/client/LeadsPage';
import type { LeadRecord } from '../src/shared/leads';

const sampleLead: LeadRecord = {
  id: '101',
  leadCode: 'LD-20261223-A1B2C3',
  phoneRaw: null,
  phoneNormalized: null,
  contactName: '张工',
  terminalCompany: '星河声学制造有限公司',
  terminalCompanyVerified: true,
  terminalRegistryStatus: 'active',
  callerCompany: '',
  isChannelProxy: false,
  specifiesBrandOrModel: false,
  requirementSummary: '采购工业声学检测仪',
  modelInterest: 'SW-900',
  sourceChannel: 'direct',
  fieldProvenance: { terminalCompany: 'manual' },
  scoreGrade: 'A',
  scoreValue: 78,
  scoreFactors: [
    { key: 'scale', label: '客户规模', weight: 30, points: 20, evidence: '中型企业主体' },
    { key: 'model_match', label: '型号匹配', weight: 30, points: 30, evidence: '命中明确型号：SW-900' },
  ],
  regionCode: 'east',
  departmentId: 'sales',
  teamId: 'A',
  productLine: 'alpha',
  status: 'pending_triage',
  stage: 'to_call',
  ownerId: '4',
  leaderId: '3',
  routeReason: '命中分派规则 R-EAST',
  routeConflict: false,
  nextAction: '明日上午致电确认样机需求',
  nextActionAt: null,
  assignedAt: null,
  lastFollowupAt: null,
  externalTicketNo: null,
  externalSyncStatus: 'none',
  convertedAccountId: null,
  convertedDealId: null,
  archivedReason: null,
  attachments: [],
  version: 1,
  createdBy: '2',
  createdAt: '2026-12-23T01:00:00Z',
  updatedAt: '2026-12-23T01:00:00Z',
  overdue48h: false,
  workingHoursSinceAssigned: 0,
};

describe('LeadsPage UI contracts', () => {
  it('renders the five-column table, inline creation bar, and respects sales vs market insight toggle', () => {
    const salesHtml = renderToStaticMarkup(
      <LeadsPage
        initialState="ready"
        initialItems={[sampleLead]}
        initialActor={{ id: '4', roles: ['crm_sales'], region: 'east', productLines: ['alpha'], readOnly: false }}
        initialDrilldown={{ rows: [], totalOverdue48h: 0, conversionReady: false }}
      />,
    );
    for (const header of ['线索与公司', '意向评分', '下次动作', '渠道来源', '当前状态']) {
      expect(salesHtml).toContain(header);
    }
    expect(salesHtml).toContain('LD-20261223-A1B2C3');
    expect(salesHtml).toContain('星河声学制造有限公司');
    expect(salesHtml).toContain('行内新建线索');
    expect(salesHtml).not.toContain('洞察抽屉');
    expect(salesHtml).not.toMatch(/<select[\s>]/i);

    const marketHtml = renderToStaticMarkup(
      <LeadsPage
        initialState="ready"
        initialItems={[sampleLead]}
        initialActor={{ id: '2', roles: ['crm_marketing'], region: 'east', productLines: ['alpha'], readOnly: false }}
        initialDrilldown={{
          rows: [{ key: 'east', label: 'east', regionCode: 'east', total: 1, pendingTriage: 1, pendingDispatch: 0, assigned: 0, overdue48h: 0 }],
          totalOverdue48h: 0,
          conversionReady: false,
        }}
      />,
    );
    expect(marketHtml).toContain('洞察抽屉');
    expect(marketHtml).toContain('确认分拣');
  });

  it('renders all four shared states: loading, empty queue, error, and forbidden', () => {
    const loadingHtml = renderToStaticMarkup(<LeadsPage initialState="loading" />);
    expect(loadingHtml).toContain('正在加载线索工作区');

    const emptyHtml = renderToStaticMarkup(
      <LeadsPage
        initialState="ready"
        initialItems={[]}
        initialActor={{ id: '4', roles: ['crm_sales'], region: 'east', productLines: ['alpha'], readOnly: false }}
      />,
    );
    expect(emptyHtml).toContain('当前队列暂无线索');

    const errorHtml = renderToStaticMarkup(
      <LeadsPage initialState="error" initialErrorMessage="服务暂时不可用" />,
    );
    expect(errorHtml).toContain('服务暂时不可用');
    expect(errorHtml).toContain('重新加载');

    const forbiddenHtml = renderToStaticMarkup(
      <LeadsPage initialState="forbidden" initialErrorMessage="无权访问线索工作区" />,
    );
    expect(forbiddenHtml).toContain('无权访问线索工作区');
  });

  it('hides inline creation for read-only viewer role', () => {
    const viewerHtml = renderToStaticMarkup(
      <LeadsPage
        initialState="ready"
        initialItems={[sampleLead]}
        initialActor={{ id: '9', roles: ['crm_viewer'], region: 'east', productLines: ['alpha'], readOnly: true }}
      />,
    );
    expect(viewerHtml).not.toContain('行内新建线索');
  });
});

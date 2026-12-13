// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { OverviewPanel } from '../src/client/panels/Overview';
import { invokeTool } from '../src/server/mcp/tools';
import { overview } from '../src/server/workbench/overview';
import { targets } from '../src/server/workbench/strategy';
import { postgresFixture } from './postgres-fixture';

it('shows company prefills in the overview and trend while MCP waits for confirmation', async () => {
  const fixture = await postgresFixture();
  try {
    const { query } = fixture.db;
    await fixture.pg.exec(`
      INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position,mcp_index,mcp_plan)
        VALUES ('CO','PLAN-2027-CO',NULL,'公司','company',0,'{}','{"scope":"company","record_id":"PLAN-2027-CO"}'),
          ('P1','PLAN-2027-P1','L1','甲类产品','active',1,'{"lineId":"P1"}','{}'),
          ('P2','PLAN-2027-P2','L2','乙类产品','active',2,'{"lineId":"P2"}','{}'),
          ('PX','PLAN-2027-PX','L3','丙类产品','active',3,'{"lineId":"PX"}','{}');
      INSERT INTO planning.plan_sections
        (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash)
        VALUES ('company','2.1','三年目标','table','draft','目标',1,
          '[{"key":"2.1-table-1","columns":["指标","基准年","2027","2028","2029"],
            "templateRows":[["达标","","","",""],["挑战","","","",""]]}]',
          '', '待填','fixture','fixture','fixture'),
        ('product_line','3.1','三年目标','table','draft','目标',1,'[]','','已确认','fixture','fixture','fixture');
      INSERT INTO planning.plan_table_contents(line_id,scope,section_number,table_index,revision,rows) VALUES
        ('CO','company','2.1',0,1,'[{"key":"t0","cells":{"2":{"v":"31,200","src":"assistant"},
          "3":{"v":"37,440","src":"assistant"},"4":{"v":"44,928","src":"assistant"}}},
          {"key":"t1","cells":{"2":{"v":"35,000","src":"assistant"}}}]'),
        ('P1','product_line','3.1',0,1,'[{"key":"t0","cells":{"2":{"v":"16,300","src":"assistant"}}}]'),
        ('P2','product_line','3.1',0,1,'[{"key":"t0","cells":{"2":{"v":"10,000","src":"assistant"}}}]'),
        ('PX','product_line','3.1',0,1,'[{"key":"t0","cells":{"2":{"v":"3,700","src":"assistant"}}}]');
    `);
    const actor = { name: '测试', roles: ['planning_reader'] };
    const identity = { credentialId: 'fixture', unionId: 'fixture' };
    const standard = (year: number, amount: number) => ({ tier: '达标', year, amount, unit: '万元', source: '三年目标表' });
    const companyTiers = [standard(2027, 31200), standard(2028, 37440), standard(2029, 44928)];
    const lineTiers = [standard(2027, 16300), standard(2027, 10000), standard(2027, 3700)];

    const pending = await overview(query);
    expect(pending).toMatchObject({
      years: [2027, 2028, 2029],
      company: { tiers: companyTiers, sections: [{ number: '2.1', status: '已预填' }] },
      lines: ['P1', 'P2', 'PX'].map((id, index) => ({ id, tiers: [lineTiers[index]] })),
    });
    render(<OverviewPanel load={{ data: pending, loading: false, reload: () => {} }} />);
    const difference = await screen.findByText('三线合计差额 1,200 万元');
    expect(difference.classList.contains('plan-target-difference')).toBe(true);
    for (const value of ['31,200 万元', '37,440 万元', '44,928 万元', '52.2%', '32.1%', '11.9%']) {
      expect(screen.getByText(value)).toBeTruthy();
    }

    const pendingChart = await targets(query, actor, 'CO');
    const preview = (tier: typeof companyTiers[number]) =>
      ({ ...tier, prefill: true, source: '三年目标表（预填待确认）' });
    expect(pendingChart.tiers).toEqual([...companyTiers, { ...standard(2027, 35000), tier: '挑战' }].map(preview));
    expect(pendingChart.financial?.rows[0].marks[2]?.pending).toBe(true);
    await expect(invokeTool(query, identity, 'planning_get_plan', { line_id: 'CO' })).resolves.toMatchObject({ target_tiers: [] });
    await expect(invokeTool(query, identity, 'planning_list_lines', {})).resolves.toMatchObject(
      ['P1', 'P2', 'PX'].map((lineId, index) => ({ lineId, targetTiers: [lineTiers[index]] })),
    );

    await query(`UPDATE planning.plan_table_contents
      SET rows = jsonb_set(rows, '{0,cells,2}', '{"v":"32,000","src":"owner"}') WHERE line_id = 'CO'`);
    companyTiers[0] = standard(2027, 32000);
    await expect(overview(query)).resolves.toMatchObject({ company: { tiers: companyTiers } });
    await expect(targets(query, actor, 'CO')).resolves.toMatchObject({ tiers: [companyTiers[0], ...companyTiers.slice(1).map(preview), preview({ ...standard(2027, 35000), tier: '挑战' })] });

    await query("UPDATE planning.plan_sections SET status = '已确认' WHERE scope = 'company' AND section_number = '2.1'");
    const confirmedTiers = [...companyTiers, { ...standard(2027, 35000), tier: '挑战' }];
    await expect(overview(query)).resolves.toMatchObject({ company: { tiers: confirmedTiers, sections: [{ status: '已确认' }] } });
    await expect(targets(query, actor, 'CO')).resolves.toMatchObject({ tiers: confirmedTiers });
    await expect(invokeTool(query, identity, 'planning_get_plan', { line_id: 'CO' })).resolves.toMatchObject({ target_tiers: confirmedTiers });
  } finally {
    cleanup();
    await fixture.close();
  }
}, 15000);

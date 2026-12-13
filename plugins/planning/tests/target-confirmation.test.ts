import { expect, it } from 'vitest';
import { invokeTool } from '../src/server/mcp/tools';
import { growth, targets } from '../src/server/workbench/strategy';
import { postgresFixture } from './postgres-fixture';

it('uses the effective section confirmation in the trend, reconciliation and MCP targets', async () => {
  const fixture = await postgresFixture();
  try {
    const { query } = fixture.db;
    await fixture.pg.exec(`
      INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position,mcp_index,mcp_plan)
        VALUES ('P1','PLAN-2027-P1','L1','甲线','active',1,'{"lineId":"P1","type":"product_line"}',
          '{"line_id":"P1","record_id":"PLAN-2027-P1","scope":"product_line"}');
      INSERT INTO planning.plan_sections
        (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash)
        VALUES ('product_line','3.1','三年目标','table','draft','目标',1,
          '[{"key":"3.1-table-1","columns":["指标","基准年","2027"],"templateRows":[["达标","",""]]}]',
          '', '待填','fixture','fixture','fixture'),
        ('product_line','3.15','节点预测','table','draft','预测',2,
          '[{"key":"3.15-table-1","columns":["指标"],"templateRows":[["分类"]]},
            {"key":"3.15-table-2","columns":["年","来源","存量","机会额","加权","预测收入合计"],
              "templateRows":[["2027","","","","",""],["合计","","","","",""]]}]',
          '', '待填','fixture','fixture','fixture');
      INSERT INTO planning.plan_table_contents(line_id,scope,section_number,table_index,revision,rows) VALUES
        ('P1','product_line','3.1',0,1,'[{"key":"t0","cells":{"2":{"v":"100","src":"assistant"}}}]'),
        ('P1','product_line','3.15',1,1,'[{"key":"t1","cells":{"5":{"v":"85","src":"owner"}}}]');
      INSERT INTO planning.plan_section_statuses(product_line_id,scope,section_number,status)
        VALUES ('L1','product_line','3.1','已确认');
    `);
    const actor = { name: '测试', roles: ['planning_reader'] };
    const identity = { credentialId: 'fixture', unionId: 'fixture' };

    async function expectConsistent(confirmed: boolean) {
      const [chart, reconciliation, units, plan] = await Promise.all([
        targets(query, actor, 'P1'),
        growth(query, actor, 'P1'),
        invokeTool(query, identity, 'planning_list_lines', {}),
        invokeTool(query, identity, 'planning_get_plan', { line_id: 'P1' }),
      ]);
      const tiers = confirmed ? [{ tier: '达标', year: 2027, amount: 100, unit: '万元', source: '三年目标表' }] : [];
      expect(chart.financial?.rows[0].cells[2]).toBe('100');
      expect(chart.financial?.rows[0].marks[2]?.pending).toBe(!confirmed);
      expect(reconciliation.reconciliation).toMatchObject([
        { year: 2027, forecast: 85, target: confirmed ? 100 : null, difference: confirmed ? -15 : null },
      ]);
      expect(chart.tiers).toEqual(confirmed ? tiers : [
        { tier: '达标', year: 2027, amount: 100, unit: '万元', source: '三年目标表（预填待确认）', prefill: true },
      ]);
      expect(units).toMatchObject([{ lineId: 'P1', targetTiers: tiers }]);
      expect(plan).toMatchObject({ line_id: 'P1', target_tiers: tiers });
    }

    await expectConsistent(true);
    await query("UPDATE planning.plan_sections SET status = '已确认' WHERE scope = 'product_line' AND section_number = '3.1'");
    await query("UPDATE planning.plan_section_statuses SET status = '待填' WHERE product_line_id = 'L1' AND section_number = '3.1'");
    await expectConsistent(false);
    await query("DELETE FROM planning.plan_section_statuses WHERE product_line_id = 'L1' AND section_number = '3.1'");
    await expectConsistent(true);
    await query("UPDATE planning.plan_sections SET status = '待填' WHERE scope = 'product_line' AND section_number = '3.1'");
    await query("INSERT INTO planning.plan_line_owner_state (product_line_id, planning_confirmed_sections) VALUES ('L1', '[\"3.1\"]')");
    await expectConsistent(true);
  } finally {
    await fixture.close();
  }
}, 15000);

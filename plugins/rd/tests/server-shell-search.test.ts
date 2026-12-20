import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeEngineeringText, SENSITIVE_ENGINEERING_WORD_TEXT } from '../src/server/part-selector/projection';

import { adapterFor, clearShellRegistry, shellSearchTransaction as transaction } from './fixtures/shell-search';

const amountRows = [
  { code: 'QA-MAT-AMOUNT', name: '试制夹具物料 金额 1250.00' },
  { code: 'QA-IPD-AMOUNT', name: '试制夹具项目 金额:1250.00' },
];
const sensitiveSamples = [
  ['１３８', '００００', '８０００'].join(''), '+00 44 1234 5678', '(010) 1234-5678',
  'fixture@example.org', ['1101', '0019990101', '123X'].join(''), ['ou', 'fixture'].join('_'),
  ['on', 'fixture'].join('_'), '7' + '1'.repeat(18), '联系人：核验专员',
  'employee_name fixture', '采购\u200b底价 ￥12', '金额 1250.00',
];
const extraSensitiveSamples = ['项目组成员：结构工程师', '总价 1250.00', '预算 1250.00', 'total price 1250.00', '＋０１２３４５６７'];
const isSearchQuery = (sql: string) => /FROM rd_(?:plm_parts|projects) AS src/.test(sql);
const engineeringValues = ['-40 ~ +105°C', '1250.00 Hz', '3.3 V', '4.7 kΩ', '100 nF', '±5%'];

afterEach(() => {
  clearShellRegistry();
  vi.useRealTimers();
});

describe('Shared shell engineering search', () => {
  it('scopes candidate SQL before ranking and still filters unexpected rows while keeping public parts', async () => {
    const query = vi.fn(async (sql: string, options: Record<string, unknown>) => {
      if (sql.includes('FROM rd_projects AS src')) {
        expect(sql).toContain('src.work_item_id = ANY($allowedProjects::text[])');
        expect(options.bind).toMatchObject({ allowedProjects: ['OWN'] });
        return [[{ code: 'OWN', name: '夹具甲' }, { code: 'PRIVATE', name: '夹具乙' }]];
      }
      if (sql.includes('FROM rd_plm_parts AS src')) return [[{ code: 'SAP-A', name: '夹具物料' }]];
      return [[]];
    });
    const search = adapterFor(query, undefined, {
      rd_projects: [{ work_item_id: 'OWN', project_manager_user_id: '27' }, { work_item_id: 'PRIVATE' }],
      rd_ipd_tasks: [{ project_id: 'PRIVATE', assignee_user_id: '27' }],
    });
    const hits = await search('夹具', undefined, { userId: '27', roles: ['rd_member'] });
    expect(hits.map(hit => hit.id)).toEqual(['rd:part:SAP-A', 'rd:project:OWN']);
    const other = await search('夹具', undefined, { userId: '28', roles: ['member'] });
    expect(other.map(hit => hit.id)).toEqual(['rd:part:SAP-A']);
  });

  it('binds a PostgreSQL predicate that excludes generic amounts from both candidate sources', async () => {
    const checked: Array<{ sql: string; matches: boolean[] }> = [];
    const search = adapterFor(async (sql, options) => {
      if (!isSearchQuery(sql)) return [];
      const pattern = new RegExp((options.bind as { sensitiveWords: string }).sensitiveWords, 'iu');
      checked.push({ sql, matches: amountRows.map(({ name }) => pattern.test(name)) });
      return [amountRows.filter(({ name }) => !pattern.test(name))];
    });
    await expect(search('试制夹具')).resolves.toEqual([]);
    expect(checked).toHaveLength(2);
    expect(checked.map(({ sql }) => sql.match(/FROM (\w+) AS src/)?.[1])).toEqual(['rd_plm_parts', 'rd_projects']);
    for (const { sql, matches } of checked) {
      expect(sql).toContain('clean.name COLLATE "C" !~* $sensitiveWords');
      expect(matches).toEqual([true, true]);
    }
  });

  it('blocks amount rows in the projection even if the candidate query returns them', async () => {
    const search = adapterFor(async (sql) => isSearchQuery(sql) ? [amountRows] : []);
    for (const query of ['试制夹具', '1250.00', '金额']) {
      await expect(search(query)).resolves.toEqual([]);
    }
    expect(sanitizeEngineeringText('隔振支座 1250.00 Hz')).toBe('隔振支座 1250.00 Hz');
  });

  it('matches material and project titles inside /rd, using literal query binds and strict SQL redaction', async () => {
    const query = vi.fn(async (sql: string, _options: Record<string, unknown>) => {
      if (sql.includes('rd_plm_parts')) return [[{ code: 'SAP-0603+', name: '光学阵列陶瓷电容 100nF' }]];
      if (sql.includes('rd_projects')) return [[{ code: 'NAT-420', name: '光学阵列校准' }]];
      return [];
    });
    const search = adapterFor(query);
    expect(await search(' 光学阵列 ')).toEqual([
      { id: 'rd:part:SAP-0603+', label: '光学阵列陶瓷电容 100nF', detail: 'SAP-0603+', path: '/plm/plm?q=SAP-0603%2B' },
      { id: 'rd:project:NAT-420', label: '光学阵列校准', detail: 'NAT-420', path: '/plm/ipd?project=NAT-420' },
    ]);
    for (const [sql, options] of query.mock.calls.filter(([sql]) => isSearchQuery(sql))) {
      expect(sql).toContain('clean.name COLLATE "C" !~* $sensitiveWords');
      expect(sql).toContain('clean.code COLLATE "C" !~* $sensitiveWords');
      expect(sql).toMatch(/btrim\(src\.(sap_code|work_item_id), \$catalogIdTrimChars\)/);
      expect(sql).toMatch(/lower\(btrim\(src\.(sap_code|work_item_id), \$catalogIdTrimChars\) COLLATE "C"\) = \$term/);
      expect(sql).toContain('LIKE $prefix');
      expect(sql).toContain("ESCAPE E'\\\\'");
      expect(sql).toContain('translate(normalize(src.name, NFKC), $engineeringChars, $controlSpaces)');
      expect(sql).toContain('src.name COLLATE "C" ~ $nameCandidate');
      expect(sql).not.toContain('光学阵列');
      expect(options).toMatchObject({ bind: { term: '光学阵列', sensitiveWords: SENSITIVE_ENGINEERING_WORD_TEXT.source }, transaction });
      expect(sql).toContain('GROUP BY clean.code COLLATE "C"');
      expect(sql.lastIndexOf('!~* $sensitive')).toBeLessThan(sql.lastIndexOf('LIMIT 64'));
      expect(sql).not.toMatch(/\b(?:OFFSET|MATERIALIZED|UNION)\b|IS NOT NFKC NORMALIZED/);
      if (sql.includes('rd_projects')) expect(sql).toContain('is_test IS NOT TRUE');
    }
    expect(query).toHaveBeenCalledWith('SET LOCAL statement_timeout = 300', { transaction });
  });

  it.each([...sensitiveSamples, ...extraSensitiveSamples])('drops unsafe titles, IDs and search terms (%s)', async (unsafe) => {
    const query = vi.fn(async (sql: string) => isSearchQuery(sql)
      ? [[{ code: 'SAP-1', name: `工程名称 ${unsafe}` }, { code: unsafe, name: '工程名称' }]]
      : []);
    const search = adapterFor(query);
    expect(await search(unsafe)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
    expect(await search('工程名称')).toEqual([]);
  });

  it.each(engineeringValues)('preserves engineering quantities (%s)', (value) => {
    expect(sanitizeEngineeringText(`试制件 ${value}`)).toBe(`试制件 ${value}`);
  });

  it.each(['5010001735', 'STM32'])('returns a material for %s via bound code or name candidates', async (input) => {
    const row = { code: '5010001735', name: 'STM32 微控制器' };
    const search = adapterFor(async (sql, options) => {
      if (!sql.includes('rd_plm_parts')) return [[]];
      const binds = options.bind as { term: string; prefix: string };
      expect(binds.term).toBe(input.toLowerCase());
      expect(binds.prefix).toBe(`${input.toLowerCase()}%`);
      return [[row]];
    });
    await expect(search(input)).resolves.toEqual([
      { id: 'rd:part:5010001735', label: row.name, detail: row.code, path: '/plm/plm?q=5010001735' },
    ]);
  });

  it('binds wildcard characters literally in the code prefix', async () => {
    const query = vi.fn(async () => [[]]);
    await expect(adapterFor(query)(' QA_50% ')).resolves.toEqual([]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("ESCAPE E'\\\\'"), {
      bind: expect.objectContaining({ term: 'qa_50%', prefix: 'qa\\_50\\%%' }),
      transaction,
    });
  });

  it('normalizes full-width terms and queries each source once', async () => {
    const query = vi.fn(async (sql: string, options: Record<string, unknown>) => {
      if (!sql.includes('FROM rd_plm_parts AS src')) return [[]];
      const bind = options.bind as { term: string; engineeringChars: string; controlSpaces: string };
      const name = '￢ＲＥ\u200bＳＥＴ 核验器件';
      expect(bind.term).toBe('¬reset');
      expect(bind.engineeringChars.indexOf('\u200b')).toBeGreaterThanOrEqual(bind.controlSpaces.length);
      expect(sanitizeEngineeringText(name).toLowerCase()).toContain(bind.term);
      return [[{ code: 'SAP-ST-QA', name }]];
    });
    await expect(adapterFor(query)('￢ＲＥＳＥＴ')).resolves.toMatchObject([
      { id: 'rd:part:SAP-ST-QA', label: '¬RESET 核验器件' },
    ]);
    expect(query.mock.calls.filter(([sql]) => isSearchQuery(sql))).toHaveLength(2);
  });

  it('keeps invariant Chinese punctuation literal in the name prefilter', async () => {
    const query = vi.fn(async (sql: string, { bind }: Record<string, unknown>) => {
      if (!sql.includes('FROM rd_plm_parts AS src')) return [[]];
      const pattern = new RegExp((bind as { nameCandidate: string }).nameCandidate, 'u');
      expect(pattern.test('光学整机“通用”《电容》【试制】—·')).toBe(false);
      expect(pattern.test('贴片芯片“ＳＴＭ３２”')).toBe(true);
      return [[]];
    });
    await expect(adapterFor(query)('STM32')).resolves.toEqual([]);
    expect(query.mock.calls.filter(([sql]) => sql.includes('FROM rd_plm_parts AS src'))).toHaveLength(1);
  });

  it('finds normalized matches and filters sensitive PostgreSQL rows before applying the limit', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE rd_plm_parts (sap_code text PRIMARY KEY, name text);
        CREATE TABLE rd_projects (work_item_id text PRIMARY KEY, name text, is_test boolean, deleted_at timestamptz);
        INSERT INTO rd_plm_parts VALUES
          ('  Qa-Mixed-001', '贴片芯片（ＳＴＭ３２，试制）'),
          ('QA-COMPAT', 'ﬃ端子、é芯片'),
          ('QA-FORMAT', '￢ＲＥ\u200bＳＥＴ 核验器件'),
          ('QA-CONTROL', '部件\t光学'),
          ('　QA-WIDE-PAD', '核验部件'),
          (E'\\tQA-TAB-PAD', '核验部件'),
          (E'\\r\\nQA-CRLF-PAD', '核验部件'),
          ('QA-employee_name', '去重复测物料 工程规格'),
          ('ZZ-SAFE', '核验夹具“工程件” 1260.00 Hz'),
          ('ZZ-DEDUP-SAFE', '去重复测物料 独立规格'),
          ('ZZ-CLIPPED-SAFE', '核验截断夹具');
        INSERT INTO rd_plm_parts
          SELECT 'AA-UNSAFE-' || id, '核验夹具 采购底价 1250.00' FROM generate_series(1, 80) AS id;
        INSERT INTO rd_plm_parts
          SELECT '!' || id, '核验夹具 工程部件' FROM generate_series(1, 80) AS id;
        INSERT INTO rd_plm_parts
          SELECT repeat(' ', id) || 'QA-DEDUP',
            CASE WHEN id = 63 THEN '去重复测物料 优先规格' ELSE '去重复测物料 通用规格' END
          FROM generate_series(0, 63) AS id;
        INSERT INTO rd_plm_parts
          SELECT repeat(' ', 64) || 'QA-DEDUP', '去重复测物料 金' || chr(8203) || '额 1250.00';
        INSERT INTO rd_plm_parts
          SELECT 'AA-FORMAT-AMOUNT-' || id,
            '去重复测物料 金' || chr(8203) || chr(id) || '额 1250.00'
          FROM unnest(ARRAY[8204, 8205, 8288, 65279]) AS id;
        INSERT INTO rd_plm_parts
          SELECT 'AA-LONG-FORMAT-AMOUNT', '去重复测物料 金属工装 金' || repeat(chr(8203), 10) || '额 1250.00';
        INSERT INTO rd_plm_parts VALUES ('AA-LATER-AMOUNT', '去重复测物料 金属工装 金额 1250.00');
        INSERT INTO rd_projects VALUES
          ('Qa-Project', '核验夹具项目', false, NULL),
          ('Qa-Test-Project', '核验夹具测试项目', true, NULL),
          ('Qa-Deleted-Project', '核验夹具已删项目', false, NOW());
      `);
      const clippedName = '核验截断夹具'.padEnd(90, 'X') + ' mock nameplate!';
      expect(sanitizeEngineeringText(clippedName)).toBe(clippedName);
      expect(sanitizeEngineeringText(clippedName.slice(0, 100))).toBe('');
      await pg.query(`INSERT INTO rd_plm_parts
        SELECT 'AA-CLIPPED-' || id, $1 FROM generate_series(1, 64) AS id`, [clippedName]);
      for (const [index, sample] of [...sensitiveSamples, ...extraSensitiveSamples].entries()) {
        const row = [`QA-SENSITIVE-${index}`, `核验夹具 ${sample}`];
        await pg.query('INSERT INTO rd_plm_parts VALUES ($1, $2)', row);
        await pg.query('INSERT INTO rd_projects VALUES ($1, $2, false, NULL)', row);
      }
      const search = adapterFor(async (sql, { bind, transaction }) => {
        const names: string[] = [];
        const statement = sql.replace(/\$([a-z][\w]*)/gi, (_, key: string) => {
          if (!names.includes(key)) names.push(key);
          return `$${names.indexOf(key) + 1}`;
        });
        const { rows } = await (transaction as Transaction).query(statement, names.map((key) => (bind as Record<string, string>)[key]));
        return [rows];
      }, (callback) => pg.transaction(callback));

      for (const query of ['ＳＴＭ３２', 'STM32', '  qA-MiXed-001 ', '贴片芯片']) {
        await expect(search(query)).resolves.toEqual([
          { id: 'rd:part:Qa-Mixed-001', label: '贴片芯片(STM32,试制)', detail: 'Qa-Mixed-001', path: '/plm/plm?q=Qa-Mixed-001' },
        ]);
      }
      for (const [query, code] of [['ffi', 'QA-COMPAT'], ['é芯片', 'QA-COMPAT'], ['¬reset', 'QA-FORMAT'], ['部件 光学', 'QA-CONTROL']]) {
        await expect(search(query)).resolves.toEqual([expect.objectContaining({ id: `rd:part:${code}` })]);
      }
      await expect(search('核验夹具')).resolves.toEqual([
        { id: 'rd:part:ZZ-SAFE', label: '核验夹具“工程件” 1260.00 Hz', detail: 'ZZ-SAFE', path: '/plm/plm?q=ZZ-SAFE' },
        { id: 'rd:project:Qa-Project', label: '核验夹具项目', detail: 'Qa-Project', path: '/plm/ipd?project=Qa-Project' },
      ]);
      await expect(search('Qa-Deleted-Project')).resolves.toEqual([]);
      for (const code of ['QA-WIDE-PAD', 'QA-TAB-PAD', 'QA-CRLF-PAD']) {
        await expect(search(code)).resolves.toEqual([expect.objectContaining({ id: `rd:part:${code}`, detail: code })]);
      }
      await expect(search('核验截断夹具')).resolves.toEqual([expect.objectContaining({ id: 'rd:part:ZZ-CLIPPED-SAFE' })]);
      await expect(search('QA-SENSITIVE')).resolves.toEqual([]);
      await expect(search('去重复测物料')).resolves.toEqual([
        { id: 'rd:part:QA-DEDUP', label: '去重复测物料 优先规格', detail: 'QA-DEDUP', path: '/plm/plm?q=QA-DEDUP' },
        { id: 'rd:part:ZZ-DEDUP-SAFE', label: '去重复测物料 独立规格', detail: 'ZZ-DEDUP-SAFE', path: '/plm/plm?q=ZZ-DEDUP-SAFE' },
      ]);
    } finally {
      await pg.close();
    }
  }, 15000);

  it('returns an empty array after both sources complete without matches', async () => {
    const search = adapterFor(async () => [[]]);
    await expect(search('无匹配料件')).resolves.toEqual([]);
  });

  it('preserves healthy results when one source throws a database error', async () => {
    const search = adapterFor(async (sql) => {
      if (sql.includes('rd_projects')) throw new Error('database unavailable');
      return sql.includes('rd_plm_parts') ? [[{ code: 'SAP-QA', name: '夹具组件' }]] : [];
    });
    await expect(search('夹具')).resolves.toMatchObject([
      { id: 'rd:search-unavailable', label: '研发搜索暂不可用' },
      { id: 'rd:part:SAP-QA', label: '夹具组件' },
    ]);
  });

  it('limits each group and exposes timeout while preserving menu matches', async () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ code: `FIXTURE-${i}`, name: '夹具组件' }));
    const search = adapterFor(async (sql) => isSearchQuery(sql) ? [rows] : []);
    const results = await search('夹具');
    expect(results).toHaveLength(10);
    expect(results.filter(({ path }) => path.startsWith('/plm/plm'))).toHaveLength(5);
    expect(results.filter(({ path }) => path.startsWith('/plm/ipd'))).toHaveLength(5);

    vi.useFakeTimers();
    const degradedSearch = adapterFor(async (sql) => {
      if (sql.includes('rd_plm_parts')) return [[]];
      if (sql.includes('rd_projects')) {
        return new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error('statement timeout')), 350);
        });
      }
      return [];
    });
    const pending = degradedSearch('研发项目');
    await vi.advanceTimersByTimeAsync(300);
    await expect(pending).resolves.toMatchObject([
      { id: 'rd:search-unavailable', label: '研发搜索暂不可用' },
      { id: 'rd:dev', label: '研发项目', path: '/plm/dev' },
    ]);
    await vi.advanceTimersByTimeAsync(50);
  });
});

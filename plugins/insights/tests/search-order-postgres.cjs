// Run only in the isolated PG fixture. The caller supplies the loaded plugin
// and its read-only database. Replace only the source relation with constants.
const assert = require('node:assert/strict');

module.exports = async function checkSearchOrder(db, search, record) {
  const sql = db.sequelize;
  const original = sql.query;
  const [[state]] = await sql.query("SELECT current_setting('transaction_read_only') AS ro");
  assert.equal(state.ro, 'on');
  const keyword = '声学设备';
  const invalid = ['missing', 'contact-4', 'people-5', 'ou_6', 'phone-7', 'bad%8', 'id-9' + '/'.repeat(170)];
  let relation, prefix, calls, scenario, ctrl;
  sql.query = function (statement, ...args) {
    if (typeof statement === 'string' && statement.startsWith('SELECT ') && statement.includes(relation)) {
      calls++;
      assert.match(statement, /LIMIT 16\b/);
      if (calls === 2 && scenario === 'failure') return original.call(this, 'SELECT 1/0', ...args);
      if (calls === 2 && scenario === 'timeout') return original.call(this, 'SELECT pg_sleep(1)', ...args);
      if (calls === 2 && scenario === 'late') {
        return original.call(this, prefix + statement, ...args).then(rows => {
          ctrl.abort('client_abort');
          return rows;
        });
      }
      statement = prefix + statement;
    }
    return original.call(this, statement, ...args);
  };
  try {
    for (const [table, section] of [['ins_news_items', 'news'], ['ins_tenders', 'tenders']]) {
      relation = 'FROM "' + table + '"';
      const control = new Map();
      for (const mode of ['oneBad', 'oneBadTrim', 'mixed', 'deep', 'ties', 'noTopic',
        'hint', 'hintTrim', 'titleCase', 'titleCaseTrim', 'realCase', 'newWhitespace', 'middle', 'many',
        'aHit', 'promote', 'middleDeep', 'all17extra', 'all40', 'all40tie', 'failure', 'timeout', 'late']) {
        calls = 0;
        scenario = mode;
        ctrl = new AbortController();
        const word = mode === 'noTopic' ? 'sample' :
          /^(titleCase|realCase|many)/.test(mode) ? 'test equipment' : keyword;
        const total = mode === 'deep' || mode === 'middleDeep' ? 2000 :
          mode.startsWith('all40') ? 56 : mode === 'all17extra' ? 33 : ['mixed', 'ties', 'noTopic', 'middle', 'many'].includes(mode) ? 48 : 17;
        const values = [];
        for (let i = 1; i <= total; i++) {
          let title = '市场资讯', source = 'note-' + i;
          if (i === 16) title = mode === 'oneBadTrim' ? '　' + word + '　' : word + '模型';
          if (mode === 'ties' && [2, 5].includes(i)) title = word + '仪器';
          if (i > 16) {
            title = word;
            if (mode !== 'noTopic') source = invalid[(i - 17) % invalid.length];
            if (mode === 'deep' && i === total || mode === 'ties' && i >= total - 1) {
              title = '\t\u00a0\ufeff' + word + '\r\n　';
              source = 'ok:part/' + i;
            }
          }
          if (i > 16 && /^(hint|titleCase|realCase|newWhitespace|many)/.test(mode)) {
            source = mode.startsWith('hint') || mode === 'many' && i % 2 ? 'Dr.Test-' + i : 'note-' + i;
            if (mode.startsWith('titleCase') || mode === 'many') title = 'Test Equipment';
            if (mode === 'realCase' || mode === 'many' && i === total) title = 'TEST EQUIPMENT';
            if (!['hint', 'titleCase'].includes(mode)) title = '\t　' + title + '\u00a0\r';
          }
          if (mode === 'aHit' || mode === 'promote') {
            if (i === 1) { title = word; source = 'missing'; }
            if (i === 16 && mode === 'aHit') title = '行业动态';
            if (i === 17) { title = mode === 'aHit' ? word + '模型' : word; source = 'ok-17'; }
          }
          if (mode.startsWith('all') && i > 16) source = 'ok-' + i;
          if (mode === 'middleDeep' && i === 1001) source = 'ok-1001';
          if (mode === 'middle' && i === 30) source = 'ok-30';
          values.push('(' + [i, sql.escape(source), sql.escape(JSON.stringify({ title })) + '::json'].join(',') + ')');
        }
        // A buyer or summary matches the SQL predicate without a displayable result.
        const field = section === 'news' ? 'summary' : 'buyer';
        prefix = `WITH "${table}" AS (
          SELECT id, source_id, (payload::jsonb || jsonb_build_object('${field}', ${sql.escape(word)}))::json AS payload_json,
            '${section}'::text AS section, false AS deleted, NULL::text AS changed_at,
            now() - id * interval '1 hour' AS published_at, false AS reader_visible, NULL::text AS reader_search
          FROM (VALUES ${values.join(',')}) AS v(id,source_id,payload)) `;
        if (mode === 'all40tie') prefix = prefix.replace("now() - id * interval '1 hour'", 'now()');
        const events = [], starts = [], signal = ctrl.signal;
        const results = await search('　\t' + word + '\n ', signal, {
          signal, reportCategoryStart: c => starts.push(c), limit: 20, deadlineAtMs: Date.now() + 1100, reportCategory: e => events.push(e),
        }).catch(error => {
          assert.equal(mode, 'late');
          assert.equal(error, signal.reason);
          return [];
        });
        for (let i = 0; i < 500 && sql.connectionManager.pool.using; i++) {
          await new Promise(resolve => setTimeout(resolve, 3));
        }
        assert.equal(sql.connectionManager.pool.using + sql.connectionManager.pool.waiting, 0);
        const ids = results.filter(r => r.id.startsWith(table + ':')).map(r => Number(r.id.split(':')[1]));
        const event = events.find(e => e.category === section);
        const expected = mode.startsWith('all') ? Array.from({ length: 16 }, (_, i) => mode === 'all40tie' ? 56 - i : 17 + i)
          : ({ ties: [47, 48, 2, 5, 16], deep: [2000, 16], middle: [30, 16], middleDeep: [1001, 16],
            many: [48, 16], realCase: [17, 16], newWhitespace: [17, 16], promote: [17, 16], aHit: [17], late: [] })[mode] ?? [16];
        assert.equal(calls, 2);
        assert.equal(starts.filter(c => c === section).length, 1);
        assert.equal(events.filter(e => e.category === section).length, 1);
        assert.deepEqual(ids, expected);
        const reason = ({ failure: 'source_error', timeout: 'deadline', late: 'client_abort' })[mode] ?? 'scan_limit';
        assert.deepEqual([event.status, event.reason, !!event.truncated, event.count],
          [mode === 'late' ? 'aborted' : 'partial', reason, mode !== 'late', ids.length]);
        control.set(mode, ids);
        record({ section, mode, ids, calls, count: event.count, reason: event.reason });
      }
      for (const rejected of ['oneBadTrim', 'hint', 'hintTrim', 'titleCase', 'titleCaseTrim', 'mixed']) {
        assert.deepEqual(control.get(rejected), control.get('oneBad'));
      }
      assert.deepEqual(control.get('realCase'), control.get('newWhitespace'));
      assert.notDeepEqual(control.get('realCase'), control.get('titleCaseTrim'));
      // Adding lower-ranked matches must never move a unique exact match
      // behind the cut. The expected order is independent of the SQL hints.
      scenario = 'append';
      const field = section === 'news' ? 'summary' : 'buyer';
      const variants = [
        '声学Test Equipment', '仪器Market Model', 'éTest Equipment', 'ΩTest Equipment',
        '한Test Equipment', 'カTest Equipment', '声学TEST EQUIPMENT', '声学test equipment',
        '声学Ｔｅｓｔ Equipment', 'Test Equipment',
      ];
      const pads = ['', ' ', '\t\r\n', '\u3000', '\ufeff\u00a0'];
      for (const [variant, label] of variants.entries()) {
        const word = label.normalize('NFKC').toLowerCase();
        const rejected = label === 'Test Equipment';
        for (const [position, total, ordinary] of [
          [1, 33, 'none'], [16, 33, 'none'], [17, 32, 'none'], [17, 33, 'none'],
          [17, 100, 'none'], [33, 100, 'none'], [2000, 2000, 'none'],
          [17, 33, 'prefix'], [17, 33, 'all'], [33, 64, 'all'],
        ]) {
          calls = 0;
          const pad = pads[(variant + position + total) % pads.length];
          const other = ordinary === 'all' ? 'true' : ordinary === 'prefix' ? 'id=16' : 'false';
          prefix = `WITH "${table}" AS (
            SELECT id, 'part-' || id AS source_id, json_build_object(
              'title', CASE WHEN id=${position} THEN ${sql.escape(pad + label + pad)}
                WHEN ${other} THEN ${sql.escape(word + '公告')} ELSE '行业动态' END,
              '${field}', ${sql.escape(word)}) AS payload_json, '${section}'::text AS section,
              false AS deleted, NULL::text AS changed_at, now() - id * interval '1 hour' AS published_at,
              false AS reader_visible, NULL::text AS reader_search FROM generate_series(1,${total}) id) `;
          const events = [], starts = [], signal = new AbortController().signal;
          const hits = await search(word, signal, { signal, limit: 20, deadlineAtMs: Date.now() + 1100,
            reportCategoryStart: c => starts.push(c), reportCategory: e => events.push(e) });
          const ids = hits.map(hit => Number(hit.id.split(':')[1]));
          const expected = rejected ? [] : [position];
          if (ordinary === 'prefix') expected.push(16);
          if (ordinary === 'all') expected.push(...Array.from({ length: 16 - expected.length }, (_, i) => i + 1));
          assert.deepEqual(ids, expected, [section, variant, position, total, ordinary].join('/'));
          assert.equal(calls, 2);
          assert.equal(starts.filter(c => c === section).length, 1);
          assert.deepEqual(events.filter(e => e.category === section).map(e => [e.status, e.reason, e.truncated, e.count]),
            [['partial', 'scan_limit', true, ids.length]]);
          record({ section, mode: scenario, variant, position, total, ordinary, calls, ids });
        }
      }
    }
  } finally {
    sql.query = original;
  }
};

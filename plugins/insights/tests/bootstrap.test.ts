import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { INSIGHTS_MENUS } from '../src/shared/insights-menus';
import { INSIGHTS_COLLECTIONS } from '../src/server/collections';

it('generates four native blueprints and covers every managed collection in an offline dry run', () => {
  const script = fileURLToPath(new URL('../scripts/init-insights-workbench-2.0.mjs', import.meta.url));
  const execute = () => execFileSync(process.execPath, [script, '--dry-run'], {
    encoding: 'utf8', env: {},
  });
  const dryRun = execute();
  const plan = JSON.parse(dryRun);
  expect(plan.dryRun).toBe(true);
  expect(plan.views).toHaveLength(4);
  expect(plan.shellMenus).toEqual(INSIGHTS_MENUS);
  expect(plan.shellMenus).toHaveLength(7);
  expect(plan.shellMenus.every((menu: object) => !('children' in menu))).toBe(true);
  expect(plan.views.map(({ workbenchPath }: { workbenchPath: string }) => workbenchPath)).toEqual([
    '/insights/news', '/insights/tenders', '/insights/companies', '/insights',
  ]);
  const schemaFields = new Set([...dryRun.matchAll(/"x-collection-field": "([^"]+)"/g)].map((match) => match[1]));
  const allowed = new Set(INSIGHTS_COLLECTIONS.flatMap(({ name, fields }) => fields.map((field) => name + '.' + field.name)));
  expect([...schemaFields].every((key) => allowed.has(key))).toBe(true);
  for (const { name, fields } of INSIGHTS_COLLECTIONS) {
    expect(plan.metadata.find((item: { name: string }) => item.name === name).fields.map((field: { name: string }) => field.name))
      .toEqual(fields.map((field) => field.name));
  }
  expect(plan.metadata.map(({ name }: { name: string }) => name)).toEqual(INSIGHTS_COLLECTIONS.map(({ name }) => name));
  expect(new Set(plan.views.flatMap(({ collections }: { collections: string[] }) => collections))).toEqual(
    new Set(INSIGHTS_COLLECTIONS.map(({ name }) => name)),
  );
  expect(dryRun).not.toContain('people');
  expect(dryRun).toContain('TableBlockProvider');
  expect(dryRun).toContain('Action.Drawer');
  expect(dryRun).toContain('Filter.Action');
  expect(execute()).toBe(dryRun);
});

it('aligns the menu and direct company paths after metadata upgrade and preserves existing pages on repeated runs', () => {
  const script = new URL('../scripts/init-insights-workbench-2.0.mjs', import.meta.url).href;
  const check = `
    import assert from 'node:assert/strict';
    import { initialize, metadata } from ${JSON.stringify(script)};
    const oldFields = new Set(['image_proxy_url', 'target_type', 'target_key', 'label', 'tags', 'payload_json', 'ontology_ref']);
    let installed = metadata.map(({ name, fields }) => ({
      name, fields: fields.filter(({ name: field }) => field === 'payload_json' && name !== 'ins_ontology_conversions' || !oldFields.has(field)),
    }));
    const routes = [];
    const schemas = new Map();
    const mutations = [];
    const response = (data) => Response.json({ data });
    const fetcher = async (url, options) => {
      const body = options.body && JSON.parse(options.body);
      if (body) mutations.push(url.pathname);
      switch (url.pathname) {
        case '/api/collections:listMeta': return response(installed);
        case '/api/desktopRoutes:list': return response(routes);
        case '/api/desktopRoutes:create': {
          const record = { ...body, id: routes.length + 1 };
          routes.push(record);
          return response(record);
        }
        case '/api/desktopRoutes:update': {
          const record = routes.find(({ id }) => String(id) === url.searchParams.get('filterByTk'));
          Object.assign(record, body);
          return response(record);
        }
        case '/api/uiSchemas:insert':
          schemas.set(body['x-uid'], body);
          return response(body);
        default: {
          assert(url.pathname.startsWith('/api/uiSchemas:getJsonSchema/'));
          const uid = url.pathname.split('/').at(-1);
          return schemas.has(uid) ? response(schemas.get(uid)) : new Response(null, { status: 404 });
        }
      }
    };
    const env = { INSIGHTS_NOCOBASE_URL: 'https://example.org', INSIGHTS_NOCOBASE_BOOTSTRAP_TOKEN: ['fixture', 'credential'].join('-') };
    const run = () => initialize({ dryRun: false, env, fetcher });

    await assert.rejects(run(), /请先安装或升级洞察插件集合/);
    assert.equal(mutations.length, 0);
    installed = metadata;
    const result = await run();
    assert.equal(routes.length, 5);
    assert.equal(schemas.size, 4);
    assert.equal(mutations.length, 9);
    assert.deepEqual(new Set(routes.flatMap(({ options }) => options?.workbenchPaths ?? [])),
      new Set([...result.shellMenus.map(({ path }) => path), '/insights/exhibitions', '/insights/company-directory']));
    const company = routes.find(({ schemaUid }) => schemaUid.endsWith('-companies'));
    const schema = schemas.get(company.schemaUid);
    company.options = { workbenchPath: '/old-entry', retained: 'custom' };
    const existingId = company.id;
    await run();
    assert.equal(company.id, existingId);
    assert.equal(schemas.get(company.schemaUid), schema);
    assert.deepEqual(company.options, {
      retained: 'custom', workbenchPath: '/insights/companies',
      workbenchPaths: ['/insights/companies', '/insights/products', '/insights/exhibitions', '/insights/company-directory'],
    });
    assert.deepEqual(mutations.slice(9), ['/api/desktopRoutes:update']);
    await run();
    assert.equal(mutations.length, 10);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-'], { input: check, env: {} });
});

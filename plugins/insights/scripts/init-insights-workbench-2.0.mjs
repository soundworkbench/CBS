import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';

async function readDefinition(path) {
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'esm', logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}

const { INSIGHTS_COLLECTIONS } = await readDefinition('server/collections/index.ts');
const { INSIGHTS_MENUS } = await readDefinition('shared/insights-menus.ts');
const active = new URL('../../../org/active/organization.json', import.meta.url);
const profile = existsSync(active) ? active : new URL('../../../org/default/organization.json', import.meta.url);
const groupUid = JSON.parse(readFileSync(profile, 'utf8')).organizationId + '-insights-v2-native';
const shellByView = {
  triage: ['overview', 'digests'], news: ['news', 'markets'], tenders: ['tenders'],
  companies: ['companies', 'products', 'exhibitions', 'company-directory'],
};
const menuEntries = INSIGHTS_MENUS.flatMap((menu) => [menu, ...(menu.children ?? [])]);
const shellPathsByKey = new Map(menuEntries.map(({ key, path }) => [key, path]));
const collections = new Map(INSIGHTS_COLLECTIONS.map((item) => [item.name, item]));
const technicalFields = new Set(['content_hash', 'policy_mode', 'revision', 'idempotency_key', 'payload_hash', 'image_proxy_url']);
const sourceFields = new Set(['section', 'source_id', 'source_urn', 'source_urns', 'user_id', 'node_type']);
const dateFields = new Set(['as_of', 'last_successful_at', 'created_at', 'updated_at', 'changed_at', 'published_at']);
export const metadata = INSIGHTS_COLLECTIONS.map(({ name, title, readOnly, fields }) => {
  const groups = { source: '来源与归属', business: '业务字段', dates: '时间与水位', governance: '同步与审计' };
  return {
    name, title, readOnly, groups,
    ...(fields.some((field) => field.name === 'status' && field.uiSchema.enum) ? { boardGroupField: 'status' } : {}),
    fields: fields.map(({ name, interface: fieldInterface, uiSchema, filterable, sortable }) => {
      const group = sourceFields.has(name) ? 'source' : dateFields.has(name) ? 'dates' : technicalFields.has(name) ? 'governance' : 'business';
      return { name, group, filterable, sortable, interface: fieldInterface, uiSchema };
    }),
  };
});

function node(uid, component, properties = {}, extra = {}) {
  return { type: 'void', 'x-uid': uid, 'x-component': component, ...extra, properties };
}

function gridRow(uid, block) {
  return node(uid + '-row', 'Grid.Row', { col: node(uid + '-col', 'Grid.Col', { block }) });
}

function collectionField(uid, table, key) {
  assert(table.fields.some((field) => field.name === key), `Unknown field ${table.name}.${key}`);
  return node(uid, 'CollectionField', {}, { 'x-collection-field': table.name + '.' + key, 'x-read-pretty': true });
}

function drawer(uid, table, fields) {
  const detail = Object.fromEntries(fields.map((key) => [
    key, gridRow(uid + '-' + key, { ...collectionField(uid + '-value-' + key, table, key), 'x-decorator': 'FormItem' }),
  ]));
  const form = node(uid + '-form', 'FormV2', { grid: node(uid + '-fields', 'Grid', detail) },
    { 'x-use-component-props': 'useDetailsProps', 'x-read-pretty': true });
  const provider = node(uid + '-card', 'CardItem', { form }, {
    'x-decorator': 'DetailsBlockProvider',
    'x-decorator-props': { dataSource: 'main', collection: table.name, action: 'get', useParams: '{{ useParamsFromRecord }}' },
  });
  return node(uid, 'Action.Link', {
    drawer: node(uid + '-drawer', 'Action.Drawer', {
      grid: node(uid + '-grid', 'Grid', { detail: gridRow(uid + '-detail', provider) }),
    }, { title: table.title }),
  }, {
    title: '查看详情', 'x-action': 'view', 'x-decorator': 'ACLActionProvider', 'x-component-props': { openMode: 'drawer' },
  });
}

function tableBlock(uid, name, columns, detailFields = columns) {
  const table = collections.get(name);
  assert(table, `Unknown collection ${name}`);
  const cells = Object.fromEntries(columns.map((key) => [
    key, node(uid + '-column-' + key, 'TableV2.Column', { field: collectionField(uid + '-cell-' + key, table, key) }, {
      'x-decorator': 'TableV2.Column.Decorator', 'x-toolbar': 'TableColumnSchemaToolbar', 'x-settings': 'fieldSettings:TableColumn',
    }),
  ]));
  cells.actions = node(uid + '-actions-column', 'TableV2.Column', {
    actions: node(uid + '-row-actions', 'Space', { view: drawer(uid + '-view', table, detailFields) }),
  }, { title: '操作', 'x-action-column': 'actions', 'x-decorator': 'TableV2.Column.ActionBar' });
  const filter = node(uid + '-filter', 'Filter.Action', {}, {
    title: '筛选', 'x-action': 'filter', 'x-use-component-props': 'useFilterActionProps',
  });
  const refresh = node(uid + '-refresh', 'Action', {}, {
    title: '刷新', 'x-action': 'refresh', 'x-use-component-props': 'useRefreshActionProps',
  });
  const mirror = table.fields.some(({ name: field }) => field === 'deleted');
  return gridRow(uid, node(uid + '-block', 'CardItem', {
    toolbar: node(uid + '-toolbar', 'ActionBar', { filter, refresh }, { 'x-initializer': 'table:configureActions' }),
    table: node(uid + '-table', 'TableV2', cells, {
      type: 'array', 'x-use-component-props': 'useTableBlockProps',
      'x-component-props': { rowKey: 'id' }, 'x-initializer': 'table:configureColumns',
    }),
  }, {
    'x-decorator': 'TableBlockProvider',
    'x-decorator-props': {
      dataSource: 'main', collection: name, action: 'list', showIndex: true, dragSort: false,
      params: { pageSize: 20, sort: ['-id'], ...(mirror ? { filter: { deleted: false } } : {}) },
    },
    'x-component-props': { title: table.title }, 'x-toolbar': 'BlockSchemaToolbar', 'x-settings': 'blockSettings:table',
  }));
}

function page(key, title, definitions, withInsights = false) {
  const uid = groupUid + '-' + key;
  const tables = Object.fromEntries(definitions.map(([name, columns, details]) => [
    name, tableBlock(uid + '-' + name, name, columns, details),
  ]));
  if (withInsights) tables.insights = gridRow(uid + '-insights', node(uid + '-workbench', 'InsightsWorkbenchView'));
  const grid = node(uid + '-grid', 'Grid', tables, { 'x-async': true, 'x-initializer': 'page:addBlock' });
  const workbenchPaths = shellByView[key].map((menu) => shellPathsByKey.get(menu));
  return {
    key, title, schemaUid: uid, menuSchemaUid: uid + '-menu',
    workbenchPath: workbenchPaths[0], workbenchPaths,
    collections: definitions.map(([name]) => name),
    schema: node(uid, 'Page', { grid }, { title, 'x-async': true }),
  };
}

export const views = [
  page('news', '行业动态', [
    ['ins_news_items', ['source_id', 'changed_at'], ['source_id', 'changed_at', 'payload_json']],
    ['ins_markets', ['section', 'source_id'], ['section', 'source_id', 'payload_json']],
    ['ins_taxonomy_nodes', ['node_type', 'source_id', 'snapshot_position'], ['node_type', 'source_id', 'payload_json']],
  ]),
  page('tenders', '招投标线索', [
    ['ins_tenders', ['source_id', 'changed_at'], ['source_id', 'changed_at', 'payload_json']],
  ]),
  page('companies', '对标企业与展会', [
    ['ins_companies', ['source_id', 'changed_at'], ['source_id', 'changed_at', 'payload_json']],
    ['ins_products', ['source_id', 'changed_at'], ['source_id', 'changed_at', 'payload_json']],
    ['ins_exhibitions', ['source_id', 'changed_at'], ['source_id', 'changed_at', 'payload_json']],
  ]),
  page('triage', '研判与转化台账', [
    ['ins_user_follows', ['label', 'target_type', 'created_at']],
    ['ins_triage_records', ['source_urn', 'status', 'updated_at'], ['source_urn', 'status', 'note', 'tags']],
    ['ins_ontology_conversions', ['action', 'status', 'updated_at'], ['source_urn', 'action', 'status', 'target_ref', 'ontology_ref', 'payload_json']],
    ['ins_digest_editions', ['edition_key', 'title', 'status', 'published_at'], ['title', 'summary', 'source_urns']],
    ['ins_sync_watermarks', ['section', 'as_of', 'last_successful_at']],
  ], true),
];

function validate() {
  assert.equal(metadata.length, 12);
  assert.equal(views.length, 4);
  assert.equal(INSIGHTS_MENUS.length, 7);
  const pairedPaths = views.flatMap(({ workbenchPaths }) => workbenchPaths);
  assert.equal(pairedPaths.length, menuEntries.length);
  assert.deepEqual(new Set(pairedPaths), new Set(shellPathsByKey.values()));
  assert.deepEqual(new Set(views.flatMap(({ collections }) => collections)), new Set(collections.keys()));
  const usedUids = new Set();
  function walk(schema) {
    const uid = schema['x-uid'];
    assert(!usedUids.has(uid), `Repeated schema UID ${uid}`);
    usedUids.add(uid);
    for (const child of Object.values(schema.properties)) walk(child);
  }
  for (const { schema } of views) walk(schema);
}

export async function initialize({ dryRun, env = process.env, fetcher = fetch }) {
  validate();
  if (dryRun) return { dryRun, metadata, views, shellMenus: INSIGHTS_MENUS };

  const base = new URL(env.INSIGHTS_NOCOBASE_URL ?? '');
  const credential = env.INSIGHTS_NOCOBASE_BOOTSTRAP_TOKEN;
  assert(base.protocol === 'https:' && !base.username && !base.password && !base.search && !base.hash && credential,
    '需要宿主 HTTPS 地址和受控初始化凭据');
  async function request(path, data, missingAllowed = false) {
    const url = new URL(path, base.href.replace(/\/$/, '') + '/');
    const response = await fetcher(url, {
      method: data ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${credential}`, Accept: 'application/json',
        ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    if (response.status === 404 && missingAllowed) return null;
    if (!response.ok) throw new Error(`宿主初始化请求失败 (HTTP ${response.status})`);
    return (await response.json()).data;
  }

  const installed = await request('api/collections:listMeta');
  for (const collection of metadata) {
    const current = installed.find(({ name }) => name === collection.name);
    assert(current && collection.fields.every(({ name }) => current.fields.some((field) => field.name === name)),
      `请先安装或升级洞察插件集合 ${collection.name}`);
  }
  const routes = await request('api/desktopRoutes:list?paginate=false');
  const byUid = new Map((Array.isArray(routes) ? routes : routes.rows).map((item) => [item.schemaUid, item]));
  const group = byUid.get(groupUid) ?? await request('api/desktopRoutes:create', {
    type: 'group', title: '洞察台账', schemaUid: groupUid, hidden: false,
  });
  const applied = [];
  for (const view of views) {
    const existing = await request('api/uiSchemas:getJsonSchema/' + view.schemaUid, undefined, true);
    if (!existing?.['x-uid']) await request('api/uiSchemas:insert', view.schema);
    const route = byUid.get(view.schemaUid);
    const pathOptions = { workbenchPath: view.workbenchPath, workbenchPaths: view.workbenchPaths };
    if (!route) {
      await request('api/desktopRoutes:create', {
        type: 'page', title: view.title, parentId: group.id, schemaUid: view.schemaUid, menuSchemaUid: view.menuSchemaUid,
        hidden: false, enableTabs: false, enableHeader: true, options: pathOptions,
      });
    } else if (route.options?.workbenchPath !== view.workbenchPath ||
        JSON.stringify(route.options?.workbenchPaths) !== JSON.stringify(view.workbenchPaths)) {
      const id = encodeURIComponent(String(route.id));
      await request('api/desktopRoutes:update?filterByTk=' + id, { options: { ...route.options, ...pathOptions } });
    }
    applied.push(view.schemaUid);
  }
  return { dryRun, collections: metadata.map(({ name }) => name), views: applied, shellMenus: INSIGHTS_MENUS };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    assert(args.length <= 1 && args.every((arg) => arg === '--dry-run'), '仅支持 --dry-run');
    console.log(JSON.stringify(await initialize({ dryRun: args.includes('--dry-run') }), null, 2));
  } catch (error) {
    console.error(error?.name === 'AssertionError' ? error.message : '洞察台账初始化失败');
    process.exitCode = 1;
  }
}

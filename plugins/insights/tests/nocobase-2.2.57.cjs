const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

async function main() {
  assert.equal(require('@nocobase/database/package.json').version, '2.2.57');
  const { Database } = require('@nocobase/database');
  const { default: actions } = require('@nocobase/plugin-data-source-main/dist/server/resourcers/collections.js');
  const db = new Database({ dialect: 'postgres', logging: false });
  try {
    assert.equal(require('@nocobase/acl/package.json').version, '2.2.57');
    const { ACL } = require('@nocobase/acl');
    const { Resourcer } = require('@nocobase/resourcer');
    const resourceManager = new Resourcer();
    const acl = new ACL();
    resourceManager.use(acl.middleware(), { tag: 'acl' });
    class Plugin {
      app = { resourceManager, acl };
      db = db;
    }
    const module = { exports: {} };
    runInNewContext(readFileSync(0, 'utf8'), {
      module, exports: module.exports, structuredClone, process: { env: {} },
      require(name) {
        if (name === '@nocobase/server') return { Plugin };
        assert.ok(['node:crypto', 'node:async_hooks', 'node:stream'].includes(name));
        return require(name);
      },
    });
    const { default: InsightsPlugin, INSIGHTS_COLLECTIONS, READONLY_COLLECTION_NAMES } = module.exports;
    const manageable = [];
    db.on('afterDefineCollection', (collection) => {
      if (collection.options.uiManageable) manageable.push(collection.name);
    });
    await new InsightsPlugin().load();

    const resource = 'insightsWorkbench';
    for (const name of ['overview', 'list', 'syncNow', 'triage', 'toggleFollow', 'convertToOntology', 'productImage',
      'listNews', 'listFollows', 'batchFollow', 'listDigests', 'generateDigest']) {
      const action = resourceManager.getAction(resource, name).clone();
      action.resourceName = resource;
      action.actionName = name;
      const anonymous = { action, state: {}, request: { method: 'GET' }, set() {}, throw(status, message) {
        throw Object.assign(new Error(message), { status });
      } };
      action.setContext(anonymous);
      await assert.rejects(action.execute(anonymous, async () => {}), { status: 403 });
      await assert.rejects(action.getHandler()(anonymous, async () => {}), { status: 401 });
    }
    const ctx = { app: { db } };
    await actions['collections:listMeta'](ctx, async () => {});
    const expected = Array.from(INSIGHTS_COLLECTIONS, ({ name }) => name).sort();
    assert.equal(expected.length, 12);
    assert.deepEqual(ctx.body.map(({ name }) => name).sort(), expected);
    assert.deepEqual(manageable.sort(), expected);
    const watermark = ctx.body.find(({ name }) => name === 'ins_sync_watermarks');
    assert(watermark.fields.some(({ name, interface: fieldInterface }) => name === 'policy_mode' && fieldInterface === 'input'));
    for (const name of READONLY_COLLECTION_NAMES) {
      const model = db.getModel(name);
      await assert.rejects(model.update({}, { where: {}, hooks: false }), /managed sync transaction/);
      await assert.rejects(model.increment('id', { where: {} }), /managed sync transaction/);
      await assert.rejects(model.build({}).save({ hooks: false }), /managed sync transaction/);
    }
    console.log('NocoBase 2.2.57 verified 12 Insights collections, 8 ORM write guards, and both anonymous rejection paths for all 12 Actions');
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

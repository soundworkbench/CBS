import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, stat, symlink, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensurePreResearchTables, PRE_RESEARCH_TABLES } from '../src/server/db/ddl';
import { READONLY_REST_COLLECTION_NAMES } from '../src/server/collections';
import { createPreResearchActions, PRE_RESEARCH_ACTION_NAMES } from '../src/server/pre-research/actions';
import { isPreResearchOwner } from '../src/server/pre-research/auth';
import { readVerifiedFile } from '../src/server/pre-research/storage';
import { computeMcpCapabilitiesFromRoles, ensureMcpTables, getMcpToolByName, listVisibleMcpToolsForContext } from '../src/server/mcp';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const pg = new PGlite();
const db = {
  sequelize: {
    getDialect: () => 'postgres',
    transaction: (fn: any) => pg.transaction(fn),
    async query(sql: string, { bind, transaction }: any = {}) {
      const result = await (transaction ?? pg).query(sql, bind);
      return [result.rows, result];
    },
  },
} as unknown as Database;
const actions = createPreResearchActions(db);
const owner = { id: 7, username: 'owner-user-1' };
const member = { id: 8, roles: ['root', 'rd_builder'] };
const setting = 'RD_PRE_RESEARCH_OWNER_IDENTIFIERS';
let root: string;
const topic = { topicKey: 'demo', title: 'DEMO-CHIP-01' };

async function call(name: string, params = {}, user: unknown = owner, method = name.includes('Upsert') ? 'POST' : 'GET') {
  const headers: Record<string, string> = {};
  const ctx: any = {
    state: { currentUser: user }, request: { method, query: params, body: params }, headers,
    set(field: string, value: string) { headers[field] = value; },
  };
  await actions['preResearch' + name](ctx, async () => {});
  return ctx;
}

beforeAll(async () => {
  await ensurePreResearchTables(db);
  await ensurePreResearchTables(db);
  await ensureMcpTables(db);
  root = await mkdtemp(join(tmpdir(), 'rd-pre-research-'));
});
beforeEach(() => {
  vi.stubEnv(setting, ' , OWNER-USER-1, ');
  vi.stubEnv('RD_PRE_RESEARCH_STORAGE_ROOT', root);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await pg.close();
  if (root) await rm(root, { recursive: true, force: true });
});

describe('private pre-research', () => {
  it('keeps the four SQL tables out of REST and uses short index names', async () => {
    for (const table of Object.values(PRE_RESEARCH_TABLES)) expect(READONLY_REST_COLLECTION_NAMES).not.toContain(table);
    const { rows } = await pg.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename LIKE 'rd_pre_research_%'");
    expect(rows).toHaveLength(11);
    for (const row of rows) expect(Buffer.byteLength(row.indexname)).toBeLessThanOrEqual(63);
  });

  it('rejects unauthenticated calls, denies elevated roles and only silences the GET probe', async () => {
    expect(PRE_RESEARCH_ACTION_NAMES).toHaveLength(9);
    for (const action of PRE_RESEARCH_ACTION_NAMES) {
      const name = action.slice('preResearch'.length);
      expect((await call(name, {}, null)).status).toBe(401);
      expect((await call(name, {}, member)).status).toBe(name === 'Access' ? 200 : 403);
    }
    expect((await call('Access', {}, member)).body.data).toEqual({ allowed: false });
    expect((await call('Access', {}, member, 'POST')).status).toBe(403);
    expect((await call('Access')).body.data).toEqual({ allowed: true });
    expect((await call('UpsertTopic', topic, owner, 'GET')).status).toBe(405);
    for (const value of [undefined, '', ' , ']) {
      vi.stubEnv(setting, value);
      expect((await call('Access')).body.data.allowed).toBe(false);
      expect((await call('Overview')).status).toBe(403);
    }
  });

  it('matches the authenticated identifiers only', () => {
    for (const field of ['userId', 'username', 'email', 'feishu_open_id', 'openId']) {
      expect(isPreResearchOwner({ id: 8, [field]: owner.username })).toBe(true);
    }
    vi.stubEnv(setting, '7');
    expect(isPreResearchOwner({ numericUserId: 7 })).toBe(true);
    expect(isPreResearchOwner({ ...owner, isGuest: true })).toBe(false);
  });

  it('upserts all records, checks revisions and serves only verified, sandboxed bytes', async () => {
    const first = await call('UpsertTopic', { ...topic, stageStepsJson: ['one'], metricsJson: { count: 1 } });
    expect(first.body.data).toMatchObject({ topic_key: 'demo', stage_steps_json: ['one'], metrics_json: { count: 1 } });
    const updated = await call('UpsertTopic', { ...topic, domain: 'test' });
    expect(updated.body.data.id).toEqual(first.body.data.id);
    expect((await call('UpsertTopic', { ...topic, expectedUpdatedAt: first.body.data.updated_at.toISOString() })).status).toBe(409);
    const bytes = Buffer.from('<p>demo</p>');
    const doc = { ...topic, docKey: 'd1', fileName: 'demo.html', fileFormat: 'html', category: 'notes',
      base64: bytes.toString('base64'), storageRelPath: 'docs/one', previewMarkdown: 'demo' };
    const saved = await call('UpsertDocument', doc);
    expect(saved.body.data.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    const file = join(root, 'docs/one');
    expect((await stat(file)).mode & 0o777).toBe(0o444);
    const content = (mode: string) => call('DocumentContent', { docKey: 'd1', mode });
    expect((await content('html')).status).toBe(403);
    expect((await call('UpsertDocument', { ...doc, isInlineHtml: true })).body.data.id).toBe(saved.body.data.id);
    expect((await call('UpsertReview', { topicKey: 'demo', reviewKey: 'r1', reviewTitle: 'one', linkedDocKey: 'd1' })).status).toBe(200);
    expect((await call('UpsertPatent', { ...topic, patentKey: 'p1' })).status).toBe(200);
    expect((await call('Overview')).body.data.stats).toMatchObject({ topicCount: 1, documentCount: 1, reviewCount: 1, patentCount: 1 });
    expect((await call('TopicDetail', { topicKey: 'demo' })).body.data.documents).toHaveLength(1);
    expect((await call('Documents', { q: 'DEMO', format: 'HTML', category: 'notes', topicKey: 'demo' })).body.data)
      .toMatchObject({ total: 1, topicFacets: [{ topic_key: 'demo', count: 1 }] });
    expect((await call('Documents', { q: 'absent' })).body.data.total).toBe(0);
    const meta = (await content('meta')).body.data;
    expect(meta).toMatchObject({ preview_markdown: 'demo', topic: { topic_key: 'demo' } });
    expect(meta.document).not.toHaveProperty('storage_rel_path');
    const download = await content('download');
    expect(download.headers['Content-Disposition']).toMatch(/^attachment/);
    expect(download.body).toEqual(bytes);
    const html = await content('html');
    expect(html.body).toEqual(bytes);
    expect(html.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(html.headers['Content-Security-Policy']).toContain("sandbox; default-src 'none'");
    expect(html.headers['Cache-Control']).toContain('no-store');
    await rename(file, file + '.old');
    await writeFile(file, 'changed');
    for (const mode of ['html', 'download']) expect((await content(mode)).body.error.code).toBe('INTEGRITY_ERROR');
  });

  it('rejects absolute, parent and symlink paths even with a matching digest', async () => {
    const hash = createHash('sha256').update('test').digest('hex');
    await writeFile(join(root, 'source'), 'test');
    await symlink('source', join(root, 'link'));
    await symlink(root, join(root, 'dir'));
    for (const path of ['../source', 'sub/../source', '..\\source', join(root, 'source'), 'link', 'dir/source']) {
      await expect(readVerifiedFile(path, hash)).rejects.toMatchObject({ code: 'INVALID_PATH' });
      const result = await call('UpsertDocument', { ...topic, docKey: 'test', fileName: 'one', storageRelPath: path, base64: 'dGVzdA==' });
      expect(result.status).toBe(400);
    }
  });

  it('prunes all four tools and rejects direct execution after owner revocation', async () => {
    const auth = { userId: '7', numericUserId: 7, keyId: 'fixture', keyName: '', keyPrefix: '',
      roles: ['admin'], displayName: owner.username, ...computeMcpCapabilitiesFromRoles(['admin'], true) };
    const visible = () => listVisibleMcpToolsForContext(auth).filter(tool => tool.ownerOnly);
    expect(visible()).toEqual([]);
    vi.stubEnv(setting, '7');
    const tools = visible();
    expect(tools).toHaveLength(4);
    const signal = new AbortController().signal;
    const result = await getMcpToolByName('rd_pre_research_upsert_record')!.execute(db,
      { kind: 'topic', record: { topic_key: 'other', title: 'sample' } }, auth, signal);
    expect(result.auditRecorded).toBe(true);
    expect(result.data).toMatchObject({ topic_key: 'other' });
    vi.stubEnv(setting, '');
    expect(visible()).toEqual([]);
    for (const tool of tools) {
      await expect(tool.execute(db, { userId: '7' }, auth, signal)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    }
  });
});

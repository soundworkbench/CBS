import { PGlite, type Transaction } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { publishDrawingBatch, type DrawingEntry } from '../src/server/drawing-pkg/file-batch';
import { retireFixtures, type FixtureRecord } from '../src/server/plm/retire-fixtures';

const roots: string[] = [];
function vault() {
  const path = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'drawings-')));
  roots.push(path);
  return path;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { force: true, recursive: true });
});
function entry(...segments: string[]): DrawingEntry {
  const bytes = Buffer.from('synthetic drawing');
  return { segments, stamp: 'trial', bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

describe('drawing file publication', () => {
  it('previews six rows without writes, commits only a unique valid row and replays it unchanged', () => {
    const root = vault(), outside = vault();
    const stage = join(root, '.drawing.pending');
    fs.mkdirSync(stage);
    fs.writeFileSync(join(stage, 'stale'), 'interrupted');
    fs.symlinkSync(join(outside, 'absent'), join(root, 'link'));
    fs.symlinkSync(outside, join(root, 'linked'), 'dir');
    const good = entry('plans', 'a.pdf');
    const batch = [good, good, entry('link'), entry('..', 'b.pdf'),
      { ...entry('c.pdf'), stamp: 'unknown' } as unknown as DrawingEntry, entry('linked', 'd.pdf')];
    const rejected = ['DESTINATION_COLLISION_REJECTED', 'DESTINATION_SYMLINK_REJECTED',
      'INVALID_DESTINATION_SEGMENT', 'INVALID_STAMP_LEVEL', 'VAULT_SYMLINK_ESCAPE_REJECTED']
      .map((code, i) => ({ index: i + 1, code }));
    const target = join(root, ...good.segments);
    expect(publishDrawingBatch(root, batch)).toEqual({ mode: 'preview', planned: 1, written: 0, unchanged: 0, rejected });
    expect(fs.existsSync(target)).toBe(false);
    expect(fs.readdirSync(stage)).toEqual(['stale']);
    const lock = join(root, '.drawing.lock');
    fs.writeFileSync(lock, 'busy');
    expect(() => publishDrawingBatch(root, batch, true)).toThrow(/EEXIST/);
    expect(fs.readFileSync(lock, 'utf8')).toBe('busy');
    fs.unlinkSync(lock);
    expect(publishDrawingBatch(root, batch, true)).toEqual({ mode: 'apply', planned: 1, written: 1, unchanged: 0, rejected });
    expect(fs.statSync(target).mode & 0o777).toBe(0o444);
    expect(fs.readFileSync(target)).toEqual(good.bytes);
    expect(fs.existsSync(stage)).toBe(false);
    const inode = fs.statSync(target).ino;
    expect(publishDrawingBatch(root, batch, true)).toEqual({ mode: 'apply', planned: 0, written: 0, unchanged: 1, rejected });
    expect(fs.statSync(target).ino).toBe(inode);
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(fs.lstatSync(join(root, 'link')).isSymbolicLink()).toBe(true);
    expect(publishDrawingBatch(root, [{ ...good, sha256: 'wrong' }], true).rejected)
      .toEqual([{ index: 0, code: 'INVALID_CONTENT' }]);
  });

  it('unwinds a partial commit, stops before a later row and can retry without changing prior files', () => {
    const root = vault();
    const prior = entry('prior.pdf'), first = entry('plans', 'sheet.pdf'), last = entry('last.pdf');
    publishDrawingBatch(root, [prior], true);
    const before = fs.statSync(join(root, 'prior.pdf'));
    const conflict = entry(...first.segments, 'detail.pdf');
    const link = vi.spyOn(fs, 'linkSync');
    expect(() => publishDrawingBatch(root, [prior, first, conflict, last], true)).toThrow('Invalid destination directory');
    expect(link.mock.calls.map(([, path]) => path)).toEqual([join(root, ...first.segments)]);
    expect(fs.readdirSync(root)).toEqual(['prior.pdf']);
    expect(fs.statSync(join(root, 'prior.pdf')).ino).toBe(before.ino);
    const corrected = [prior, first, entry('plans', 'detail.pdf'), last];
    expect(publishDrawingBatch(root, corrected, true)).toMatchObject({ written: 3, unchanged: 1 });
    expect(publishDrawingBatch(root, corrected, true)).toMatchObject({ written: 0, unchanged: 4 });
  });
});

describe('ordered fixture retirement', () => {
  it('previews, rehearses, aborts and retries ten scoped relations while preserving same-number peers', async () => {
    const db = new PGlite();
    const statements: string[] = [];
    const store = {
      transaction<T>(run: (tx: Transaction) => Promise<T>) {
        return db.transaction(tx => run({
          ...tx,
          query: (sql, params, options) => {
            statements.push(sql);
            return tx.query(sql, params, options);
          },
          rollback: () => tx.rollback(),
        }));
      },
    };
    const scope = [
      ['annotations', 'file_ref', 'author'], ['changes', 'part', 'applicant'],
      ['requests', 'part', 'applicant'], ['quality', 'material', 'reporter'],
      ['certificates', 'material', 'issuer'], ['requirements', 'product', 'creator'],
      ['releases', 'files', 'creator'], ['baselines', 'product', 'owner'],
      ['notices', 'part', 'initiator'], ['components', 'product', 'owner'],
    ] as const;
    const plan: FixtureRecord[] = [];
    const peers = [2, 3, 4], all = [1, ...peers];
    async function ids() {
      return Promise.all(plan.map(async ({ table }) =>
        (await db.query<{id: number}>('SELECT id FROM ' + table + ' ORDER BY id')).rows.map(row => row.id)));
    }
    try {
      for (const [table, source, owner] of scope) {
        const role = ['quality', 'releases', 'notices'].includes(table) ? null : 'fixture';
        plan.push({ table, key: { column: 'reference', value: 'A1' }, provenance: { [source]: 'sample', [owner]: role } });
        await db.exec('CREATE TABLE ' + table + ' (id int, reference text, ' + source + ' text, ' + owner + ' text)');
        await db.query("INSERT INTO " + table + " VALUES (1,'A1','sample',$1),(2,'A1','other',$1)," +
          "(3,'A1','sample','regular'),(4,'B2','sample',$1)", [role]);
      }
      const ones = plan.map(() => 1);
      expect(await retireFixtures(store, plan, 'preview')).toEqual({ mode: 'preview', counts: ones });
      expect(statements).toHaveLength(plan.length);
      expect(statements.every(sql => sql.startsWith('SELECT '))).toBe(true);
      expect(await ids()).toEqual(plan.map(() => all));
      statements.length = 0;
      expect(await retireFixtures(store, plan)).toEqual({ mode: 'rehearse', counts: ones });
      expect(statements.every(sql => sql.startsWith('DELETE '))).toBe(true);
      expect(await ids()).toEqual(plan.map(() => all));
      statements.length = 0;
      await expect(retireFixtures(store, [{ ...plan[0]!, provenance: {} }], 'apply')).rejects.toThrow('Explicit provenance');
      expect(statements).toHaveLength(0);
      const broken = [plan[0]!, { ...plan[1]!, table: 'missing_relation' }, ...plan.slice(2)];
      await expect(retireFixtures(store, broken, 'apply')).rejects.toThrow(/missing_relation/);
      expect(statements).toHaveLength(2);
      expect(statements[0]).toContain('"annotations"');
      expect(statements[1]).toContain('"missing_relation"');
      expect(await ids()).toEqual(plan.map(() => all));
      await db.exec('INSERT INTO changes SELECT * FROM changes WHERE id=1');
      await expect(retireFixtures(store, plan, 'apply')).rejects.toThrow('Ambiguous fixture identity');
      expect((await ids())[0]).toEqual(all);
      await db.exec('TRUNCATE changes');
      await db.exec("INSERT INTO changes VALUES (1,'A1','sample','fixture'),(2,'A1','other','fixture')," +
        "(3,'A1','sample','regular'),(4,'B2','sample','fixture')");
      expect(await retireFixtures(store, plan, 'apply')).toEqual({ mode: 'apply', counts: ones });
      expect(await ids()).toEqual(plan.map(() => peers));
      expect((await retireFixtures(store, plan, 'apply')).counts).toEqual(plan.map(() => 0));
      expect(await ids()).toEqual(plan.map(() => peers));
    } finally {
      await db.close();
    }
  }, 30000);
});

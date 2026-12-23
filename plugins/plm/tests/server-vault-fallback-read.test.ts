import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getVaultFallbackReadDirs,
  LocalVaultStorageAdapter,
} from '../src/server/vault-storage-adapter';
import { storage as createMediaStorage } from '../src/server/plm-media/raster';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

describe('Vault fallback read directories (RD_PLM_VAULT_FALLBACK_READ_DIRS)', () => {
  it('parses comma/semicolon dirs, deduplicates, excludes rootDir, and never creates missing dirs', () => {
    const base = makeTempDir('rd-vault-fb-parse-');
    const primary = path.join(base, 'primary');
    const fb1 = path.join(base, 'fb1');
    const fb2 = path.join(base, 'fb2-missing');

    const dirs = getVaultFallbackReadDirs(
      {
        RD_PLM_VAULT_DIR: primary,
        RD_PLM_VAULT_FALLBACK_READ_DIRS: ` ${primary} , ${fb1} ; ${fb2} , ${fb1} ; , `,
      },
      primary,
    );

    expect(dirs).toEqual([path.resolve(fb1), path.resolve(fb2)]);
    expect(existsSync(fb1)).toBe(false);
    expect(existsSync(fb2)).toBe(false);
  });

  it('prefers primary rootDir over fallback dirs and falls back in configured order', async () => {
    const base = makeTempDir('rd-vault-fb-order-');
    const primary = path.join(base, 'primary');
    const fb1 = path.join(base, 'fb1');
    const fb2 = path.join(base, 'fb2');
    mkdirSync(path.join(primary, 'docs'), { recursive: true });
    mkdirSync(path.join(fb1, 'docs'), { recursive: true });
    mkdirSync(path.join(fb2, 'docs'), { recursive: true });

    writeFileSync(path.join(primary, 'docs/shared.pdf'), Buffer.from('from-primary'));
    writeFileSync(path.join(fb1, 'docs/shared.pdf'), Buffer.from('from-fb1'));
    writeFileSync(path.join(fb1, 'docs/only-fb.pdf'), Buffer.from('from-fb1-first'));
    writeFileSync(path.join(fb2, 'docs/only-fb.pdf'), Buffer.from('from-fb2-second'));
    writeFileSync(path.join(fb2, 'docs/only-fb2.pdf'), Buffer.from('from-fb2-only'));

    const adapter = new LocalVaultStorageAdapter({
      RD_PLM_VAULT_DIR: primary,
      RD_PLM_VAULT_FALLBACK_READ_DIRS: `${fb1};${fb2}`,
    });

    // Primary takes precedence
    expect(adapter.resolveReadPath('docs/shared.pdf')).toBe(path.join(primary, 'docs/shared.pdf'));
    expect((await adapter.getObject('docs/shared.pdf')).toString()).toBe('from-primary');

    // Fallback order respected
    expect(adapter.resolveReadPath('docs/only-fb.pdf')).toBe(path.join(fb1, 'docs/only-fb.pdf'));
    expect(await adapter.exists('docs/only-fb.pdf')).toBe(true);
    expect((await adapter.getObject('docs/only-fb.pdf')).toString()).toBe('from-fb1-first');

    // Second fallback hit
    expect(adapter.resolveReadPath('docs/only-fb2.pdf')).toBe(path.join(fb2, 'docs/only-fb2.pdf'));
    expect((await adapter.getObject('docs/only-fb2.pdf')).toString()).toBe('from-fb2-only');

    // Missing everywhere returns primary path
    expect(adapter.resolveReadPath('docs/nonexistent.pdf')).toBe(
      path.join(primary, 'docs/nonexistent.pdf'),
    );
    expect(await adapter.exists('docs/nonexistent.pdf')).toBe(false);
  });

  it('strictly keeps putObject, openWriteStream, deleteObject, lockReadOnly, and resolveLocalPath on primary rootDir only', async () => {
    const base = makeTempDir('rd-vault-fb-readonly-');
    const primary = path.join(base, 'primary');
    const fb = path.join(base, 'fb');
    mkdirSync(path.join(fb, 'legacy'), { recursive: true });

    const fbFile = path.join(fb, 'legacy/drawing.pdf');
    writeFileSync(fbFile, Buffer.from('immutable-legacy-bytes'));
    chmodSync(fbFile, 0o644);
    const modeBefore = statSync(fbFile).mode & 0o777;

    const adapter = new LocalVaultStorageAdapter({
      RD_PLM_VAULT_DIR: primary,
      RD_PLM_VAULT_FALLBACK_READ_DIRS: fb,
    });

    // resolveLocalPath always targets primary
    expect(adapter.resolveLocalPath('legacy/drawing.pdf')).toBe(
      path.join(primary, 'legacy/drawing.pdf'),
    );

    // lockReadOnly must NOT touch fallback file
    const locked = await adapter.lockReadOnly('legacy/drawing.pdf');
    expect(locked).toBe(false);
    expect(statSync(fbFile).mode & 0o777).toBe(modeBefore);

    // deleteObject must NOT delete fallback file
    await adapter.deleteObject('legacy/drawing.pdf');
    expect(existsSync(fbFile)).toBe(true);
    expect(readFileSync(fbFile).toString()).toBe('immutable-legacy-bytes');

    // putObject writes to primary only, leaving fallback untouched
    await adapter.putObject('legacy/drawing.pdf', Buffer.from('new-primary-bytes'));
    expect(readFileSync(fbFile).toString()).toBe('immutable-legacy-bytes');
    expect(readFileSync(path.join(primary, 'legacy/drawing.pdf')).toString()).toBe(
      'new-primary-bytes',
    );
    expect((await adapter.getObject('legacy/drawing.pdf')).toString()).toBe('new-primary-bytes');

    // openWriteStream writes to primary only
    const ws = adapter.openWriteStream('legacy/streamed.pdf');
    await new Promise<void>((resolve, reject) => {
      ws.on('finish', resolve);
      ws.on('error', reject);
      ws.end(Buffer.from('streamed-primary'));
    });
    expect(existsSync(path.join(primary, 'legacy/streamed.pdf'))).toBe(true);
    expect(existsSync(path.join(fb, 'legacy/streamed.pdf'))).toBe(false);
  });

  it('blocks path traversal and symlink escapes in fallback directories', async () => {
    const base = makeTempDir('rd-vault-fb-security-');
    const primary = path.join(base, 'primary');
    const fb = path.join(base, 'fb');
    const outside = path.join(base, 'outside');
    mkdirSync(fb, { recursive: true });
    mkdirSync(outside, { recursive: true });

    const secretFile = path.join(outside, 'secret.txt');
    writeFileSync(secretFile, Buffer.from('top-secret'));
    const escapeLink = path.join(fb, 'escaped.pdf');
    symlinkSync(secretFile, escapeLink);

    const safeTarget = path.join(fb, 'real.pdf');
    writeFileSync(safeTarget, Buffer.from('safe-inside-fb'));
    const safeLink = path.join(fb, 'inside-link.pdf');
    symlinkSync(safeTarget, safeLink);

    const adapter = new LocalVaultStorageAdapter({
      RD_PLM_VAULT_DIR: primary,
      RD_PLM_VAULT_FALLBACK_READ_DIRS: fb,
    });

    // Path traversal blocked
    expect(() => adapter.resolveReadPath('../outside/secret.txt')).toThrow(/非法存储路径键|越界/);
    expect(() => adapter.resolveReadPath('/etc/passwd')).toThrow(/非法存储路径键|越界/);
    expect(() => adapter.resolveReadPath('a\0b.pdf')).toThrow(/非法存储路径键|越界/);

    // Symlink escaping fallback dir is rejected
    expect(adapter.resolveReadPath('escaped.pdf')).toBe(path.join(primary, 'escaped.pdf'));
    expect(await adapter.exists('escaped.pdf')).toBe(false);
    await expect(adapter.getObject('escaped.pdf')).rejects.toThrow(/受控文件实体缺失/);

    // Symlink staying within fallback dir is permitted
    expect(adapter.resolveReadPath('inside-link.pdf')).toBe(safeLink);
    expect(await adapter.exists('inside-link.pdf')).toBe(true);
    expect((await adapter.getObject('inside-link.pdf')).toString()).toBe('safe-inside-fb');
  });

  it('forwards RD_PLM_VAULT_FALLBACK_READ_DIRS through plm-media/raster storage()', async () => {
    const base = makeTempDir('rd-vault-fb-media-');
    const primary = path.join(base, 'private-primary');
    const fb = path.join(base, 'private-fallback');
    const payload = Buffer.from('png-placeholder');
    const sha = createHash('sha256').update(payload).digest('hex');
    const key = `part-images/${sha.slice(0, 2)}/${sha}.png`;
    mkdirSync(path.dirname(path.join(fb, key)), { recursive: true });
    writeFileSync(path.join(fb, key), payload);

    const adapter = createMediaStorage({
      RD_PLM_VAULT_DIR: primary,
      RD_PLM_VAULT_FALLBACK_READ_DIRS: fb,
    } as NodeJS.ProcessEnv);

    expect(await adapter.exists(key)).toBe(true);
    expect(await adapter.getObject(key)).toEqual(payload);
  });
});

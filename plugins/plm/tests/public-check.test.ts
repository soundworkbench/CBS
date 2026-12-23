import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { afterAll, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'rd-public-check-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const mail = ['fixture', 'scan.invalid'].join('@');

function check(data: Buffer) {
  const path = join(dir, 'sample.tgz');
  writeFileSync(path, data);
  const result = spawnSync('python3', ['scripts/public-check.py', path], { encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

function expectFinding(data: Buffer, rule: string, location: string) {
  const result = check(data);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(`${rule} file-0${location} line `);
  expect(result.stdout + result.stderr).not.toContain(mail);
}

function tar(name = 'safe.txt', body: Buffer = Buffer.from('safe'), kind = 'file') {
  return execFileSync('python3', ['-c', `
import io, sys, tarfile
body = sys.stdin.buffer.read()
with tarfile.open(fileobj=sys.stdout.buffer, mode='w|') as archive:
    entry = tarfile.TarInfo(sys.argv[1])
    entry.type = {'file': tarfile.REGTYPE, 'dir': tarfile.DIRTYPE, 'link': tarfile.SYMTYPE}[sys.argv[2]]
    if entry.isfile():
        entry.size = len(body)
    archive.addfile(entry, io.BytesIO(body))
`, name, kind], { input: body });
}

it('accepts a valid tar whose DEFLATE block alone creates a mail match', () => {
  // A stored block of length 0xbfbe has the little-endian complement "A@".
  // Its first bytes are the tar path, forming a mailbox only on the wire.
  const plain = tar('scan.invalid', Buffer.alloc(50000));
  const archive = execFileSync('python3', ['-c', `
import sys, zlib
data = sys.stdin.buffer.read()
stream = zlib.compressobj(0, wbits=16 + zlib.MAX_WBITS)
sys.stdout.buffer.write(stream.compress(data[:0xbfbe]) + stream.flush(zlib.Z_SYNC_FLUSH)
                        + stream.compress(data[0xbfbe:]) + stream.flush())
`], { input: plain });
  const collision = ['A', 'scan.invalid'].join('@');
  expect(archive.subarray(10, -8).includes(collision)).toBe(true);
  expect(gunzipSync(archive).equals(plain)).toBe(true);
  expect(plain.includes(collision)).toBe(false);
  expect(check(archive).status).toBe(0);
});

it.each([
  ['mail', mail],
  ['phone', '139' + '0'.repeat(8)],
  ['secret', 'ghp_' + 'x'.repeat(20)],
])('scans member bodies and names for %s', (rule, value) => {
  expectFinding(gzipSync(tar('note', Buffer.from(value))), rule, '/0');
  expectFinding(gzipSync(tar(value)), rule, '/path-0');
});

it('checks directory names and rejects links and excessive nesting', () => {
  expectFinding(gzipSync(tar(mail, undefined, 'dir')), 'mail', '/path-0');
  expect(check(gzipSync(tar('link', undefined, 'link'))).status).toBe(1);
  const nested = gzipSync(tar('inner', gzipSync(tar())));
  expect(check(nested).status).toBe(0);
  expect(check(gzipSync(tar('outer', nested))).status).toBe(1);
});

it.each(['extra', 'filename', 'comment'])('scans the gzip %s field', field => {
  const archive = gzipSync(tar());
  archive[3] = 4 | 8 | 16;
  const extra = Buffer.from(field === 'extra' ? mail : 'safe');
  const fields = Buffer.concat([
    Buffer.from([extra.length, 0]), extra,
    Buffer.from((field === 'filename' ? mail : 'safe') + '\0'),
    Buffer.from((field === 'comment' ? mail : 'safe') + '\0'),
  ]);
  expectFinding(Buffer.concat([archive.subarray(0, 10), fields, archive.subarray(10)]), 'mail', '/' + field);
});

it('scans raw input on invalid gzip, invalid tar or a missing gzip trailer', () => {
  const text = Buffer.from(mail);
  expectFinding(Buffer.concat([Buffer.from([0x1f, 0x8b]), text]), 'mail', '');
  expectFinding(gzipSync(text, { level: 0 }), 'mail', '');
  expectFinding(gzipSync(tar('note', text), { level: 0 }).subarray(0, -8), 'mail', '');
});

it('scans trailing plaintext and a second gzip stream recursively', () => {
  const archive = gzipSync(tar());
  expectFinding(Buffer.concat([archive, Buffer.from(mail)]), 'mail', '/trailing');
  const second = gzipSync(tar('note', Buffer.from(mail)));
  expectFinding(Buffer.concat([archive, second]), 'mail', '/trailing/0');
});

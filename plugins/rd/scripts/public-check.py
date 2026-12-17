"""Scan incremental objects or locally built artifacts. Never print matching text."""
import io
import pathlib
import re
import subprocess
import sys
import tarfile
import zlib

RULES = {
    'phone': rb'(?<![a-zA-Z0-9])1[3-9][0-9]{9}(?![a-zA-Z0-9])',
    'personal-id': rb'\b(?:ou|on)_[A-Za-z0-9]{10,}\b',
    'mail': rb'\b[A-Z0-9._%+-]+@(?!(?:example\.(?:com|net|org)|test\.local|localhost|users\.noreply\.github\.com)\b)[A-Z0-9.-]+\.[A-Z]{2,}\b',
    'tenant': rb'project[.]feishu[.]cn/[a-z0-9]+/',
    'secret': rb'-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9_]{20,}|\bAKIA[A-Z0-9]{16}\b',
}
compiled = [(label, re.compile(expr, re.I)) for label, expr in RULES.items()]
failed = False
count = 0

def scan_text(data, key):
    global failed
    for label, rule in compiled:
        match = rule.search(data)
        if match:
            print(label, key, 'line', data.count(b'\n', 0, match.start()) + 1)
            failed = True

def scan_gzip_header(data, key):
    # zlib has already validated the lengths, terminators and optional FHCRC.
    flags = data[3]
    pos = 10
    if flags & 4:  # FEXTRA
        size = int.from_bytes(data[pos:pos+2], 'little')
        pos += 2
        scan_text(data[pos:pos+size], key + '/extra')
        pos += size
    for flag, field in ((8, '/filename'), (16, '/comment')):
        if flags & flag:
            end = data.index(b'\0', pos)
            scan_text(data[pos:end], key + field)
            pos = end + 1

def scan(data, key, depth=0):
    global count
    count += 1
    if not data.startswith(b'\x1f\x8b'):
        scan_text(data, key)
        return
    if depth >= 2:
        raise ValueError('nested archive')

    stream = zlib.decompressobj(16 + zlib.MAX_WBITS)
    try:
        tar_bytes = stream.decompress(data)
        if not stream.eof:
            raise zlib.error('incomplete gzip stream')
        scan_gzip_header(data, key)
        with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode='r:') as archive:
            offset = 0
            for n, member in enumerate(archive):
                if not (member.isfile() or member.isdir()):
                    raise ValueError('unsupported archive member')
                if not 0 <= member.size <= 64 << 20:
                    raise ValueError('oversized archive member')
                scan(member.name.encode(), key + '/path-' + str(n), depth+1)
                # Include padding and extended tar headers, but never rescan
                # a nested gzip payload as plaintext.
                scan_text(tar_bytes[offset:member.offset_data], key + '/header-' + str(n))
                offset = member.offset_data
                if member.isfile():
                    scan(archive.extractfile(member).read(), key + '/' + str(n), depth+1)
                    offset += member.size
            scan_text(tar_bytes[offset:], key + '/tar-trailing')
    except (zlib.error, tarfile.TarError, EOFError):
        # Check disguised plaintext and still reject unverifiable archives.
        scan_text(data, key)
        raise
    if stream.unused_data:
        scan(stream.unused_data, key + '/trailing', depth+1)

def git(*args, data=None):
    return subprocess.check_output(['git', '--no-replace-objects', *args], input=data)

def pull_request(anchor, base, head, merge):
    for oid in (base, head, merge):
        if not re.fullmatch('[a-f0-9]{40}', oid) or git('cat-file', '-t', oid) != b'commit\n':
            raise ValueError('invalid event commit')
    if git('rev-parse', 'HEAD').strip().decode() != merge:
        raise ValueError('checkout differs from event')
    git('merge-base', '--is-ancestor', anchor, base)
    git('merge-base', base, head)
    parents = git('show', '-s', '--format=%P', merge).decode().split()
    if parents != [base, head] or not git('rev-list', '-1', head, '^' + base):
        raise ValueError('not the event merge')
    return merge.encode()


def generated_identity(data):
    # The hosting service writes the envelope of this one ephemeral commit.
    # Exclude its generated mailbox from email matching. Keep all other rules,
    # the message, and every byte of all actual branch commits in scope.
    headers, separator, message = data.partition(b'\n\n')
    if not separator:
        raise ValueError('invalid commit')
    for role in (b'author', b'committer'):
        pattern = rb'^(' + role + rb' [^\n<>]* <[^\n<>@]*)@([^\n<>@]+> [0-9]+ [+-][0-9]{4})$'
        headers, matched = re.subn(pattern, rb'\1 \2', headers, flags=re.M)
        if matched != 1:
            raise ValueError('invalid generated identity')
    return headers + separator + message


def history(base, event=None):
    git('merge-base', '--is-ancestor', base, 'HEAD')
    ids = git('rev-list', '--objects', '--no-object-names', 'HEAD', '^' + base)
    ephemeral = None
    if event is not None:
        ephemeral = pull_request(base, *event)
        # Keep the full baseline-to-merge scan, including merge-only files.
        # Explicitly include every object introduced by the candidate branch.
        pr_base, head, _ = event
        candidate = git('rev-list', '--objects', '--no-object-names', head, '^' + pr_base)
        if ephemeral not in ids.splitlines() or not set(candidate.splitlines()).issubset(ids.splitlines()):
            raise ValueError('incomplete candidate range')
    objects = io.BytesIO(git('cat-file', '--batch', data=ids))
    for oid in ids.splitlines():
        actual, typ, size = objects.readline().split()
        if actual != oid:
            raise ValueError('object mismatch')
        data = objects.read(int(size))
        if objects.read(1) != b'\n':
            raise ValueError('truncated object')
        if typ == b'blob' and b'\0' in data:
            raise ValueError('new binary requires separate review')
        if oid == ephemeral and typ == b'commit':
            data = generated_identity(data)
        scan(data, oid.decode())

def main():
    if sys.argv[1] == '--history':
        if len(sys.argv) == 3:
            history(sys.argv[2])
        elif len(sys.argv) == 7 and sys.argv[3] == '--pull-request':
            history(sys.argv[2], sys.argv[4:])
        else:
            raise ValueError('invalid history arguments')
    else:
        for arg in sys.argv[1:]:
            path = pathlib.Path(arg)
            if not path.exists():
                raise ValueError('missing input')
            for f in sorted(path.rglob('*')) if path.is_dir() else [path]:
                if f.is_symlink():
                    raise ValueError('unexpected link')
                if f.is_file():
                    scan(f.read_bytes(), 'file-' + str(count))
    if not count:
        raise ValueError('empty selection')
    print('Public records checked', count)
    return int(failed)

if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception:
        sys.exit('Public input could not be verified')

"""Reproduce historical synthetic WP-012 receipts from two pinned CI ZIPs."""
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

CURRENT = '0db39826f09d305c9d3c537780356422b370baa0f1289883a46f768feba55ff6'
HISTORY = '31f07bf245b42357e775e9a24b190491e48370d088822c1d25c32474ea075ec7'
WP = 'docs/work-packages/WP-012'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def blob(data):
    return hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest()


def archives(path, expected):
    if sha(path.read_bytes()) != expected:
        raise ValueError('Artifact SHA256 mismatch: ' + str(path))
    outer = zipfile.ZipFile(path)
    inner = zipfile.ZipFile(io.BytesIO(outer.read('downloads/TensorArchitect-v0.22.0-source.zip')))
    if outer.testzip() or inner.testzip():
        raise ValueError('ZIP CRC mismatch')
    return outer, inner


def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def run(args, cwd, log):
    with log.open('wb') as f:
        subprocess.run(args, cwd=cwd, stdout=f, stderr=subprocess.STDOUT, check=True)


def main():
    if len(sys.argv) != 4:
        raise SystemExit('usage: replay-from-artifacts.py CURRENT.zip HISTORY.zip NEW_OUTPUT_DIR')
    _, current, history, dest = map(Path, sys.argv)
    out = dest.resolve()
    out.mkdir(exist_ok=False)
    _, src = archives(current, CURRENT)
    outer, old = archives(history, HISTORY)
    source = out / 'current-source'
    prefix = 'TensorArchitect/' + WP + '/'
    for n in src.namelist():
        if n.startswith(prefix) and not n.endswith('/'):
            rel = Path(n).relative_to('TensorArchitect')
            if '..' in rel.parts:
                raise ValueError('invalid source path')
            put(source / rel, src.read(n))
    p = source / WP
    inventory = {}
    for name in ('ten-room-history/runtime-blobs.txt', 'full-air-loop-history/runtime-blobs.txt', 'mixer-port-route-history/runtime.gitblobs'):
        for line in (p / name).read_text().splitlines():
            expected, path = line.split(None, 1)
            if not path.startswith('dist/') or '..' in Path(path).parts:
                raise ValueError('invalid runtime path')
            key = 'TensorArchitect/' + path
            data = old.read(key) if key in old.namelist() else outer.read(path[5:])
            if blob(data) != expected or inventory.get(path, expected) != expected:
                raise ValueError('runtime identity mismatch: ' + path)
            inventory[path] = expected
            put(out / 'runtime' / path, data)
    if len(inventory) != 35:
        raise ValueError('runtime inventory count mismatch')
    put(out / 'runtime/package.json', b'{"type":"module"}\n')
    obj = out / 'objects'
    subprocess.run(['git', 'init', '-q', obj], check=True)
    for path, expected in inventory.items():
        observed = subprocess.check_output(['git', '-C', obj, 'hash-object', '-w', out / 'runtime' / path], text=True).strip()
        if observed != expected:
            raise ValueError('object store mismatch')
    run([sys.executable, p / 'ten-room-history/replay.py', '--repo', obj, '--out', out / 'ten-room'], out, out / 'ten-room.log')
    coord = out / 'coord'
    shutil.copytree(out / 'runtime', coord)
    for name in ('full-air-loop-coordination-replay.mjs', 'full-air-loop-coordination-receipt.py'):
        put(coord / WP / name, (p / name).read_bytes())
    h = p / 'full-air-loop-history'
    run(['node', h / 'restore-fixtures.mjs', h, coord, out / 'coord-input'], out, out / 'restore.log')
    run(['node', coord / WP / 'full-air-loop-coordination-replay.mjs', out / 'coord-input'], coord, out / 'coord-node.log')
    run([sys.executable, coord / WP / 'full-air-loop-coordination-receipt.py', out / 'coord-input', out / 'coord-output'], out, out / 'coord-python.log')
    expected = json.loads((h / 'recovery-manifest.json').read_text())['localReplay']['structuredOutputsSHA256']
    for name, digest in expected.items():
        if sha((out / 'coord-output' / name).read_bytes()) != digest:
            raise ValueError('coordination output mismatch: ' + name)
    mixer = out / 'mixer-source'
    shutil.copytree(out / 'runtime', mixer)
    for f in p.glob('mixer-port-route-receipt*'):
        if f.is_file():
            put(mixer / WP / f.name, f.read_bytes())
    stem = mixer / WP / 'mixer-port-route-receipt'
    replay = out / 'mixer-output'
    run(['node', str(stem) + '.mjs', replay], mixer, out / 'mixer-node.log')
    for case in ('BASELINE', 'CANDIDATE', 'BAD-ORDER', 'ROOM-OVERLOAD', 'COIL-FAIL'):
        run([sys.executable, str(stem) + '-audit.py', replay / case], mixer, replay / case / 'audit.log')
        run([sys.executable, str(stem) + '-geometry.py', replay / case], mixer, replay / case / 'geometry.log')
    run([sys.executable, str(stem) + '-summary.py', replay], mixer, out / 'mixer-summary.log')
    # Do not correct or waive historical expectations; retain real mismatch and nonzero exit.
    manifest = p / 'mixer-port-route-history/recovered-output.sha256'
    run(['sha256sum', '-c', manifest], replay, out / 'mixer-checksum.log')


if __name__ == '__main__':
    main()

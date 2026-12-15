"""Replay the recovered synthetic WP-012 trunk/junction/tee chain from pinned CI artifacts."""
import hashlib
import io
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

CURRENT = '0db39826f09d305c9d3c537780356422b370baa0f1289883a46f768feba55ff6'
HISTORY = '31f07bf245b42357e775e9a24b190491e48370d088822c1d25c32474ea075ec7'
WP = 'docs/work-packages/WP-012'


def unpack(path, digest):
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != digest:
            raise ValueError('artifact digest mismatch: ' + str(path))
    outer = zipfile.ZipFile(path)
    inner = zipfile.ZipFile(io.BytesIO(outer.read('downloads/TensorArchitect-v0.22.0-source.zip')))
    if outer.testzip() or inner.testzip():
        raise ValueError('ZIP CRC mismatch')
    return outer, inner


def main():
    if len(sys.argv) != 4:
        raise SystemExit('usage: replay-return-supply-chain.py CURRENT.zip HISTORY.zip NEW_OUTPUT_DIR')
    current, history, w = (Path(x).resolve() for x in sys.argv[1:])
    w.mkdir(exist_ok=False)
    _, c = unpack(current, CURRENT)
    b, d = unpack(history, HISTORY)
    prefix = 'TensorArchitect/'
    p = w / 'source' / WP
    for n in c.namelist():
        if n.startswith(prefix + WP + '/') and not n.endswith('/'):
            rel = Path(n).relative_to('TensorArchitect')
            if '..' in rel.parts:
                raise ValueError('invalid source path')
            q = w / 'source' / rel
            q.parent.mkdir(parents=True, exist_ok=True)
            q.write_bytes(c.read(n))
    inventory = {}
    for line in (p / 'full-air-loop-history/runtime-blobs.txt').read_text().splitlines():
        exp, path = line.split(None, 1)
        if not path.startswith('dist/') or '..' in Path(path).parts or path in inventory:
            raise ValueError('invalid runtime inventory')
        k = prefix + path
        data = d.read(k) if k in d.namelist() else b.read(path[5:])
        if hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest() != exp:
            raise ValueError('runtime blob mismatch: ' + path)
        f = w / 'source' / path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)
        inventory[path] = exp
    if len(inventory) != 35:
        raise ValueError('runtime inventory count mismatch')
    (w / 'source/package.json').write_text('{"type":"module"}\n')
    for n in ('search.py', 'vertical.py', 'audit.py', 'historical-source-receipt.json'):
        shutil.copyfile(p / 'return-trunk-history' / n, w / n)

    def run(args, log, cwd=w, expected=0):
        with (w / log).open('wb') as f:
            code = subprocess.run(args, cwd=cwd, stdout=f, stderr=subprocess.STDOUT).returncode
        if code != expected:
            raise RuntimeError(f'{log}: exit {code}, expected {expected}')

    def py(script, *args, log):
        run([sys.executable, script, *args], log)

    def node(script, *args, log):
        run(['node', script, *args], log)

    def checksum(folder, log):
        run(['sha256sum', '-c', p / folder / 'recovered-output.sha256'], log)

    coord = p / 'full-air-loop-coordination-receipt.py'
    replay = p / 'full-air-loop-coordination-replay.mjs'
    h = p / 'full-air-loop-history'
    node(h / 'restore-fixtures.mjs', h, w / 'source', w / 'input', log='restore.log')
    py(w / 'search.py', log='search.log')
    py(w / 'vertical.py', log='vertical.log')
    for name, candidate, target, log in [('candidate', 'candidate.json', 'candidate-input', 'solver.log'), ('vertical', 'vertical-candidate.json', 'vertical-input', 'vertical-solver.log')]:
        node(p / 'return-trunk-separation-receipt.mjs', '.', candidate, target, log=log)
    py(coord, 'candidate-input', 'candidate-output', log='coord.log')
    py(coord, 'vertical-input', 'vertical-output', log='vertical-coord.log')
    py(w / 'audit.py', log='audit.log')
    node(replay, 'vertical-input', log='replay.log')
    checksum('return-trunk-history', 'checksum.log')
    if (w / 'audit.log').read_bytes() != (p / 'return-trunk-history/original-audit.log').read_bytes():
        raise ValueError('original return audit log mismatch')
    for f in (p / 'supply-junction-history').glob('supply-junction-*.py'):
        shutil.copyfile(f, w / f.name)
    py(w / 'supply-junction-search.py', log='supply-search.log')
    node(p / 'supply-junction-receipt.mjs', '.', 'supply-input', log='supply-solver.log')
    py(coord, 'supply-input', 'supply-output', log='supply-coord.log')
    py(w / 'supply-junction-audit.py', log='supply-audit.log')
    node(replay, 'supply-input', log='supply-replay.log')
    node(p / 'supply-junction-receipt.mjs', '.', 'supply-repeat', log='supply-repeat.log')
    py(coord, 'supply-repeat', 'supply-repeat-output', log='supply-repeat-coord.log')
    py(w / 'supply-junction-repeat-audit.py', log='supply-repeat-audit.log')
    checksum('supply-junction-history', 'supply-checksum.log')
    node(replay, 'supply-input', log='tee-core-replay.log')
    for kind, log in [('receipt', 'tee.log'), ('audit', 'tee-audit.log'), ('clearance', 'tee-clearance.log')]:
        py(p / f'supply-tee-port-{kind}.py', 'supply-input', 'tee-output', log=log)
    checksum('supply-tee-port-history', 'tee-checksum.log')
    shutil.copyfile(w / 'tee-output/tee-receipt.json', w / 'return-junction-prior-supply-tee-receipt.json')
    neg = w / 'first-failure-replay'
    neg.mkdir()
    (neg / 'source').symlink_to('../source', target_is_directory=True)
    (neg / 'supply-input').symlink_to('../supply-input', target_is_directory=True)
    run([sys.executable, p / 'return-junction-history/return-junction-first-search.py'], 'return-junction-first-search.log', cwd=neg, expected=1)
    run([sys.executable, '-c', 'import json; t=json.load(open("return-junction-trials.json")); assert len(t)==27 and all(x["hits"] for x in t)'], 'return-junction-first-check.log', cwd=neg)
    py(p / 'return-junction-orthogonal-search.py', log='return-junction-search.log')
    node(p / 'return-junction-orthogonal-receipt.mjs', '.', log='return-junction-solver.log')
    shutil.copyfile(w / 'supply-input/supply-coefficients.json', w / 'return-junction-input/supply-coefficients.json')
    py(coord, 'return-junction-input', 'return-junction-output', log='return-junction-coord.log')
    py(p / 'return-junction-orthogonal-audit.py', log='return-junction-audit.log')
    py(p / 'return-junction-orthogonal-tee.py', 'return-junction-input', 'return-junction-return-tee', log='return-junction-tee.log')
    py(p / 'return-junction-orthogonal-tee-audit.py', 'return-junction-input', 'return-junction-return-tee', log='return-junction-tee-audit.log')
    py(p / 'return-junction-orthogonal-rebind-supply.py', 'return-junction-input', 'return-junction-supply-tee', log='return-junction-rebind.log')
    py(p / 'supply-tee-port-audit.py', 'return-junction-input', 'return-junction-supply-tee', log='return-junction-supply-audit.log')
    py(p / 'supply-tee-port-clearance.py', 'return-junction-input', 'return-junction-supply-tee', log='return-junction-supply-clearance.log')
    py(p / 'return-junction-orthogonal-version-audit.py', log='return-junction-version.log')
    checksum('return-junction-history', 'return-junction-checksum.log')


if __name__ == '__main__':
    main()

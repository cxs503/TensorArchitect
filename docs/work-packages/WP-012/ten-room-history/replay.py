"""Reproduce only the frozen public synthetic WP-012 candidate, never main."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile

HERE = Path(__file__).resolve().parent
BASE = '7d50d448d369e0fc0d77d7fcaa360d6ab476894a'
SCHEMA_BASE = '29f95dd4417023807dab460df604aa178fed8b8e'
FIXTURES = {
    'input/model.json': '471cdd6c2331c2d92e3b821c972862bb1a458823819b4611a6b6ca0a1cc6079c',
    'output/receipt.json': '843c6c9259176bc551cb89d73fb94344c59d632d6dae77c60daf93c246d1e504',
}
SCRIPTS = {
    'ten-room-paired-loop-run.mjs': 'fbce5681fc426ad6b6ec8f57511078cf2d23ef48',
    'ten-room-paired-loop-receive.py': '81e1f7f5b0903cc073a89223625e546940541d29',
}

def sha(data):
    return hashlib.sha256(data).hexdigest()

def blob(data):
    return hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest()

def require(actual, expected, label):
    if actual != expected:
        raise ValueError(f'{label}: expected {expected}, got {actual}')

def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--repo', type=Path, required=True, help='Git repository containing historical blobs; full history required')
    p.add_argument('--out', type=Path, required=True, help='New isolated output directory; must not exist')
    args = p.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    archive = HERE / 'fixtures.tar.xz'
    require(sha(archive.read_bytes()), 'da94f57be5dc4773eadb249e03c08aa4c59201ca9bd2e4167c22499ccc52d323', 'fixture archive')
    with tarfile.open(archive, 'r:xz') as z:
        require(sorted(m.name for m in z.getmembers()), sorted(FIXTURES), 'fixture members')
        for name, expected in FIXTURES.items():
            m = z.getmember(name)
            if not m.isfile():
                raise ValueError('non-regular fixture')
            data = z.extractfile(m).read()
            require(sha(data), expected, name)
            put(out / name, data)
    for line in (HERE / 'runtime-blobs.txt').read_text().splitlines():
        expected, name = line.split(' ', 1)
        if not name.startswith('dist/') or '..' in Path(name).parts:
            raise ValueError('invalid runtime path')
        # Use exact blobs, not current runtime; the older BIM schema is a recorded exception.
        data = subprocess.check_output(['git', '-C', str(args.repo.resolve()), 'cat-file', 'blob', expected])
        require(blob(data), expected, name)
        put(out / 'source' / name, data)
    for name, expected in SCRIPTS.items():
        data = (HERE.parent / name).read_bytes()
        require(blob(data), expected, name)
        put(out / 'source/docs/work-packages/WP-012' / name, data)
    (out / 'new').mkdir()
    for cmd, log in [(['node', 'source/docs/work-packages/WP-012/ten-room-paired-loop-run.mjs'], 'node.log'), ([sys.executable, 'source/docs/work-packages/WP-012/ten-room-paired-loop-receive.py'], 'python.log')]:
        with (out / log).open('wb') as f:
            subprocess.run(cmd, cwd=out, stdout=f, stderr=subprocess.STDOUT, check=True)
    audit = json.loads((out / 'new/audit.json').read_text())
    require(audit['geometryAccepted'], False, 'installation gate')
    require(audit['realCoverageDenominator'], None, 'real denominator')
    require(audit['grossDuctOverlapPairs'], 544, 'gross overlaps')
    require([x['unknown_rooms'] for x in audit['scenarios']], [12, 12], 'unresolved rooms')
    expected = json.loads((HERE / 'replay.json').read_text())['sha256']
    actual = {n: sha((out / 'new' / n).read_bytes()) for n in expected}
    require(actual, expected, 'historical output hashes')
    print(f'Historical reproduction passed: {len(actual)} data files; installation rejected.')

if __name__ == '__main__':
    main()

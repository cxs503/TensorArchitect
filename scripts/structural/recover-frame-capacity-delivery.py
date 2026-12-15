"""Recover the public #320 fixture from its pinned CI workbench, not a new design."""
import hashlib
import io
import json
import pathlib
import subprocess
import sys
import tempfile
import zipfile

WORKBENCH = '3ee202e2eb2b070f49289d1593bc90aaa6e40a48bc16eff4d04e5f5249fd5d5d'
NESTED = {
    'downloads/TensorArchitect-v0.22.0-source.zip': 'c9b1d982733fa289f34449148503f44ccf9cddc426e8042f93b5a47a640f5bdd',
    'downloads/TensorArchitect-v0.22.0-source-vendor-001.zip': '7eca486fac1469e97cf43a650593b31a2967facf6aaab4c4aa7d06c9e985cc9e',
}
MANIFEST = 'bfac5bb42017a904951ed6038c53574f0f12893e8370bc6ca94ccfc04dbac3f9'
IFC = 'fddab61b6b10154856df7c7d8864c230c5dfebc85dd2eafc65a240476705c182'
IFC_PATH = 'bim-and-coordination/model-and-coordination/model.ifc'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def verify_delivery(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        require(z.testzip() is None, 'delivery CRC')
        manifest = z.read('manifest.json')
        require(sha(manifest) == MANIFEST, 'historical manifest mismatch')
        m = json.loads(manifest)
        require(m['engineeringApproved'] is False and m['readyForConstruction'] is False, 'approval flags')
        files = m['files']
        names = [f['name'] for f in files]
        require(len(names) == 494 and len(set(names)) == 494, 'manifest membership')
        require(sorted(z.namelist()) == sorted(names + ['manifest.json']), 'archive membership')
        for f in files:
            raw = z.read(f['name'])
            require(len(raw) == f['bytes'] and sha(raw) == f['sha256'], 'member mismatch: ' + f['name'])
        require(sha(z.read(IFC_PATH)) == IFC, 'historical IFC mismatch')
        return {'manifestSHA256': MANIFEST, 'ifcSHA256': IFC, 'verifiedMembers': len(files),
                'verifiedBytes': sum(f['bytes'] for f in files), 'archiveSHA256': sha(data),
                'engineeringApproved': False, 'readyForConstruction': False}


def recover(workbench, out):
    require(sha(workbench.read_bytes()) == WORKBENCH, 'workbench digest mismatch')
    out.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        root = pathlib.Path(tmp)
        with zipfile.ZipFile(workbench) as outer:
            require(outer.testzip() is None, 'workbench CRC')
            for name, expected in NESTED.items():
                raw = outer.read(name)
                require(sha(raw) == expected, 'nested digest mismatch: ' + name)
                with zipfile.ZipFile(io.BytesIO(raw)) as z:
                    require(z.testzip() is None, 'nested CRC')
                    z.extractall(root)
        repo = root / 'TensorArchitect'
        original = repo / 'scripts/structural/frame-capacity-replay.mjs'
        raw = original.read_bytes()
        blob = hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest()
        require(blob == 'a06cf42f5bd5122069de1e61212eaacd4321bcd3', 'original replay blob mismatch')
        needle = 'const selected=d.files.filter'
        source = raw.decode()
        require(source.count(needle) == 1, 'capture insertion point mismatch')
        # Only capture existing output; no calculation, parameter, or approval change.
        scratch = original.with_name('frame-capacity-replay-full-local.mjs')
        scratch.write_text(source.replace(needle, "fs.writeFileSync(path.join(out,'full-delivery.zip'),d.bytes);" + needle))
        generated = root / 'generated'
        with (out / 'replay.log').open('wb') as log:
            subprocess.run(['node', str(scratch), str(generated)], cwd=repo, stdout=log, stderr=subprocess.STDOUT, check=True)
        data = (generated / 'full-delivery.zip').read_bytes()
        receipt = verify_delivery(data)
        (out / 'full-delivery.zip').write_bytes(data)
        (out / 'verification.json').write_text(json.dumps(receipt, indent=2) + '\n')
        print(json.dumps(receipt))


if __name__ == '__main__':
    recover(pathlib.Path(sys.argv[1]).resolve(), pathlib.Path(sys.argv[2]).resolve())

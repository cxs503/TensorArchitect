"""Verify the captured public source distribution offline. Python 3.11+, Git."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

def digest(data):
    return hashlib.sha256(data).hexdigest()

def binary_json(path):
    return json.loads(path.read_bytes())

def git_tree(repo, rev):
    raw = subprocess.check_output(['git', '-C', str(repo), 'ls-tree', '-r', '-z', rev])
    result = {}
    for row in raw.split(b'\0'):
        if row:
            meta, path = row.split(b'\t', 1)
            mode, kind, oid = meta.decode().split()
            if kind == 'blob':
                result[path.decode()] = oid
    return result

def run(capture, repo, tmp):
    build = binary_json(capture/'build-info.json')
    rev = build['sourceRevision']
    assert rev == build['gitCommit'] and len(rev) == 40
    tree = git_tree(repo, rev)
    dist_path = next(capture.glob('*-source-distribution.json'))
    dist = binary_json(dist_path)
    packages = dist['packages']
    for p in packages:
        assert Path(p['name']).name == p['name']
        f = capture/p['name']
        assert f.stat().st_size == p['bytes'] < 25*1024*1024
        assert digest(f.read_bytes()) == p['sha256']
    main = next(capture/p['name'] for p in packages if p['role']=='source')
    with zipfile.ZipFile(main) as z:
        data = z.read('TensorArchitect/SOURCE-MANIFEST.json')
        assert digest(data) == dist['manifestSHA256']
        m = json.loads(data)
        script = z.read('TensorArchitect/scripts/source-restore.py')
    git_script = subprocess.check_output(['git','-C',str(repo),'show',rev+':scripts/source-restore.py'])
    assert script == git_script
    script_path = tmp/'source-restore.py'
    script_path.write_bytes(script)
    cmd = [sys.executable,'-I',str(script_path),'--archive',str(main),'--output',str(tmp/'restored')]
    def restore():
        return json.loads(subprocess.check_output(cmd))
    first = restore()
    root = tmp/'restored'/'TensorArchitect'
    def tree_state():
        return {f.relative_to(root).as_posix():(f.stat().st_ino, f.stat().st_mtime_ns, digest(f.read_bytes()))
                for f in root.rglob('*') if f.is_file()}
    state = tree_state()
    second = restore()
    assert state == tree_state()
    manifest = {r['path']:r for r in m['files']}
    assert len(manifest) == len(m['files']) == dist['files']
    assert set(state) == set(manifest) | {'SOURCE-MANIFEST.json'}
    assert state['SOURCE-MANIFEST.json'][2] == dist['manifestSHA256']
    differing, added, same = [], [], 0
    for path,r in manifest.items():
        f = root/path
        data = f.read_bytes()
        assert r['bytes'] == len(data) and r['sha256'] == state[path][2]
        if path not in tree:
            added.append(path)
        else:
            oid = hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
            if oid == tree[path]:
                same += 1
            else:
                differing.append({'path':path,'gitBlob':tree[path],'archivedBlob':oid,'archivedSHA256':r['sha256']})
    source = build['sourceHashes']
    assert digest(json.dumps(source,ensure_ascii=False,separators=(',',':')).encode()) == build['sourceContentSHA256']
    runtime_matches = [p for p,h in source.items() if state.get(p,(None,None,None))[2]==h]
    excluded = sorted(set(tree)-set(manifest))
    return {'version':build['version'],'revision':rev,'releaseId':build['releaseId'],'sourceDirty':build['sourceDirty'],
            'packages':packages,'distributionSHA256':digest(dist_path.read_bytes()),'fileManifestSHA256':dist['manifestSHA256'],
            'restoreScriptMatchesCommit':True,'restoreScriptSHA256':digest(script),'firstRestore':first['status'],
            'secondRestore':second['status'],'unchangedAfterSecondRestore':len(state),'verifiedFiles':len(manifest),
            'expandedBytes':sum(r['bytes'] for r in manifest.values()),'trackedIdentical':same,'trackedDifferent':differing,
            'archiveOnly':sorted(added),'gitOnly':excluded,'runtimeInventory':len(source),
            'runtimeMatchesArchive':len(runtime_matches),'runtimeMissingOrDifferent':sorted(set(source)-set(runtime_matches)),
            'runtimeInventorySHA256':build['sourceContentSHA256'],'recordedExclusions':m['excludedGeneratedDeliveries']}

if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('capture',type=Path)
    ap.add_argument('repo',type=Path,help='Git repository containing the deployed commit')
    args = ap.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        print(json.dumps(run(args.capture.resolve(),args.repo.resolve(),Path(folder)),ensure_ascii=False,indent=2))

"""Replay with the two retained synthetic archives, extracted to the same directory."""
import argparse
from concurrent.futures import ProcessPoolExecutor
import json
from pathlib import Path
import runpy
import tempfile


def verify(p):
    m = runpy.run_path(str(Path(__file__).with_name('audit-native-bim-edit-provenance.py')))
    audit, sha, strict = (m[k] for k in ('audit', 'sha', 'strict'))
    c = p.parent / (p.name + '-edited.dxf')
    hashes = [sha(f.read_bytes()) for f in (p/'source.dxf', p/'readback.dxf', p/'receipt.json', c)]
    original = audit(p, c, *hashes)
    req = json.loads((p.parent/(p.name+'-request.json')).read_text())
    expected = {req['line']['handle'], req['text']['handle']}
    assert {x['handle'] for x in original['changes']} == expected
    assert original['unchangedEntities'] == original['entities'] - 2
    assert not original['bimAdopted'] and original['reviewOnly']
    assert {x['disposition'] for x in original['changes']} == {'drawing-review-only','model-object-review-required'}
    negatives = []
    def reject(label, edited, args, message):
        try:
            audit(p, edited, *args)
        except ValueError as e:
            assert message in str(e), (label, str(e))
            negatives.append(label)
        else:
            raise AssertionError('unexpected acceptance: '+label)
    reject('stale-source', c, ['0'*64, *hashes[1:]], 'stale')
    reject('stale-receipt', c, [*hashes[:2], '0'*64, hashes[3]], 'stale')
    reject('edited-digest', c, [*hashes[:3], '0'*64], 'stale')
    other = p.parent/(p.name.rsplit('-',1)[0] + ('-after' if p.name.endswith('-before') else '-before') + '-edited.dxf')
    reject('mixed-revision', other, [*hashes[:3], sha(other.read_bytes())], 'identity or handle set')
    with tempfile.TemporaryDirectory() as td:
        f = Path(td)/'tampered.dxf'
        doc = strict(c.read_bytes())
        entity = doc.entitydb[req['line']['handle']]
        tags = list(entity.get_xdata('TA_BIM'))
        entity.discard_xdata('TA_BIM')
        doc.saveas(f)
        reject('missing-xdata', f, [*hashes[:3], sha(f.read_bytes())], 'missing TA_BIM')
        entity.set_xdata('TA_BIM', [(code, 'objectId='+json.loads((p/'receipt.json').read_text())['objectIds'][1] if val.startswith('objectId=') else val) for code,val in tags])
        doc.saveas(f)
        reject('changed-object', f, [*hashes[:3], sha(f.read_bytes())], 'identity or handle set')
    original['negativeChecks'] = negatives
    return p.name, original


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    variants = sorted(p for p in args.directory.iterdir() if p.is_dir() and (p/'receipt.json').is_file())
    assert variants, 'no original conversion receipts'
    with ProcessPoolExecutor(max_workers=4) as pool:
        for name, receipt in pool.map(verify, variants):
            print(json.dumps(dict(variant=name, **receipt), ensure_ascii=False), flush=True)

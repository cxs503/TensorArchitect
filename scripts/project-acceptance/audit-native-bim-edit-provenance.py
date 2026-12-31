"""WP-016: independent CAD edit candidate provenance, never BIM adoption."""
import argparse
from collections import Counter
import json
from pathlib import Path
import runpy

edit_module = runpy.run_path(str(Path(__file__).with_name('replay-native-dxf-edit-receipt.py')))
sha, strict, signature, receive, snapshot = (edit_module[k] for k in ('sha', 'strict', 'signature', 'receive', 'snapshot'))


def identities(doc, receipt):
    result = {}
    permitted = set(receipt['objectIds'])
    for entity in doc.modelspace():
        pairs = {}
        if not entity.has_xdata('TA_BIM'):
            raise ValueError('missing TA_BIM identity')
        for code, value in entity.get_xdata('TA_BIM'):
            if code != 1000 or not isinstance(value, str) or '=' not in value:
                raise ValueError('unsupported TA_BIM tag')
            key, val = value.split('=', 1)
            if not key or key in pairs:
                raise ValueError('ambiguous TA_BIM key')
            pairs[key] = val
        if any(not pairs.get(k) for k in ('objectId', 'levelId', 'viewId', 'projectId', 'role')):
            raise ValueError('incomplete TA_BIM identity')
        if pairs['viewId'] != receipt['sheetId'] or pairs['objectId'] not in permitted | {pairs['projectId']}:
            raise ValueError('out-of-scope TA_BIM identity')
        result[entity.dxf.handle] = tuple(sorted(pairs.items()))
    if len({dict(v)['projectId'] for v in result.values()}) != 1:
        raise ValueError('mixed project identity')
    return result


def audit(directory, edited, source_sha, readback_sha, receipt_sha, edited_sha):
    p, candidate = Path(directory), Path(edited)
    paths = [p/n for n in ('source.dxf', 'readback.dxf', 'receipt.json')] + [candidate]
    raw = [f.read_bytes() for f in paths]
    if len(set(f.resolve() for f in paths)) != len(paths) or [sha(b) for b in raw] != [source_sha, readback_sha, receipt_sha, edited_sha]:
        raise ValueError('stale or aliased input')
    receipt = json.loads(raw[2])
    if receive(p, source_sha)['readbackSHA256'] != readback_sha:
        raise ValueError('unverified original')
    source, before, after = map(strict, (raw[0], raw[1], raw[3]))
    ids = [identities(d, receipt) for d in (source, before, after)]
    states = [snapshot(d) for d in (source, before, after)]
    # Native conversion may renumber handles. Match the full supported entity signature
    # with its complete XDATA identity as a multiset, not by nearest coordinates.
    def joined(state, identity):
        # Match the existing strict receiver's effective TEXT alignment.
        def effective(v):
            if v[0] == 'TEXT' and v[9] == (0, 0, 0):
                return v[:9] + (v[8],) + v[10:]
            return v
        return Counter((effective(v), identity[h]) for h, v in state.items())
    if joined(states[0], ids[0]) != joined(states[1], ids[1]):
        raise ValueError('native conversion changed object association')
    if ids[1] != ids[2] or states[1].keys() != states[2].keys():
        raise ValueError('edited drawing changed identity or handle set')
    if signature(before)[0] != signature(after)[0] or signature(before)[2:] != signature(after)[2:]:
        raise ValueError('edited drawing changed units, styles or layers')
    changes = []
    for handle, old in states[1].items():
        new = states[2][handle]
        if old != new:
            identity = dict(ids[1][handle])
            changes.append(dict(handle=handle, identity=identity, before=old, after=new,
                                disposition='drawing-review-only' if identity['objectId'] == identity['projectId'] else 'model-object-review-required'))
    if not changes:
        raise ValueError('no supported edit detected')
    if any(f.read_bytes() != b for f, b in zip(paths, raw)):
        raise ValueError('input changed during audit')
    return dict(projectRevision=receipt['projectRevision'], sheetId=receipt['sheetId'], units='mm',
                sourceSHA256=source_sha, readbackSHA256=readback_sha, receiptSHA256=receipt_sha, editedSHA256=edited_sha,
                entities=len(states[1]), unchangedEntities=len(states[1])-len(changes),
                changes=changes, objectAssociationVerified=True, reviewOnly=True,
                bimAdopted=False, targetClientVerified=False, engineeringApproved=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('directory', 'edited', 'source_sha', 'readback_sha', 'receipt_sha', 'edited_sha'):
        parser.add_argument(name)
    print(json.dumps(audit(**vars(parser.parse_args())), ensure_ascii=False))

"""Check the three downloadable documents have the same source records and coordinate frame."""
import hashlib
import json
import sys
from pathlib import Path
from shapely.geometry import Polygon
from shapely.ops import unary_union
from shapely.affinity import translate

folder = Path(sys.argv[1])
source = json.loads((folder / 'source.json').read_text())
expected = json.loads((folder / 'model-receipt.json').read_text())
performance = json.loads((folder / 'browser-receipt.json').read_text())
assert len(performance['modes']) == 3 and all(r['freshFileRoundTrip'] for r in performance['modes'])
rooms = {r['guid']: r for r in source['rooms']}
dx, dy, dz = expected['sourceToNativeTranslation']
common = {}
selected_meshes = {}
checks = []
def digest(value):
    return hashlib.sha256(json.dumps(value, separators=(',', ':'), sort_keys=True).encode()).hexdigest()
for mode in ['index','selected','full']:
    p = json.loads((folder / (mode + '.json')).read_bytes())
    model = p['bim']['federation']['models'][0]
    assert p['id'] == expected['projectId'] and len(p['bim']['authoring']['rooms']) == 7
    native = {r['name'].split()[0]: r for r in p['bim']['authoring']['rooms']}
    metadata = []
    for e in model['elements']:
        metadata.append({k:v for k,v in e.items() if k not in ('mesh','geometryStatus')})
        if e['guid'] not in rooms or mode == 'index':
            continue
        mesh = e['mesh']
        if mode == 'full':
            assert selected_meshes[e['guid']] == digest(mesh)
            continue
        selected_meshes[e['guid']] = digest(mesh)
        xyz = list(zip(*[iter(mesh['positions'])]*3))
        triangles = zip(*[iter(mesh['indices'])]*3)
        projected = [Polygon([(xyz[i][0]+dx,xyz[i][1]+dy) for i in tri]) for tri in triangles]
        footprint = unary_union([p for p in projected if p.area > 1e-9])
        r = rooms[e['guid']]
        authored = translate(Polygon(native[r['number']]['profile']),p['buildings'][0]['x'],p['buildings'][0]['y'])
        discrepancy = authored.symmetric_difference(footprint).area
        assert discrepancy < 0.0001 and abs(min(q[2] for q in xyz)+dz) < 0.0001
        checks.append({'number':r['number'],'referenceVsNativeDifferenceM2':discrepancy})
    common[mode] = digest(metadata)
assert len(set(common.values())) == 1 and len(checks) == 7
(folder / 'scale-check.json').write_text(json.dumps({'modeMetadataSHA256':common,'identicalSourceRecords':len(metadata),
                                                      'identicalSelectedMeshes':len(selected_meshes),'checks':checks},indent=2)+'\n')

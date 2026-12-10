"""Check files downloaded from the restored project against the original Seattle GIS."""
from hashlib import sha256
import json
from math import dist, isclose
from pathlib import Path
import sys

from shapely.geometry import LineString, Polygon

original, run = map(Path, sys.argv[1:3])
load = lambda p: json.loads(p.read_bytes())
received = run / 'received'
basis = load(received / 'project-basis.json')
dossier = load(run / 'received-dossier.json')
assert basis['dossierId'] == dossier['id'] and basis['briefSHA256'] == sha256(dossier['brief'].encode()).hexdigest()
features = {}
for name in ('lincoln-boundary.json', 'lincoln-trails.json'):
    raw = (original / 'received' / name).read_bytes()
    doc = next(item for item in dossier['documents'] if item['originalName'] == name)
    assert sha256(raw).hexdigest() == doc['sha256']
    layer = json.loads(raw)
    assert layer['spatialReference']['wkid'] == 2926
    features[name] = layer['features']
site_raw = features['lincoln-boundary.json'][0]
assert site_raw['attributes']['OBJECTID'] == 209484
ring = site_raw['geometry']['rings'][0]
origin = [min(p[i] for p in ring) for i in range(2)]
def local(points):
    return [[(p[i] - origin[i]) * 1200 / 3937 for i in range(2)] for p in points]
site = Polygon(local(ring))
paths = {f"trail-{feature['attributes']['OBJECTID']}": LineString(local(feature['geometry']['paths'][0]))
         for feature in features['lincoln-trails.json']}
assert set(paths) == {'trail-60', 'trail-1456'}
assert all(item['attributes']['TRAIL_WIDTH'] == 0 for item in features['lincoln-trails.json'])
assert len(ring) - 1 == 63 and sum(len(p.coords) for p in paths.values()) == 49
length = sum(p.length for p in paths.values())
variants = []
for label, width in [('A', 1.5), ('B', 2.4)]:
    result = load(received / f'{label}.json')
    report, scene = result['report'], result['scene']
    assert report == load(received / f'{label}-report.json') and report['projectBasis'] == basis
    assert report['engineeringApproved'] is False
    assert Polygon(scene['site']['boundary']).equals_exact(site, 1e-6) or Polygon(scene['site']['boundary']).hausdorff_distance(site) < 1e-6
    assert isclose(site.area, report['analysis']['metrics']['siteAreaM2'], abs_tol=0.002)
    assert {o['id'] for o in scene['objects']} == set(paths)
    for obj in scene['objects']:
        geom, route = obj['geometry'], paths[obj['id']]
        assert geom['width'] == width and site.covers(route.buffer(width / 2))
        assert all(dist(a, b) < 1e-6 for a, b in zip(geom['points'], route.coords, strict=True))
    check = next(c for c in report['analysis']['checks'] if c['id'] == 'required-width')
    assert (check['status'] == 'pass') == (width >= 2.4)
    assert report['analysis']['counts']['unknown'] == 2
    variants.append(dict(option=label, designWidthM=width, widthCheck=check['status'],
                         centerlineLengthTimesWidthM2=length * width))
for item in variants:
    label = item['option']
    model_scene = received / f'open-goal-{label}.json'
    if model_scene.exists():
        result = load(model_scene)
        fixed = load(received / f'{label}.json')
        assert result['scene'] == fixed['scene'] and result['report']['sceneHash'] == fixed['report']['sceneHash']
        assert result['report']['requirements']['criteria'] == fixed['report']['requirements']['criteria']
        assert result['report']['projectBasis'] == basis and result['report']['modelRuns'][0]['provider'] == 'llama.cpp-local'
model_file = received / 'model-selected-B-report.json'
if model_file.exists():
    assert load(model_file)['sceneHash'] == load(received / 'B-report.json')['sceneHash']
print(json.dumps(dict(boundaryVertices=63, centerlineVertices=49, centerlineLengthM=length,
                      sourceRevision=basis['sourceRevision'], restoredRevision=dossier['sourceRevision'],
                      variants=variants, originalWidthsAvailable=False, professionalAcceptance=False), indent=2))

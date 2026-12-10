"""Check the two actual city files and output geometry using GEOS, without the Agent kernel."""
import hashlib
import json
import math
import sys
from pathlib import Path
from shapely.geometry import LineString, Polygon

source, study = map(Path, sys.argv[1:3])
load = lambda p: json.loads(p.read_bytes())
task = load(study / 'project-task.json')
intake = load(study / 'intake.json')
assert intake['projectId'] == task['projectId'] and intake['sourceRevision'] == task['sourceRevision']
layers = {}
for key, name in [('boundary', 'lincoln-boundary.json'), ('trails', 'lincoln-trails.json')]:
    data = (source / name).read_bytes()
    assert hashlib.sha256(data).hexdigest() == task['sources'][key]['sha256']
    layers[key] = json.loads(data)
    assert layers[key]['spatialReference']['wkid'] == 2926
ring = layers['boundary']['features'][0]['geometry']['rings'][0]
origin = [min(p[i] for p in ring) for i in (0, 1)]
def local(points):
    return [[(x-origin[0])*1200/3937, (y-origin[1])*1200/3937] for x,y in points]
site = Polygon(local(ring))
routes = {f"trail-{f['attributes']['OBJECTID']}":LineString(local(f['geometry']['paths'][0])) for f in layers['trails']['features']}
assert site.is_valid and len(ring)==64 and [len(g.coords) for g in routes.values()]==[26,23]
assert all(f['attributes']['TRAIL_WIDTH']==0 for f in layers['trails']['features'])
summary = []
for option, width in [('A',1.5),('B',2.4)]:
    result = load(study / f'{option}-result.json')
    scene, report = result['scene'], result['analysis']
    actual = Polygon(scene['site']['boundary'])
    assert len(actual.exterior.coords)==len(ring) and actual.hausdorff_distance(site)<0.00001
    assert math.isclose(report['metrics']['siteAreaM2'], site.area, abs_tol=0.002,rel_tol=0)
    assert {o['id'] for o in scene['objects']}==set(routes)
    for obj in scene['objects']:
        line, geom = routes[obj['id']], obj['geometry']
        assert geom['width']==width and len(line.coords)==len(geom['points'])
        assert all(math.dist(p,q)<1e-6 for p,q in zip(line.coords,geom['points'],strict=True))
        assert site.covers(line.buffer(width/2)) and site.boundary.distance(line)>width/2
        item=next(v for v in report['objects'] if v['id']==obj['id'])
        assert item['withinSite'] and abs(line.length-item['pathLengthM'])<1e-5
        assert abs(line.length*width-item['pathSurfaceEstimateM2'])<1e-5
    assert (result['analysis']['counts']['fail']==0)==(width>=2.4)
    assert result['execution']['executed'] and result['execution']['runtime']=='workerd-local'
    assert result['execution']['codeHash']==task['codeHash']
    summary.append({'option':option,'widthM':width,'lengthTimesWidthM2':sum(l.length*width for l in routes.values()),'minimumWidthCriterion':width>=2.4})
print(json.dumps({'projectId':task['projectId'],'sourceRevision':task['sourceRevision'],'boundaryAreaM2':site.area,
    'pathLengthsM':{k:l.length for k,l in routes.items()},'endpointsGapM':routes['trail-60'].boundary.distance(routes['trail-1456'].boundary),
    'smallestCenterlineBoundaryDistanceM':min(site.boundary.distance(l) for l in routes.values()),
    'variants':summary,'originalGridVertices':len(ring)-1,'surveyedWidthsAvailable':False,'engineeringApproved':False},indent=2))

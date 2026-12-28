"""Independent, restricted readback of a frozen stage's mapped IFC slab.
Supports emitted IFC4 axis-aligned vertical polygon extrusions with voids only.
Not a general IFC parser, CAD/BIM client receipt, or engineering approval.
"""
import argparse
import hashlib
import json
import re
import zipfile
from decimal import Decimal as D
from pathlib import Path


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def near(a, b):
    return abs(a-b) <= D('1e-8')


def equal(a, b):
    return len(a) == len(b) and all(near(x, y) for x, y in zip(a, b))


def same_ring(a, b):
    return len(a) == len(b) and any(
        all(equal(p, q) for p, q in zip(a, c[k:]+c[:k]))
        for c in (b, b[::-1]) for k in range(len(b)))


def area(r):
    return abs(sum(a[0]*b[1]-a[1]*b[0] for a, b in zip(r, r[1:]+r[:1])))/2


def audit(data, project, slab_id):
    entities = {}
    for m in re.finditer(r'^#(\d+)=([A-Z0-9_]+)\((.*)\);$', data, re.M):
        require(m[1] not in entities, 'duplicate STEP id')
        entities[m[1]] = (m[2], m[3])
    require("FILE_SCHEMA(('IFC4'))" in data, 'IFC4 required')
    require('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)' in data, 'metres required')

    def args(i, t):
        typ, value = entities[i]
        require(typ == t, f'{i}: expected {t}')
        return value

    def refs(s):
        return re.findall(r'#(\d+)', s)

    def vector(s):
        return tuple(D(x) for x in s.strip('()').split(','))

    def point(i):
        return vector(args(i, 'IFCCARTESIANPOINT'))

    def ring(i):
        pts = [point(p) for p in refs(args(i, 'IFCPOLYLINE'))]
        require(len(pts) >= 4 and all(len(p) == 2 for p in pts) and pts[0] == pts[-1], 'closed 2D ring required')
        return pts[:-1]

    def position(i):
        p, z, x = refs(args(i, 'IFCAXIS2PLACEMENT3D'))
        require(vector(args(z, 'IFCDIRECTION')) == (0,0,1) and vector(args(x, 'IFCDIRECTION')) == (1,0,0), 'unsupported rotated placement')
        return point(p)

    def placement(i, seen=()):
        require(i not in seen, 'placement cycle')
        r = refs(args(i, 'IFCLOCALPLACEMENT'))
        require(len(r) in (1,2), 'local placement required')
        p = position(r[-1])
        return p if len(r) == 1 else tuple(a+b for a,b in zip(p, placement(r[0], seen+(i,))))

    hits = [(i,v) for i,(t,v) in entities.items() if t == 'IFCSLAB' and re.search(r",'"+re.escape(slab_id)+r"',\.[A-Z_]+\.$",v)]
    require(len(hits) == 1, 'unique explicit IFC slab tag required')
    i, value = hits[0]
    p, shape = refs(value)
    loc = placement(p)
    rep, = refs(args(shape, 'IFCPRODUCTDEFINITIONSHAPE'))
    context, solid = refs(args(rep, 'IFCSHAPEREPRESENTATION'))
    s = args(solid, 'IFCEXTRUDEDAREASOLID')
    profile, pos, direction = refs(s)
    require(position(pos) == (0,0,0), 'unsupported solid offset')
    require(vector(args(direction, 'IFCDIRECTION')) == (0,0,1), 'unsupported extrusion direction')
    depth = D(s.rsplit(',',1)[-1])
    r = refs(args(profile, 'IFCARBITRARYPROFILEDEFWITHVOIDS'))
    outer, holes = ring(r[0]), [ring(k) for k in r[1:]]
    elem, = [x for x in project['bim']['elements'] if x['id'] == slab_id]
    g = elem['geometry']
    require(elem['category'] == 'slab' and g['kind'] == 'extrusion', 'native slab extrusion required')
    level, = [x for x in project['levels'] if x['id'] == elem['levelId']]
    building, = [x for x in project['buildings'] if x['id'] == level['buildingId']]
    def conv(r):
        return [tuple(D(str(v)) for v in p) for p in r]
    expected_outer = conv(g['profile'])
    expected_holes = [conv(h) for h in g['holes']]
    require(same_ring(outer, expected_outer), 'outer mismatch')
    require(len(holes) == len(expected_holes) and all(same_ring(a,b) for a,b in zip(holes,expected_holes)), 'hole mismatch')
    require(depth > 0 and near(depth,D(str(g['height']))), 'depth mismatch')
    expected_loc = (D(str(building['x'])),D(str(building['y'])),D(str(level['elevation']))+D(str(g['z'])))
    require(equal(loc, expected_loc), 'world placement mismatch')
    net = area(outer)-sum(map(area,holes))
    native = area(expected_outer)-sum(map(area,expected_holes))
    require(net > 0 and near(net,native), 'net area mismatch')
    return {'slabId':slab_id,'ifcEntity':i,'originM':list(map(str,loc)), 'holeAreasM2':list(map(str,map(area,holes))), 'netAreaM2':str(net),'netVolumeM3':str(net*depth),'absoluteAreaDifferenceM2':str(abs(net-native))}


def receive(path, expected_sha, slab_id):
    raw = Path(path).read_bytes()
    require(sha(raw) == expected_sha, 'issued archive SHA256 mismatch')
    with zipfile.ZipFile(path) as z:
        require(z.testzip() is None, 'archive CRC mismatch')
        manifest = json.loads(z.read('manifest.json'))
        names = [f['name'] for f in manifest['files']]
        require(len(set(names)) == len(names) and len(z.namelist()) == len(set(z.namelist())) and set(z.namelist()) == set(names)|{'manifest.json'}, 'archive membership mismatch')
        for f in manifest['files']:
            b = z.read(f['name'])
            require(len(b) == f['bytes'] and sha(b) == f['sha256'], 'file digest mismatch: '+f['name'])
        prefix = 'bim-and-coordination/model-and-coordination/'
        data = z.read(prefix+'model.ifc')
        project = json.loads(z.read(prefix+'project.tensorarchitect-building.json'))
        result = audit(data.decode('utf-8'), project, slab_id)
        budget = json.loads(z.read('slab-crossing-stage/budget.json'))
        require(budget['projectId'] == project['id'] and budget['projectRevision'] == project['revision'], 'budget project/revision mismatch')
        row, = [r for r in budget['rows'] if r['objectIds'] == [slab_id] and r['quantitySource'] == 'netVolume']
        require(row['unit'] == 'm3' and near(D(str(row['baseQuantity'])),D(result['netVolumeM3'])), 'mapped budget net volume mismatch')
        require(row['factor'] == 1 and near(D(str(row['calculatedQuantity'])),D(result['netVolumeM3'])), 'unsupported quantity factor or mismatch')
        if row['unitRate'] is None:
            require(row['cost'] is None and budget['totalCost'] is None, 'unknown price must remain unknown')
        result.update(projectId=project['id'],revision=project['revision'],archiveSHA256=expected_sha,ifcSHA256=sha(data),manifestFiles=len(names),budgetVolumeM3=row['baseQuantity'],engineeringApproved=False,scope='restricted STEP geometry and budget readback; no target-client or signoff')
    require(sha(Path(path).read_bytes()) == expected_sha, 'source archive changed')
    return result


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('archive')
    cli.add_argument('--expected-sha256', required=True)
    cli.add_argument('--slab-id', required=True)
    opt = cli.parse_args()
    print(json.dumps(receive(opt.archive,opt.expected_sha256,opt.slab_id),indent=2))

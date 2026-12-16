"""Independent STEP graph checks for the public two-revision straight-bar fixture.
Not a general IFC schema validator, OCC geometry check or external CAD acceptance.
"""
import hashlib
import json
import math
import re
import sys
from pathlib import Path


def fields(s):
    return re.split(r",(?=(?:[^']*'[^']*')*[^']*$)(?![^()]*\))", s)


def ref(s):
    assert re.fullmatch(r'#\d+', s), s
    return int(s[1:])


def refs(s):
    return [int(x) for x in re.findall(r'#(\d+)', s)]


def close(a, b, tol=1e-7):
    assert math.isclose(a, b, abs_tol=tol, rel_tol=0), (a, b)


def verify(root, diameter):
    raw = (root / 'structural-rebar-review.ifc').read_bytes()
    index = json.loads((root / 'structural-rebar-review-index.json').read_text())
    assert hashlib.sha256(raw).hexdigest() == index['fileRefs'][0]['sha256']
    graph = {}
    for line in raw.decode().splitlines():
        match = re.fullmatch(r'#(\d+)=(IFC[A-Z0-9]+)\((.*)\);', line)
        if match:
            n, kind, args = match.groups()
            assert int(n) not in graph
            graph[int(n)] = kind, args
    def get(n, kind):
        assert graph[n][0] == kind, (n, kind, graph[n][0])
        return fields(graph[n][1])
    def vec(n, kind):
        return [float(x) for x in graph[n][1].strip('()').split(',')] if graph[n][0] == kind else get(n, kind)
    def solid(n):
        a = fields(graph[n][1]); parent, frame = get(ref(a[5]), 'IFCLOCALPLACEMENT')
        point, axis, _ = get(ref(frame), 'IFCAXIS2PLACEMENT3D')
        shape = get(ref(a[6]), 'IFCPRODUCTDEFINITIONSHAPE')
        body = get(refs(shape[2])[0], 'IFCSHAPEREPRESENTATION')
        assert body[1:3] == ["'Body'", "'SweptSolid'"]
        extr = get(refs(body[3])[0], 'IFCEXTRUDEDAREASOLID')
        return parent, vec(ref(point), 'IFCCARTESIANPOINT'), vec(ref(axis), 'IFCDIRECTION'), float(extr[3]), ref(extr[0])
    bars = {n for n, (k, _) in graph.items() if k == 'IFCREINFORCINGBAR'}
    expected = {bar: row['objectId'] for row in index['members'] for bar in row['barIds']}
    assert len(bars) == len(expected) == 44
    hosts, props, formal = {}, set(), set()
    for n, (k, _) in graph.items():
        if k == 'IFCRELASSIGNSTOPRODUCT':
            a = get(n, k)
            for b in refs(a[4]):
                if b in bars:
                    assert b not in hosts
                    hosts[b] = ref(a[6])
        elif k == 'IFCRELDEFINESBYPROPERTIES':
            a = get(n, k)
            objects = bars.intersection(refs(a[4])); target = ref(a[5])
            if graph[target][0] == 'IFCELEMENTQUANTITY':
                formal.update(objects)
            elif objects and graph[target][0] == 'IFCPROPERTYSET':
                for p in refs(get(target, 'IFCPROPERTYSET')[4]):
                    if graph[p][0] == 'IFCPROPERTYSINGLEVALUE' and graph[p][1].startswith("'QuantityEligible',$,IFCBOOLEAN(.F.),"):
                        props.update(objects)
    assert set(hosts) == bars == props and not formal
    for n in bars:
        a = get(n, 'IFCREINFORCINGBAR'); host = hosts[n]; h = fields(graph[host][1]); barid = a[7].strip("'")
        assert graph[host][0] in ('IFCBEAM', 'IFCCOLUMN') and h[7].strip("'") == expected[barid]
        parent, start, axis, length, profile = solid(n)
        hp, hs, ha, hl, _ = solid(host)
        assert parent == hp
        close(float(a[9]), diameter); close(float(a[10]), math.pi*diameter**2/4); close(float(a[11]), length)
        close(float(get(profile, 'IFCCIRCLEPROFILEDEF')[3]), diameter/2)
        close(length, hl-.08)
        for x,y in zip(axis,ha): close(x,y)
        delta=[a-b for a,b in zip(start,hs)]; station=sum(a*b for a,b in zip(delta,ha));close(station,.04)
        close(math.sqrt(sum((a-station*b)**2 for a,b in zip(delta,ha))),math.hypot(.09,.19))
    return dict(entities=len(graph), bars=len(bars), hostRelations=len(hosts), circleSweptSolids=len(bars), quantityIneligible=len(props), formalBarQuantitySets=len(formal))


if __name__ == '__main__':
    print(json.dumps({str(n): verify(Path(sys.argv[1])/str(n),d) for n,d in [(1,.02),(2,.016)]}))

"""Pinned direct ASCII DXF metering witnesses; never an approved room boundary."""
import argparse
import hashlib
import io
import json
import math
from pathlib import Path

import ezdxf
from ezdxf.math import Vec2, is_point_in_polygon_2d

EPS = 1e-7  # metres
MAX_BYTES = 32 * 1024 * 1024


def need(ok, message):
    if not ok:
        raise ValueError(message)


def cross(a, b, c):
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])


def intersects(a, b, c, d):
    def sign(p, q, r):
        v = cross(p, q, r) / math.dist(p, q)
        return (v > EPS) - (v < -EPS)
    if any(max(a[i], b[i])+EPS < min(c[i], d[i]) or
           max(c[i], d[i])+EPS < min(a[i], b[i]) for i in (0, 1)):
        return False
    return sign(a, b, c)*sign(a, b, d) <= 0 and sign(c, d, a)*sign(c, d, b) <= 0


def polygon(points):
    n = len(points)
    need(3 <= n <= 512, "unsupported vertex count")
    edges = list(zip(points, points[1:]+points[:1]))
    need(all(math.dist(a, b) > EPS for a, b in edges), "zero edge")
    for i, (a, b) in enumerate(edges):
        c = points[(i+2) % n]
        need(abs(cross(a, b, c))/math.dist(a,b) > EPS or
             sum((b[k]-a[k])*(c[k]-b[k]) for k in (0,1)) > 0, "backtracking edge")
        for j in range(i+2, n):
            if i == 0 and j == n-1:
                continue
            need(not intersects(a, b, *edges[j]), "self-intersection or repeated vertex")
    a = points[0]
    area = abs(math.fsum(cross(a,b,c) for b,c in edges))/2
    need(area > EPS**2, "zero area")
    return area, sum(math.dist(a,b) for a,b in edges)


def offset(reference, other):
    a,b = reference
    c,d = other
    length = math.dist(a,b)
    u,v = [(b[i]-a[i])/length for i in (0,1)]
    def xy(p):
        x,y = p[0]-a[0],p[1]-a[1]
        return x*u+y*v, u*y-v*x
    (s,p),(t,q) = xy(c),xy(d)
    lo,hi = sorted((s,t))
    overlap = max(0., min(hi,length)-max(lo,0.))
    gap = max(0., -hi, lo-length)
    parallel = abs(p-q) <= EPS
    return {"parallel":parallel,"signedOffsetM":(p+q)/2 if parallel else None,
            "projectedOverlapM":overlap,"projectedGapM":gap,
            "state":"finite-parallel-witness" if parallel and overlap > EPS else "unresolved"}


def review(path, expected, labels, profiles=None, reference=None, witnesses=()):
    with Path(path).open('rb') as stream:
        raw = stream.read(MAX_BYTES+1)
    need(len(raw) <= MAX_BYTES and hashlib.sha256(raw).hexdigest() == expected, "source pin or size mismatch")
    # Scope: UTF-8 ASCII DXF, explicit metric units, direct modelspace only.
    source = raw.decode('utf-8-sig')
    lines = source.splitlines()
    need(len(lines)%2 == 0, "invalid ASCII tag pairs")
    tags = [(int(lines[i]), lines[i+1].strip()) for i in range(0,len(lines),2)]
    header = []
    in_header = False
    for i,(code,value) in enumerate(tags[:-1]):
        if (code,value)==(0,'SECTION'):
            in_header = tags[i+1] == (2,'HEADER')
        elif (code,value)==(0,'ENDSEC'):
            in_header = False
        elif in_header and (code,value)==(9,'$INSUNITS'):
            header.append(tags[i+1])
    need(len(header)==1 and header[0] in [(70,'4'),(70,'5'),(70,'6')], "explicit mm/cm/m required")
    scale = {'4':.001,'5':.01,'6':1.}[header[0][1]]
    doc = ezdxf.read(io.StringIO(source))
    need(doc.dxfversion >= 'AC1021' and doc.units == int(header[0][1]), "unsupported version or units")
    audit = doc.audit()
    need(not audit.errors and not audit.fixes, "native audit errors or repairs")
    entities = list(doc.modelspace())
    need(len(entities) <= 20000, "entity scope exceeded")
    raw_rings = [e for e in entities if e.dxftype() == "LWPOLYLINE"]
    need(len(raw_rings) <= 256 and sum(len(e) for e in raw_rings) <= 8192, "raw ring scan budget exceeded")
    def xy(p):
        x,y,z = (float(k)*scale for k in p)
        need(all(math.isfinite(k) and abs(k)<=1e6 for k in (x,y,z)) and abs(z)<=EPS, "nonplanar or invalid point")
        return (x,y)
    def visible(e):
        layer = doc.layers.get(e.dxf.layer)
        return not (e.dxf.invisible or layer.is_off() or layer.is_frozen())
    texts, rings, spans, excluded = {}, {}, {}, []
    for e in entities:
        h = e.dxf.handle
        kind = e.dxftype()
        try:
            need(kind in ("TEXT", "LWPOLYLINE", "LINE"), "unsupported entity semantics")
            need(visible(e), "hidden entity")
            need(abs(float(e.dxf.get("thickness", 0))) <= EPS/scale, "nonzero thickness")
            normal = e.dxf.get("extrusion", (0,0,1))
            need(abs(normal[0]) <= EPS and abs(normal[1]) <= EPS and abs(abs(normal[2])-1) <= EPS, "tilted entity")
            if kind == 'TEXT':
                alignment,p,q = e.get_placement()
                need(q is None, "two-anchor text")
                texts[h] = {"text":e.dxf.text,"anchorM":xy(e.ocs().to_wcs(p)),"layer":e.dxf.layer,
                            "questionMark":'?' in e.dxf.text or '？' in e.dxf.text,
                            "metadata":{"extensionDictionaryKeys":sorted(e.get_extension_dict().keys()) if e.has_extension_dict else [],
                                        "xdataAppIds":sorted(e.xdata.data) if e.xdata else [],
                                        "reactorHandles":e.get_reactors(),"appDataKeys":sorted(e.appdata.data) if e.appdata else []}}
            elif kind == 'LWPOLYLINE':
                need(e.closed and not e.has_arc and not e.has_width, "open/curved/width polyline")
                p = [xy(v) for v in e.vertices_in_wcs()]
                area,perimeter = polygon(p)
                rings[h] = {"verticesM":p,"areaM2":area,"perimeterM":perimeter,"layer":e.dxf.layer}
            elif kind == 'LINE':
                p = [xy(e.dxf.start),xy(e.dxf.end)]
                need(math.dist(*p)>EPS, "zero span")
                spans[h] = p
            else:
                raise ValueError("unsupported entity semantics")
        except (ValueError, KeyError, ezdxf.DXFError) as exc:
            excluded.append({"handle":h,"type":kind,"reason":str(exc)})
    need(labels and len(set(labels))==len(labels) and all(h in texts for h in labels), "selected TEXT missing/duplicated")
    need(len(rings) <= 256 and len(texts) <= 1024 and
         sum(len(r["verticesM"]) for r in rings.values()) <= 8192, "candidate scan budget exceeded")
    for ring in rings.values():
        p = [Vec2(v) for v in ring['verticesM']]
        ring['interiorTextHandles'] = [h for h,t in texts.items() if is_point_in_polygon_2d(Vec2(t['anchorM']),p,abs_tol=EPS)==1]
        ring['boundaryTextHandles'] = [h for h,t in texts.items() if is_point_in_polygon_2d(Vec2(t['anchorM']),p,abs_tol=EPS)==0]
        ring['classification'] = 'multiple-texts-review' if len(ring['interiorTextHandles'])>1 else 'unconfirmed-outline'
    delta = None
    if profiles is not None:
        need(len(profiles)==2 and len(set(profiles))==2 and all(h in rings for h in profiles), "two distinct source rings required")
        a,b = (rings[h] for h in profiles)
        need(all(h in a['interiorTextHandles'] and h in b['interiorTextHandles'] for h in labels), "selected label not strictly inside both rings")
        competing = sorted((set(a["interiorTextHandles"]+b["interiorTextHandles"]+
                                a["boundaryTextHandles"]+b["boundaryTextHandles"]))-set(labels))
        delta = {"innerHandle":profiles[0],"returnHandle":profiles[1],"areaDeltaM2":b['areaM2']-a['areaM2'],
                 "competingTextHandles":competing,"state":"multiple-texts-review" if competing or len(labels)>1 else "candidate-only",
                 "perimeterDeltaM":b['perimeterM']-a['perimeterM'],"interpretation":"signed candidate difference; not a Boolean area or approved measurement"}
    offsets = {}
    if reference is not None:
        need(reference in spans and len(set(witnesses))==len(witnesses) and all(h in spans and h!=reference for h in witnesses), "invalid selected line witnesses")
        offsets = {h:{"referenceHandle":reference,"referenceM":spans[reference],"witnessM":spans[h],**offset(spans[reference],spans[h])} for h in witnesses}
    else:
        need(not witnesses, "reference required")
    return {"kind":"native-metering-review/1","sourceSHA256":expected,"sourceUnitCode":int(header[0][1]),"units":"m",
            "selectedTextHandles":labels,"texts":texts,"rings":rings,"profileDifference":delta,"offsets":offsets,
            "excluded":excluded,"scope":"direct modelspace only; no blocks, curves, hatch, region, holes or area-label inference",
            "candidateOnly":True,"quantityEligible":False,"engineeringApproved":False}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('source'); p.add_argument('sha256'); p.add_argument('--label',action='append',required=True)
    p.add_argument('--profiles',nargs=2); p.add_argument('--reference'); p.add_argument('--witness',action='append',default=[])
    a=p.parse_args()
    print(json.dumps(review(a.source,a.sha256,a.label,a.profiles,a.reference,a.witness),ensure_ascii=False,allow_nan=False))


if __name__=='__main__':
    main()

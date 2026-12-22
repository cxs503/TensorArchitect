"""Pinned direct ASCII DXF metering witnesses; never an approved room boundary."""
import argparse
import hashlib
import io
import importlib.util
import json
import math
from pathlib import Path

import ezdxf
from ezdxf.math import Vec2, is_point_in_polygon_2d
from ezdxf.entities import PolylinePath, EdgePath, LineEdge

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


def geometric_difference(inner, outer):
    """Decompose two already-validated simple rings in metres into vertical cells."""
    def segments(points, owner):
        result = []
        for a, b in zip(points, points[1:]+points[:1]):
            if a[0] == b[0]:
                continue
            if a[0] > b[0]:
                a, b = b, a
            result.append((a, b, owner))
        return result

    def y(edge, x):
        a,b,_ = edge
        return a[1]+(b[1]-a[1])*((x-a[0])/(b[0]-a[0]))

    a_edges, b_edges = segments(inner, 0), segments(outer, 1)
    edges = a_edges+b_edges
    xs = {p[0] for p in inner+outer}
    for a in a_edges:
        for b in b_edges:
            lo, hi = max(a[0][0], b[0][0]), min(a[1][0], b[1][0])
            if lo >= hi:
                continue
            dl, dh = y(a,lo)-y(b,lo), y(a,hi)-y(b,hi)
            if (dl < 0 < dh) or (dh < 0 < dl):
                x = lo+(hi-lo)*(abs(dl)/(abs(dl)+abs(dh)))
                if lo < x < hi:
                    xs.add(x)
                if len(xs)>4096:
                    raise ValueError('difference event budget exceeded')
    xs = sorted(xs)
    cells = {'innerOnly': [], 'returnOnly': []}
    totals = {'innerOnly': [], 'returnOnly': [], 'common': []}
    count = 0
    for lo,hi in zip(xs,xs[1:]):
        # For nearly coincident floating events, use endpoint-average ordinates
        # rather than requiring a representable interior x-coordinate.
        active = [(y(e,lo),y(e,hi),e[2]) for e in edges
                  if e[0][0] <= lo and hi <= e[1][0]]
        active.sort(key=lambda v: (v[0]+(v[1]-v[0])/2,v[2]))
        inside = [False,False]
        for lower, upper in zip(active,active[1:]):
            inside[lower[2]] = not inside[lower[2]]
            if not any(inside):
                continue
            dl,dh = upper[0]-lower[0],upper[1]-lower[1]
            if min(dl,dh)<-EPS:
                raise ValueError('difference event ordering unresolved')
            # An endpoint may differ by floating rounding at a crossing.
            # Collapse only negative numerical endpoint thickness, never gaps.
            dl,dh = max(0.,dl),max(0.,dh)
            area = (hi-lo)*(dl+dh)/2
            if area <= 0:
                continue
            key = 'common' if all(inside) else 'innerOnly' if inside[0] else 'returnOnly'
            totals[key].append(area)
            count += 1
            if count > 8192:
                raise ValueError('difference cell budget exceeded')
            if key != 'common':
                cells[key].append({'verticesM': [[lo,lower[0]],[hi,lower[1]],
                                                   [hi,lower[1]+dh],[lo,lower[0]+dl]],
                                   'areaM2': area})
        if active:
            inside[active[-1][2]] = not inside[active[-1][2]]
        if any(inside):
            raise ValueError('difference ring parity unresolved')
    sums = {k: math.fsum(v) for k,v in totals.items()}
    def area(points):
        x,y0 = points[0]
        return abs(math.fsum((a[0]-x)*(b[1]-y0)-(a[1]-y0)*(b[0]-x)
                             for a,b in zip(points,points[1:]+points[:1])))/2
    def perimeter(points):
        return math.fsum(math.dist(a,b) for a,b in zip(points,points[1:]+points[:1]))
    ai,ar = area(inner),area(outer)
    tolerance = EPS*(perimeter(inner)+perimeter(outer))+1e-10*max(ai,ar)
    if (abs(ai-sums['common']-sums['innerOnly'])>tolerance or
            abs(ar-sums['common']-sums['returnOnly'])>tolerance):
        raise ValueError('difference area conservation failed')
    return {'state':'candidate-only', 'commonAreaM2':sums['common'],
            'innerOnlyAreaM2':sums['innerOnly'], 'returnOnlyAreaM2':sums['returnOnly'],
            'symmetricDifferenceM2':sums['innerOnly']+sums['returnOnly'],
            'cells':cells, 'areaConservationToleranceM2':tolerance,
            'candidateOnly':True,'quantityEligible':False}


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


def replay_insert_coverage(path, expected, selections, level, frame):
    """Replay selected native INSERT children; never accept caller-supplied coordinates."""
    need(isinstance(selections, (list, tuple)) and 0 < len(selections) <= 256,
         'invalid INSERT coverage selections')
    need(all(isinstance(v, str) and v.strip() for v in (level, frame)),
         'explicit INSERT coverage level/frame required')
    selected = {}
    handles = []
    for entry in selections:
        need(isinstance(entry, (list, tuple)) and len(entry) == 4 and
             all(isinstance(v, str) and v for v in entry), 'invalid INSERT coverage selection')
        role, parent, child, index = entry
        need(role in ('wall', 'column', 'opening', 'frame') and index in {str(i) for i in range(2048)},
             'invalid INSERT coverage role/index')
        sid = f'{parent}/{child}:{index}'
        need(sid not in selected, 'duplicate INSERT coverage selection')
        selected[sid] = (role, parent, child, int(index))
        if parent not in handles:
            handles.append(parent)
    reader = Path(__file__).with_name('review-native-insert-witnesses.py')
    need(reader.is_file(), 'native INSERT coverage dependency unavailable')
    spec = importlib.util.spec_from_file_location('native_insert_coverage_reader', reader)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    # Metering rings use unshifted source WCS metres. No caller translation is applied.
    native = mod.review(path, expected, handles, level, frame, [0., 0.])
    need(native['sourceSHA256'] == expected and native['units'] == 'm' and
         native['offsetM'] == [0., 0.] and native['levelId'] == level and native['frameId'] == frame and
         native['candidateOnly'] is True and native['quantityEligible'] is False,
         'INSERT replay identity mismatch')
    records = {r['insertHandle']: r for r in native['records']}
    spans, roles, provenance, evidence = {}, {}, {}, []
    for sid, (role, parent, child, index) in selected.items():
        record = records[parent]
        seg = next((s for s in record['segments'] if s['derivedId'] == sid and
                    s['handlePath'] == [parent, child] and s['segmentIndex'] == index), None)
        item = {'derivedId': sid, 'handlePath': [parent, child], 'segmentIndex': index,
                'role': role, 'parentState': record['state'], 'state': 'unresolved',
                'parentExcluded': record['excluded'], 'quantityEligible': False}
        evidence.append(item)
        if seg is None or record['state'] != 'candidate-only':
            item['reason'] = 'missing eligible segment or unresolved parent'
            continue
        endpoints = seg['endpointsM']
        item.update(state='candidate-only', endpointsM=endpoints)
        spans[sid] = endpoints
        roles.setdefault(role, []).append(sid)
        provenance[sid] = {'sourceType': 'INSERT-child', 'handlePath': [parent, child],
                           'segmentIndex': index}
    return spans, roles, provenance, {'sourceSHA256': expected, 'levelId': level, 'frameId': frame,
                                       'frameStatus': native['frameStatus'], 'offsetM': [0., 0.],
                                       'selections': evidence, 'candidateOnly': True,
                                       'quantityEligible': False}


def edge_coverage(points, spans, sources, witness_provenance=None):
    """Finite collinear witnesses only; intervals are distances along directed edges."""
    witness_provenance = witness_provenance or {}
    def union(intervals):
        out = []
        for lo, hi in sorted(intervals):
            if out and lo <= out[-1][1]:
                out[-1][1] = max(hi, out[-1][1])
            else:
                out.append([lo, hi])
        return out

    def length(intervals):
        return math.fsum(hi-lo for lo, hi in intervals)

    def partition(L, groups):
        # Exact finite interval endpoints; do not infer a finished face or host
        # from a CAD role, and do not fill small gaps between source segments.
        events = {0.: [0, 0], L: [0, 0]}
        for i, name in enumerate(('wallColumn', 'openingFrame')):
            for lo, hi in groups[name]['intervalsM']:
                events.setdefault(lo, [0, 0])[i] += 1
                events.setdefault(hi, [0, 0])[i] -= 1
        keys = ('neither', 'openingFrameOnly', 'wallColumnOnly', 'both')
        bins = {name: [] for name in keys}
        active = [0, 0]
        bounds = sorted(events)
        for lo, hi in zip(bounds, bounds[1:]):
            active = [a + d for a, d in zip(active, events[lo])]
            name = keys[2*bool(active[0]) + bool(active[1])]
            intervals = bins[name]
            if intervals and intervals[-1][1] == lo:
                intervals[-1][1] = hi
            else:
                intervals.append([lo, hi])
        return {name: {'intervalsM': intervals, 'lengthM': length(intervals)}
                for name, intervals in bins.items()}

    edges = []
    for index, (a,b) in enumerate(zip(points, points[1:]+points[:1])):
        L = math.dist(a,b)
        ux,uy = (b[0]-a[0])/L, (b[1]-a[1])/L
        def local(p):
            x,y = p[0]-a[0],p[1]-a[1]
            return x*ux+y*uy, ux*y-uy*x
        hits = []
        for role, handles in sorted(sources.items()):
            for h in sorted(handles):
                c,d = spans[h]
                (s,p),(t,q) = local(c),local(d)
                if max(abs(p),abs(q),abs(p-q)) > EPS:
                    continue
                lo,hi = max(0.,min(s,t)),min(L,max(s,t))
                if hi <= lo:
                    continue
                hits.append({"handle":h,"role":role,"intervalM":[lo,hi],
                             "signedEndpointOffsetsM":[p,q], **witness_provenance.get(h,{})})
        all_intervals = union([h['intervalM'] for h in hits])
        gaps = []
        cursor = 0.
        for lo,hi in all_intervals:
            if lo > cursor:
                gaps.append([cursor,lo])
            cursor = hi
        if cursor < L:
            gaps.append([cursor,L])
        groups = {}
        for name, roles in [('wallColumn', {'wall','column'}),('openingFrame', {'opening','frame'})]:
            intervals = union([h['intervalM'] for h in hits if h['role'] in roles])
            groups[name] = {"intervalsM":intervals,"coveredM":length(intervals)}
        edges.append({"edgeIndex":index,"startM":a,"endM":b,"lengthM":L,
                      "witnesses":hits,"coveredIntervalsM":all_intervals,"coveredM":length(all_intervals),
                      "uncoveredIntervalsM":gaps,"uncoveredM":length(gaps),"byEvidence":groups,
                      "rolePartition":partition(L, groups)})
    return {"edges":edges,"perimeterM":math.fsum(e['lengthM'] for e in edges),
            "coveredM":math.fsum(e['coveredM'] for e in edges),
            "uncoveredM":math.fsum(e['uncoveredM'] for e in edges),
            "rolePartitionLengthsM":{name:math.fsum(e['rolePartition'][name]['lengthM'] for e in edges)
                                     for name in ('wallColumnOnly','openingFrameOnly','both','neither')},
            "roleInterpretation":"candidate witness roles only; host and finished face unconfirmed",
            "candidateOnly":True,"quantityEligible":False}


def hatch_diagnostic(e, xy, visible):
    """Native fill loops are diagnostic only, never metering ring/LINE witnesses."""
    result = {'handle': e.dxf.handle, 'layer': e.dxf.layer,
              'solidFill': int(e.dxf.solid_fill), 'hatchStyle': int(e.dxf.hatch_style),
              'associative': int(e.dxf.associative), 'loops': [], 'state': 'unresolved',
              'candidateOnly': True, 'quantityEligible': False}
    try:
        need(visible(e), 'hidden hatch')
        need(e.dxf.solid_fill == 1 and e.gradient is None, 'not a solid hatch')
        need(e.dxf.hatch_style in (0, 1, 2), 'unsupported hatch style')
        n = e.dxf.extrusion
        need(abs(n.x) <= EPS and abs(n.y) <= EPS and abs(abs(n.z)-1) <= EPS,
             'tilted hatch')
        z = e.dxf.elevation.z
        need(0 < len(e.paths.paths) <= 32, 'hatch loop budget')
        def point(v):
            return xy(e.ocs().to_wcs((v[0], v[1], z)))
        for index, path in enumerate(e.paths.paths):
            loop = {'loopIndex': index, 'pathType': path.type.name,
                    'pathTypeFlags': int(path.path_type_flags),
                    'sourceBoundaryHandles': list(path.source_boundary_objects),
                    'state': 'unresolved'}
            result['loops'].append(loop)
            try:
                if isinstance(path, PolylinePath):
                    need(path.is_closed and 3 <= len(path.vertices) <= 512 and
                         all(v[2] == 0 for v in path.vertices), 'open/curved/oversized hatch polyline')
                    points = [point(v) for v in path.vertices]
                    if len(points) > 1 and points[0] == points[-1]:
                        points.pop()
                elif isinstance(path, EdgePath):
                    need(3 <= len(path.edges) <= 512 and all(isinstance(v, LineEdge) for v in path.edges),
                         'curved/oversized hatch edge path')
                    starts = [point(v.start) for v in path.edges]
                    ends = [point(v.end) for v in path.edges]
                    need(all(a == b for a,b in zip(ends, starts[1:]+starts[:1])),
                         'disconnected hatch edge path')
                    points = starts
                else:
                    raise ValueError('unsupported hatch path')
                area, perimeter = polygon(points)
                loop.update(state='candidate-only', verticesM=points,
                            loopAreaM2=area, loopPerimeterM=perimeter)
            except (ValueError, TypeError, OverflowError) as exc:
                loop['reason'] = str(exc)
        if all(v['state'] == 'candidate-only' for v in result['loops']):
            result['state'] = 'candidate-only'
        else:
            result['reason'] = 'one or more unresolved loops'
    except (ValueError, TypeError, OverflowError) as exc:
        result['reason'] = str(exc)
    return result


def nested_insert_diagnostics(doc, entities, expected, contexts, xy):
    """Opt-in symbol geometry only; never participates in metering or wall admission."""
    need(isinstance(contexts, (list, tuple)) and 0 < len(contexts) <= 16,
         'invalid nested INSERT contexts')
    roots = {e.dxf.handle: e for e in entities if e.dxftype() == 'INSERT'}
    records, seen = [], set()
    for entry in contexts:
        need(isinstance(entry, (list, tuple)) and len(entry) == 5 and
             all(isinstance(v, str) and v.strip() for v in entry[:3]), 'invalid nested context')
        handle, level, frame, dx, dy = entry
        need(handle not in seen, 'duplicate nested root')
        seen.add(handle)
        need(all(isinstance(v, (int, float)) and not isinstance(v, bool) and
                 math.isfinite(v) and abs(v) <= 1e6 for v in (dx, dy)), 'invalid nested translation')
        rec = {'rootHandle': handle, 'levelId': level, 'frameId': frame,
               'sourceSHA256': expected, 'offsetM': [dx, dy], 'segments': [], 'excluded': [],
               'state': 'unresolved', 'candidateOnly': True, 'quantityEligible': False}
        records.append(rec)
        visited = 0

        def walk(e, path, matrices, inherited, ancestry):
            nonlocal visited
            visited += 1
            need(visited <= 4096, 'nested visit budget exceeded')
            try:
                d = e.dxf
                layer = inherited if d.layer == '0' else d.layer
                layer_record = doc.layers.get(layer)
                need(not (d.invisible or layer_record.is_off() or layer_record.is_frozen()), 'hidden entity')
                need(not e.has_extension_dict and not (d.is_supported('thickness') and d.thickness) and
                     (not d.is_supported('extrusion') or tuple(d.extrusion) == (0,0,1)), 'unsupported clipping/thickness/extrusion')
                kind = e.dxftype()
                if kind == 'INSERT':
                    block = e.block()
                    need(block is not None and not block.block.dxf.flags & 28 and len(block) <= 512,
                         'external or oversized block')
                    key = block.name.casefold()
                    need(key not in ancestry and len(matrices) < 8, 'cycle or nested depth limit')
                    need(e.mcount == 1 and d.row_count == d.column_count == 1, 'array INSERT unsupported')
                    need(block.units in (0, doc.units), 'block unit mismatch')
                    xy(d.insert); xy(block.block.dxf.base_point)
                    need(all(math.isfinite(v) and 1e-9 <= abs(v) <= 1e6 for v in (d.xscale,d.yscale,d.zscale))
                         and math.isfinite(d.rotation), 'invalid nested transform')
                    for child in block:
                        walk(child, path+[child.dxf.handle], [e.matrix44()]+matrices, layer, ancestry+[key])
                    return
                if kind == 'LINE':
                    pts = [d.start,d.end]
                elif kind == 'LWPOLYLINE':
                    need(2 <= len(e) <= 512 and not e.has_arc and not e.has_width, 'unsupported polyline')
                    pts = list(e.vertices_in_wcs())
                    if e.closed:
                        pts.append(pts[0])
                else:
                    raise ValueError('non-segment symbol child; text is not envelope geometry')
                points = []
                for p in pts:
                    xy(p)
                    for matrix in matrices:
                        p = matrix.transform(p)
                    points.append(list(xy(p)))
                projected = [[p[0]+dx,p[1]+dy] for p in points]
                need(all(math.isfinite(v) and abs(v)<=1e6 for p in projected for v in p), 'invalid projected point')
                need(all(math.dist(a,b)>EPS for a,b in zip(points,points[1:])), 'zero segment')
                need(len(rec['segments'])+len(points)-1 <= 2048, 'nested segment budget exceeded')
                for i,(a,b) in enumerate(zip(points,points[1:])):
                    rec['segments'].append({'handlePath':path, 'segmentIndex':i,
                        'derivedId':'/'.join(path)+':'+str(i), 'childType':kind,
                        'sourceWcsM':[a,b], 'projectedM':projected[i:i+2]})
            except (ValueError, KeyError, ezdxf.DXFError) as exc:
                rec['excluded'].append({'handlePath':path, 'type':e.dxftype(), 'reason':str(exc)})

        if handle not in roots:
            rec['excluded'].append({'handlePath':[handle], 'reason':'missing modelspace INSERT'})
        else:
            try:
                walk(roots[handle], [handle], [], '0', [])
            except ValueError as exc:
                rec['excluded'].append({'handlePath':[handle], 'reason':str(exc)})
        points = [p for s in rec['segments'] for p in s['projectedM']]
        if points:
            rec['symbolEnvelopeM'] = [[min(p[i] for p in points) for i in (0,1)],
                                      [max(p[i] for p in points) for i in (0,1)]]
        if points and not rec['excluded']:
            rec['state'] = 'candidate-only'
        rec['envelopeScope'] = 'eligible straight segments only; partial when unresolved; not a physical boundary'
    groups = {}
    for rec in records:
        for seg in rec['segments']:
            key = (rec['levelId'],rec['frameId'],tuple(sorted(tuple(p) for p in seg['projectedM'])))
            groups.setdefault(key,[]).append(seg['derivedId'])
    return {'sourceSHA256':expected, 'units':'m', 'frameStatus':'caller-supplied-unconfirmed',
            'records':records, 'sameContextCoincidentPaths':[
                {'levelId':key[0], 'frameId':key[1], 'derivedIds':ids}
                for key,ids in groups.items() if len(ids)>1],
            'candidateOnly':True, 'quantityEligible':False, 'engineeringApproved':False}


def profile_scope_diagnostics(entities, rings, excluded, labels, scale):
    """Direct modelspace provenance and bounded strict geometric nesting; never room admission."""
    records = {}
    rejected = {v['handle']: v['reason'] for v in excluded}
    for e in entities:
        if e.dxftype() != 'LWPOLYLINE':
            continue
        h = e.dxf.handle
        # A native open/unsupported entity remains a witness, never a repaired ring.
        normal = [float(v) for v in e.dxf.extrusion]
        elevation = float(e.dxf.elevation)
        transform = None
        norm = math.hypot(*normal)
        if all(math.isfinite(v) for v in normal + [elevation, norm]) and norm > 0:
            try:
                ocs = e.ocs()
                origin = [v*scale for v in ocs.to_wcs((0, 0, elevation))]
                x, y = list(ocs.to_wcs((1, 0, 0))), list(ocs.to_wcs((0, 1, 0)))
                if all(math.isfinite(v) for v in origin + x + y):
                    transform = {'originM': origin, 'axisXWCS': x, 'axisYWCS': y, 'sourceScaleM': scale}
            except (ValueError, OverflowError, ZeroDivisionError):
                pass  # Preserve the source record, but do not claim a usable transform.
        rec = {'sourceHandle': h, 'sourceOwnerHandle': e.dxf.owner, 'handlePath': [h],
               'blockNestingDepth': 0, 'sourceScope': 'direct-modelspace',
               'layer': e.dxf.layer, 'sourceClosed': bool(e.closed),
               'sourceElevation': elevation if math.isfinite(elevation) else None,
               'sourceExtrusion': [v if math.isfinite(v) else None for v in normal],
               'ocsToWCSM': transform, 'containingProfileHandles': [], 'containedProfileHandles': [],
               'candidateOnly': True, 'quantityEligible': False, 'engineeringApproved': False}
        if h in rings:
            ring = rings[h]
            rec.update(areaM2=ring['areaM2'], interiorTextHandles=ring['interiorTextHandles'],
                       boundaryTextHandles=ring['boundaryTextHandles'],
                       selectedTextHandles=sorted(set(labels) & set(ring['interiorTextHandles'])))
        else:
            rec.update(areaM2=None, scopeClass='excluded-open-outline' if not e.closed else 'excluded-outline',
                       reason=rejected.get(h, 'not an admitted direct ring'))
        records[h] = rec
    # Strict interior containment, not bbox-only: concave re-entry and touching edges
    # are excluded. No annotation text is interpreted as an area or room identifier.
    bounds = {h: tuple((min(p[i] for p in r['verticesM']), max(p[i] for p in r['verticesM']))
                       for i in (0, 1)) for h, r in rings.items()}
    points = {h: [Vec2(p) for p in r['verticesM']] for h, r in rings.items()}
    edges = {h: list(zip(r['verticesM'], r['verticesM'][1:]+r['verticesM'][:1])) for h, r in rings.items()}
    budget, used, complete = 250000, 0, True
    for outer, ob in bounds.items():
        for inner, ib in bounds.items():
            if outer == inner or not all(ob[i][0]+EPS < ib[i][0] and ib[i][1] < ob[i][1]-EPS for i in (0, 1)):
                continue
            cost = len(edges[outer]) * (1 + len(edges[inner]))
            if used + cost > budget:
                complete = False
                break
            used += cost
            if is_point_in_polygon_2d(points[inner][0], points[outer], abs_tol=EPS) != 1:
                continue
            if any(intersects(a, b, c, d) for a, b in edges[outer] for c, d in edges[inner]):
                continue
            records[outer]['containedProfileHandles'].append(inner)
            records[inner]['containingProfileHandles'].append(outer)
        if not complete:
            break
    for h, ring in rings.items():
        rec = records[h]
        rec['containingProfileHandles'].sort()
        rec['containedProfileHandles'].sort()
        distinct = {rings[c]['interiorTextHandles'][0] for c in rec['containedProfileHandles']
                    if len(rings[c]['interiorTextHandles']) == 1 and not rings[c]['boundaryTextHandles']}
        rec['distinctContainedTextHandles'] = sorted(distinct & set(ring['interiorTextHandles']))
        if not complete:
            scope = 'scope-unresolved-budget'
        elif len(rec['distinctContainedTextHandles']) >= 2:
            scope = 'enclosing-multiple-labelled-outlines'
        elif len(ring['interiorTextHandles']) > 1 or ring['boundaryTextHandles']:
            scope = 'ambiguous-text-scope'
        elif len(rec['selectedTextHandles']) == 1:
            scope = 'selected-label-outline-candidate'
        else:
            scope = 'other-outline-candidate'
        rec['scopeClass'] = scope
    return {'state': 'candidate-only' if complete else 'unresolved', 'nestingComplete': complete,
            'edgeCheckBudget': budget, 'edgeCheckBoundUsed': used, 'records': records,
            'interpretation': 'Geometric nesting and label evidence only; enclosing outline may be a plot/frame or aggregate. No room identity, diagnostic closure, area-label fitting or metering approval.',
            'candidateOnly': True, 'quantityEligible': False, 'engineeringApproved': False}


def review(path, expected, labels, profiles=None, reference=None, witnesses=(), coverage_sources=None,
           insert_coverage=None, level=None, frame=None, hatch_handles=None, nested_contexts=None):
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
    # Normalize only the parser stream after checking the original byte pin.
    # CRLF binary XDATA (1004) otherwise retains CR in its hexadecimal value.
    doc = ezdxf.read(io.StringIO(source, newline=None))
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
    nested_receipt = (nested_insert_diagnostics(doc, entities, expected, nested_contexts, xy)
                      if nested_contexts is not None else None)
    hatch_receipt = None
    if hatch_handles is not None:
        need(isinstance(hatch_handles, (list, tuple)) and 0 < len(hatch_handles) <= 8 and
             all(isinstance(h, str) and h for h in hatch_handles) and
             len(set(hatch_handles)) == len(hatch_handles), 'invalid selected HATCH handles')
        native_hatches = {e.dxf.handle: e for e in entities if e.dxftype() == 'HATCH'}
        records = []
        for h in hatch_handles:
            e = native_hatches.get(h)
            if e is None:
                records.append({'handle': h, 'state': 'unresolved', 'reason': 'missing native modelspace HATCH',
                                'candidateOnly': True, 'quantityEligible': False})
            else:
                records.append(hatch_diagnostic(e, xy, visible))
        hatch_receipt = {'sourceSHA256': expected, 'units': 'm', 'records': records,
                         'state': 'candidate-only' if all(r['state'] == 'candidate-only' for r in records) else 'unresolved',
                         'interpretation': 'fill loop witnesses only; not unioned fill area, host, finished face or room boundary',
                         'candidateOnly': True, 'quantityEligible': False}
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
                 "perimeterDeltaM":b['perimeterM']-a['perimeterM'],"interpretation":"signed candidate difference; geometricDifference separates gains and losses; neither is approved measurement"}
        try:
            delta["geometricDifference"] = geometric_difference(a["verticesM"], b["verticesM"])
        except ValueError as exc:
            delta["geometricDifference"] = {"state":"unresolved","reason":str(exc),"candidateOnly":True,"quantityEligible":False}
    coverage = None
    if coverage_sources is not None or insert_coverage is not None:
        need(profiles is not None, "coverage requires selected profiles")
        direct = {} if coverage_sources is None else coverage_sources
        need(isinstance(direct, dict) and
             set(direct) <= {'wall','column','opening','frame'}, "invalid coverage roles")
        need(all(isinstance(hs, (list,tuple)) and all(isinstance(h,str) for h in hs)
                 for hs in direct.values()), "invalid coverage handles")
        chosen = [h for hs in direct.values() for h in hs]
        need(insert_coverage is None or isinstance(insert_coverage, (list,tuple)), "invalid INSERT coverage selections")
        need(0 < len(chosen) + len(insert_coverage or []) <= 256 and len(set(chosen)) == len(chosen) and
             all(h in spans for h in chosen), "missing, duplicated or ineligible coverage LINE or selection budget")
        resolved = {role:list(hs) for role,hs in direct.items()}
        provenance, receipt = {}, None
        if insert_coverage is not None:
            inserted, roles, provenance, receipt = replay_insert_coverage(
                path, expected, insert_coverage, level, frame)
            spans.update(inserted)
            for role, hs in roles.items():
                resolved.setdefault(role, []).extend(hs)
        coverage = {"sources":direct,"toleranceM":EPS,
                    "profiles":{h:edge_coverage(rings[h]['verticesM'],spans,resolved,provenance) for h in profiles},
                    "scope":"explicit role labels; finite LINE and selected replayed INSERT children, not wall or finish approval"}
        if receipt is not None:
            coverage.update(insertWitnesses=receipt, resolvedSources=resolved,
                            state='unresolved' if any(v['state']=='unresolved' for v in receipt['selections']) else 'candidate-only')
    elif level is not None or frame is not None:
        raise ValueError("INSERT coverage selection required for level/frame")
    # Compare explicitly selected block children in the same native WCS as direct
    # LINEs, only after their pinned replay. Unresolved selections remain evidence,
    # not fabricated endpoints or a reason to discard unrelated metering results.
    offsets = {}
    if reference is not None:
        insert_receipt = (coverage or {}).get('insertWitnesses', {})
        selections = {v['derivedId']: v for v in insert_receipt.get('selections', [])}
        known = set(spans) | set(selections)
        need(reference in known and len(set(witnesses)) == len(witnesses) and
             all(h in known and h != reference for h in witnesses), "invalid selected line witnesses")
        direct_roles = {h: role for role, handles in (coverage or {}).get('sources', {}).items() for h in handles}
        def lineage(h):
            if h in selections:
                return {'sourceType': 'INSERT-child', **selections[h]}
            return {'sourceType': 'LINE', 'handlePath': [h], 'role': direct_roles.get(h),
                    'state': 'candidate-only', 'quantityEligible': False}
        for h in witnesses:
            row = {'referenceHandle': reference, 'referenceM': spans.get(reference), 'witnessM': spans.get(h)}
            if reference in spans and h in spans:
                row.update(offset(spans[reference], spans[h]))
            else:
                row.update(state='unresolved', parallel=None, signedOffsetM=None,
                           projectedOverlapM=None, projectedGapM=None,
                           reason='selected native INSERT segment unresolved')
            if reference in selections or h in selections:
                row.update(referenceSource=lineage(reference), witnessSource=lineage(h),
                           sourceSHA256=expected, levelId=level, frameId=frame, units='m',
                           candidateOnly=True, quantityEligible=False, engineeringApproved=False)
            offsets[h] = row
    else:
        need(not witnesses, "reference required")
    return {"kind":"native-metering-review/1","sourceSHA256":expected,"sourceUnitCode":int(header[0][1]),"units":"m",
            "selectedTextHandles":labels,"texts":texts,"rings":rings,"profileDifference":delta,"offsets":offsets,
            "edgeCoverage":coverage,"excluded":excluded,
            "profileScopeDiagnostics":profile_scope_diagnostics(entities,rings,excluded,labels,scale),
            **({"nestedInsertWitnesses":nested_receipt} if nested_receipt is not None else {}),
            **({"hatchWitnesses":hatch_receipt} if hatch_receipt is not None else {}),"scope":"direct modelspace profiles; optional explicitly selected replayed block-child coverage; no curves, hatch, region, holes or area-label inference in metering rings or coverage; optional HATCH loop diagnostics are separate",
            "candidateOnly":True,"quantityEligible":False,"engineeringApproved":False}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('source'); p.add_argument('sha256'); p.add_argument('--label',action='append',required=True)
    p.add_argument('--profiles',nargs=2); p.add_argument('--reference'); p.add_argument('--witness',action='append',default=[])
    for role in ('wall','column','opening','frame'):
        p.add_argument('--coverage-'+role, action='append')
    p.add_argument('--coverage-insert', nargs=4, action='append', metavar=('ROLE','INSERT','CHILD','INDEX'))
    p.add_argument('--level'); p.add_argument('--frame')
    p.add_argument('--hatch',action='append',help='selected native HATCH diagnostic only')
    p.add_argument('--nested-insert', nargs=5, action='append', metavar=('HANDLE','LEVEL','FRAME','DX_M','DY_M'),
                   help='explicit nested symbol diagnostics only; no coverage admission')
    a=p.parse_args()
    nested = [(h,l,f,float(x),float(y)) for h,l,f,x,y in a.nested_insert] if a.nested_insert is not None else None
    coverage = {role:getattr(a,'coverage_'+role) for role in ('wall','column','opening','frame')
                if getattr(a,'coverage_'+role) is not None}
    print(json.dumps(review(a.source,a.sha256,a.label,a.profiles,a.reference,a.witness,coverage or None,a.coverage_insert,a.level,a.frame,a.hatch,nested),ensure_ascii=False,allow_nan=False))


if __name__=='__main__':
    main()

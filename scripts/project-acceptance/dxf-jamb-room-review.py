"""Rebuild a single pending space from selected DXF faces and a paired swing.

A finite door span is the only added edge. No extension, area fitting,
selection of a nearby polygon or repair of an area polyline is allowed.
"""
import importlib.util
import json
import math
from pathlib import Path
import re
import sys
import tempfile

import ezdxf
from shapely import union_all
from shapely.geometry import LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import polygonize


def module(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


intake = module('dxf-instance-intake')
walls = module('dxf-wall-strip-candidates')
GRID = 1e-7  # metres, strictly finer than the 1 micrometre topology limit
MATCH = 1e-6


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def valid_text(t):
    return isinstance(t, str) and 0 < len(t.strip()) <= 240 and t.isprintable()


def point(p):
    return isinstance(p, list) and len(p) == 2 and all(
        type(v) in (float, int) and math.isfinite(v) and abs(v) < 1e6 for v in p)


def visible(doc, e):
    d = e.dxf
    layer = doc.layers.get(d.layer)
    require(not layer.is_off() and not layer.is_frozen() and not d.get('invisible', 0)
            and (not d.is_supported('thickness') or not d.thickness)
            and (not d.is_supported('extrusion') or tuple(d.extrusion) == (0, 0, 1)),
            'Hidden, thick or nonplanar entity')


def paired_symbol(doc, insert, mid, xy, scale, unit):
    """Two straight leaves swinging from opposite ends and meeting when closed."""
    b = insert.block()
    d = insert.dxf
    require(b is not None and not (b.block.dxf.flags & 28) and insert.mcount == 1
            and not intake.unsupported_insert_clip(insert)
            and b.block_record.dxf.units in (0, unit) and len(b) in (4, 10)
            and abs(d.insert.z) < 1e-9 and abs(b.block.dxf.base_point.z) < 1e-9
            and all(math.isfinite(v) for v in (d.rotation, d.xscale, d.yscale))
            and abs(d.xscale) > 1e-9 and abs(abs(d.xscale)-abs(d.yscale)) < 1e-10,
            'Unsupported, clipped or nonuniform paired symbol')
    matrix = insert.matrix44()
    for e in b:
        visible(doc, e)
    if len(b) == 10:
        return module('dxf-outlined-swing-review').check_outlines(insert, mid, xy, MATCH)
    arcs = list(b.query('ARC'))
    leaves = list(b.query('LINE'))
    require(len(arcs) == len(leaves) == 2, 'Require two leaves and swing arcs')
    closed = []
    used = set()
    for arc in arcs:
        c = xy(matrix.transform(arc.dxf.center))
        ends = [xy(matrix.transform(p)) for p in (arc.start_point, arc.end_point)]
        require(0 < (arc.dxf.end_angle-arc.dxf.start_angle) % 360 <= 120
                and arc.dxf.radius * scale > 0, 'Invalid swing')
        hinges = [i for i, p in enumerate(mid) if math.dist(c, p) <= MATCH]
        require(len(hinges) == 1 and hinges[0] not in used, 'Swing hinge not at jamb midpoint')
        used.add(hinges[0])
        matches = []
        for line in leaves:
            a, bpt = (xy(matrix.transform(t)) for t in (line.dxf.start, line.dxf.end))
            for u, v in [(a, bpt), (bpt, a)]:
                for j, end in enumerate(ends):
                    if math.dist(c, u) <= MATCH and math.dist(v, end) <= MATCH:
                        matches.append((line, ends[1-j]))
        require(len(matches) == 1, 'Ambiguous or missing swing leaf')
        leaf, cp = matches[0]
        leaves.remove(leaf)
        closed.append(cp)
    axis = LineString(mid)
    require(math.dist(*closed) <= MATCH and axis.distance(Point(closed[0])) <= MATCH
            and MATCH < axis.project(Point(closed[0])) < axis.length-MATCH,
            'Closed leaves do not meet on the finite opening')
    return [e.dxf.handle for e in insert.block()]


def annotation(main, exponent, xy):
    a, b = main.dxf, exponent.dxf
    require(a.layer == b.layer and a.style == b.style
            and all(not t.rotation and not t.halign and not t.valign
                    and not t.text_generation_flag and t.height > 0 for t in (a, b)),
            'Unsupported area text placement')
    match = re.fullmatch(r'([0-9]{1,6}\.[0-9]{2})[mM]', a.text.strip())
    require(match and b.text == '2' and 0 < b.height < a.height
            and 0.5 <= (b.insert.x-a.insert.x)/a.height <= 9
            and 0.1 < (b.insert.y-a.insert.y)/a.height < 1.5,
            'Expected a two-decimal area and raised square-metre exponent')
    xy(b.insert)
    return float(match[1]), Point(xy(a.insert))


def review(source, project, selection, digest, evidence=None):
    s = json.loads(walls.checked_bytes(selection, digest, 65536), object_pairs_hook=walls.unique)
    fields = ('sourceSHA256 projectSHA256 projectId revision levelId elevationM unitEvidenceSHA256 '
              'offsetM frameReference roomId nameHandle areaHandle exponentHandle '
              'faces columns jambs symbol selectionReference')
    require(set(s) == set(fields.split()) and all(valid_text(s[k]) for k in
            ['projectId', 'levelId', 'frameReference', 'selectionReference', 'roomId'])
            and point(s['offsetM']) and type(s['revision']) is int
            and type(s['elevationM']) in (int, float), 'Bad room selection')
    raw = walls.checked_bytes(source, s['sourceSHA256'], intake.MAX_BYTES)
    model = json.loads(walls.checked_bytes(project, s['projectSHA256'], 32*1024**2),
                       object_pairs_hook=walls.unique)
    level = next((r for r in model['levels'] if r['id'] == s['levelId']), None)
    require(model['id'] == s['projectId'] and model['revision'] == s['revision']
            and level and level['elevation'] == s['elevationM'] and model['units'] == 'm',
            'Stale model or wrong level')
    unit = header = intake.explicit_insunits(raw)
    state = 'explicit-header'
    if unit == 0:
        require(evidence, 'Unitless source needs independent frame evidence')
        ev = intake.read_unit_evidence(evidence, s['unitEvidenceSHA256'], s['sourceSHA256'])
        unit = ev['insunits']
        state = ev['reviewState']
        fr = ev['coordinateFrame']
        require(fr['frameId'] == level['id'] and fr['rotationDegrees'] == 0
                and fr['offsetMetres'] == s['offsetM'], 'Frame evidence mismatch')
    else:
        require(evidence is None and s['unitEvidenceSHA256'] is None,
                'External evidence cannot override header')
    require(unit in intake.UNITS, 'Unknown unit')
    scale = intake.UNITS[unit]
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp)/'review.dxf'
        path.write_bytes(raw)
        doc = ezdxf.readfile(path, errors='strict')
    audit = doc.audit()
    require(not audit.errors and not audit.fixes and doc.header['$INSUNITS'] == header,
            'DXF audit, repair or unit conflict')
    require(all(isinstance(s[k], list) for k in ['faces', 'columns', 'jambs'])
            and 3 <= len(s['faces']) <= 128 and len(s['columns']) <= 16
            and len(s['jambs']) == 2, 'Invalid number of faces, jambs or columns')
    entities = {e.dxf.handle: e for e in doc.modelspace()}
    used = set()

    def entity(h, kind):
        require(isinstance(h, str) and h in entities and h not in used
                and entities[h].dxftype() == kind, 'Missing, reused or unsupported modelspace entity')
        used.add(h)
        visible(doc, entities[h])
        return entities[h]

    def xy(p):
        require(len(p) == 2 or abs(p[2]*scale) < 1e-10, 'Nonplanar coordinates')
        arr = [float(p[i])*scale+s['offsetM'][i] for i in (0, 1)]
        require(point(arr), 'Invalid local coordinates')
        return arr

    def segment(h):
        e = entity(h, 'LINE')
        seg = LineString([xy(e.dxf.start), xy(e.dxf.end)])
        require(seg.length > MATCH, 'Degenerate segment')
        return seg

    support = {h: segment(h) for h in s['faces']}
    columns = []
    for h in s['columns']:
        e = entity(h, 'LWPOLYLINE')
        require(e.closed and 3 <= len(e) <= 64 and not e.dxf.elevation and not e.dxf.const_width
                and not any(a or b or c for a, b, c in e.get_points('seb')),
                'Expected closed, straight and unweighted column')
        col = Polygon([xy(v) for v in e.get_points('xy')])
        require(col.is_valid and col.area > 0, 'Invalid column')
        columns.append(col)
        support[h] = col.exterior
    jambs = [segment(h) for h in s['jambs']]
    # Pair corresponding jamb endpoints irrespective of the LINE directions.
    u, v = [list(t.coords) for t in jambs]
    if math.dist(u[0], v[1]) < math.dist(u[0], v[0]):
        v.reverse()
    require(abs(jambs[0].length-jambs[1].length) <= MATCH and
            all(abs((u[1][i]-u[0][i])-(v[1][i]-v[0][i])) <= MATCH for i in (0, 1)),
            'Jambs are not corresponding parallel returns')
    mid = [list(j.interpolate(0.5, normalized=True).coords[0]) for j in jambs]
    width = math.dist(*mid)
    require(width > MATCH and abs(sum((u[1][i]-u[0][i])*(v[0][i]-u[0][i])
            for i in (0, 1)))/width <= MATCH, 'Skew jambs')
    symbol = entity(s['symbol'], 'INSERT')
    leaves = paired_symbol(doc, symbol, mid, xy, scale, unit)
    value, seed = annotation(entity(s['areaHandle'], 'TEXT'), entity(s['exponentHandle'], 'TEXT'), xy)
    name = entity(s['nameHandle'], 'TEXT')
    require(valid_text(name.dxf.text) and len(name.dxf.text) <= 90
            and Point(xy(name.dxf.insert)).distance(seed) <= 2, 'Room name unbound or too far')
    gi = next(b for b in model['buildings'] if b['id'] == level['buildingId'])
    window = box(0, 0, gi['width'], gi['depth'])
    require(window.covers(seed), 'Area anchor outside building window')
    spans = [LineString(pair) for pair in zip(u, v)]
    # Only the candidate-side closure is added. The opposite face is not an
    # alternative way to grow a room to its annotated area.
    choices = []
    for span in spans:
        if any(span.crosses(t) or span.overlaps(t) or span.within(t) for t in support.values()):
            continue
        for face in polygonize(union_all([*support.values(), *jambs, span], grid_size=GRID)):
            if not face.contains(seed) or not face.is_valid or face.interiors:
                continue
            boundary = face.boundary.buffer(MATCH)
            if not boundary.covers(span) or any(face.intersection(c).area > 1e-8 for c in columns):
                continue
            if any(face.intersection(j).length > MATCH for j in jambs):
                continue
            if any(t.intersection(boundary).length <= 2*MATCH for t in support.values()):
                continue
            choices.append((face, span))
    require(len(choices) == 1, 'Not exactly one closed, fully supported room at the anchor')
    face, span = choices[0]
    require(window.covers(face) and face.area > 0 and abs(face.area-value) < .005,
            'Area mismatch or outside building')
    # Name insertions may fall just beyond a narrow room. Never select a name
    # by proximity. Keep the explicit selection and expose its offset for review.
    name_distance = face.distance(Point(xy(name.dxf.insert)))
    require(name_distance <= 0.3, 'Name anchor outside review limit')
    selected_layer = entities[s['areaHandle']].dxf.layer
    for h, other in entities.items():
        if (h != s['areaHandle'] and other.dxftype() == 'TEXT' and other.dxf.layer == selected_layer
                and re.fullmatch(r'[0-9]+(?:\.[0-9]+)?[mM](?:2|²)?', other.dxf.text.strip())):
            require(not face.covers(Point(xy(other.dxf.insert))),
                    'More than one area annotation on the selected face')
    for r in (model['bim'].get('authoring') or {}).get('rooms', []) + model['spaces']:
        if r['levelId'] != level['id'] or r.get('phase') == 'demolished':
            continue
        other = Polygon(r['profile'], r.get('holes', [])) if 'profile' in r else box(
            r['x'], r['y'], r['x']+r['width'], r['y']+r['depth'])
        require(other.is_valid and face.intersection(other).area <= 1e-9, 'Existing space overlaps')
    return dict(selection=s, selectionSHA256=digest, unitState=state, insunits=unit,
                kind='paired-jamb-review/1', roomName=name.dxf.text, areaAnchorM=list(seed.coords[0]),
                areaM2=face.area, annotatedAreaM2=value, nameAnchorOutsideM=name_distance,
                doorWidthM=width, leafHandles=leaves,
                openingFaceM=list(span.coords), profileM=list(orient(face, sign=1).exterior.coords)[:-1],
                gridM=GRID, approval=None, quantityEligible=False, solverEligible=False,
                engineeringApproved=False, readyForConstruction=False)


if __name__ == '__main__':
    if len(sys.argv) not in (5, 6):
        raise SystemExit('SOURCE PROJECT SELECTION SELECTION_SHA256 [UNIT_EVIDENCE]')
    print(json.dumps(review(*sys.argv[1:]), ensure_ascii=True, allow_nan=False))

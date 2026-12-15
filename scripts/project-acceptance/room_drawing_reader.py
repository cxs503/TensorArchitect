"""Independent A3 room register receipt from the authored model and delivered bytes."""
import base64
import io
import math
import re
from collections import defaultdict

import ezdxf
from lxml import etree
from shapely.geometry import Point, Polygon


def _check(ok, reason):
    if not ok:
        raise ValueError('room drawing: ' + reason)


def _stem(value):
    if re.fullmatch('[A-Za-z0-9-]+', value):
        return value
    return 'id_' + base64.urlsafe_b64encode(value.encode()).decode().rstrip('=')


def _page(files, sheet, project, building, sources, key):
    level = sheet['view']['levelId']
    reg = sheet['roomRegister']
    rows = reg['rows']
    sid = sheet['id']
    scale = sheet['scale']
    _check(sheet['paper'] == 'A3' and math.isfinite(scale) and scale > 0, 'scale')
    _check(reg['levelId'] == level and sheet['view']['buildingId'] == building['id'], 'placement')
    _check(reg['revision'] == project['revision'] and reg['projectKey'] == key, 'revision')
    _check(reg['projection'] == 'room-profile-xy' and all(reg[k] is False for k in
           ('quantityEligible', 'engineeringApproved', 'readyForConstruction')), 'review boundary')
    _check(rows and sheet['objectIds'] == [r['objectId'] for r in rows], 'object register')
    for ext in ('dxf', 'svg'):
        _check(sheet[ext] == _stem(sid)+'.'+ext, 'filename')
    drawing = files[sheet['svg']]
    _check(files['BIM-drawing-book.html'].count(drawing.strip()) == 1, 'printed page')
    svg = etree.fromstring(drawing, etree.XMLParser(resolve_entities=False, no_network=True))
    _check((svg.get('width'), svg.get('height'), svg.get('viewBox')) ==
           ('420mm', '297mm', '0 0 420 297'), 'A3 paper')
    _check(svg.get('data-kind') == 'room-plan' and svg.get('data-project-key') == key
           and svg.get('data-units') == 'mm' and float(svg.get('data-scale')) == scale, 'SVG identity')
    doc = ezdxf.read(io.StringIO(files[sheet['dxf']].decode('utf-8')))
    audit = doc.audit()
    _check(not audit.errors and not audit.fixes and doc.units == 4, 'DXF audit or mm')
    visible = svg.xpath('//*[@data-role]')
    _check(len(visible) == sheet['primitiveCount'], 'SVG primitive count')
    _check(len(svg.xpath('//*[local-name()="line"]')) == sum(e.tag.endswith('}line') for e in visible),
           'unlinked line')
    lo, hi = sheet['bounds']['min'], sheet['bounds']['max']
    cx, cy = [(a+b)*500 for a,b in zip(lo,hi)]
    labels, edges = defaultdict(list), defaultdict(list)
    numbers = {r['objectId']: str(r['number']) for r in rows}
    headers = pos = 0
    for e in doc.modelspace():
        _check(e.has_xdata('TA_BIM'), 'unlinked DXF')
        xdata = e.get_xdata('TA_BIM')
        attrs = dict(t.value.split('=', 1) for t in xdata if t.code == 1000)
        _check(len(attrs) == len(xdata), 'duplicate DXF attribute')
        oid, role = attrs['objectId'], attrs['role']
        _check(attrs['projectId'] == project['id'] and attrs['projectKey'] == key
               and attrs['projectRevision'] == str(project['revision'])
               and attrs['viewId'] == sid and attrs['levelId'] == level
               and float(attrs['scale']) == scale and attrs['projection'] == reg['projection'], 'DXF identity')
        if role == 'drawing-header':
            _check(oid == project['id'] and e.dxftype() == 'TEXT', 'header')
            headers += 1
            continue
        if role == 'register-heading':
            _check(oid == level and e.dxftype() == 'TEXT', 'heading')
        else:
            _check(oid in numbers and attrs['numberOnSheet'] == numbers[oid], 'alien or misnumbered room')
        _check(pos < len(visible), 'extra DXF primitive')
        v = visible[pos]
        pos += 1
        _check(v.get('data-object-id') == oid and v.get('data-level-id') == level
               and v.get('data-role') == role and v.get('data-layer') == e.dxf.layer
               and v.get('data-register-number') == attrs.get('numberOnSheet',''), 'SVG link')
        if e.dxftype() == 'LINE':
            _check(v.tag.endswith('}line') and role in
                   ('room-outline', 'room-hole', 'label-leader', 'register-rule'), 'line role')
            coords = [(e.dxf.start,'1'), (e.dxf.end,'2')]
            if role in ('room-outline', 'room-hole'):
                ring = int(attrs['ringIndex'])
                _check(ring >= 0 and (ring == 0) == (role == 'room-outline'), 'ring type')
                edges[oid,ring].append((e.dxf.start,e.dxf.end))
        else:
            _check(e.dxftype() == 'TEXT' and v.tag.endswith('}text') and
                   role in ('register-heading','room-key','register-key','room-id','room-name','room-area')
                   and v.text == e.dxf.text, 'editable text')
            coords = [(e.dxf.insert,'')]
            labels[oid,role].append(e.dxf.text)
        for point, suffix in coords:
            xy = (cx+(float(v.get('x'+suffix))-132)*scale, cy-(float(v.get('y'+suffix))-149)*scale)
            _check(point.z == 0 and math.dist((point.x,point.y), xy) <= 1e-4, 'paper to model mm')
    _check(headers == 3 and pos == len(visible), 'missing DXF primitive')
    _check(len(labels[level,'register-heading']) == 3, 'column headings')
    checked = 0
    for row in rows:
        oid = row['objectId']
        room = sources[oid]
        rings = [[(x+building['x'], y+building['y']) for x,y in ring]
                 for ring in [room['profile'], *room['holes']]]
        polygon = Polygon(rings[0], rings[1:])
        _check(polygon.is_valid and polygon.contains(Point(row['anchorM'])), 'label outside room')
        _check(row['name'] == room['name'] and row['holes'] == len(rings)-1 and
               abs(row['areaM2']-polygon.area) < 1e-7, 'name, voids or area')
        for role, value in [('room-key',str(row['number']).zfill(2)), ('register-key',str(row['number']).zfill(2)),
                            ('room-name',re.sub(r'[\r\n\t]', ' ',room['name'])), ('room-id',oid)]:
            _check(''.join(labels[oid,role]) == value, 'register '+role)
        area = labels[oid,'room-area']
        _check(len(area) == 1 and re.fullmatch(r'\d+\.\d{3}',area[0])
               and abs(float(area[0])-polygon.area) <= 0.000500001, 'printed net area')
        for k, ring in enumerate(rings):
            lines = edges.pop((oid,k),[])
            _check(len(lines) == len(ring), 'edge count')
            for (a,b), p,q in zip(lines, ring, ring[1:]+ring[:1]):
                for actual, point in [(a,p),(b,q)]:
                    _check(math.dist((actual.x,actual.y), [1000*t for t in point]) <= 1e-4, 'source boundary')
                checked += 1
    _check(not edges, 'extra ring')
    return dict(id=sid, scale=scale, roomCount=len(rows), modelLines=checked,
                dxfAuditErrors=0, dxfAuditFixes=0, projection=reg['projection'])


def validate_room_pages(files, project, index, expected_key=None):
    """Return existing coordination sheets and independently verified additional pages."""
    _check(index['projectId'] == project['id'] and index['projectRevision'] == project['revision'], 'project')
    sheets = index['sheets']
    for field in ('id','svg','dxf'):
        _check(len({s[field] for s in sheets}) == len(sheets), 'reused '+field)
    phase = {a['objectId']:a.get('phase') for a in project['bim'].get('assignments', [])}
    rooms = [r for r in project['bim'].get('authoring',{}).get('rooms',[])
             if (phase.get(r['id']) or r.get('phase')) != 'demolished']
    sources = {r['id']:r for r in rooms}
    _check(len(sources) == len(rooms), 'duplicate source')
    by_level = defaultdict(list)
    ordinary = []
    reports = []
    for s in sheets:
        if s['view']['kind'] == 'room-plan':
            by_level[s['view']['levelId']].append(s)
        else:
            _check('roomRegister' not in s and s['view']['kind'] in ('plan','section','elevation'), 'unexpected view')
            ordinary.append(s)
    _check(set(by_level) == {r['levelId'] for r in rooms}, 'room levels')
    buildings = {b['id']:b for b in project['buildings']}
    for level in project['levels']:
        lid = level['id']
        ids = sorted((r['id'] for r in rooms if r['levelId']==lid),key=lambda s:s.encode('utf-16-be'))
        found = []
        for page, s in enumerate(by_level.pop(lid,[]), 1):
            _check(s['id'] == 'BIM-rooms-'+lid+'-'+str(page), 'page sequence')
            reg = s['roomRegister']
            if expected_key is None:
                expected_key = reg['projectKey']
                _check(re.fullmatch('building-v1:[0-9]+:[a-f0-9]{16}',expected_key), 'key')
            for row in reg['rows']:
                found.append(row['objectId'])
                _check(row['number'] == len(found) and row['objectId'] in sources, 'serial number')
            reports.append(_page(files,s,project,buildings[level['buildingId']],sources,expected_key))
        _check(found == ids, 'room coverage or order')
    _check(not by_level, 'unknown level')
    return ordinary, reports

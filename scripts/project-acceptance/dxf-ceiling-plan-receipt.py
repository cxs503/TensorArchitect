"""Compare a source-bound ceiling DXF with a received editable DXF, without approving edits."""
import argparse
from collections import defaultdict, deque
import importlib.util
import json
import math
from pathlib import Path
import re
import tempfile

import ezdxf

spec = importlib.util.spec_from_file_location('wall_reader', Path(__file__).with_name('dxf-wall-strip-candidates.py'))
wall = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wall)
TOL = wall.TOL
LIMIT = 4096
LAYERS = {'room': 'TA_GEOMETRY', 'opening': 'TA_TABLE', 'equipment': 'TA_SYSTEM'}


def point(v, factor):
    if len(v) != 3 or any(isinstance(x, bool) or not isinstance(x, (int, float)) for x in v):
        raise ValueError('Invalid point')
    p = tuple(x*factor for x in v)
    if not all(math.isfinite(x) and abs(x) <= 1e6 for x in p):
        raise ValueError('Unbounded point')
    return p


def finite(v):
    v = float(v)
    if not math.isfinite(v):
        raise ValueError('Nonfinite drawing property')
    return v


def read(raw):
    if wall._units.header_unit(raw) != 4:
        raise ValueError('Explicit millimetre INSUNITS required')
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp)/'receipt.dxf'
        p.write_bytes(raw)
        doc = ezdxf.readfile(p, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != 4:
        raise ValueError('DXF audit or unit mismatch')
    return doc


def normalized(doc, e, ordinal):
    d = e.dxf
    row = {'ordinal': ordinal, 'handle': d.handle, 'type': e.dxftype(), 'layer': d.layer}
    layer = doc.layers.get(d.layer)
    if d.get('invisible', 0) or layer.is_off() or layer.is_frozen():
        raise ValueError('Hidden entity or layer')
    if d.get('thickness', 0) != 0 or tuple(d.get('extrusion', (0, 0, 1))) != (0, 0, 1):
        raise ValueError('Unsupported thickness or extrusion')
    # Explicit appearance attributes, not font availability or plotted appearance.
    row['appearance'] = [d.get('color', 256), d.get('linetype', 'BYLAYER').upper(), d.get('lineweight', -1),
                         d.get('true_color'), d.get('transparency'), finite(d.get('ltscale', 1)),
                         layer.dxf.color, layer.dxf.get('true_color'), finite(layer.transparency),
                         layer.dxf.linetype.upper(), layer.dxf.get('lineweight', -3), layer.dxf.get('plot', 1)]
    if e.dxftype() == 'LINE':
        a, b = [point(tuple(d.get(k)), .001) for k in ('start', 'end')]
        if max(abs(a[2]), abs(b[2])) > TOL or math.dist(a, b) <= TOL:
            raise ValueError('Nonplanar or degenerate line')
        row['pointsM'] = sorted((a, b))
    elif e.dxftype() == 'TEXT':
        if d.get('halign', 0) or d.get('valign', 0) or d.get('text_generation_flag', 0):
            raise ValueError('Unsupported text alignment or generation')
        p = point(tuple(d.insert), .001)
        height = finite(d.height)*.001
        if abs(p[2]) > TOL or height <= 0:
            raise ValueError('Nonplanar or invalid text')
        style = doc.styles.get(d.style).dxf
        row.update(pointsM=[p], heightM=height, text=d.text,
                   textProperties=[d.style.casefold(), style.font, style.get('bigfont', ''),
                                   finite(style.get('height', 0)), finite(style.get('width', 1)),
                                   finite(style.get('oblique', 0)), style.get('generation_flags', 0),
                                   finite(d.get('rotation', 0)) % 360, finite(d.get('width', 1)),
                                   finite(d.get('oblique', 0))])
    else:
        raise ValueError('Unsupported modelspace entity')
    return row


def scan(doc):
    rows, omissions = [], []
    count = 0
    for layout in doc.layouts:
        for e in layout:
            count += 1
            if count > LIMIT:
                raise ValueError('Entity limit exceeded')
            try:
                if layout.name != 'Model':
                    raise ValueError('Paper space not evaluated')
                rows.append(normalized(doc, e, count))
            except (ValueError, TypeError, KeyError, ezdxf.DXFError) as exc:
                omissions.append({'layout': layout.name, 'ordinal': count, 'handle': e.dxf.handle,
                                  'type': e.dxftype(), 'reason': str(exc)})
    return rows, omissions, count


def attrs(row):
    return json.dumps({k: v for k, v in row.items() if k not in ('ordinal', 'handle', 'pointsM', 'heightM')},
                      sort_keys=True, allow_nan=False)


def geometric_error(a, b):
    p, q = a['pointsM'], b['pointsM']
    if a['type'] == 'LINE':
        return min(max(math.dist(x, y) for x, y in zip(p, q)),
                   max(math.dist(x, y) for x, y in zip(p, reversed(q))))
    return max(math.dist(p[0], q[0]), abs(a['heightM']-b['heightM']))


def compare(original, received):
    # Exact multiset first; for tolerance-only matches require unique mutual candidates.
    def exact(row):
        return (attrs(row), tuple(row['pointsM']), row.get('heightM'))
    available = defaultdict(deque)
    for i, row in enumerate(received):
        available[exact(row)].append(i)
    matched, used = {}, set()
    for i, row in enumerate(original):
        if available[exact(row)]:
            j = available[exact(row)].popleft()
            matched[i] = j
            used.add(j)
    pending = defaultdict(list)
    for j, row in enumerate(received):
        if j not in used:
            pending[attrs(row)].append(j)
    candidates, reverse = {}, defaultdict(list)
    for i, row in enumerate(original):
        if i in matched:
            continue
        js = [j for j in pending[attrs(row)] if geometric_error(row, received[j]) <= TOL]
        candidates[i] = js
        for j in js:
            reverse[j].append(i)
    ambiguous = []
    for i, js in candidates.items():
        if len(js) == 1 and len(reverse[js[0]]) == 1:
            matched[i] = js[0]
            used.add(js[0])
        elif js:
            ambiguous.append(original[i]['ordinal'])
    return ([row for i, row in enumerate(original) if i not in matched],
            [row for j, row in enumerate(received) if j not in used],
            ambiguous, len(matched), max((geometric_error(original[i], received[j]) for i, j in matched.items()), default=0))


def inspect(original, original_sha, manifest, manifest_sha, received, received_sha, plan_name, project_sha, coordination_sha):
    raw = wall.checked_bytes(original, original_sha, wall._units.MAX_BYTES)
    receipt = wall.checked_bytes(received, received_sha, wall._units.MAX_BYTES)
    m = json.loads(wall.checked_bytes(manifest, manifest_sha, 4*1024*1024), object_pairs_hook=wall.unique)
    if not isinstance(m, dict) or not re.fullmatch('[0-9a-f]{64}', project_sha) or not re.fullmatch('[0-9a-f]{64}', coordination_sha) or m.get('projectSHA256') != project_sha or m.get('coordinationSHA256') != coordination_sha or m.get('units') != 'mm' or m.get('engineeringApproved') is not False or m.get('readyForConstruction') is not False:
        raise ValueError('Stale or unsupported ceiling plan manifest')
    plans = [p for p in m['plans'] if p['name'] == plan_name]
    if len(plans) != 1 or plans[0]['sha256'] != original_sha:
        raise ValueError('Original drawing not uniquely bound to manifest')
    plan = plans[0]
    before, omitted, count = scan(read(raw))
    if omitted or count != plan['entityCount']:
        raise ValueError('Original drawing has omissions or entity count mismatch')
    owners = {}
    for group in plan['groups']:
        v = [point(p, 1) for p in group['verticesM']]
        first = group['firstEntityOrdinal']
        if type(first) is not int or first < 1 or len(v) != 4 or group['entityCount'] != 4 or first+3 > count or group['layer'] != LAYERS.get(group['kind']) or max(p[2] for p in v)-min(p[2] for p in v) > TOL:
            raise ValueError('Invalid source group')
        for i in range(4):
            ordinal = first+i
            row = before[ordinal-1]
            a, b = [(p[0], p[1], 0) for p in (v[i], v[(i+1)%4])]
            if ordinal in owners or row['type'] != 'LINE' or row['layer'] != group['layer'] or min(max(math.dist(a, p), math.dist(b, q)) for p, q in (row['pointsM'], row['pointsM'][::-1])) > TOL:
                raise ValueError('Source geometry differs from manifest')
            owners[ordinal] = {**{k: group[k] for k in ('kind', 'spaceId', 'openingId', 'equipmentId', 'tag') if k in group},
                               'levelId': plan['levelId'], 'sourcePlaneZM': v[0][2]}
    if set(owners) != {r['ordinal'] for r in before if r['type'] == 'LINE'}:
        raise ValueError('Manifest does not cover every original line')
    after, omissions, _ = scan(read(receipt))
    missing, added, ambiguous, matched, max_error = compare(before, after)
    for i, row in enumerate(missing):
        if row['ordinal'] in owners:
            # Coincident original edges have no unique received object identity.
            peers = [r['ordinal'] for r in before if r['ordinal'] in owners and
                     attrs(r) == attrs(row) and geometric_error(r, row) <= TOL]
            missing[i] = {**row, 'sourceOrdinalCandidates': peers,
                          'sourceGroupCandidates': [owners[j] for j in peers]}
    unchanged = not (missing or added or omissions or ambiguous)
    return {'projectSHA256': project_sha, 'coordinationSHA256': coordination_sha, 'manifestSHA256': manifest_sha,
            'originalSHA256': original_sha, 'receivedSHA256': received_sha, 'planName': plan_name,
            'levelId': plan['levelId'], 'insunits': 4, 'toleranceM': TOL, 'matchedEntityCount': matched,
            'maximumMatchedErrorM': max_error, 'missingOriginalEntities': missing, 'addedReceivedEntities': added,
            'ambiguousOriginalOrdinals': ambiguous, 'omissions': omissions, 'supportedContentUnchanged': unchanged,
            'reviewRequired': True, 'engineeringApproved': False, 'readyForConstruction': False,
            'scope': 'Direct LINE/TEXT multiset geometry and declared properties only; no object identity inferred on receipt, font rendering, printing, BIM writeback, installation or engineering approval.'}


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    for name in ('original', 'manifest', 'received'):
        p.add_argument('--'+name, type=Path, required=True)
        p.add_argument('--'+name+'-sha256', required=True)
    p.add_argument('--plan-name', required=True)
    p.add_argument('--project-sha256', required=True)
    p.add_argument('--coordination-sha256', required=True)
    a = p.parse_args()
    result = inspect(a.original, a.original_sha256, a.manifest, a.manifest_sha256, a.received, a.received_sha256,
                     a.plan_name, a.project_sha256, a.coordination_sha256)
    print(json.dumps(result, allow_nan=False, indent=2))
    raise SystemExit(0 if result['supportedContentUnchanged'] else 2)

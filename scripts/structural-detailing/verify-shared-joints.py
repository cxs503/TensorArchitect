#!/usr/bin/env python3
"""Verify a complete orthogonal shared-joint benchmark in a production ZIP.

Requires numpy and ezdxf. Pass the independently recorded ZIP digest with
--expected-sha256 to check the selected release. Only temporary DXF copies
are edited. No solver replay, GUI CAD test or engineering approval is implied.
"""
import argparse
import csv
import hashlib
import io
import json
import math
from collections import Counter, defaultdict
from itertools import combinations, product
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import ezdxf
import numpy as np

TOL = 1e-5  # mm, same threshold as the reference report
ROOT = 'whole-building/'


def check(ok, message):
    if not ok:
        raise ValueError(message)


def close(a, b, message):
    check(np.allclose(a, b, rtol=0, atol=1e-6), message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def binding(raw):
    # Preserve already serialized JS number tokens when sorting the keys.
    class Number(str):
        pass

    def encode(v):
        if isinstance(v, Number):
            return v
        if isinstance(v, dict):
            return '{' + ','.join(encode(k) + ':' + encode(v[k]) for k in sorted(v)) + '}'
        if isinstance(v, list):
            return '[' + ','.join(map(encode, v)) + ']'
        return json.dumps(v, ensure_ascii=False)

    return digest(encode(json.loads(raw, parse_int=Number, parse_float=Number)).encode())


def verify_manifest(archive):
    names = archive.namelist()
    check(len(names) == len(set(names)), 'Duplicate ZIP names')
    check(sum(i.file_size for i in archive.infolist()) <= 128 * 1024**2, 'Stage too large')
    files = json.loads(archive.read('manifest.json'))['files']
    check(Counter(names) == Counter(['manifest.json'] + [f['name'] for f in files]), 'ZIP inventory')
    for f in files:
        data = archive.read(f['name'])
        check(len(data) == f['bytes'] and digest(data) == f['sha256'], 'File digest ' + f['name'])


def compare_bars(x, y, opposed):
    # For axis-aligned bars the closest points are the coordinatewise
    # interval clamps. The orthogonal axes have a unique closest pair.
    a, b = [np.array([bar['pointMm'], bar['farMm']]) for bar in (x, y)]
    u, v = a[1] - a[0], b[1] - b[0]
    check(np.count_nonzero(u) == np.count_nonzero(v) == 1, 'Orthogonal benchmark required')
    check(u @ v <= 0 and (u @ v < 0) == opposed, 'Expected opposing or perpendicular axes')
    r = (x['diameterMm'] + y['diameterMm']) / 2
    if opposed:
        p, q = a[0], b[0]
        k = np.argmax(abs(u))
        lateral = np.linalg.norm(np.delete(p - q, k))
        gap = math.hypot(abs(p[k] - q[k]), max(0, lateral - r))
    else:
        p = np.clip(b[0], a.min(0), a.max(0))
        q = np.clip(a[0], b.min(0), b.max(0))
        gap = np.linalg.norm(p - q) - r
        lateral = None
    return gap, p, q, lateral


def verify_pair(pair, a, b, counts):
    opposed = bool(np.dot(a['direction'], b['direction']) == -1)
    check(pair['opposed'] is opposed and pair['objectA'] == a['objectId']
          and pair['objectB'] == b['objectId'], 'Joint pair identity')
    bars = {(x['barId'], y['barId']): compare_bars(x, y, opposed)
            for x, y in product(a['bars'], b['bars'])}
    counts['barPairs'] += len(bars)
    counts['memberPairs'] += 1
    counts['opposedPairs'] += int(opposed)
    minimum = min(v[0] for v in bars.values())
    close(pair['minGapMm'], minimum, 'Minimum spacing')
    close(pair['closest']['gapMm'], minimum, 'Closest witness')
    risks = [k for k, v in bars.items() if round(v[0], 6) <= TOL]
    check(Counter(risks) == Counter((w['barA'], w['barB']) for w in pair['risks'])
          and len(risks) == pair['clashCandidates'], 'Envelope candidate inventory')
    for witness in [pair['closest'], *pair['risks']]:
        gap, p, q, _ = bars[witness['barA'], witness['barB']]
        close(witness['gapMm'], gap, 'Witness gap')
        close(witness['aMm'], p, 'Witness A')
        close(witness['bMm'], q, 'Witness B')
    if opposed:
        aligned = {k for k, v in bars.items() if v[3] <= TOL}
        check(len(aligned) == pair['alignedBars'] == len(pair['aligned'])
              and aligned == {(w['barA'], w['barB']) for w in pair['aligned']}, 'Aligned bars')
        full = all(len({k[i] for k in aligned}) == len(aligned) == len(e['bars'])
                   for i, e in enumerate((a, b)))
        diam = [{x['barId']: x['diameterMm'] for x in end['bars']} for end in (a, b)]
        changes = sum(abs(diam[0][x] - diam[1][y]) > TOL for x, y in aligned)
        check(changes == pair['diameterChanges'], 'Diameter changes')
        status = ('offset-or-unmatched' if not full else
                  'diameter-change' if changes else 'aligned-unverified')
        counts['alignedPairs'] += int(status == 'aligned-unverified')
    else:
        status = 'envelope-review' if risks else 'separated-envelopes'
    check(status == pair['status'], 'Pair status')
    counts['clashCandidates'] += len(risks)
    return [(bars[k][1] + bars[k][2]) / 2 for k in risks]


def verify_geometry(doc, joint, sha, risks, counts):
    origin = np.array(joint['positionMm'])
    bars = [b for end in joint['ends'] for b in end['bars']]
    radius = max([250] + [1.5 * (np.linalg.norm(b['pointMm'] - origin) + b['diameterMm'])
                          for b in bars])
    expected = ['JOINT ' + joint['nodeId'], 'BINDING SHA256 ' + sha,
                'REFERENCE ONLY / NOT FOR CONSTRUCTION / ANCHORAGE AND SPLICES UNVERIFIED',
                'NOTE RINGS = ENVELOPE / CONTACT REVIEW, SEE pairs.csv / MISSING 0']
    expected.extend(f"{e['memberId']} / {e['objectId']} / {e['end']} / {len(e['bars'])} OPEN ENDS"
                    for e in joint['ends'])
    model = doc.modelspace()
    labels = [e.dxf.text for e in model.query('TEXT[layer=="TA_NOTE"]')]
    geometry = list(model.query('*[layer=="TA_GEOMETRY"]'))
    markers = list(model.query('CIRCLE[layer=="TA_NOTE"]'))
    check(len(geometry) == 3 * len(bars), 'Bar projection count')
    i = 0
    for index, axes in enumerate(([0, 1], [0, 2], [1, 2])):
        expected.append(('XY', 'XZ', 'YZ')[index] + ' / mm')
        offset = np.array([2.4 * radius * index, 0.])
        for n, bar in enumerate(bars):
            e = geometry[index * len(bars) + n]
            start, end = [(bar[k] - origin)[axes] for k in ('pointMm', 'farMm')]
            # An orthogonal projected segment varies along at most one axis.
            if np.array_equal(start, end):
                check(e.dxftype() == 'CIRCLE', 'Expected bar end')
                close(tuple(e.dxf.center), [*(start + offset), 0], 'Projected bar center')
                close(e.dxf.radius, bar['diameterMm'] / 2, 'Projected bar radius')
            else:
                check(e.dxftype() == 'LINE', 'Expected bar axis')
                close(tuple(e.dxf.start), [*(start + offset), 0], 'Projected bar start')
                cropped = np.clip(end, -radius, radius)
                close(tuple(e.dxf.end), [*(cropped + offset), 0], 'Cropped bar axis')
        for point in risks:
            xy = (point - origin)[axes]
            if np.max(abs(xy)) <= radius:
                check(i < len(markers), 'Missing candidate ring')
                close(tuple(markers[i].dxf.center), [*(xy + offset), 0], 'Candidate ring')
                close(markers[i].dxf.radius, radius / 32, 'Candidate radius')
                i += 1
    check(i == len(markers), 'Unexpected candidate rings')
    xyz = [s for s in labels if s.startswith('XYZ mm ')]
    check(len(xyz) == 1 and xyz[0].endswith(' / CROPPED 1:1 / COLUMN AND BEAM BAR AXES'),
          'Missing world coordinate note')
    close([float(x) for x in xyz[0].split()[2:5]], origin, 'World coordinate note')
    check(Counter(labels) == Counter(expected + xyz), 'Joint labels or binding')
    counts['projectedBars'] += len(geometry)
    counts['candidateRings'] += len(markers)


def signature(e):
    d = e.dxf
    base = (e.dxftype(), d.layer)
    if e.dxftype() == 'TEXT':
        return base + (tuple(d.insert), d.height, d.text, d.style)
    if e.dxftype() == 'CIRCLE':
        return base + (tuple(d.center), d.radius)
    check(e.dxftype() == 'LINE', 'Unexpected DXF entity')
    return base + (tuple(d.start), tuple(d.end))


def inventory(doc):
    audit = doc.audit()
    check(doc.units == 4 and not audit.errors and not audit.fixes, 'DXF audit or units')
    return Counter(signature(e) for e in doc.modelspace())


def verify_dxf(raw, path, joint, sha, risks, counts):
    doc = ezdxf.read(io.StringIO(raw.decode()))
    before = inventory(doc)
    verify_geometry(doc, joint, sha, risks, counts)
    doc.saveas(path)
    saved = ezdxf.readfile(path)
    check(before == inventory(saved), 'Unchanged DXF round trip')
    target = next(iter(saved.modelspace().query('LINE[layer=="TA_GEOMETRY"]')))
    expected = before.copy()
    expected[signature(target)] -= 1
    target.translate(1, 0, 0)
    expected[signature(target)] += 1
    saved.save()
    after = inventory(ezdxf.readfile(path))
    check(after != before and after == +expected, 'Edited DXF round trip')
    counts['cadEditedReadback'] += 1


def verify(archive, directory):
    verify_manifest(archive)

    def raw(name):
        return archive.read(ROOT + name)

    def table(name):
        return list(csv.reader(io.StringIO(raw('joints/' + name + '.csv').decode('utf-8-sig'))))

    frame = json.loads(raw('review.json'))['coupled']['combinations']['results'][0]['request']['model']['frame']
    whole = json.loads(raw('whole-static.json'))
    summary = whole['memberReview']['jointReview']
    report = json.loads(raw('joints/review.json'))
    coverage = json.loads(raw('cages/coverage.json'))
    sha = binding(raw('joints/review.json'))
    check(sha == summary['reviewSHA256'] and report['units'] == 'mm'
          and report['toleranceMm'] == TOL and frame['units']['length'] == 'm', 'Review binding')
    check(binding(raw('cages/manifest.json')) == report['cageManifestSHA256']
          == whole['memberReview']['cages']['manifestSHA256'], 'Cage manifest binding')
    for k in ('sourceRevision', 'projectSHA256', 'combinationResultSHA256'):
        check(coverage[k] == report[k] == whole[k], 'Source mismatch ' + k)
    check(frame['sourceModelHash'] == whole['projectSHA256']
          and frame['sourceRevision'] == whole['sourceRevision'], 'Frame binding')
    for k in ('anchorageVerified', 'continuityVerified', 'engineeringApproved',
              'regulatoryComplianceChecked', 'quantityRelease', 'readyForConstruction'):
        check(report[k] is False and summary[k] is False, 'Unexpected approval ' + k)
    cages = {}
    for c in coverage['coverage']:
        check(c['status'] == 'nominal-cage-reference', 'Complete coverage benchmark required')
        name, = [s for s in c['fileNames'] if s.endswith('/geometry.json')]
        g = json.loads(raw('cages/' + name))['longitudinal']
        check(g['units'] == 'mm' and g['hostId'] == c['objectId'], 'Cage identity')
        cages[c['memberId']] = g
    positions = {n['id']: np.array(n['position']) * 1000 for n in frame['nodes']}
    incidence = defaultdict(dict)
    for m in frame['members']:
        for side, opposite in [('from', 'to'), ('to', 'from')]:
            incidence[m[side]][m['id']] = (m['objectId'], side, positions[m[opposite]])
    shared = {n for n, ends in incidence.items() if len(ends) > 1}
    check(shared and Counter(shared) == Counter(j['nodeId'] for j in report['joints']), 'Shared nodes')
    counts = Counter(joints=len(shared))
    bar_rows = table('bars')
    pair_rows = table('pairs')
    check(bar_rows.pop(0) == ('combinationResultSHA256 nodeId memberId objectId end barId '
                             'diameterMm xMm yMm zMm setbackMm anchorageVerified').split(), 'Bar header')
    fields = ('memberA objectA memberB objectB status opposed alignedBars minGapMm clashCandidates').split()
    check(pair_rows.pop(0) == ['combinationResultSHA256', 'nodeId'] + fields, 'Pair header')
    bi = pi = 0
    for idx, j in enumerate(report['joints'], 1):
        node = j['nodeId']
        prefix = [whole['combinationResultSHA256'], node]
        origin = positions[node]
        close(j['positionMm'], origin, 'World node')
        ends = {e['memberId']: e for e in j['ends']}
        check(ends.keys() == incidence[node].keys() and len(ends) == len(j['ends'])
              and not j['missing'], 'Endpoint inventory')
        start = bi
        for member, e in ends.items():
            obj, side, other = incidence[node][member]
            g = cages[member]
            check(e['objectId'] == g['hostId'] == obj and e['end'] == side, 'End identity')
            direction = (other - origin) / np.linalg.norm(other - origin)
            close(e['direction'], direction, 'End orientation')
            check(len(e['bars']) == len(g['solids']) > 0, 'Bar count')
            for b, solid in zip(e['bars'], g['solids']):
                check(b['barId'] == solid['id'] and b['diameterMm'] == solid['diameterMm'], 'Bar identity')
                p, q = solid['startMm'], solid['endMm']
                if side == 'to':
                    p, q = q, p
                close([b['pointMm'], b['farMm']], [p, q], 'Solid endpoints')
                setback = np.dot(p - origin, direction)
                close(b['setbackMm'], setback, 'Bar setback')
                row = bar_rows[bi]
                check(row[:6] == prefix + [member, obj, side, solid['id']] and row[-1:] == ['false'],
                      'Bar schedule identity')
                close(list(map(float, row[6:-1])), [solid['diameterMm'], *p, setback], 'Bar schedule')
                bi += 1
        check(bi - start == j['openEnds'], 'Open end count')
        check(Counter(combinations(ends, 2)) == Counter((p['memberA'], p['memberB'])
                                                        for p in j['pairs']), 'Member pair inventory')
        risks = []
        for p in j['pairs']:
            risks.extend(verify_pair(p, ends[p['memberA']], ends[p['memberB']], counts))
            row = pair_rows[pi]
            text = ['' if p[k] is None else str(p[k]).lower() if k == 'opposed' else str(p[k])
                    for k in fields]
            check(row[:-2] == prefix + text[:-2] and row[-1] == text[-1], 'Pair schedule identity')
            close(float(row[-2]), p['minGapMm'], 'Pair schedule gap')
            pi += 1
        check(j['drawing'] == f'joints/joint-{idx:04d}.dxf', 'Joint drawing path')
        verify_dxf(raw(j['drawing']), directory / f'{idx}.dxf', j, sha, risks, counts)
    check(bi == len(bar_rows) and pi == len(pair_rows), 'Unexpected schedule rows')
    counts['openEnds'] = bi
    for key in ('joints', 'memberPairs', 'opposedPairs', 'alignedPairs', 'openEnds', 'clashCandidates'):
        check(summary[key] == counts[key], 'Summary count ' + key)
    check(summary['referenceDXF'] == counts['cadEditedReadback'], 'Summary DXF count')
    return dict(counts, reviewSHA256=sha)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', type=Path)
    parser.add_argument('--expected-sha256')
    args = parser.parse_args()
    sha = digest(args.stage.read_bytes())
    if args.expected_sha256 is not None:
        check(sha == args.expected_sha256, 'Unexpected stage ZIP digest')
    with ZipFile(args.stage) as archive, TemporaryDirectory() as temp:
        result = verify(archive, Path(temp))
    check(sha == digest(args.stage.read_bytes()), 'Source archive changed')
    print(json.dumps(dict(result, zipSHA256=sha, ezdxf=ezdxf.__version__, originalUnchanged=True,
                          guiCadAccepted=False, engineeringApproved=False, readyForConstruction=False),
                     indent=2))


if __name__ == '__main__':
    main()

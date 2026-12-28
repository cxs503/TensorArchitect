"""Independent source geometry to CAD paper-coordinate check (selected finishes)."""
import argparse
import hashlib
import io
import json
import math
import zipfile
from pathlib import Path

import ezdxf


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pair(p):
    require(len(p) == 2 and all(type(v) in (int, float) and math.isfinite(v) for v in p), 'invalid point')
    return p


def near(a, b):
    return math.isclose(a, b, rel_tol=0, abs_tol=1e-6)


def check_diagram(doc, diagram, ref, scale_label):
    require(diagram['kind'] == 'geometry' and diagram['units'] == ref['sourceUnit'] == 'm', 'unsupported geometry units')
    origin, paper = pair(ref['sourceOrigin']), pair(ref['paperOriginMm'])
    scale = ref['scale']
    require(type(scale) in (int, float) and math.isfinite(scale) and scale > 0 and
            scale_label == '1:' + format(scale, 'g'), 'invalid scale')
    factor = 1000 / scale
    def point(p):
        p = pair(p)
        return tuple(paper[i] + (p[i] - origin[i]) * factor for i in range(2)) + (0,)
    lines, circles = diagram.get('lines', []), diagram.get('circles', [])
    require(ref['sourceLineCount'] == len(lines) and ref['sourceCircleCount'] == len(circles), 'source primitive count')
    entities = [e for e in doc.modelspace() if e.dxf.layer == 'TA_GEOMETRY']
    # This receiver supports the actual line-only measured finish sheets; do not accept untested circle schema.
    require(not circles and len(entities) == len(lines), 'unsupported or missing geometry')
    for e, line in zip(entities, lines):
        require(e.dxftype() == 'LINE' and all(near(x, y) for p, q in
                [(e.dxf.start, point(line['a'])), (e.dxf.end, point(line['b']))] for x, y in zip(p, q)), 'source geometry mismatch')
    return len(lines)


def audit_geometry(path, archive_sha, project_sha, input_sha):
    raw = Path(path).read_bytes()
    require(sha(raw) == archive_sha, 'archive digest mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        m = json.loads(z.read('manifest.json'))
        a = m['association']
        require(a['projectSHA256'] == project_sha and a['inputSHA256'] == input_sha, 'source or input mismatch')
        files = {f['name']: f['sha256'] for f in m['files']}
        require(len(files) == len(m['files']) and len(z.namelist()) == len(set(z.namelist())) and
                set(z.namelist()) == set(files) | {'manifest.json'} and 'manifest.json' not in files, 'member mismatch')
        require(all(sha(z.read(k)) == v for k, v in files.items()), 'member digest mismatch')
        p = json.loads(z.read('production-result.json'))
        require(all(p[k] == a[k] for k in ('projectId', 'projectRevision', 'projectSHA256')), 'production identity mismatch')
        require(all(v['engineeringApproved'] is False and v['readyForConstruction'] is False for v in (m, p)), 'not draft')
        diagrams = {}
        for room in p['rooms']:
            for d in room['result']['diagrams']:
                key = (room['spaceId'], d['id'])
                require(key not in diagrams, 'duplicate diagram')
                diagrams[key] = d
        seen, line_count = set(), 0
        for s in m['sheets']:
            refs = [r for r in s['sourceReferences'] if 'diagramId' in r]
            if not refs:
                continue
            require(len(refs) == len(s['sourceReferences']) == 1, 'unsupported combined view')
            r = refs[0]
            key = (s['spaceId'], r['diagramId'])
            require(key in diagrams and key not in seen, 'missing or duplicate source diagram')
            doc = ezdxf.read(io.StringIO(z.read(s['dxf']).decode('utf-8')))
            require(doc.units == 4, 'CAD units mismatch')
            line_count += check_diagram(doc, diagrams[key], r, s['scaleLabel'])
            seen.add(key)
        require(seen and seen == set(diagrams), 'incomplete geometry coverage')
    require(sha(Path(path).read_bytes()) == archive_sha, 'original changed')
    return {'diagrams': len(seen), 'sourceLines': line_count, 'archiveSHA256': archive_sha,
            'engineeringApproved': False, 'readyForConstruction': False, 'nativeDWGVerified': False}


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('archive')
    for arg in ('archive-sha', 'project-sha', 'input-sha'):
        cli.add_argument('--' + arg, required=True)
    args = cli.parse_args()
    print(json.dumps(audit_geometry(args.archive, args.archive_sha, args.project_sha, args.input_sha), indent=2))

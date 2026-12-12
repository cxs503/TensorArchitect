"""Fixed public WP-011 candidate: quantity calculation and stale-analysis gate.
Not a structural calculation book or an approval. Reuses the exchange reader.
"""
import csv, json, math, re, sys
from collections import defaultdict
from pathlib import Path
from rebar_candidate_exchange import read_bars, need, sha, split, SOURCE

DIGESTS = ('SourceProjectSHA256', 'CoupledScheduleSHA256', 'BindingSHA256', 'AnalysisSHA256', 'HostSHA256')
FIELDS = ('host', 'layer', 'diameter_mm', 'count', 'length_m', 'volume_m3', 'mass_kg')


def source_data(path):
    rows = read_bars(path)
    entities = {}
    for line in Path(path).read_text(encoding='ascii').splitlines():
        m = re.fullmatch(r'#(\d+)=(IFC[A-Z0-9_]+)\((.*)\);', line)
        if m:
            entities['#'+m[1]] = (m[2], split(m[3]))
    def refs(s):
        return split(s[1:-1])
    def value(s):
        t, v = s.split('(', 1)
        v = v[:-1]
        if t == 'IFCTEXT':
            return v[1:-1]
        if t == 'IFCREAL':
            return float(v)
        if t == 'IFCBOOLEAN':
            need(v in ('.T.', '.F.'), 'unsupported boolean')
            return v == '.T.'
        raise ValueError('unsupported property type')
    payload = [a[2] for t, a in entities.values() if t == 'IFCPROPERTYSINGLEVALUE' and a[0] == "'CanonicalProject'"]
    need(len(payload) == 1, 'canonical model missing or duplicate')
    m = re.fullmatch(r"IFCTEXT\('\\X2\\([0-9A-F]+)\\X0\\'\)", payload[0])
    need(m is not None, 'canonical model encoding')
    project = json.loads(bytes.fromhex(m[1]).decode('utf-16-be'))
    psets = {}
    for t, a in entities.values():
        if t != 'IFCRELDEFINESBYPROPERTIES':
            continue
        pt, p = entities[a[5]]
        if pt != 'IFCPROPERTYSET' or p[2] != "'TA_Reinforcement'":
            continue
        props = {}
        for ref in refs(p[4]):
            qt, q = entities[ref]
            need(qt == 'IFCPROPERTYSINGLEVALUE' and q[0][1:-1] not in props, 'duplicate property')
            props[q[0][1:-1]] = value(q[2])
        for ref in refs(a[4]):
            bt, b = entities[ref]
            need(bt == 'IFCREINFORCINGBAR' and b[7][1:-1] not in psets, 'invalid bar property binding')
            psets[b[7][1:-1]] = props
    return project, rows, psets


def audit(project, rows, psets):
    need(project['units'] == 'm' and type(project['revision']) is int, 'model units/revision')
    bars = [e for e in project['bim']['elements'] if e['category'] == 'rebar']
    byid = {e['id']: e for e in bars}
    need(len(byid) == len(bars) == len(rows) == len({r['bar_id'] for r in rows}), 'duplicate or missing bars')
    need(set(byid) == set(psets) == {r['bar_id'] for r in rows}, 'bar identities differ')
    materials = {m['id']: m for m in project['bim']['materials']}
    groups = defaultdict(list)
    sources = set()
    host_sources = defaultdict(set)
    for r in rows:
        e = byid[r['bar_id']]
        items = [p for p in e['properties'] if p['set'] == 'TA_Reinforcement']
        p = {x['name']: x['value'] for x in items}
        need(len(p) == len(items) and p == psets[e['id']], 'native and IFC property mismatch')
        need(all(isinstance(p.get(k), str) and re.fullmatch('[0-9a-f]{64}', p[k]) for k in DIGESTS), 'missing or invalid digest')
        need(p['HostId'] == r['host'] and p['Shape'] == 'straight' and p['CompleteMemberDetailing'] is False, 'host or detailing scope')
        rev = p['SourceRevision']
        need(type(rev) is int and 0 < rev <= project['revision'], 'invalid analysis revision')
        need(abs(p['NominalDiameter']*1000-r['diameter_mm']) < 1e-8 and abs(p['BarLength']-r['length_m']) < 1e-8, 'quantity property mismatch')
        g = e['geometry']
        length = math.dist(g['start'], g['end'])
        density = materials[e['materialId']]['density']
        need(math.isfinite(density) and density > 0 and abs(length-r['length_m']) < 1e-8 and abs(g['diameter']*1000-r['diameter_mm']) < 1e-8, 'native geometry/material mismatch')
        volume = math.pi*g['diameter']**2/4*length
        need(abs(volume*density-r['mass_kg']) < 1e-8, 'independent material mass mismatch')
        groups[(r['host'],p['Layer'],r['diameter_mm'])].append((length,volume,volume*density))
        sources.add((rev,p['SourceProjectSHA256'],p['CoupledScheduleSHA256']))
        host_sources[r['host']].add(tuple(p[k] for k in ('AnalysisSHA256','BindingSHA256','HostSHA256')))
    need(len(sources) == 1, 'mixed common analysis sources')
    need(all(len(v)==1 for v in host_sources.values()), 'mixed per-host analysis sources')
    source = next(iter(sources))
    result = [dict(zip(FIELDS, (*k,len(v),*(math.fsum(x[i] for x in v) for i in range(3))))) for k,v in sorted(groups.items())]
    return {'model_revision':project['revision'],'analysis_source_revision':source[0], 'host_sources':{k:dict(zip(('analysis_sha256','binding_sha256','host_sha256'),next(iter(v)))) for k,v in sorted(host_sources.items())}, 'schedule_sha256':source[2], 'source_project_sha256':source[1], 'geometry_reviewed':project['provenance']['geometryReviewed'], 'design_run_count':len(project['designRuns']), 'analysis_revision_matches':source[0]==project['revision'], 'formal_calculation_book_allowed':False, 'engineering_approved':False, 'quantity_groups':result, 'total_bars':len(rows), 'total_mass_kg':math.fsum(x['mass_kg'] for x in result), 'total_length_m':math.fsum(x['length_m'] for x in result)}


def verify_table(path, groups):
    with Path(path).open(newline='') as f:
        actual = list(csv.DictReader(f))
    need(len(actual) == len(groups), 'missing quantity group')
    for a,b in zip(actual,groups):
        need(a['source_sha256'] == SOURCE and all(a[k] == b[k] for k in ('host','layer')), 'table source or identity')
        need(all(abs(float(a[k])-b[k]) <= 1e-9 for k in FIELDS[2:]), 'table quantity mismatch')


def run(source, out):
    report = audit(*source_data(source))
    out = Path(out)
    out.mkdir(parents=True, exist_ok=False)
    table = out/'quantity_by_layer.csv'
    with table.open('w',newline='') as f:
        w = csv.DictWriter(f,fieldnames=('source_sha256',*FIELDS))
        w.writeheader()
        w.writerows(dict(x,source_sha256=SOURCE) for x in report['quantity_groups'])
    verify_table(table,report['quantity_groups'])
    report.update(ifc_sha256=sha(source),table_sha256=sha(table),scope='public synthetic quantity review only; no current analysis or construction approval')
    (out/'calculation_review.json').write_text(json.dumps(report,indent=2)+'\n')
    return report


if __name__ == '__main__':
    print(json.dumps(run(sys.argv[1],sys.argv[2]),indent=2))

"""Recompute explicit CAD room evidence before existing reviewed-floor authoring.

Only the supplied selected rooms are checked. No inferred admission, construction
approval, or replacement of the existing wall/opening and quantity checks.
"""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import shutil
import subprocess

_spec = importlib.util.spec_from_file_location('areas', Path(__file__).with_name('dxf-room-area-evidence.py'))
areas = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(areas)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def pinned_json(path, expected):
    return areas._boundary.read_sidecar(path, expected, 'Room handoff')


def local(root, name):
    if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9_.-]+', name):
        raise ValueError('Explicit local input filename required')
    path = (root/name).resolve()
    if path.parent != root or not path.is_file():
        raise ValueError('Local input missing or outside evidence directory')
    return path


def verify_output_evidence(delivery, rooms, floors):
    """Read actual native receipt and bind each admitted object to its room reviews."""
    source_map = json.loads((delivery/'source-map.json').read_text(encoding='utf-8'))
    quantities = json.loads((delivery/'admitted-quantities.json').read_text(encoding='utf-8'))
    mapping = {m['objectId']:m for m in source_map['mapping']}
    measured = {q['id']:q for q in quantities['rows']}
    if len(mapping) != len(source_map['mapping']) or len(measured) != len(quantities['rows']):
        raise ValueError('Duplicate delivered object identity')
    expected = {}
    for room, floor in zip(rooms, floors):
        rid = room['roomId']
        base = {'levelId':room['levelId'],'sourceSHA256':room['sourceSHA256'],
                'reportSHA256':room['wallOpeningReportSHA256'],
                'boundarySelectionSHA256':room['boundarySelectionSHA256'],
                'projectionEvidenceSHA256':room['projectionEvidenceSHA256']}
        m = mapping.get(rid, {})
        q = measured.get(rid, {})
        if m.get('category') != 'space' or any(m.get(k) != v for k,v in base.items()) or q.get('category') != 'space' or not isinstance(q.get('area'), (int,float)) or not math.isclose(q['area'],room['areaM2'],rel_tol=1e-10,abs_tol=1e-8):
            raise ValueError('Delivered room quantity or source binding disagrees with CAD evidence')
        room['verifiedAreaM2'] = q['area']
        expected[rid] = [('space',rid,base,None)]
        for category, objects, path_key in [('wall',floor['walls'],'linePaths'),('opening',floor['openings'],'jambLinePaths')]:
            for obj in objects:
                kind = obj['kind'] if category == 'opening' else category
                expected.setdefault(obj['id'],[]).append((kind,rid,base,obj[path_key]))
    if set(expected) != set(mapping) or set(expected) != set(measured):
        raise ValueError('Delivered object set disagrees with selected room reviews')
    evidence = []
    for oid, bindings in expected.items():
        m = mapping[oid]
        if any(m['category'] != category or measured[oid]['category'] != category for category,_,_,_ in bindings):
            raise ValueError('Delivered object category disagrees with selection')
        witnesses = m.get('reviewBindings')
        if witnesses is None:
            if len(bindings) != 1:
                raise ValueError('Shared object lacks both source review bindings')
            witnesses = [{**m,'roomId':bindings[0][1]}]
        if len(witnesses) != len(bindings):
            raise ValueError('Delivered object review binding count mismatch')
        for _,rid,base,paths in bindings:
            matched = [w for w in witnesses if w.get('roomId') == rid and all(w.get(k) == v for k,v in base.items()) and (paths is None or w.get('sourcePaths') == paths)]
            if len(matched) != 1:
                raise ValueError('Delivered object source review binding mismatch')
        evidence.append({'objectId':oid,'category':m['category'],
                         'roomIds':[b[1] for b in bindings],
                         'reviewReportSHA256s':[b[2]['reportSHA256'] for b in bindings]})
    return evidence


def run(project, admission, admission_sha, evidence, evidence_sha, out, previous=None, previous_sha=None):
    project, admission, evidence, out = map(Path, (project, admission, evidence, out))
    root = evidence.resolve().parent
    a = pinned_json(admission, admission_sha)
    specs = pinned_json(evidence, evidence_sha)
    floors = a['floors']
    if not isinstance(specs, list) or not 1 <= len(specs) == len(floors) <= 20:
        raise ValueError('Explicit evidence entry required for each admission')
    if digest(project) != a['projectSHA256']:
        raise ValueError('Project SHA256 mismatch')
    if (previous is None) != (previous_sha is None):
        raise ValueError('Previous receipt and SHA256 must be supplied together')
    if previous is not None and project.resolve() != (Path(previous)/'model.json').resolve():
        raise ValueError('Revision project must be the previous receipt model')
    rooms, pairs, cache, source_manifests = [], [], {}, {}
    for f, s in zip(floors, specs):
        required = {'source','review','manifest','manifestSHA256'}
        if not isinstance(s, dict) or set(s) not in (required, required|{'unitEvidence','unitEvidenceSHA256'}):
            raise ValueError('Invalid room evidence entry')
        source, report, manifest = (local(root,s[k]) for k in ('source','review','manifest'))
        unit = local(root,s['unitEvidence']) if 'unitEvidence' in s else None
        unit_sha = s.get('unitEvidenceSHA256')
        source_sha = f['sourceSHA256']
        if digest(source) != source_sha:
            raise ValueError('DXF SHA256 mismatch')
        r = pinned_json(report, f['reportSHA256'])
        key = (s['manifestSHA256'],unit_sha)
        if source_sha in source_manifests and source_manifests[source_sha] != key:
            raise ValueError('One source must use one room manifest per admission')
        source_manifests[source_sha] = key
        cache_key = (source_sha,manifest, key)
        if cache_key not in cache:
            cache[cache_key] = areas.inspect(source,manifest,s['manifestSHA256'],unit,unit_sha)
        ar = cache[cache_key]
        matches = [row for row in ar['rooms'] if row['levelId']==f['levelId'] and row['roomId']==f['room']['id']]
        if len(matches) != 1:
            raise ValueError('Room identity not uniquely bound to admission')
        row = matches[0]
        if not row['selectedEvidenceConsistent'] or row['issues']:
            raise ValueError('Room evidence rejected: '+','.join(row['issues']))
        # Compare the complete independently replayed boundary, not merely area or an ID.
        if json.loads(json.dumps(row['boundary'])) != r['roomWallReview']['roomBoundary']:
            raise ValueError('Room boundary disagrees with wall/opening review')
        if any(row[k] != r[k] for k in ('boundarySelectionSHA256','projectionEvidenceSHA256')) or ar['unitEvidenceSHA256'] != r['unitEvidenceSHA256'] or ar['sourceSHA256'] != r['sourceSHA256']:
            raise ValueError('Room evidence and wall/opening review binding mismatch')
        labels = row['labels']
        rooms.append({'levelId':f['levelId'],'roomId':f['room']['id'],'sourceSHA256':source_sha,
                      'roomManifestSHA256':s['manifestSHA256'],'wallOpeningReportSHA256':f['reportSHA256'],
                      'boundarySelectionSHA256':row['boundarySelectionSHA256'],'projectionEvidenceSHA256':row['projectionEvidenceSHA256'],
                      'areaM2':row['boundary']['netAreaM2'],'annotatedAreaM2':labels['area']['annotatedAreaM2'],
                      'sourceNumber':labels['number']['sourceRecord']['text'],'sourceName':labels['name']['sourceRecord']['text'],
                      'designName':f['room']['name'],'labelPaths':{k:v['handlePath'] for k,v in labels.items()},
                      'candidateOnly':True})
        pairs.extend((source,report))
    # Existing authoring performs its own source, admission and native output verification.
    cli = Path(__file__).with_name('reviewed-floor-delivery.mjs')
    out.mkdir()
    try:
        prefix = [project] if previous is None else ['--revise',previous,previous_sha]
        result = subprocess.run(['node',str(cli),*map(str,[*prefix,admission,admission_sha,out/'delivery',*pairs])],check=True,capture_output=True,text=True,timeout=180)
        summary = json.loads(result.stdout)
        source_map_sha = digest(out/'delivery/source-map.json')
        object_evidence = verify_output_evidence(out/'delivery', rooms, floors)
        if digest(evidence) != evidence_sha or digest(admission) != admission_sha:
            raise ValueError('Handoff evidence changed during authoring')
        ledger = {'admissionSHA256':admission_sha,'evidenceSpecSHA256':evidence_sha,'sourceMapSHA256':source_map_sha,
                  'rooms':rooms,'objectEvidence':object_evidence,'deliveryReceipt':summary,'engineeringApproved':False,'readyForConstruction':False,
                  'coverageDenominator':None,'scope':'Explicit selected room evidence only; no inferred whole-floor coverage or approval.'}
        with (out/'area-handoff.json').open('x',encoding='utf-8') as stream:
            json.dump(ledger,stream,ensure_ascii=True,allow_nan=False,indent=2)
        return {'areaHandoffSHA256':digest(out/'area-handoff.json'),'sourceMapSHA256':source_map_sha,'rooms':len(rooms),'engineeringApproved':False}
    except BaseException:
        shutil.rmtree(out)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('project','admission','admission_sha','evidence','evidence_sha','out'):
        parser.add_argument(name)
    parser.add_argument('--previous')
    parser.add_argument('--previous-sha')
    args = parser.parse_args()
    print(json.dumps(run(**vars(args))))


if __name__ == '__main__':
    main()

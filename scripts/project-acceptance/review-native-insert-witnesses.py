"""Candidate-only finite straight INSERT witnesses from pinned metric ASCII DXF."""
import argparse
import hashlib
import io
import json
import math
from pathlib import Path

import ezdxf

EPS = 1e-7  # metres
MAX_BYTES = 32 * 1024 * 1024


def need(ok, reason):
    if not ok:
        raise ValueError(reason)


def finite_relation(reference, segment):
    a,b = reference
    length = math.dist(a,b)
    need(length > EPS, 'zero reference span')
    u,v = (b[0]-a[0])/length, (b[1]-a[1])/length
    def local(p):
        x,y = p[0]-a[0],p[1]-a[1]
        return x*u+y*v, u*y-v*x
    (s,p),(t,q) = map(local, segment)
    lo,hi = sorted((s,t))
    overlap = max(0.,min(hi,length)-max(lo,0.))
    gap = max(0.,-hi,lo-length)
    parallel = abs(p-q) <= EPS
    return {'parallel':parallel,'signedEndpointOffsetsM':[p,q],
            'signedOffsetM':(p+q)/2 if parallel else None,
            'projectedIntervalM':[lo,hi],'referenceLengthM':length,
            'projectedOverlapM':overlap,'projectedGapM':gap,
            'relation':'finite-parallel-witness' if parallel and overlap > EPS else 'unresolved'}


def review(path, sha256, handles, level, frame, offset, associations=()):
    need(all(isinstance(v, str) and v.strip() for v in (level, frame)), 'explicit level/frame required')
    need(len(offset) == 2 and all(math.isfinite(v) and abs(v) <= 1e6 for v in offset), 'invalid frame translation')
    with Path(path).open('rb') as stream:
        raw = stream.read(MAX_BYTES + 1)
    need(len(raw) <= MAX_BYTES and hashlib.sha256(raw).hexdigest() == sha256, 'source pin or size mismatch')
    source = raw.decode('utf-8-sig')
    lines = source.splitlines()
    need(len(lines) % 2 == 0, 'invalid ASCII tags')
    tags = [(int(lines[i]), lines[i+1].strip()) for i in range(0, len(lines), 2)]
    header, active = [], False
    for i, tag in enumerate(tags[:-1]):
        if tag == (0, 'SECTION'):
            active = tags[i+1] == (2, 'HEADER')
        elif tag == (0, 'ENDSEC'):
            active = False
        elif active and tag == (9, '$INSUNITS'):
            header.append(tags[i+1])
    need(len(header) == 1 and header[0] in [(70, '4'), (70, '5'), (70, '6')], 'explicit mm/cm/m required')
    unit = int(header[0][1])
    scale = {4: .001, 5: .01, 6: 1.}[unit]
    doc = ezdxf.read(io.StringIO(source, newline=None))
    need(doc.dxfversion >= 'AC1021' and doc.units == unit, 'unsupported version or units')
    audit = doc.audit()
    need(not audit.errors and not audit.fixes, 'native audit errors or repairs')
    entities = {e.dxf.handle: e for e in doc.modelspace()}
    need(len(entities) <= 20000 and 0 < len(handles) <= 128 and len(set(handles)) == len(handles), 'invalid selection or scan budget')
    need(all(h in entities and entities[h].dxftype() == 'INSERT' for h in handles), 'selected modelspace INSERT required')

    def eligible(e, inherited='0'):
        d = e.dxf
        layer = doc.layers.get(inherited if d.layer == '0' else d.layer)
        need(not (d.invisible or layer.is_off() or layer.is_frozen()), 'hidden entity')
        need((not d.is_supported('thickness') or not d.thickness) and (not d.is_supported('extrusion') or tuple(d.extrusion) == (0,0,1)), 'thick or tilted entity')
        need(not e.has_extension_dict, 'extension dictionary: clipping or other semantics unreviewed')

    def point(p):
        x,y,z = (float(v)*scale for v in p)
        need(all(math.isfinite(v) and abs(v) <= 1e6 for v in (x,y,z)) and abs(z) <= EPS, 'nonplanar or invalid point')
        result = [x+offset[0], y+offset[1]]
        need(all(abs(v) <= 1e6 for v in result), 'transformed point outside scope')
        return result

    records = []
    for h in handles:
        insert = entities[h]
        rec = {'insertHandle': h, 'blockName': insert.dxf.name, 'segments': [], 'excluded': [], 'state': 'candidate-only'}
        records.append(rec)
        try:
            eligible(insert)
            d, block = insert.dxf, insert.block()
            need(block is not None and not block.block.dxf.flags & 28 and len(block) <= 512, 'unsupported external or oversized block')
            need(insert.mcount == 1 and d.row_count == d.column_count == 1, 'array INSERT unsupported')
            need(block.units in (0, unit), 'different block units require separate review')
            need(all(math.isfinite(v) and 1e-9 <= abs(v) <= 1e6 for v in (d.xscale,d.yscale,d.zscale)) and math.isfinite(d.rotation), 'invalid transform')
            need(abs(d.insert.z*scale) <= EPS and abs(block.block.dxf.base_point.z*scale) <= EPS, 'nonplanar insertion')
            matrix = insert.matrix44()
            rec['blockUnitCode'] = block.units
            rec['transform'] = {'insert': list(d.insert), 'basePoint': list(block.block.dxf.base_point), 'scale': [d.xscale,d.yscale,d.zscale], 'rotationDegrees': d.rotation}
            for child in block:
                path = [h, child.dxf.handle]
                try:
                    eligible(child, d.layer)
                    kind = child.dxftype()
                    if kind == 'LINE':
                        pts = [child.dxf.start, child.dxf.end]
                    else:
                        need(kind == 'LWPOLYLINE' and not child.has_arc and not child.has_width and len(child) >= 2, 'unsupported child geometry (including arcs and nested INSERT)')
                        need(len(child) <= 512, 'polyline vertex budget exceeded')
                        pts = list(child.vertices_in_wcs())
                        if child.closed:
                            pts.append(pts[0])
                    need(all(abs(p.z*scale) <= EPS for p in pts), 'nonplanar child')
                    world = [point(matrix.transform(p)) for p in pts]
                    need(all(math.dist(a,b)>EPS for a,b in zip(world,world[1:])), 'zero segment')
                    need(len(rec['segments']) + len(world)-1 <= 2048, 'segment budget exceeded')
                    for i,(a,b) in enumerate(zip(world,world[1:])):
                        rec['segments'].append({'handlePath': path, 'derivedId': f'{h}/{path[1]}:{i}', 'childType': kind, 'segmentIndex': i, 'endpointsM': [a,b]})
                except (ValueError, KeyError, ezdxf.DXFError) as exc:
                    rec['excluded'].append({'handlePath': path, 'type': child.dxftype(), 'reason': str(exc)})
        except (ValueError, KeyError, ezdxf.DXFError) as exc:
            rec['excluded'].append({'handlePath': [h], 'type': 'INSERT', 'reason': str(exc)})
        if rec['excluded'] or not rec['segments']:
            rec['state'] = 'unresolved'
    relations = []
    need(isinstance(associations, (list,tuple)) and len(associations)<=256, 'association budget exceeded')
    segments = {s['derivedId']:(r,s) for r in records for s in r['segments']}
    seen = set()
    for selection in associations:
        need(isinstance(selection,(list,tuple)) and len(selection)==3 and
             all(isinstance(v,str) and v for v in selection), 'invalid association selection')
        derived, reference, role = selection
        need(role in ('wall','column','opening','frame') and (derived,reference) not in seen,
             'invalid role or duplicate association')
        seen.add((derived,reference))
        rec = {'derivedId':derived,'referenceHandle':reference,'referenceRole':role,
               'state':'unresolved','quantityEligible':False}
        relations.append(rec)
        try:
            need(derived in segments, 'missing eligible derived segment')
            parent, seg = segments[derived]
            rec.update(handlePath=seg['handlePath'],segmentM=seg['endpointsM'],parentState=parent['state'])
            need(reference in entities and entities[reference].dxftype()=='LINE', 'selected direct LINE required')
            line = entities[reference]
            eligible(line)
            ref = [point(line.dxf.start),point(line.dxf.end)]
            rec['referenceM'] = ref
            rec.update(finite_relation(ref,seg['endpointsM']))
            if rec['relation']=='finite-parallel-witness' and parent['state']=='candidate-only':
                rec['state']='candidate-only'
        except (ValueError, KeyError, ezdxf.DXFError) as exc:
            rec['reason']=str(exc)
    return {'associations':relations, 'kind': 'native-insert-witnesses/1', 'sourceSHA256': sha256, 'sourceUnitCode': unit, 'units': 'm', 'levelId': level, 'frameId': frame, 'offsetM': list(offset), 'frameStatus': 'caller-supplied-unconfirmed', 'records': records, 'candidateOnly': True, 'quantityEligible': False, 'engineeringApproved': False}


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('path'); p.add_argument('sha256'); p.add_argument('--handle', action='append', required=True)
    p.add_argument('--level', required=True); p.add_argument('--frame', required=True); p.add_argument('--offset', nargs=2, type=float, required=True)
    p.add_argument('--associate', nargs=3, action='append', default=[], metavar=('DERIVED_ID','LINE_HANDLE','ROLE'))
    a = p.parse_args()
    print(json.dumps(review(a.path,a.sha256,a.handle,a.level,a.frame,a.offset,a.associate), allow_nan=False))

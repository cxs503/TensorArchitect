"""Independent native DXF centerline receipt for fixed public RC trial; not shop drawings."""
import csv, hashlib, json, math, sys
from pathlib import Path
import ezdxf


def need(ok, msg):
    if not ok:
        raise ValueError(msg)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main(folder):
    p = Path(folder)
    receipt = json.loads((p/'receipt.json').read_text())
    for name, digest in receipt['files'].items():
        need(sha(p/name) == digest, 'stale '+name)
    geo = json.loads((p/'candidate-geometry.json').read_text())
    need(geo['trialHash'] == receipt['trialHash'] and not geo['engineeringApproved'], 'candidate identity')
    with (p/'candidate-quantity.csv').open(encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    def key(r): return (r['memberId'], r['barId'])
    quantities = {key(r):r for r in rows}
    need(len(quantities) == len(rows), 'duplicate bar')
    expected = {}
    doc = ezdxf.new('R2013'); doc.units = 4
    for layer in ('TRIAL_LONGITUDINAL','TRIAL_HOOP','TRIAL_REVIEW'):
        doc.layers.new(layer)
    doc.appids.new('TA_TRIAL'); msp = doc.modelspace()
    def place(member, u, v, t):
        return tuple(o+u*x+v*y+t*z for o,x,y,z in zip(member['originMm'], *(member['axes'][k] for k in ('x','y','z'))))
    max_mass_error = 0.; total_mass = 0.
    def add(member, bar, points, diameter, length, hoop):
        nonlocal max_mass_error, total_mass
        k = (member['memberId'],bar); q = quantities.pop(k)
        need(q['trialSHA256']==geo['trialHash'] and q['actionSHA256']==member['actionHash'] and q['objectId']==member['objectId'], 'bar provenance')
        mass = math.pi*(diameter/2)**2*length*7850/1e9
        err = abs(mass-float(q['mass_kg'])); max_mass_error = max(err,max_mass_error); total_mass += mass
        need(err < 1e-9 and abs(length-float(q['length_mm'])) < 1e-8 and diameter==float(q['diameter_mm']), 'quantity mismatch')
        if hoop:
            e=msp.add_polyline3d(points,close=True,dxfattribs={'layer':'TRIAL_HOOP'})
        else:
            e=msp.add_line(*points,dxfattribs={'layer':'TRIAL_LONGITUDINAL'})
        e.set_xdata('TA_TRIAL',[(1000,k[0]),(1000,k[1]),(1000,member['objectId']),(1000,geo['trialHash']),(1000,member['actionHash'])])
        expected[k]=(points,hoop,member['objectId'],member['actionHash'])
    # Rounded square centerline: 330 mm spans, 20 mm corner radius. Nominal analytic length, not faceted length.
    ring=geo['ring']; ring_length=4*(330-40)+2*math.pi*20
    need(abs(ring_length-ring['centerlineLengthMm'])<1e-9,'ring length')
    for member in geo['members']:
        for b in member['longitudinal']:
            pts=[tuple(b['startMm']),tuple(b['endMm'])]; add(member,b['id'],pts,b['diameterMm'],math.dist(*pts),False)
        for i,t in enumerate(member['stationsMm']):
            pts=[place(member,u,v,t) for u,v in ring['centerlineMm']]; add(member,f'H{i+1}',pts,ring['diameterMm'],ring_length,True)
    need(not quantities and abs(total_mass-receipt['totalNominalMassKg'])<1e-8,'total/coverage mismatch')
    msp.add_text('PUBLIC SYNTHETIC TRIAL - NOT FOR CONSTRUCTION',dxfattribs={'height':100,'layer':'TRIAL_REVIEW'})
    original=p/'candidate-centerlines.dxf'
    if not original.exists(): doc.saveas(original)
    def receive(file):
        drawing=ezdxf.readfile(file); need(drawing.units==4 and not drawing.audit().errors,'DXF units or audit'); seen=set(); err=0.
        for e in drawing.modelspace().query('LINE POLYLINE'):
            data=[v.value for v in e.get_xdata('TA_TRIAL')]; k=tuple(data[:2]); need(k in expected and k not in seen,'unknown or duplicate CAD bar'); seen.add(k)
            pts,hoop,host,action=expected[k]; need(data[2:]==[host,geo['trialHash'],action],'CAD provenance')
            need((e.dxftype()=='POLYLINE')==hoop and (not hoop or e.is_closed),'CAD entity type')
            actual=[tuple(v.dxf.location) for v in e.vertices] if hoop else [tuple(e.dxf.start),tuple(e.dxf.end)]
            need(len(actual)==len(pts),'CAD vertex count'); err=max(err,max(math.dist(a,b) for a,b in zip(actual,pts)))
        need(seen==set(expected) and err<1e-8,'CAD coverage or position'); return drawing,err
    reread, error=receive(original); reread.modelspace().add_text('Independent receiving review only',dxfattribs={'height':80,'layer':'TRIAL_REVIEW'})
    review=p/'candidate-centerlines-review.dxf'
    if not review.exists(): reread.saveas(review)
    checked, error2=receive(review); need(any(e.dxf.text=='Independent receiving review only' for e in checked.modelspace().query('TEXT')),'review edit missing')
    # Actual negative: delete one bar from a copy, not the original.
    bad=ezdxf.new('R2013'); bad.units=4; bad.appids.new('TA_TRIAL'); first=next(iter(doc.modelspace().query('LINE'))); clone=bad.modelspace().add_line(first.dxf.start,first.dxf.end); clone.set_xdata('TA_TRIAL',first.get_xdata('TA_TRIAL')); badfile=p/'candidate-centerlines-negative.dxf'; bad.saveas(badfile)
    try: receive(badfile)
    except ValueError as e: negative=str(e)
    else: raise ValueError('missing bar accepted')
    result={'entities':len(expected),'maxCoordinateErrorMm':max(error,error2),'maxBarMassErrorKg':max_mass_error,'totalNominalMassKg':total_mass,'originalSHA256':sha(original),'reviewSHA256':sha(review),'negativeSHA256':sha(badfile),'missingBarRejected':negative,'limitations':'Editable native 3D centerlines only; not solid IFC, coordinated cages, fabricated bars, detailed CAD sheets or engineering acceptance.'}
    (p/'cad-receipt.json').write_text(json.dumps(result,indent=2)+'\n'); print(json.dumps(result,indent=2))


if __name__=='__main__':
    main(sys.argv[1])

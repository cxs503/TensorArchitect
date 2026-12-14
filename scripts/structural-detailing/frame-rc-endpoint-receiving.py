"""Public synthetic candidate: terminal SECTION steel forces, not tip forces or anchorage design."""
import csv, hashlib, json, math, os, sys, tempfile
from pathlib import Path
import ezdxf
import numpy as np


def need(ok, message):
    if not ok:
        raise ValueError(message)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def run(root, out, expected):
    need(not out.exists(), 'new output required')
    def read(name, digest):
        p = root / name
        need(sha(p) == digest, 'stale or modified ' + name)
        return json.loads(p.read_bytes())
    receipt = read('receiving/receipt.json', expected)
    draft = read('feedback/draft.json', receipt['draftSHA256'])
    c = read('result/candidate.json', receipt['candidateSHA256'])
    a = read('feedback/offset-transformed.json', receipt['analysisSHA256'])
    g = read('trial/candidate-geometry.json', draft['pins']['trial/candidate-geometry.json'])
    cs, ans = receipt['candidateSHA256'], receipt['analysisSHA256']
    need(receipt['independentAcceptance'] is True and all(x['engineeringApproved'] is False and x['readyForConstruction'] is False for x in (receipt, draft, c, a, g)) and c['adoptionAllowed'] is False and receipt['adoptionAllowed'] is False, 'candidate status')
    need(c['sourceModelSHA256'] == a['sourceModelHash'] == g['sourceModelSHA256'] == draft['sourceModelSHA256'] and a['sourceRevision'] == g['sourceRevision'] and draft['analysisSHA256'] == ans and draft['pins']['result/candidate.json'] == cs, 'version binding')
    p = root / 'feedback/section-recheck.csv'
    need(sha(p) == draft['files']['section-recheck.csv'], 'section table digest')
    with p.open(encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    nodes = {n['id']: np.array(n['position'])*1000 for n in a['input']['nodes']}
    members = {m['id']: m for m in a['input']['members']}
    geom = {m['memberId']: m for m in g['members']}
    cases = {s['selection']['id']: {m['id']: m for m in s['members']} for s in a['loadCases']+a['combinations']}
    need(len(nodes)==80 and len(members)==len(geom)==160 and len(c['chains'])==192 and set(cases)=={'G','X','GX'}, 'fixed sample scope')
    index = {}
    for r in rows:
        key = (r['memberId'], r['caseId'], float(r['station_m']))
        need(key not in index and r['candidateSHA256']==cs and r['analysisSHA256']==ans and 0<=float(r['scaledResidual'])<=1e-8, 'stale/duplicate/invalid witness')
        index[key] = r
    need(len(index)==6240, 'incomplete witness table')
    for case, mm in cases.items():
        for mid, m in mm.items():
            need(len(m['samples'])==13, 'station count')
            for s in m['samples']:
                r = index[mid,case,s['x']]
                need(r['objectId']==m['objectId'] and all(float(r[k])==s[k] for k in ('N','Vy','Vz','T','My','Mz')), 'action replay mismatch')
    steel = g['section']['steel']; E, fy = steel['modulusMPa'], steel['yieldMPa']
    mapped, ends, forces = set(), [], []
    maxerr=0.; maxgap=0.
    # Independent 3x3 Gauss integration on the existing equivalent steel rectangle.
    q,w = np.polynomial.legendre.leggauss(3)
    for ch in c['chains']:
        start,end = (np.array(ch[k],float) for k in ('startMm','endMm'))
        axis = end-start; L=np.linalg.norm(axis); axis/=L
        need(abs(L-ch['lengthMm'])<1e-7 and ch['diameterMm']==20, 'chain geometry')
        hosts=[]
        for mid,bid in ch['sources']:
            need((mid,bid) not in mapped, 'duplicate host/bar')
            mapped.add((mid,bid)); m=members[mid]; gm=geom[mid]
            patch=next(p for p in c['sectionPatchesByMember'][mid] if p['id']==bid)
            orig=np.array(gm['originMm']); x,y,z=(np.array(gm['axes'][k]) for k in 'xyz')
            need(m['objectId']==gm['objectId'] and abs(abs(axis@z)-1)<1e-10 and abs((start-orig)@x-patch['xMm'])<1e-7 and abs((start-orig)@y-patch['yMm'])<1e-7, 'section/axis mapping')
            need(abs(patch['widthMm']*patch['depthMm']-math.pi*100)<1e-8, 'steel area')
            for node in (m['from'],m['to']):
                need(np.linalg.norm(nodes[node]-orig-((nodes[node]-orig)@z)*z)<1e-7, 'host axis')
            hosts.append((mid,bid,patch))
        for side,tip,sign in [('start',start,1),('end',end,-1)]:
            # Select terminal section from actual geometry, not list ordering or node names.
            near=[]
            for mid,bid,patch in hosts:
                m=members[mid]
                for i,node in enumerate((m['from'],m['to'])):
                    delta=float((tip-nodes[node])@axis)*sign
                    if 0<=delta<=20.0000001:
                        near.append((mid,bid,patch,i,node,delta))
            need(len(near)==1, 'ambiguous terminal section')
            mid,bid,patch,i,node,gap=near[0]; maxgap=max(maxgap,gap)
            gm=geom[mid]; z=np.array(gm['axes']['z']); origin=nodes[node]
            plane=tip-((tip-origin)@z)*z
            eid=ch['id']+'-'+side; vals=[]
            for case,mm in sorted(cases.items()):
                m=mm[mid]; s=m['samples'][0 if i==0 else -1]; r=index[mid,case,s['x']]
                e,gx,gy=(float(r[k]) for k in ('strain','gx_per_mm','gy_per_mm'))
                x,y,b,h=(patch[k] for k in ('xMm','yMm','widthMm','depthMm'))
                center=e+gx*x+gy*y
                need(abs(center)+abs(gx)*b/2+abs(gy)*h/2<fy/E, 'nonelastic patch: unsupported')
                F=E*center*b*h
                ref=sum(w[j]*w[k]*max(-fy,min(fy,E*(e+gx*(x+q[j]*b/2)+gy*(y+q[k]*h/2))))*b*h/4 for j in range(3) for k in range(3))
                maxerr=max(maxerr,abs(F-ref)); need(abs(F-ref)<1e-8, 'independent patch force mismatch')
                vals.append(F)
                forces.append(dict(endpoint=eid,case=case,member=mid,objectId=members[mid]['objectId'],node=node,station_m=s['x'],bar=bid,compressionPositiveForceN=F,independentForceN=ref,sectionWitnessSHA256=r['sectionInputSHA256'],candidateSHA256=cs,analysisSHA256=ans))
            ends.append(dict(endpoint=eid,chain=ch['id'],member=mid,node=node,bar=bid,level_mm=float(origin[2]),x_mm=float(tip[0]),y_mm=float(tip[1]),z_mm=float(tip[2]),plane_x_mm=float(plane[0]),plane_y_mm=float(plane[1]),plane_z_mm=float(plane[2]),tipToSection_mm=gap,maxTensionN=max(0,-min(vals)),maxCompressionN=max(0,max(vals)),chainLength_mm=L,anchorage='UNRESOLVED',candidateSHA256=cs,analysisSHA256=ans))
    need(len(mapped)==640 and len(ends)==384 and len(forces)==1152 and len({r['endpoint'] for r in ends})==384, 'endpoint coverage')
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        d=Path(tmp)/'result'; d.mkdir()
        for name,data in [('endpoints.csv',ends),('section-forces.csv',forces)]:
            with (d/name).open('w',newline='',encoding='utf-8') as f:
                writer=csv.DictWriter(f,fieldnames=list(data[0]));writer.writeheader();writer.writerows(data)
        cad_count=0; levels=sorted({float(v[2]) for v in nodes.values()})
        for level in levels:
            subset=[e for e in ends if e['level_mm']==level]
            doc=ezdxf.new('R2013');doc.units=4;doc.appids.new('TAEND');ms=doc.modelspace()
            for layer in ('SECTION_TIP','NODE','REVIEW'):
                doc.layers.new(layer)
            for nid,v in nodes.items():
                if v[2]==level: ms.add_point(v,dxfattribs={'layer':'NODE'}); ms.add_text(nid,dxfattribs={'height':80,'insert':v,'layer':'NODE'})
            for e in subset:
                entity=ms.add_line(tuple(e[k] for k in ('plane_x_mm','plane_y_mm','plane_z_mm')),tuple(e[k] for k in ('x_mm','y_mm','z_mm')),dxfattribs={'layer':'SECTION_TIP'})
                entity.set_xdata('TAEND',[(1000,e['endpoint']),(1000,cs),(1000,ans)])
            ms.add_text('SYNTHETIC REVIEW ONLY - ANCHORAGE UNRESOLVED',dxfattribs={'height':100,'insert':(14000,13000,level),'layer':'REVIEW'})
            name='level-'+str(int(level))
            doc.saveas(d/(name+'.dxf'))
            def check(path):
                read=ezdxf.readfile(path); need(not read.audit().errors,'CAD audit')
                lines=list(read.modelspace().query('LINE[layer=="SECTION_TIP"]'));lookup={e['endpoint']:e for e in subset}
                for ent in lines:
                    eid,csha,asha=[v.value for v in ent.get_xdata('TAEND')];e=lookup.pop(eid)
                    need(csha==cs and asha==ans and np.allclose(ent.dxf.start,[e[k] for k in ('plane_x_mm','plane_y_mm','plane_z_mm')],rtol=0,atol=1e-7) and np.allclose(ent.dxf.end,[e[k] for k in ('x_mm','y_mm','z_mm')],rtol=0,atol=1e-7),'CAD version/geometry')
                need(not lookup,'CAD missing endpoint');return read,len(lines)
            read,n=check(d/(name+'.dxf'));cad_count+=n
            read.modelspace().add_text('REVIEW COPY',dxfattribs={'height':90,'insert':(14000,12700,level),'layer':'REVIEW'});read.saveas(d/(name+'-review.dxf'));check(d/(name+'-review.dxf'))
        need(cad_count==384,'CAD total')
        summary=dict(candidateSHA256=cs,analysisSHA256=ans,sourceReceiptSHA256=expected,sectionRowsChecked=len(index),endpoints=len(ends),forceRows=len(forces),nodesWithEndpoints=len({e['node'] for e in ends}),levels=levels,maximumTipToSectionMm=maxgap,maximumTensionN=max(e['maxTensionN'] for e in ends),maximumCompressionN=max(e['maxCompressionN'] for e in ends),maximumIndependentForceDifferenceN=maxerr,cadLines=cad_count,allAnchorageUnresolved=True,adoptionAllowed=False,engineeringApproved=False,readyForConstruction=False,realProjectCoverageDenominator=None,limitations='Elastic equivalent rectangular steel patch force at analysis terminal SECTION, not actual bar tip or bond demand proof. No bond/anchorage, splice, joint transfer, stock, wall/slab/foundation or code approval. DXF review marks, not construction drawings.',files={p.name:sha(p) for p in sorted(d.iterdir())})
        (d/'receipt.json').write_text(json.dumps(summary,indent=2)+'\n');os.rename(d,out)
    print(json.dumps(summary,indent=2))


if __name__=='__main__':
    run(Path(sys.argv[1]),Path(sys.argv[2]),sys.argv[3])

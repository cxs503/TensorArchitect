"""Independent native CAD readback and version rejection; run from archive root."""
import json,math,hashlib,sys,copy
from pathlib import Path
from collections import Counter,defaultdict
import numpy as np
import ezdxf
I,O=map(Path,sys.argv[1:]);load=lambda p:json.loads(p.read_text());sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();r=load(O/'tee-receipt.json');ref=load(O/'mesh.json');base=load(I/'model.json');calc=load(I/'calculation.json')['results'];co={x['id']:x for x in load(I/'supply-coefficients.json')};C={x['objectId']:x for x in calc['components']};checks=[]
def ck(cond,label):
    if not cond:raise ValueError(label)
    checks.append(label)
def near(a,b,label):ck(math.isclose(a,b,abs_tol=1e-10,rel_tol=1e-10),label)
def verify_versions(rec):
    for f,k in [('model.json','sourceModelSHA256'),('calculation.json','sourceCalculationSHA256'),('input.json','sourceInputSHA256')]:ck(sha(I/f)==rec[k],k)
    ck(rec['sourceThermalInputSHA256']==calc['association']['inputSHA256'],'thermal version');ck(rec['sourceProjectSHA256']==calc['association']['projectSHA256'],'project version')
verify_versions(r)
def read_faces(path):
    doc=ezdxf.readfile(path);ck(not doc.audit().errors,'DXF audit');ck(doc.units==6,'metres');m=doc.modelspace();g=defaultdict(list)
    for ent in m.query('3DFACE'):
        v=[tuple(round(float(a),10) for a in ent.dxf.get(f'vtx{i}')) for i in range(4)];ck(v[2]==v[3],'triangle representation');g[ent.dxf.layer].append(v[:3])
    ck([e.dxf.text for e in m.query('TEXT')]==['CANDIDATE ONLY '+r['sourceThermalInputSHA256']],'CAD version');return dict(g)
def receive(path):
    g=read_faces(path);ck(set(g)==set(ref),'part identity');
    for k,faces in g.items():ck(Counter(tuple(map(tuple,f)) for f in faces)==Counter(tuple(map(tuple,f)) for f in ref[k]),'CAD exact geometry '+k)
    return g
g=receive(O/'tee-material-3D.dxf');ctr=np.array(r['centerM']);vol={};portareas={}
# independent divergence theorem using surface centroid and area vector, manifold edges in native file
for k,faces in g.items():
    edge=Counter();v=0
    for f in faces:
        a,b,c=np.array(f);A=np.cross(b-a,c-a)/2;v+=float(A@((a+b+c)/3-ctr))/3
        for u,w in zip(f,[f[1],f[2],f[0]]):edge[tuple(sorted((u,w)))]+=1
    ck(set(edge.values())=={2},'material manifold '+k);near(v,r['volumesM3'][k],'CAD material volume '+k);vol[k]=v
for p in r['ports']:
    pos=np.array(p['positionM']);n=np.array(p['outwardNormal']);a=int(np.argmax(abs(n)));u=1-a;ring=p['outerWidthM']*p['outerHeightM']-p['innerWidthM']*p['innerHeightM'];peer=p['sourceObjectId'];ck(np.array_equal(n,-np.array(p['peerOutwardNormal'])),'opposed normals '+peer);ck(p['sourceObjectSHA256']==C[peer]['objectSHA256'],'bound object '+peer)
    areas=[]
    for k in ['TEE-SUPPLY-001',peer]:
        area=0
        for f in g[k]:
            xyz=np.array(f);on=np.max(abs(xyz[:,a]-pos[a]))<1e-9
            if on:
                # A face on the port plane must be in the rim, never close the internal opening.
                mid=xyz.mean(0);ck(abs(mid[u]-pos[u])>=p['innerWidthM']/2-1e-9 or abs(mid[2]-pos[2])>=p['innerHeightM']/2-1e-9,'open bore '+k)
                area+=np.linalg.norm(np.cross(xyz[1]-xyz[0],xyz[2]-xyz[0]))/2
        near(area,ring,'port rim '+k+' '+peer);areas.append(area)
    portareas[p['portId']]=areas
for v in r['hydraulics']:
    k=co[v['objectId']];q=v['flowM3S'];c=C[v['objectId']];near(q,c['flowM3S'],'flow '+v['objectId']);near(v['trimmedStraightLengthM']+v['teeAxisLengthM'],k['lengthM'],'axis length closure');near(v['straightLossPa']+v['teeAllocationLossPa']+v['upstreamElbowLossPa'],c['lossPa'],'pressure closure');near((k['darcyFactor']*k['lengthM']/k['hydraulicDiameterM']+k['localK'])*k['densityKgM3']*(q/k['innerAreaM2'])**2/2,c['lossPa'],'independent Darcy + K')
near(r['hydraulics'][0]['flowM3S'],sum(v['flowM3S'] for v in r['hydraulics'][1:]),'flow conservation')
# 2D node check: actual plan port centers and IDs; only a detail, not a full sheet.
d=ezdxf.readfile(O/'tee-node-plan.dxf');ck(not d.audit().errors,'plan audit');m=d.modelspace();ck({e.dxf.text for e in m.query('TEXT') if e.dxf.layer=='PORTS'}=={p['portId'] for p in r['ports']},'plan port identities');ck({tuple(round(v,9) for v in tuple(e.dxf.center)[:2]) for e in m.query('CIRCLE')}=={tuple(round(v,9) for v in p['positionM'][:2]) for p in r['ports']},'plan port centers')
# Actual CAD edits saved/reopened; separate negative artifacts; no valid receipt accepted.
neg=[]
for mode in ['vertex','identity','version']:
    d=ezdxf.readfile(O/'tee-material-3D.dxf');m=d.modelspace();e=m.query('3DFACE')[0]
    if mode=='vertex':e.dxf.vtx0=e.dxf.vtx0+(0.005,0,0)
    if mode=='identity':e.dxf.layer='0'
    if mode=='version':m.query('TEXT')[0].dxf.text='CANDIDATE ONLY '+'0'*64
    path=O/f'negative-{mode}.dxf';d.saveas(path)
    try:receive(path)
    except ValueError as e:neg.append({'mode':mode,'rejection':str(e)})
    else:raise AssertionError('tamper accepted')
for key in ['sourceModelSHA256','sourceCalculationSHA256','sourceInputSHA256']:
    bad=copy.deepcopy(r);bad[key]='0'*64
    try:verify_versions(bad)
    except ValueError as e:neg.append({'mode':key,'rejection':str(e)})
    else:raise AssertionError('stale receipt accepted')
report={'status':'candidate-only','nativeMaterialVolumeM3':vol,'portRimAreasM2':portareas,'nativeTriangles':sum(map(len,g.values())),'checksExecutedIncludingNegativeAttempts':len(checks),'negativeRejections':neg,'installationApproved':False};(O/'independent-audit.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2))

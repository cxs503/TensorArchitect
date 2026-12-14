"""WP-011 public frame joint topology receipt. No rebar changes or design approval."""
import csv, hashlib, itertools, json, math, sys, tempfile
from pathlib import Path
import ezdxf
import numpy as np
from scipy.optimize import linear_sum_assignment

PINS = {'analysis/calculation-4.json':'f930b159cab115239e2014e70da02d9152c33d0a7a59dc5d9d8be748ec82f8c3',
        'trial/receipt.json':'6737ce8860815564f67b9f8c0f01ddbb9c130cccba69f7cfd7de542867ae352c',
        'joint/receipt.json':'dc8ab981fb05b9c047d332f17d7e3dfef4748b07e9df5f42dd780f604b0ab993'}
TOL=1e-7

def need(ok,msg):
    if not ok: raise ValueError(msg)

def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def obj(p): return json.loads(p.read_text())
def rows(p):
    with p.open(newline='',encoding='utf-8-sig') as f: return list(csv.DictReader(f))
def write(p,data):
    need(bool(data),'empty table')
    with p.open('w',newline='',encoding='utf-8') as f:
        w=csv.DictWriter(f,fieldnames=list(data[0])); w.writeheader(); w.writerows(data)
    need(rows(p)==[{k:str(v) for k,v in r.items()} for r in data],'table readback')
def xyz(p): return dict(zip(('xMm','yMm','zMm'),map(float,p)))

def run(root,out):
    root,out=Path(root),Path(out); need(not out.exists(),'output exists')
    for n,h in PINS.items(): need(sha(root/n)==h,'wrong pin '+n)
    c=obj(root/'analysis/calculation-4.json'); t=obj(root/'trial/receipt.json'); j=obj(root/'joint/receipt.json')
    for n,h in t['files'].items(): need(sha(root/'trial'/n)==h,'wrong trial file '+n)
    need(sha(root/'joint/joint-issues.csv')==j['files']['joint-issues.csv'],'wrong joint table')
    g=obj(root/'trial/candidate-geometry.json')
    need(c['sourceRevision']==g['sourceRevision']==1 and c['sourceModelHash']==g['sourceModelSHA256']==j['sourceModelSHA256']==t['sourceModelSHA256'] and g['trialHash']==j['trialSHA256']==t['trialHash'] and j['sourceReceiptSHA256']==PINS['trial/receipt.json'] and all(x['engineeringApproved'] is False for x in (c,g,j,t)), 'version/status')
    nodes={n['id']:np.asarray(n['position'])*1000 for n in c['input']['nodes']}
    ms={m['id']:m for m in c['input']['members']}; gs={m['memberId']:m for m in g['members']}
    need(len(nodes)==80 and len(ms)==len(gs)==160 and ms.keys()==gs.keys(),'topology coverage')
    incident={k:[] for k in nodes}; ends={}; bybar={}; max_ref=0.
    for mid,m in ms.items():
        h=gs[mid]; need(h['objectId']==m['objectId'],'host mismatch')
        a,b=nodes[m['from']],nodes[m['to']]; d=(b-a)/np.linalg.norm(b-a)
        need(np.linalg.norm(np.asarray(h['axes']['z'])-d)<TOL,'axis mismatch')
        for nid,sign in ((m['from'],1),(m['to'],-1)):
            incident[nid].append((mid,sign*d))
            for bar in h['longitudinal']:
                bid=bar['id']; p=np.asarray(bar['startMm' if sign==1 else 'endMm']); q=np.asarray(bar['endMm' if sign==1 else 'startMm']); u=sign*d
                offset=p-nodes[nid]; setback=float(offset@u); transverse=offset-setback*u
                # Independent endpoint distance/axis via scalar Euclidean geometry.
                ref=math.dist(p,nodes[nid])**2-math.dist(transverse,np.zeros(3))**2
                max_ref=max(max_ref,abs(math.sqrt(max(0,ref))-setback))
                need(abs(setback-20)<TOL and np.linalg.norm((q-p)/np.linalg.norm(q-p)-u)<TOL,'end geometry')
                key=(nid,mid,bid); need(key not in ends,'duplicate end'); ends[key]=(p,transverse,setback)
                bybar[(mid,bid)]=bar
    node_rows=[]; continuations=[]; terminals=[]; issue_rows=[]; matched=set(); issues_by={n:[] for n in nodes}; bars_by={m:set([b['id'] for b in gs[m]['longitudinal']]+[f'H{i+1}' for i in range(len(gs[m]['stationsMm']))]) for m in ms}
    for k,r in enumerate(rows(root/'joint/joint-issues.csv'),1):
        a,b=r['memberA'],r['memberB']; need(a!=b and r['hostA']==ms[a]['objectId'] and r['hostB']==ms[b]['objectId'] and r['barA'] in bars_by[a] and r['barB'] in bars_by[b],'issue identity')
        shared={ms[a]['from'],ms[a]['to']} & {ms[b]['from'],ms[b]['to']}
        need(len(shared)==1,'issue not at unique shared analysis node'); n=shared.pop(); p=np.array([float(r['a'+axis]) for axis in 'xyz']); q=np.array([float(r['b'+axis]) for axis in 'xyz']); need(np.isfinite(p).all() and np.isfinite(q).all(),'witness')
        # A coordinate-based check independent of member/node ID intersection, fixed 400mm square joint neighborhood.
        near=[nid for nid,v in nodes.items() if np.max(np.abs(p-v))<=200+TOL and np.max(np.abs(q-v))<=200+TOL]
        need(near==[n],'geometric witness disagrees with topology'); issues_by[n].append(k)
        issue_rows.append({'issueId':k,'nodeId':n,**r})
    for nid,inc in incident.items():
        pairs=0; c0=len(continuations)
        for (a,u),(b,v) in itertools.combinations(inc,2):
            if np.linalg.norm(u+v)>TOL: continue
            pairs+=1
            ka=[(nid,a,z['id']) for z in gs[a]['longitudinal']]; kb=[(nid,b,z['id']) for z in gs[b]['longitudinal']]
            costs=np.array([[np.linalg.norm(ends[x][1]-ends[y][1]) for y in kb] for x in ka]); ii,jj=linear_sum_assignment(costs)
            for i,k in zip(ii,jj):
                x,y=ka[i],kb[k]; p,off,s=ends[x]; q,_,t=ends[y]; dist=float(np.linalg.norm(p-q)); transverse=float(costs[i,k]); gap=s+t
                # Unique exact transverse match, independently checked against all alternatives.
                need(transverse<TOL and sum(costs[i,:]<TOL)==1 and sum(costs[:,k]<TOL)==1 and abs(dist-gap)<TOL and x not in matched and y not in matched,'ambiguous continuation')
                matched.update((x,y)); continuations.append({'nodeId':nid,'memberA':a,'barA':x[2],'memberB':b,'barB':y[2],'transverseOffsetMm':transverse,'endGapMm':gap,'centerlineEndDistanceMm':dist,'status':'unconnected-collinear-ends','ax':float(p[0]),'ay':float(p[1]),'az':float(p[2]),'bx':float(q[0]),'by':float(q[1]),'bz':float(q[2])})
        ts=[k for k in ends if k[0]==nid and k not in matched]
        for k in ts: terminals.append({'nodeId':nid,'memberId':k[1],'barId':k[2],'setbackMm':ends[k][2],**xyz(ends[k][0]),'status':'termination-detail-unresolved'})
        node_rows.append({'nodeId':nid,**xyz(nodes[nid]),'incidentMembers':len(inc),'oppositeMemberPairs':pairs,'collinearBarPairs':len(continuations)-c0,'unmatchedBarEnds':len(ts),'overlapWitnesses':len(issues_by[nid]),'status':'joint-design-unresolved'})
    need(len(ends)==1280 and 2*len(continuations)+len(terminals)==len(ends) and sum(r['incidentMembers'] for r in node_rows)==320 and len(issue_rows)==j['issues'],'coverage partition')
    need(max_ref<TOL,'independent end check')
    # CAD diagnostic: distinct joint nodes and actual straight-bar discontinuity segments; no new bars.
    doc=ezdxf.new('R2013'); doc.units=4; doc.appids.new('TA_NODE'); model=doc.modelspace()
    for layer in ('UNRESOLVED_NODE','DISCONTINUITY_WITNESS'): doc.layers.new(layer)
    for r in node_rows:
        e=model.add_point([r[k] for k in ('xMm','yMm','zMm')],dxfattribs={'layer':'UNRESOLVED_NODE'}); e.set_xdata('TA_NODE',[(1000,r['nodeId']),(1000,g['trialHash'])])
    for r in continuations:
        e=model.add_line([r['a'+k] for k in 'xyz'],[r['b'+k] for k in 'xyz'],dxfattribs={'layer':'DISCONTINUITY_WITNESS'}); e.set_xdata('TA_NODE',[(1000,r[k]) for k in ('nodeId','memberA','barA','memberB','barB')]+[(1000,g['trialHash'])])
    def check(path):
        d=ezdxf.readfile(path); need(d.units==4 and not d.audit().errors,'CAD audit'); p=list(d.modelspace().query('POINT')); l=list(d.modelspace().query('LINE')); need(len(p)==len(node_rows) and len(l)==len(continuations),'CAD coverage')
        for e,r in zip(p,node_rows): need(math.dist(e.dxf.location,[r[k] for k in ('xMm','yMm','zMm')])<TOL and [v.value for v in e.get_xdata('TA_NODE')]==[r['nodeId'],g['trialHash']],'CAD node')
        for e,r in zip(l,continuations): need(math.dist(e.dxf.start,[r['a'+k] for k in 'xyz'])<TOL and math.dist(e.dxf.end,[r['b'+k] for k in 'xyz'])<TOL and [v.value for v in e.get_xdata('TA_NODE')]==[r[k] for k in ('nodeId','memberA','barA','memberB','barB')]+[g['trialHash']],'CAD gap')
        return d
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        p=Path(tmp)/'result';p.mkdir()
        for name,data in [('nodes.csv',node_rows),('collinear-discontinuities.csv',continuations),('terminations.csv',terminals),('issues-by-node.csv',issue_rows)]: write(p/name,data)
        doc.saveas(p/'node-review.dxf'); d=check(p/'node-review.dxf');d.modelspace().add_text('PUBLIC SYNTHETIC REVIEW - NOT FOR CONSTRUCTION',dxfattribs={'height':100});d.saveas(p/'node-review-edited.dxf');check(p/'node-review-edited.dxf')
        result={'sourcePins':PINS,'sourceModelSHA256':g['sourceModelSHA256'],'trialSHA256':g['trialHash'],'nodes':len(nodes),'members':len(ms),'longitudinalEnds':len(ends),'collinearBarPairs':len(continuations),'unmatchedEnds':len(terminals),'nodesWithOverlaps':sum(bool(v) for v in issues_by.values()),'overlapsMapped':len(issue_rows),'minEndGapMm':min(r['endGapMm'] for r in continuations),'maxEndGapMm':max(r['endGapMm'] for r in continuations),'maxIndependentSetbackErrorMm':max_ref,'cadReadback':{'nodes':len(node_rows),'gapWitnesses':len(continuations),'editedReopened':True},'engineeringApproved':False,'adoptionAllowed':False,'limitations':'Diagnostic fixed axis-aligned public frame only; gap is not anchorage length, matching is not continuity or approved splice; no rebar modification, design or solid IFC; actual project denominator unknown.','files':{f.name:sha(f) for f in p.iterdir()}}
        (p/'receipt.json').write_text(json.dumps(result,indent=2)+'\n');p.rename(out)
    print(json.dumps(result,indent=2))

if __name__=='__main__': run(*sys.argv[1:])

import csv, io, json, zipfile, hashlib, sys
from decimal import Decimal as D
from pathlib import Path
TOL=D('1e-8')
def readj(z,n): return json.loads(z.read(n),parse_float=D)
def csvrows(z,n): return list(csv.DictReader(io.StringIO(z.read(n).decode('utf-8-sig'))))
def same(a,b):
    assert (a is None)==(b is None),(a,b)
    if a is not None: assert abs(D(a)-D(b))<=TOL,(a,b)
def val(s):return None if s=='' else D(s)
def rate(x):return None if x is None else D(x['value'])
def audit(z):
    summary=readj(z,'finish-cost-stage/summary.json'); rooms={}; count=0; maxerr=D(0); known=D(0); missing=0
    for sr in summary['rows']:
        tid=sr['taskId']; root='tasks/'+tid+'/'; d=readj(z,root+'resolved-input.json'); p=d['project']; a=p['bim']['authoring']; h=d['horizontalFinish']; w=d['wallFinish']; sel=h['selections'][0]; sid=sel['spaceId']; assert sid==w['spaceId']==sr['spaceId']; assert p['id']==summary['projectId'] and p['revision']==summary['projectRevision']==h['expectedRevision']==w['expectedRevision']; assert h['expectedProjectSHA256']==w['expectedProjectSHA256']==summary['projectSHA256']; r=next(x for x in a['rooms'] if x['id']==sid); q=r['profile']; assert not r['holes'] and not r['extraHoles'] and not a['slabs']; assert not sel['floor']['exclusions'] and not sel['ceiling']['exclusions']; area=abs(sum(D(x[0])*D(y[1])-D(x[1])*D(y[0]) for x,y in zip(q,q[1:]+q[:1])))/2
        expected={};
        for label,k in [('楼地面','floor'),('吊顶','ceiling')]: expected[('horizontal',label)]=(area,rate(sel[k]['rate']))
        walls={x['id']:x for x in a['walls']}; nodes={x['id']:x for x in a['nodes']}; height=D(w['topM'])-D(w['bottomM']);
        for e in w['edges']:
            wall=walls[e['wallId']]; i=e['edgeIndex']; x,y=q[i],q[(i+1)%len(q)]; length=((D(x[0])-D(y[0]))**2+(D(x[1])-D(y[1]))**2).sqrt(); s,t=nodes[wall['startNodeId']],nodes[wall['endNodeId']]; axis=((D(s['x'])-D(t['x']))**2+(D(s['y'])-D(t['y']))**2).sqrt();same(length,axis); skirt=D(e['skirtingHeightM']); opens=[o for o in a['openings'] if o['wallId']==wall['id'] and o['phase']!='demolished']; assert len(opens)<=1
            opening_area=D(0); reveal=D(0)
            for o in opens:
                ow,oh,os=D(o['width']),D(o['height']),D(o['sill']);assert o['kind']=='window' and os>=skirt+D(w['bottomM']) and os+oh<=D(w['topM']); opening_area+=ow*oh; rd=next(v['depthM'] for v in e['revealDetails'] if v['openingId']==o['id']); reveal+=oh*(D(rd['start'])+D(rd['end']))+ow*(D(rd['head'])+D(rd['sill']))
            for k,v in [('wall',length*(height-skirt)-opening_area),('skirting',length*skirt),('reveal',reveal)]: expected[(wall['id'],k)]=(v,rate(e['rates'][k]))
        observed={}
        for x in csvrows(z,root+'tables/horizontal-finish-quantities.csv'): observed[('horizontal',x['完成面'])]=(val(x['净面积 / m²']),val(x['单价 / CNY/m²']),val(x['金额 / CNY']))
        for x in csvrows(z,root+'tables/polygon-wall-quantities.csv'): observed[(x['宿主墙'],x['计量项'])]=(val(x['面积 / m²']),val(x['单价 / CNY/m²']),val(x['金额 / CNY']))
        assert set(expected)==set(observed); sub=D(0); unknown=0
        for k,(v,rp) in expected.items():
            av,ar,ac=observed[k];same(av,v);same(ar,rp);same(ac,None if rp is None else rp*v);maxerr=max(maxerr,abs(av-v));count+=1
            if rp is None: unknown+=1
            else: sub+=rp*v
        same(sr['knownSubtotal'],sub);same(sr['selectedTotal'],None if unknown else sub);assert sr['quantityRows']==len(expected) and sr['unpricedLines']==unknown
        known+=sub;missing+=unknown;rooms[sid]={'known':str(sub),'unpriced':unknown,'geometry':{str(k):str(v[0]) for k,v in expected.items()},'price':{str(k):None if v[1] is None else str(v[1]) for k,v in expected.items()}}
    same(summary['knownSubtotal'],known);same(summary['selectedTotal'],None if missing else known);assert summary['wholeProjectBudget'] is None and not summary['engineeringApproved']; budget=readj(z,'bim-and-coordination/model-and-coordination/budget.json'); assert budget['totalCost'] is None and not budget['complete'];
    return {'revision':summary['projectRevision'],'rows':count,'rooms':rooms,'known':str(known),'missing':missing,'maxAreaErrorM2':str(maxerr),'wholeProjectBudget':None,'missingDisciplines':[x['discipline'] for x in budget['byDiscipline'] if x['required'] and not x['complete']]}
def main(p):
    digest=hashlib.sha256(Path(p).read_bytes()).hexdigest(); results={}
    with zipfile.ZipFile(p) as outer:
        for n in outer.namelist():
            if not n.endswith('.zip'):continue
            with zipfile.ZipFile(io.BytesIO(outer.read(n))) as z: results[n]=audit(z)
    for kind in ['office','residential']:
        a,b=results[kind+'-before.zip'],results[kind+'-after.zip'];changed=[r for r in a['rooms'] if a['rooms'][r]!=b['rooms'][r]];assert len(changed)==1;print(kind,'changed rooms',changed,'delta',D(b['known'])-D(a['known']))
    assert hashlib.sha256(Path(p).read_bytes()).hexdigest()==digest
    return {'scope':'Independent Decimal native room polygon and wall/opening geometry, quantity and explicit rate replay; supported fixture subset only. No full budget or professional approval.','inputSHA256':digest,'archives':results}
if __name__=='__main__':
    res=main(sys.argv[1]);Path(sys.argv[2]).write_text(json.dumps(res,indent=2,ensure_ascii=False));print('archive count',len(res['archives']),'quantity rows',sum(x['rows'] for x in res['archives'].values()))

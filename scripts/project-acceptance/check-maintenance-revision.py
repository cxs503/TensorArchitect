import json,hashlib,math, pathlib,ezdxf,sys
assert len(sys.argv)==2, 'usage: python scripts/project-acceptance/check-maintenance-revision.py OUTPUT_DIRECTORY'
root=pathlib.Path(sys.argv[1]);n=0;delta=[]
for case in sorted(root.iterdir()):
    for phase in ['before','contact','overlap']:
        m=json.loads((case/(phase+'.json')).read_text());checks={c['segmentId']:c for c in m['checks']}
        for f in m['files']:
            p=case/f['name'];assert hashlib.sha256(p.read_bytes()).hexdigest()==f['sha256'];d=ezdxf.readfile(p);assert not d.audit().errors;assert d.units==4
            seg=f['name'].split('-ceiling-')[0].removeprefix(phase+'-'); c=checks[seg];axes={'xy':[0,1],'xz':[0,2],'yz':[1,2]}[p.stem[-2:]];project=lambda k:tuple(c[k][i]*1000 for i in axes)
            l,h=project('zoneWorldMinM'),project('zoneWorldMaxM');a,b=project('segmentWorldStartM'),project('segmentWorldEndM');msp=d.modelspace(); lines=list(msp.query('LINE[layer=="TA_GEOMETRY"]')); assert len(lines)==4
            corners={tuple(round(v,6) for v in (v.x,v.y)) for e in lines for v in (e.dxf.start,e.dxf.end)};assert corners=={tuple(round(v,6) for v in p) for p in [l,(h[0],l[1]),h,(l[0],h[1])]}
            point=math.dist(a,b)<1e-6
            es=list(msp.query('CIRCLE[layer=="TA_SYSTEM"]' if point else 'LINE[layer=="TA_SYSTEM"]'));assert len(es)==1;e=es[0];near=lambda v,w:math.dist((v.x,v.y),w)<1e-6
            assert near(e.dxf.center if point else e.dxf.start,a);assert point or near(e.dxf.end,b)
            assert any(c['status'] in t.dxf.text for t in msp.query('TEXT'))
            # read/write actual native geometry, independently confirm hash of original
            key='center' if point else 'start';v=getattr(e.dxf,key);setattr(e.dxf,key,(v.x+25,v.y,v.z));temp=p.with_name('edited-'+p.name);d.saveas(temp);rd=ezdxf.readfile(temp);assert not rd.audit().errors;re=list(rd.modelspace().query('CIRCLE[layer=="TA_SYSTEM"]' if point else 'LINE[layer=="TA_SYSTEM"]'))[0];assert near(getattr(re.dxf,key),(a[0]+25,a[1]));assert hashlib.sha256(p.read_bytes()).hexdigest()==f['sha256'];n+=1
    orig=json.loads((case/'before.json').read_text());over=json.loads((case/'overlap.json').read_text());old=orig['checks'][1];new=over['checks'][1];delta.append((case.name,new['segmentWorldStartM'][2]-old['segmentWorldStartM'][2]))
print('ezdxf',ezdxf.__version__,'read/edit/reopen',n,'route z deltas',delta)

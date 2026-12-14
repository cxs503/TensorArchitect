"""Compare actual joint JS output with the previous independent geometry receiver."""
import csv,json,sys
from pathlib import Path
import ezdxf,numpy as np
from receive_shared_opening_finishes import check,write_cad,receive

def run(src,out):
    out.mkdir(parents=True,exist_ok=True); summaries=[];max_area=max_coord=0;negative=0
    for case in json.loads(src.read_text()):
        p,r=case['p'],case['result'];ref=check(p,r['rooms'],r['openingId']);label=f"{case['name']}-rev{p['revision']}-{'-'.join(str(round(d*1000)) for d in case['depths'])}"
        assert r['coverageComplete']==ref['receivingComplete']
        assert len(r['stats'])==len(ref['stats']) and len(r['rows'])==len(ref['rows'])
        for a,b in zip(r['stats'],ref['stats']):
            assert a['edge']==b['edge']
            for key in ('totalM2','selectedM2','unassignedM2','overlapM2'):
                err=abs(a[key]-b[key]);assert err<1e-7;max_area=max(max_area,err)
        for a,b in zip(r['rows'],ref['rows']):
            assert all(a[k]==b[k] for k in ('id','wallId','openingId','edge','status'));assert set(a['roomIds'])==set(b['roomIds'].split('|'))- {''}
            err=abs(a['areaM2']-b['areaM2']);assert err<1e-7;max_area=max(max_area,err)
            err=float(np.max(np.abs(np.array(a['vertices'])-np.array(b['vertices']))));assert err<1e-7;max_coord=max(max_coord,err)
        # Write CAD from actual JS candidate rows, not reference geometry.
        path=out/(label+'.dxf');write_cad(r,path);err=receive(ref,path)
        d=ezdxf.readfile(path);d.modelspace().add_text('Synthetic review only',dxfattribs={'height':.1,'insert':(0,0)});review=out/(label+'-review.dxf');d.saveas(review);err=max(err,receive(ref,review));max_coord=max(max_coord,err)
        with (out/(label+'.csv')).open('w',newline='') as f:
            keys=['id','wallId','openingId','edge','status','roomIds','areaM2'];w=csv.DictWriter(f,fieldnames=keys,extrasaction='ignore');w.writeheader();w.writerows({**x,'roomIds':'|'.join(x['roomIds'])} for x in r['rows'])
        d=ezdxf.readfile(path);e=next(iter(d.modelspace().query('3DFACE')));v=e.dxf.vtx0;e.dxf.vtx0=(v.x+.01,v.y,v.z);bad=out/(label+'-tampered.dxf');d.saveas(bad)
        try:receive(ref,bad)
        except ValueError:negative+=1
        else:raise AssertionError('tampered accepted')
        summaries.append({'case':label,'rows':len(r['rows']),'coverageComplete':r['coverageComplete'],'selectedScopeTotal':r['coordinatedSelectedScopeTotal'],'selectedRoomSubtotal':r['selectedRoomSubtotal'],'gapM2':sum(s['unassignedM2'] for s in r['stats']),'overlapM2':sum(s['overlapM2'] for s in r['stats'])})
    result={'cases':summaries,'areaMaxErrorM2':max_area,'coordinateMaxErrorM':max_coord,'cadFilesAccepted':2*len(summaries),'tamperedRejected':negative,'rows':sum(x['rows'] for x in summaries)}
    (out/'summary.json').write_text(json.dumps(result,indent=2));print(json.dumps(result,indent=2))
if __name__=='__main__':run(Path(sys.argv[1]),Path(sys.argv[2]))

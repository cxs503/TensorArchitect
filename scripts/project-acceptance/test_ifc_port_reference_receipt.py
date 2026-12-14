"""Actual IFC edits + independent prior DXF/STEP port receipt comparison."""
import copy, json, os, re, tempfile, unittest
from pathlib import Path
import numpy as np
import ifc_port_reference_receipt as ip
import circular_fitting_receipt as cf
from test_circular_fitting_receipt import BASE, fixture, bind

def rewrite(path,reader):
    original=path.read_text();head=original.split('\nDATA;\n')[0];path.write_text(head+'\nDATA;\n'+''.join(f'#{n}={k}({",".join(a)});\n' for n,(k,a) in reader.rows.items())+'ENDSEC;\nEND-ISO-10303-21;\n')

def run(root):
    root=Path(root);root.mkdir(exist_ok=True,parents=True);m,q=fixture(cf.read(BASE));a=bind(root/'v1',m,q)
    m2,q2=copy.deepcopy(m),copy.deepcopy(q);m2['revision']+=1;q2['revision']+=1;g=q2['groups'][2];g['fitting']['center'][1]+=.05
    for e in m2['bim']['elements']:
        if e['id'] in g['pipeIds']:
            for k in ('start','end'):e['geometry'][k][1]+=.05
    b=bind(root/'v2',m2,q2);old=root/'v1'/'model.ifc';new=root/'v2'/'model.ifc';ip.prepare(*a,old);ip.prepare(*b,new)
    results={}
    def verify(label,src,file):
        result=ip.receive(*src,file,cf.digest(file.read_bytes()));results[label]=result;return result
    for label,src,file in [('v1',a,old),('v2',b,new)]:
        result=verify(label,src,file);assert result['acceptedReference'],result
        # Prior exact B-rep and DXF verifier: separate artifact generation and reopen.
        d=file.parent/'step-cad';manifest=cf.prepare(*src,d);receipt=cf.receive(*src,d);assert receipt['selectedGeometryAccepted'],receipt
        prev={p['id']:p for g in manifest['groups'].values() for p in g['ports']};candidate=result['editableCandidatePorts'];assert len(prev)==len(candidate)==21
        max_pos=max(float(np.linalg.norm(np.array(p['worldPosition_m'])*1000-prev[p['portId']]['center'])) for p in candidate)
        max_normal=max(float(np.linalg.norm(np.array(p['outwardNormal'])-prev[p['portId']]['normal'])) for p in candidate)
        assert max_pos<=.01 and max_normal<1e-7
        result['stepCadReferenceCheck']={'ports':len(prev),'positionError_mm':max_pos,'normalError':max_normal,'exactSolidReceipt':receipt}
    before={p['portId']:p['ifcGuid'] for p in results['v1']['editableCandidatePorts']};after={p['portId']:p['ifcGuid'] for p in results['v2']['editableCandidatePorts']};assert before==after
    # Save/reopen directly editing IFC local owner placements, not re-export.
    edit=root/'edited.ifc';edit.write_bytes(old.read_bytes());r=ip.Reader(edit);owners=r.named(['IFCPIPEFITTING','IFCPIPESEGMENT'])
    for oid in ['TEE',*g['pipeIds']]:
        _,oa=r.rows[owners[oid]];_,la=r.rows[ip.rid(oa[5])];_,ax=r.rows[ip.rid(la[1])];_,p=r.rows[ip.rid(ax[0])];v=ip.floats(p[0]);v[1]+=.05;p[0]=ip.vector(v)
    rewrite(edit,r);edited=verify('direct-edit',b,edit);assert edited['acceptedReference'],edited
    # Confirm unchanged GUIDs and 50 mm actual world-space movement for all 9 second-floor ports.
    for p in edited['editableCandidatePorts']:
        oldp=next(x for x in results['v1']['editableCandidatePorts'] if x['portId']==p['portId']);delta=np.array(p['worldPosition_m'])-oldp['worldPosition_m'];assert np.linalg.norm(delta-([0,.05,0] if p['levelId']=='L02' else [0,0,0]))<1e-9
    def bad(label,mut,global_only=False):
        p=root/(label+'.ifc');p.write_bytes(new.read_bytes());r=ip.Reader(p);mut(r);rewrite(p,r)
        try:result=verify(label,b,p)
        except ValueError as e:
            if not global_only:raise
            results[label]={'acceptedReference':False,'exception':str(e)};return
        assert not result['acceptedReference'],label
        if not global_only:assert result['groups']['G-EL']['acceptedReference'] and result['groups']['G-RED']['acceptedReference'],(label,result)
    def portpoint(r):
        n=r.named(['IFCDISTRIBUTIONPORT'])['TEE:C'];a=r.get(n,'IFCDISTRIBUTIONPORT');pl=r.get(ip.rid(a[5]),'IFCLOCALPLACEMENT');ax=r.get(ip.rid(pl[1]),'IFCAXIS2PLACEMENT3D');return r.get(ip.rid(ax[0]),'IFCCARTESIANPOINT')
    def shift(r):p=portpoint(r);v=ip.floats(p[0]);v[0]+=.001;p[0]=ip.vector(v)
    bad('shifted-port',shift)
    def wrong_normal(r):
        n=r.named(['IFCDISTRIBUTIONPORT'])['TEE:C'];a=r.get(n,'IFCDISTRIBUTIONPORT');pl=r.get(ip.rid(a[5]),'IFCLOCALPLACEMENT');ax=r.get(ip.rid(pl[1]),'IFCAXIS2PLACEMENT3D');d=r.get(ip.rid(ax[1]),'IFCDIRECTION');d[0]=ip.vector(-ip.floats(d[0]))
    bad('reversed-normal',wrong_normal)
    def missing(r):
        pn=r.named(['IFCDISTRIBUTIONPORT'])['TEE:C'];del r.rows[pn]
        for n in r.by['IFCRELNESTS']:
            a=r.get(n,'IFCRELNESTS');p=ip.refs(a[5]);
            if pn in p:a[5]=ip.tup(ip.ref(x) for x in p if x!=pn)
        for n in r.by['IFCRELCONNECTSPORTS']:
            a=r.get(n,'IFCRELCONNECTSPORTS');
            if pn in [ip.rid(a[4]),ip.rid(a[5])]:del r.rows[n]
    bad('missing-port',missing)
    def duplicate(r):
        n=r.by['IFCRELCONNECTSPORTS'][-1];k,a=r.rows[n];a=a.copy();a[0]=ip.quote(ip.guid('duplicate-test'));r.rows[max(r.rows)+1]=(k,a)
    bad('duplicate-connection',duplicate)
    def wrong_owner(r):
        n=r.named(['IFCDISTRIBUTIONPORT'])['TEE:C'];o=r.named(['IFCPIPESEGMENT'])['P-TEE-C'];
        for i in r.by['IFCRELNESTS']:
            a=r.get(i,'IFCRELNESTS');p=ip.refs(a[5]);
            if n in p:a[4]=ip.ref(o)
    bad('wrong-owner',wrong_owner)
    def wrong_system(r):
        # Actual new distinct system and reassignment of only the second-floor group.
        n=r.by['IFCDISTRIBUTIONSYSTEM'][0];k,a=r.rows[n];a=a.copy();a[0]=ip.quote(ip.guid('OTHER-TRIAL'));a[2]=ip.quote('OTHER-TRIAL');i=max(r.rows)+1;r.rows[i]=(k,a);r.get(r.by['IFCRELASSIGNSTOGROUP'][-1],'IFCRELASSIGNSTOGROUP')[6]=ip.ref(i)
    bad('wrong-system',wrong_system)
    def approval(r):r.get(r.named(['IFCPIPEFITTING'])['TEE'],'IFCPIPEFITTING')[4]="'approved'"
    bad('fake-approval',approval)
    def crosslink(r):
        a=r.get(r.by['IFCRELCONNECTSPORTS'][-1],'IFCRELCONNECTSPORTS');a[5]=ip.ref(r.named(['IFCDISTRIBUTIONPORT'])['EL:A'])
    bad('cross-group-connection',crosslink,True)
    def wrong_units(r):r.get(r.by['IFCSIUNIT'][0],'IFCSIUNIT')[2]='.MILLI.'
    bad('wrong-units',wrong_units,True)
    stale=verify('stale-v1',b,old);assert not stale['acceptedReference']
    try:ip.receive(*b,new,cf.digest(old.read_bytes()))
    except ValueError as e:results['wrong-authoritative-ifc-hash']={'acceptedReference':False,'exception':str(e)}
    else:raise AssertionError('wrong hash accepted')
    cf.dump(root/'results.json',results);return results

class TestPortReceipt(unittest.TestCase):
    def test_exchange(self):
        with tempfile.TemporaryDirectory() as t:
            r=run(os.environ.get('TA_IFC_PORT_OUTPUT',t));self.assertEqual(sum(x['acceptedReference'] for x in r.values()),3);self.assertEqual(len(r),14)
if __name__=='__main__':unittest.main()

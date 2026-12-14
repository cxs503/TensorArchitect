"""Run on the previous public synthetic IFC source, no private project access."""
import copy, csv, json, math, os, tempfile, unittest
from pathlib import Path
import numpy as np
import ifc_reference_instance_ports as f
import ifc_port_reference_receipt as ip


def run(root,fixture):
    root=Path(root);root.mkdir(parents=True,exist_ok=True);fixture=Path(fixture)
    source=fixture/'source.json';request=fixture/'request.json';ifc=fixture/'model.ifc'
    args=(source,request,f.sha(source),f.sha(request),ifc,f.sha(ifc))
    revision=json.loads(source.read_bytes())['revision']
    req={'schema':f.PROFILE,'sourceSHA256':args[2],'requestSHA256':args[3],'ifcSHA256':args[5],'sourceRevision':revision,'instances':[{'id':'A','transform':{'translation':[0,0,0],'rotationZ':0}},{'id':'B','transform':{'translation':[40,-10,1.5],'rotationZ':90}},{'id':'C','transform':{'translation':[-40,10,0],'rotationZ':-90}}]}
    def save_req(name,r):
        p=root/(name+'.json');p.write_text(json.dumps(r,indent=2,sort_keys=True)+'\n');return p,f.sha(p)
    a=save_req('instances-v1',req);old=root/'federated-v1.ifc';oldsha=f.prepare(*args,*a,old)
    results={}
    def receive(name,inst,p,authoritative=None):
        try: result=f.receive(*args,*inst,p,authoritative or f.sha(p))
        except (ValueError,KeyError,IndexError) as e:result={'acceptedReference':False,'exception':str(e)}
        results[name]=result;return result
    v1=receive('v1',a,old,oldsha);assert v1['acceptedReference'],v1
    assert (len(v1['ports']),len(v1['objects']),len(v1['connections']))==(63,30,21)
    assert len({p['id'] for p in v1['ports']})==len({p['materializedGuid'] for p in v1['ports']})==63
    assert len({p['sourceGuid'] for p in v1['ports']})==21
    assert len({p['systemNamespace'] for p in v1['ports']})==3
    assert all(a.split(':')[1]==b.split(':')[1] for a,b in v1['connections'])
    # Independent scalar 2D rotation + translation from original checked IFC ports.
    base=ip.receive(*args); source_reader=ip.Reader(ifc); port_index=source_reader.named(['IFCDISTRIBUTIONPORT']); byid={port_index[p['portId']]:p for p in base['editableCandidatePorts']}
    def independent_check(receipt,request):
        worst=0.;worst_normal=0.
        for p in receipt['ports']:
            i=next(x for x in request['instances'] if x['id']==p['referenceModelId']);t=i['transform'];s=byid[p['sourceExpressId']];x,y,z=s['worldPosition_m'];nx,ny,nz=s['outwardNormal'];angle=math.radians(t['rotationZ']);c=math.cos(angle);d=math.sin(angle);tx,ty,tz=t['translation'];expected=[tx+c*x-d*y,ty+d*x+c*y,tz+z];en=[c*nx-d*ny,d*nx+c*ny,nz];worst=max(worst,math.dist(p['worldPosition_m'],expected));worst_normal=max(worst_normal,math.dist(p['outwardNormal'],en))
        assert worst<1e-8 and worst_normal<1e-8
        return {'maxPositionError_m':worst,'maxNormalError':worst_normal,'ports':len(receipt['ports'])}
    v1['independentCheck']=independent_check(v1,req)
    # Edit actual IFC building root, not source or generated request. Instance B moves and rotates.
    req2=copy.deepcopy(req);req2['instances'][1]['transform']={'translation':[40.05,-10,1.5],'rotationZ':180};b=save_req('instances-v2',req2)
    reader=ip.Reader(old);building=next(n for n in reader.by['IFCBUILDING'] if ip.key(reader.rows[n][1][2]).startswith('B:'));pl=reader.get(ip.rid(reader.rows[building][1][5]),'IFCLOCALPLACEMENT');ax=reader.get(ip.rid(pl[1]),'IFCAXIS2PLACEMENT3D');reader.get(ip.rid(ax[0]),'IFCCARTESIANPOINT')[0]=ip.vector([40.05,-10,1.5]);reader.get(ip.rid(ax[2]),'IFCDIRECTION')[0]=ip.vector([-1,0,0]);new=root/'federated-v2-edited.ifc';f.write(new,old,reader.rows)
    v2=receive('direct-edit',b,new);assert v2['acceptedReference'],v2
    v2['independentCheck']=independent_check(v2,req2)
    p1={p['id']:p for p in v1['ports']};p2={p['id']:p for p in v2['ports']};assert set(p1)==set(p2)
    assert all(p1[k]['materializedGuid']==p2[k]['materializedGuid'] for k in p1)
    assert all(p1[k]==p2[k] for k in p1 if p1[k]['referenceModelId']!='B')
    rows1=ip.Reader(old).rows;rows2=ip.Reader(new).rows; changed=[n for n in rows1 if rows1[n]!=rows2[n]];assert len(changed)==2
    v2['changedIfcRecords']=changed;v2['unaffectedIfcRecords']=len(rows1)-len(changed)
    # Stale request, stale output hash, cross-instance relation, wrong transform, duplicate instance.
    assert not receive('stale-transform',a,new)['acceptedReference']
    assert results['stale-transform']['instances']['A']['acceptedReference'] and results['stale-transform']['instances']['C']['acceptedReference']
    assert not receive('stale-file-sha',b,new,oldsha)['acceptedReference']
    def mutate(name,fn):
        r=ip.Reader(new);fn(r);p=root/(name+'.ifc');f.write(p,new,r.rows);return receive(name,b,p)
    def cross(r):
        rel=next(n for n in r.by['IFCRELCONNECTSPORTS'] if ip.key(r.rows[n][1][2]).startswith('B:'));other=next(n for n in r.by['IFCDISTRIBUTIONPORT'] if ip.key(r.rows[n][1][2]).startswith('A:'));r.rows[rel][1][5]=ip.ref(other)
    cross_r=mutate('cross-instance-connection',cross);assert not cross_r['acceptedReference'];assert not cross_r['instances']['A']['acceptedReference'] and not cross_r['instances']['B']['acceptedReference'] and cross_r['instances']['C']['acceptedReference'];assert len(cross_r['ports'])==21
    def cross_system(r):
        rel=next(n for n in r.by['IFCRELASSIGNSTOGROUP'] if ip.key(r.rows[n][1][2]).startswith('B:'));other=next(n for n in r.by['IFCDISTRIBUTIONSYSTEM'] if ip.key(r.rows[n][1][2]).startswith('A:'));r.rows[rel][1][6]=ip.ref(other)
    cross_s=mutate('cross-instance-system',cross_system);assert not cross_s['acceptedReference'] and cross_s['instances']['C']['acceptedReference']
    def shift(r):
        port=next(n for n in r.by['IFCDISTRIBUTIONPORT'] if ip.key(r.rows[n][1][2]).startswith('B:'));pl=r.get(ip.rid(r.rows[port][1][5]),'IFCLOCALPLACEMENT');ax=r.get(ip.rid(pl[1]),'IFCAXIS2PLACEMENT3D');p=r.get(ip.rid(ax[0]),'IFCCARTESIANPOINT');v=ip.floats(p[0]);v[0]+=.001;p[0]=ip.vector(v)
    shifted=mutate('shifted-port',shift);assert not shifted['acceptedReference'] and shifted['instances']['A']['acceptedReference'] and shifted['instances']['C']['acceptedReference']
    def unclaimed(r):r.rows[max(r.rows)+1]=('IFCCARTESIANPOINT',[ip.vector([0,0,0])])
    extra=mutate('unclaimed-record',unclaimed);assert not extra['acceptedReference'] and not extra['ports'] and not extra['connections'] and not extra['objects'];assert all(not x['acceptedReference'] for x in extra['instances'].values())
    duplicate=copy.deepcopy(req2);duplicate['instances'][2]['id']='B';d=save_req('duplicate-instance-request',duplicate);assert not receive('duplicate-instance',d,new)['acceptedReference']
    assert not receive('wrong-request-sha',(b[0],a[1]),new)['acceptedReference']
    # Actual table from readback, includes source and instance identities, not procurement quantities.
    for label,result in [('v1',v1),('v2',v2)]:
        with (root/(label+'-ports.csv')).open('w',newline='') as fp:
            fields=['id','referenceModelId','sourceExpressId','sourceGuid','materializedGuid','ownerId','systemNamespace','x_m','y_m','z_m','nx','ny','nz'];w=csv.DictWriter(fp,fieldnames=fields);w.writeheader()
            for p in result['ports']:
                rec={k:p[k] for k in fields[:7]};rec.update(zip(fields[7:10],p['worldPosition_m']));rec.update(zip(fields[10:],p['outwardNormal']));w.writerow(rec)
    (root/'results.json').write_text(json.dumps(results,indent=2,sort_keys=True,allow_nan=False)+'\n');return results

class TestInstancePorts(unittest.TestCase):
    def test_reference_instances(self):
        fixture=os.environ.get('TA_IFC_INSTANCE_FIXTURE')
        if not fixture:raise RuntimeError('TA_IFC_INSTANCE_FIXTURE must point to previously verified public v1 source/request/model IFC')
        with tempfile.TemporaryDirectory() as t:
            results=run(os.environ.get('TA_IFC_INSTANCE_OUTPUT',t),fixture)
            self.assertEqual(sum(x['acceptedReference'] for x in results.values()),2)
            self.assertEqual(len(results),10)
if __name__=='__main__':unittest.main()

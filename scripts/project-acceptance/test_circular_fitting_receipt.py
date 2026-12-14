import copy, json, os, shutil, tempfile, unittest, zipfile
from pathlib import Path
import cadquery as cq
import ezdxf
from circular_fitting_receipt import *

# The source fixture is an existing public synthetic whole-building candidate.
# Its unrelated rectangular ducts and coverings remain in the full SHA-bound model.
BASE=Path(os.environ.get('TA_FITTING_BASE',Path(__file__).with_name('circular_fitting_public_base.json')))


def fixture(base):
    model=copy.deepcopy(base); model['revision']+=1
    for s in ('WATER-TRIAL','OTHER-TRIAL'):
        model['bim']['systems'].append(dict(id=s,name=s,discipline='plumbing',description='synthetic, unapproved'))
    groups=[]
    def group(id_,kind,level,room,center,axis,branch,ports,**kw):
        f=dict(id=id_,kind=kind,center=center,axis=axis,branch=branch,outerRadius=.05,wallThickness=.005,status='candidate-only',material=None,manufacturer=None,minorLoss=None,approvedSelection=None,**kw)
        g=dict(id='G-'+id_,fitting=f,levelId=level,roomId=room,systemId='WATER-TRIAL',pipeIds=[],connections=[])
        z=0 if level=='L01' else 3.6
        for role,p,n,r,t in ports:
            a=[p[0]-12,p[1]-12,p[2]-z];b=[a[i]+.4*n[i] for i in range(3)];pid='P-'+id_+'-'+role
            model['bim']['elements'].append(dict(id=pid,name=pid,category='pipe',levelId=level,typeId=None,materialId=None,systemId='WATER-TRIAL',phase='new',classification=None,properties=[],locked=False,description='synthetic trimmed straight pipe',geometry=dict(kind='segment',start=a,end=b,section='circle',diameter=2*r,wallThickness=t)))
            g['pipeIds'].append(pid);g['connections'].append([id_+':'+role,pid+':start'])
        groups.append(g)
    group('EL','elbow','L01','F0-R0',[21,19,2.7],[1,0,0],[0,1,0],[('A',[21.15,19,2.7],[0,-1,0],.05,.005),('B',[21,19.15,2.7],[-1,0,0],.05,.005)],bendRadius=.15)
    group('RED','reducer','L01','F0-R1',[25,19,2.7],[1,0,0],None,[('A',[25,19,2.7],[-1,0,0],.05,.005),('B',[25.2,19,2.7],[1,0,0],.035,.004)],length=.2,otherOuterRadius=.035,otherWallThickness=.004)
    group('TEE','tee','L02','F1-R0',[19.4,19.8,6.3],[1,0,0],[0,1,0],[('A',[19.2,19.8,6.3],[-1,0,0],.05,.005),('B',[19.6,19.8,6.3],[1,0,0],.05,.005),('C',[19.4,20,6.3],[0,1,0],.05,.005)],runHalfLength=.2,branchLength=.2)
    return model,dict(projectId=model['id'],revision=model['revision'],units='m',groups=groups)


def bind(root,m,r):
    root.mkdir(parents=True,exist_ok=True);s=root/'source.json';q=root/'request.json';dump(s,m);dump(q,r)
    return s,q,digest(s.read_bytes()),digest(q.read_bytes())


def rehash(root,rel):
    p=root/'manifest.json';m=read(p);m['files'][rel]=digest((root/rel).read_bytes());dump(p,m)


def run(root):
    root=Path(root);root.mkdir(exist_ok=True,parents=True);m,r=fixture(read(BASE));a=bind(root/'v1',m,r);d=root/'v1'/'delivery';prepare(*a,d);result={};result['v1']=receive(*a,d)
    # actual read -> save -> reopen of STEP and CAD, no semantic changes
    saved=root/'roundtrip';shutil.copytree(d,saved)
    for p in saved.rglob('*.step'):
        obj=cq.importers.importStep(str(p)).val();cq.exporters.export(obj,str(p));rehash(saved,p.relative_to(saved).as_posix())
    for p in saved.rglob('*.dxf'):
        doc=ezdxf.readfile(p);doc.saveas(p);rehash(saved,p.relative_to(saved).as_posix())
    result['roundtrip']=receive(*a,saved)
    # V2: move fitting and all its source trimmed straight pipes by 50 mm.
    m2=copy.deepcopy(m);r2=copy.deepcopy(r);m2['revision']+=1;r2['revision']+=1
    g=r2['groups'][2];g['fitting']['center'][1]+=.05
    for e in m2['bim']['elements']:
        if e['id'] in g['pipeIds']:
            for k in ('start','end'):e['geometry'][k][1]+=.05
    b=bind(root/'v2',m2,r2);d2=root/'v2'/'delivery';prepare(*b,d2);result['v2']=receive(*b,d2)
    try:receive(*b,d)
    except ValueError as e:result['oldRevisionRejected']=str(e)
    # actual STEP edit: translate only the second-floor tee, save and rehash.
    bad=root/'translated-step';shutil.copytree(d2,bad);p=bad/'G-TEE/TEE.step';obj=cq.importers.importStep(str(p)).val().translate((1,0,0));cq.exporters.export(obj,str(p));rehash(bad,'G-TEE/TEE.step');result['translatedSTEP']=receive(*b,bad)
    # actual DXF edit: alter a physical port circle radius and rehash.
    bad=root/'wrong-cad-port';shutil.copytree(d2,bad);p=bad/'G-TEE/ports.dxf';doc=ezdxf.readfile(p);next(e for e in doc.modelspace().query('CIRCLE') if e.get_xdata(APP)[0].value=='TEE:C').dxf.radius+=1;doc.saveas(p);rehash(bad,'G-TEE/ports.dxf');result['wrongCADPort']=receive(*b,bad)
    bad=root/'missing-object';shutil.copytree(d2,bad);(bad/'G-TEE/TEE.step').unlink();result['missingObject']=receive(*b,bad)
    # Same revision, different exact source/request; no automatic geometry adoption.
    r3=copy.deepcopy(r2);r3['groups'][2]['fitting']['wallThickness']=None;c=bind(root/'unknown',m2,r3);d3=root/'unknown'/'delivery';prepare(*c,d3);result['unknownDimensions']=receive(*c,d3)
    try:receive(*c,d2)
    except ValueError as e:result['sameRevisionWrongRequestRejected']=str(e)
    for label,mut in [('crossSystem',lambda mm,rr: next(e for e in mm['bim']['elements'] if e['id']=='P-TEE-C').update(systemId='OTHER-TRIAL')),('crossRoom',lambda mm,rr: rr['groups'][2].update(roomId='F1-R1')),('wrongEndpoint',lambda mm,rr: rr['groups'][2]['connections'][2].__setitem__(1,'P-TEE-C:end')),('untrimmedPipe',lambda mm,rr: next(e for e in mm['bim']['elements'] if e['id']=='P-TEE-C')['geometry']['start'].__setitem__(1,7.8))]:
        x,y=copy.deepcopy(m2),copy.deepcopy(r2);mut(x,y);v=bind(root/label,x,y);o=root/label/'delivery';prepare(*v,o);result[label]=receive(*v,o)
    # A second distinct set of explicit objects occupying the same space: no automatic merging.
    x,y=copy.deepcopy(m2),copy.deepcopy(r2);g=copy.deepcopy(y['groups'][2]);g['id']='G-DUP';g['fitting']['id']='DUP';g['pipeIds']=[i.replace('TEE','DUP') for i in g['pipeIds']];g['connections']=[[i.replace('TEE','DUP') for i in pair] for pair in g['connections']];y['groups'].append(g)
    for e in m2['bim']['elements']:
        if e['id'] in r2['groups'][2]['pipeIds']:
            p=copy.deepcopy(e);p['id']=p['id'].replace('TEE','DUP');x['bim']['elements'].append(p)
    v=bind(root/'overlap',x,y);o=root/'overlap'/'delivery';prepare(*v,o);result['overlap']=receive(*v,o)
    dump(root/'results.json',result);return result


class TestReceipt(unittest.TestCase):
    def test_actual_delivery(self):
        out=os.environ.get('TA_FITTING_OUTPUT')
        with tempfile.TemporaryDirectory() as t:
            result=run(out or t)
            for k in ('v1','roundtrip','v2'):self.assertTrue(result[k]['selectedGeometryAccepted'],(k,result[k]))
            self.assertIn('oldRevisionRejected',result);self.assertIn('sameRevisionWrongRequestRejected',result)
            for k in ('translatedSTEP','wrongCADPort','missingObject','unknownDimensions','crossSystem','crossRoom','wrongEndpoint','untrimmedPipe','overlap'):
                self.assertFalse(result[k]['selectedGeometryAccepted'],k)
                self.assertIn('G-EL',result[k]['groupReceipts']);self.assertIn('G-RED',result[k]['groupReceipts']);self.assertIn('G-TEE',result[k]['errors'])
                self.assertFalse(result[k]['engineeringApproved']);self.assertIsNone(result[k]['completeBudget'])
            self.assertGreater(len(result['overlap']['overlaps']),0)

if __name__=='__main__':unittest.main()

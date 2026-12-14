"""Fixed public synthetic three-storey uncracked RC stiffness feedback, not design approval.
python continuous-rc-feedback.py SOURCE_ROOT RC_ROOT REPO_ROOT NEW_OUTPUT
SOURCE_ROOT contains the prior WP010 bundle and assembly; RC_ROOT the prior WP011 result.
"""
import csv, hashlib, importlib.util, json, math, pathlib, shutil, subprocess, sys, tempfile
import numpy as np
import ezdxf

PINS = {'G':'e9796fcdecb188d77c3f3b3ae0225366102db063264f772e54ad30c445018fd9', 'GX':'3b842a1171b81578905eb0020ac8689b38f757fba1c96f5bfaf59c5a22ffab08'}
RC_PIN = '2936682fb30042f5f163032323515e7f051b405d43d314b6de6c4a4a86cc9399'
BASE = 'ebd62100768febe6e560bb079694cbbad1bbad503f05fc5431102895c6565757'

def need(ok, msg):
    if not ok: raise ValueError(msg)
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def load(p): return json.loads(p.read_text())
def dump(p,v): p.write_text(json.dumps(v,allow_nan=False,indent=2)+'\n')
def blob(p):
    b=p.read_bytes(); return hashlib.sha1(f'blob {len(b)}\0'.encode()+b).hexdigest()
def module(path,expected):
    need(blob(path)==expected,'kernel drift '+str(path))
    s=importlib.util.spec_from_file_location(path.stem,path); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
def write(p,header,rows):
    with p.open('w',newline='') as f: csv.writer(f).writerows([header,*rows])
def local_reference(L,E,G,A,I,J):
    K=np.zeros((12,12))
    for xi,w in zip(*np.polynomial.legendre.leggauss(3)):
        t=(xi+1)/2; B=np.zeros((4,12)); B[0,[0,6]]=[-1/L,1/L]; B[1,[3,9]]=[-1/L,1/L]
        h=np.array([-6+12*t,(-4+6*t)*L,6-12*t,(-2+6*t)*L])/L**2
        B[2,[1,5,7,11]]=h; B[3,[2,4,8,10]]=h*[1,-1,1,-1]
        K+=w*L/2*(B.T@np.diag([E*A,G*J,E*I,E*I])@B)
    return K

def main(root,rc,repo,out):
    need(not out.exists(),'new output required')
    solver=module(repo/'scripts/structural/sparse-coupled-execute.py','195958432d66b6c0a3a69b76cb67a0df7e2665cf')
    prior=module(repo/'scripts/structural-detailing/continuous-rc-receiving.py','b37ae4e76057592975fe46c5289555b5d27aed00')
    need(sha(rc/'receipt.json')==RC_PIN,'stale RC receipt'); rr=load(rc/'receipt.json')
    need(rr['modelSHA256']==BASE and rr['engineeringApproved'] is False and sha(rc/'requests.json')==rr['files']['requests.json'],'stale RC requests')
    requests=load(rc/'requests.json'); need(len(requests)==3120,'RC scope'); section=requests[0]['section']
    need(all(r['section']==section for r in requests),'nonuniform section unsupported')
    for name,h in prior.BLOBS.items(): need(blob(repo/name)==h,'RC kernel drift '+name)
    E,G=30e9,12.5e9; A0=.16; I0=.4**4/12; J=.0036; n=section['steel']['modulusMPa']*1e6/E
    bars=[(p['xMm']/1000,p['yMm']/1000,p['widthMm']*p['depthMm']/1e6) for p in section['patches']]
    need(len(bars)==4 and all(abs(a-math.pi*1e-4)<1e-15 and abs(x)==.145 and abs(y)==.145 for x,y,a in bars),'unexpected 4D20 trial')
    A=A0+(n-1)*sum(a for x,y,a in bars); I=I0+(n-1)*sum(a*a/(4*math.pi)+a*y*y for x,y,a in bars)
    design=dict(baseModelSHA256=BASE,rcReceiptSHA256=RC_PIN,section=section,concreteE=E,steelRatio=n,A=A,Iy=I,Iz=I,J=J,engineeringApproved=False)
    tmp=pathlib.Path(tempfile.mkdtemp(prefix='.feedback-',dir=out.parent)); summaries={}; newreq=[]; identities=[]
    try:
        dump(tmp/'candidate.json',design); candidate=sha(tmp/'candidate.json')
        for case,pin in PINS.items():
            d=root/case; need(sha(d/'result/receipt.json')==pin,'stale analysis '+case); receipt=load(d/'result/receipt.json')
            need(receipt['sourceModelSHA256']==BASE and receipt['engineeringApproved'] is False and sha(d/'assembly.json')==receipt['assemblyByteSHA256'] and sha(d/'request.json')==receipt['requestByteSHA256'],'stale assembly '+case)
            a=load(d/'assembly.json'); need(a['caseId']==case and len(a['members'])==120 and len(a['surfaces'])==5 and len(a['feet'])==16 and len(a['dofs'])==384,'analysis scope')
            f=load(d/'request.json')['model']['blocks'][0]['request']['model']['frame']; need(f['sections'][0]['A']==A0 and abs(f['sections'][0]['Iy']-I0)<1e-15 and f['sections'][0]['J']==J and f['materials'][0]['E']==E and f['materials'][0]['G']==G,'base properties')
            old,oldfield,_,_,_=solver.solve(a); nd=len(a['dofs']); entries=np.array(a['entries']); K=np.zeros((nd,nd)); np.add.at(K,(entries[:,0].astype(int),entries[:,1].astype(int)),entries[:,2]); ref=np.zeros_like(K); oldref=np.zeros_like(K)
            for s in a['surfaces']:
                ix=np.array(s['map']); signs=np.array(s['signs']); np.add.at(ref,(ix[:,None],ix[None,:]),np.array(s['K'])*signs[:,None]*signs[None,:])
            for p in a['feet']:
                H=np.array(p['H']); ix=p['d']; ref[np.ix_(ix,ix)]+=H.T@np.diag(p['D'])@H
            oldref[:]=ref; max_element=0.
            for m in a['members']:
                ix=m['dofs']; T=np.array(m['T']); k=np.array(m['k']); updated=k.copy()
                for group,ratio in [([0,6],A/A0),([1,5,7,11],I/I0),([2,4,8,10],I/I0)]: updated[np.ix_(group,group)]*=ratio
                r=local_reference(m['length'],E,G,A,I,J); r0=local_reference(m['length'],E,G,A0,I0,J)
                max_element=max(max_element,float(np.max(abs(updated-r))/np.max(abs(r))))
                K[np.ix_(ix,ix)]+=T.T@(updated-k)@T; ref[np.ix_(ix,ix)]+=T.T@r@T; oldref[np.ix_(ix,ix)]+=T.T@r0@T; m['k']=updated.tolist()
            original=np.zeros_like(K); np.add.at(original,(entries[:,0].astype(int),entries[:,1].astype(int)),entries[:,2]); olderr=float(np.max(abs(original-oldref))/np.max(abs(original))); err=float(np.max(abs(K-ref))/np.max(abs(ref))); need(max(err,olderr,max_element)<=1e-8,'independent matrix mismatch')
            ii,jj=np.nonzero(K); a['entries']=[[int(i),int(j),float(K[i,j])] for i,j in zip(ii,jj)]; a['sourceModelSHA256']=candidate; a['sourceRevision']=2; a['inputSHA256']=candidate; a['derivedFromAssemblySHA256']=receipt['assemblyByteSHA256']; a.pop('requestByteSHA256',None)
            result,field,actions,foot,surfaces=solver.solve(a); free=np.flatnonzero(~np.array(a['fixed'])); u=np.linalg.solve(ref[np.ix_(free,free)],np.array(a['F'])[free]); actual=np.zeros(nd)
            for node,row in zip(a['nodes'],field): actual[node['dofs']]=row[5:11]
            ue=float(np.max(abs(actual[free]-u))/np.max(abs(u))); need(ue<=1e-8,'independent solution mismatch')
            dest=tmp/case; dest.mkdir(); dump(dest/'assembly.json',a); dump(dest/'surfaces.json',surfaces)
            nh=['caseId','nodeId','X_m','Y_m','Z_m','ux_m','uy_m','uz_m','rx_rad','ry_rad','rz_rad','Fx_N','Fy_N','Fz_N','Mx_Nm','My_Nm','Mz_Nm']; ah=['caseId','memberId','objectId','from','to','materialId','sectionId','station_m','X_m','Y_m','Z_m','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm']; fh=['caseId','footingId','objectId','uz_m','rx_rad','ry_rad','Fz_N','Mx_Nm','My_Nm','p00_Pa','p01_Pa','p10_Pa','p11_Pa']
            write(dest/'nodes.csv',nh,field); write(dest/'actions.csv',ah,actions); write(dest/'footings.csv',fh,foot); actionsha=sha(dest/'actions.csv')
            for row in actions:
                demand=dict(axialKN=-row[11]/1000,momentXKNm=-row[15]/1000,momentYKNm=row[16]/1000,source=prior.SOURCE)
                newreq.append(dict(format='tensorarchitect-rc-biaxial-demand',schemaVersion=1,memberId=row[1][3:],objectId=row[2][3:],sourceResultSHA256=actionsha,section=section,demand=demand)); identities.append([case,row[1],row[2],row[7],actionsha])
            disp=lambda rows:max(np.linalg.norm(row[5:8]) for row in rows)
            summaries[case]=dict(result,oldMaxDisplacementM=disp(oldfield),newMaxDisplacementM=disp(field),independentMatrixRelative=err,originalMatrixRelative=olderr,independentElementRelative=max_element,independentDisplacementRelative=ue)
        dump(tmp/'requests.json',newreq); subprocess.run(['node','--input-type=module','-e',prior.NODE,str((repo/'dist/core/structural-detailing/rc-biaxial-demand.js').resolve()),str(tmp/'requests.json'),str(tmp/'witnesses.json')],check=True)
        witnesses=load(tmp/'witnesses.json'); need(len(witnesses)==len(newreq)==3120,'section coverage'); rows=[]; mx=0.
        concrete=lambda v:0 if v<=0 else 25 if v>=.002 else 25*(2*v/.002-(v/.002)**2)
        steel=lambda v:max(-400,min(400,200000*v))
        for ids,req,w in zip(identities,newreq,witnesses):
            need(w['memberId']==req['memberId'] and w['objectId']==req['objectId'] and w['sourceResultSHA256']==req['sourceResultSHA256'] and w['demand']==req['demand'],'section binding')
            s=w['witness']['strain']; e,gx,gy=[s[k] for k in ('center','gradientXPerMm','gradientYPerMm')]; val=prior.rect((-200,200,-200,200),[0,.002],concrete,e,gx,gy)
            for p in section['patches']:
                x,y,aw,bw=[p[k] for k in ('xMm','yMm','widthMm','depthMm')]; bounds=(x-aw/2,x+aw/2,y-bw/2,y+bw/2); val+=prior.rect(bounds,[-.002,.002],steel,e,gx,gy)-prior.rect(bounds,[0,.002],concrete,e,gx,gy)
            target=np.array([req['demand'][k] for k in ('axialKN','momentXKNm','momentYKNm')]); error=float(np.max(abs(val/[1000,1e6,1e6]-target)/np.maximum(1,abs(target)))); need(error<=1e-8,'section equilibrium'); mx=max(mx,error); rows.append([*ids,candidate,w['inputSHA256'],e,gx,gy,error])
        write(tmp/'section-recheck.csv',['case','member','object','station_m','actionsSHA256','candidateSHA256','sectionInputSHA256','strain','gx','gy','independentResidual'],rows)
        doc=ezdxf.new('R2013'); doc.units=6; doc.appids.new('TENSOR'); ms=doc.modelspace(); nodes={x['id']:x['position'] for x in a['nodes']}; calc=sha(tmp/'section-recheck.csv')
        for m in a['members']:
            ent=ms.add_line(nodes[m['from']],nodes[m['to']]); ent.set_xdata('TENSOR',[(1000,m['id']),(1000,candidate),(1000,calc)])
        doc.saveas(tmp/'analysis.dxf'); byid={m['id']:m for m in a['members']}
        def readback(path):
            d=ezdxf.readfile(path); seen=set()
            for ent in d.modelspace().query('LINE'):
                mid,h,c=[x.value for x in ent.get_xdata('TENSOR')]; m=byid[mid]; need(mid not in seen and h==candidate and c==calc and np.max(abs(np.array([ent.dxf.start,ent.dxf.end])-np.array([nodes[m['from']],nodes[m['to']]])))<1e-10,'CAD receipt'); seen.add(mid)
            need(seen==set(byid),'CAD coverage'); return d
        review=readback(tmp/'analysis.dxf'); review.modelspace().add_text('REVIEW ONLY - NOT FOR CONSTRUCTION'); review.saveas(tmp/'review.dxf'); readback(tmp/'review.dxf')
        result=dict(candidateSHA256=candidate,baseModelSHA256=BASE,rcReceiptSHA256=RC_PIN,cases=summaries,sectionRows=len(rows),maxIndependentSectionResidual=mx,cadReadback=120,engineeringApproved=False,adoptionAllowed=False,readyForConstruction=False,realProjectCoverageDenominator=None,limitations='Uncracked circular steel transformed stiffness, equivalent square patches for nonlinear section equilibrium; unchanged torsion, loads, wall/plate/soil matrices. Independent frame formulation and global algebra, not independent surface formulation. CAD centerlines and annotation edit, not reinforcement IFC or construction drawing.',files={str(p.relative_to(tmp)):sha(p) for p in tmp.rglob('*') if p.is_file()}); dump(tmp/'receipt.json',result); tmp.rename(out); print(json.dumps(result))
    except BaseException:
        shutil.rmtree(tmp,ignore_errors=True); raise
if __name__=='__main__': main(*map(pathlib.Path,sys.argv[1:]))

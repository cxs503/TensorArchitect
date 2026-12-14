"""Pinned three-storey pressure-to-footing strip and editable trial bars.
Usage: python continuous-footing-strip.py feedback_dir exact_source_dir new_output_dir
Only the pressure component of a hypothetical footing; no construction approval.
"""
import csv, hashlib, json, math, pathlib, shutil, subprocess, sys, tempfile
import numpy as np
import ezdxf
from importlib import import_module
rc = import_module('continuous-rc-receiving')
need, sha, load, dump = rc.need, rc.sha, rc.load, rc.dump
PIN='b51a123f52a5f74610239fe99014ff50124a3ff14c667b1bcad69913f6efbd07'
BASE='7d50d448d369e0fc0d77d7fcaa360d6ab476894a'
SOURCE='Explicit public synthetic trial only: 400 mm thick footing below analysis support, D12, 50 mm nominal cover, 10 mm interlayer gap, no footing self weight in pressure-component check.'
# Closed form integral of affine pressure over rectangular cantilever from column face.
def closed(a,b,c,h,w):
    return w*(a*h+b*h*h/2), w*(a*h*h/2+b*h**3/3)
def reference(p,axis,sign,face,extent,width):
    t,w=np.polynomial.legendre.leggauss(4); h=extent-face
    force=moment=0.
    for i,wi in zip(t,w):
        s=(i+1)*h/2
        for j,wj in zip(t,w):
            xy=[0.,0.]; xy[axis]=sign*(face+s); xy[1-axis]=j*width/2
            f=p(*xy)*wi*wj*h*width/4; force+=f; moment+=f*s
    return force,moment

def main(root,repo,out):
    need(not out.exists(),'new output required')
    need(sha(root/'receipt.json')==PIN,'feedback receipt pin mismatch')
    receipt=load(root/'receipt.json'); need(receipt['engineeringApproved'] is False,'candidate only')
    for name in ['candidate.json',*[f'{c}/{f}' for c in ('G','GX') for f in ('assembly.json','footings.csv')]]:
        need(sha(root/name)==receipt['files'][name],'source digest mismatch '+name)
    for name,digest in rc.BLOBS.items():
        b=(repo/name).read_bytes(); need(hashlib.sha1(f'blob {len(b)}\0'.encode()+b).hexdigest()==digest,'kernel drift '+name)
    need(hashlib.sha1(b'blob '+str(len(pathlib.Path(rc.__file__).read_bytes())).encode()+b'\0'+pathlib.Path(rc.__file__).read_bytes()).hexdigest()=='b37ae4e76057592975fe46c5289555b5d27aed00','reference drift')
    candidate=load(root/'candidate.json'); need(candidate['section']['widthMm']==candidate['section']['depthMm']==400,'column section drift')
    sec0=candidate['section']; thickness=400.; diameter=12.; cover=50.; gap=10.; nbar=11; density=7850.
    requests=[]; rows=[]; bars=[]; scope=None; pressure_error=strip_error=0.
    def compare(a,b): return float(np.max(np.abs(np.asarray(a)-np.asarray(b))/np.maximum(1,np.abs(b))))
    for case in ('G','GX'):
        ap=root/case/'assembly.json'; pp=root/case/'footings.csv'; a=load(ap); need(a['caseId']==case and a['sourceModelSHA256']==receipt['candidateSHA256'] and a['engineeringApproved'] is False,'analysis identity')
        feet={f['id']:f for f in a['feet']}; nodes={x['id']:x for x in a['nodes']}; need(len(feet)==16,'footing count')
        topology=[(f['id'],f['objectId'],f['nodeId'],f['center'],f['L'],f['B']) for f in feet.values()]; need(scope is None or scope==topology,'case geometry drift'); scope=topology
        seen=set()
        for r in csv.DictReader(pp.open()):
            fid=r['footingId']; need(fid in feet and fid not in seen,'footing identity'); seen.add(fid); f=feet[fid]
            need(r['caseId']==case and r['objectId']==f['objectId'] and f['center']==nodes[f['nodeId']]['position'],'object/source binding')
            need(f['L']==f['B']==2,'only fixed 2m square scope'); L,B=f['L'],f['B']; x0,y0,z0=f['center']
            cols=[m for m in a['members'] if m['from']==f['nodeId'] and m['axes'][0]==[0,0,1]]; need(len(cols)==1,'one aligned column required')
            uz,rx,ry=(float(r[k]) for k in ('uz_m','rx_rad','ry_rad')); k=f['k']; p=lambda x,y:-k*(uz+rx*y-ry*x)
            corners=[p(x*L/2,y*B/2) for x in (-1,1) for y in (-1,1)]; need(min(corners)>0,'loss of contact')
            exact=[-k*uz*L*B,-k*rx*L*B**3/12,-k*ry*B*L**3/12]
            v=[float(r[t]) for t in ('Fz_N','Mx_Nm','My_Nm')]; reported=[float(r[t]) for t in ('p00_Pa','p01_Pa','p10_Pa','p11_Pa')]
            pe=max(compare(corners,reported),compare(exact,v)); pressure_error=max(pressure_error,pe); need(pe<=1e-8,'pressure/resultant mismatch')
            # Full-width cantilever faces: pressure-component only; no combined twisting/punching calculation.
            for axis in (0,1):
                width=(B,L)[axis]; extent=(L,B)[axis]/2; face=.2; h=extent-face
                offset=cover+diameter/2+axis*(diameter+gap)
                positions=np.linspace(-width*500+cover+diameter/2,width*500-cover-diameter/2,nbar)
                side=math.sqrt(math.pi)*diameter/2
                section=dict(widthMm=width*1000,depthMm=thickness,source=SOURCE,concrete=sec0['concrete'],steel=sec0['steel'],patches=[dict(id=f'B{i}',xMm=float(x),yMm=-thickness/2+offset,widthMm=side,depthMm=side,source=SOURCE) for i,x in enumerate(positions)])
                if case=='G':
                    for i,t in enumerate(positions):
                        q0=[x0,y0,z0-thickness/1000+offset/1000]; q1=q0.copy(); q0[axis]-=extent-(cover+diameter/2)/1000; q1[axis]+=extent-(cover+diameter/2)/1000; q0[1-axis]+=t/1000; q1[1-axis]+=t/1000
                        bars.append(dict(id=f'{fid}:{axis}:{i}',footingId=fid,objectId=f['objectId'],axis='XY'[axis],diameterMm=diameter,start=q0,end=q1,lengthM=math.dist(q0,q1),massKg=math.dist(q0,q1)*math.pi*(diameter/2000)**2*density,status='TRIAL_NOT_APPROVED'))
                for sign in (-1,1):
                    start=[0.,0.]; start[axis]=sign*face; slope=sign*k*(ry if axis==0 else -rx); force,moment=closed(p(*start),slope,0,h,width)
                    ref=reference(p,axis,sign,face,extent,width); se=compare([force,moment],ref); strip_error=max(strip_error,se); need(se<=1e-8,'strip integral mismatch')
                    label='XY'[axis]+('+' if sign>0 else '-')
                    req=dict(format='tensorarchitect-rc-biaxial-demand',schemaVersion=1,memberId=fid.split('/')[-1],objectId=f['objectId'].split('/')[-1],sourceResultSHA256=sha(pp),section=section,demand=dict(axialKN=0,momentXKNm=moment/1000,momentYKNm=0,source=SOURCE))
                    requests.append(req); rows.append(dict(caseId=case,footingId=fid,objectId=f['objectId'],columnId=cols[0]['id'],face=label,faceForceN=force,faceMomentNm=moment,referenceForceN=ref[0],referenceMomentNm=ref[1],analysisSHA256=sha(ap),pressureSHA256=sha(pp),status='PRESSURE_COMPONENT_EQUILIBRIUM_ONLY'))
        need(seen==set(feet),'missing footing')
    need(len(rows)==128 and len(bars)==352,'coverage')
    tmp=pathlib.Path(tempfile.mkdtemp(prefix='.footing-',dir=out.parent))
    try:
        dump(tmp/'requests.json',requests)
        subprocess.run(['node','--input-type=module','-e',rc.NODE,str((repo/'dist/core/structural-detailing/rc-biaxial-demand.js').resolve()),str(tmp/'requests.json'),str(tmp/'witnesses.json')],check=True)
        ws=load(tmp/'witnesses.json'); need(len(ws)==len(rows),'witness count'); maxerr=0.
        for row,req,w in zip(rows,requests,ws):
            need(w['memberId']==req['memberId'] and w['objectId']==req['objectId'] and w['demand']==req['demand'] and w['sourceResultSHA256']==req['sourceResultSHA256'] and w['engineeringApproved'] is False,'witness binding')
            s=w['witness']['strain']; e,gx,gy=[s[k] for k in ('center','gradientXPerMm','gradientYPerMm')]; section=req['section']; b=section['widthMm']/2; h=section['depthMm']/2
            concrete=lambda v:0 if v<=0 else 25 if v>=.002 else 25*(2*v/.002-(v/.002)**2)
            steel=lambda v:max(-400,min(400,200000*v))
            val=rc.rect((-b,b,-h,h),[0,.002],concrete,e,gx,gy)
            for p in section['patches']:
                x,y,dx,dy=[p[k] for k in ('xMm','yMm','widthMm','depthMm')]; box=(x-dx/2,x+dx/2,y-dy/2,y+dy/2); val+=rc.rect(box,[-.002,.002],steel,e,gx,gy)-rc.rect(box,[0,.002],concrete,e,gx,gy)
            err=compare(val/np.array([1000,1e6,1e6]),[0,req['demand']['momentXKNm'],0]); need(err<=1e-8,'independent section equilibrium'); maxerr=max(maxerr,err); row.update(kernelResidual=w['maxScaledResidual'],independentResidual=err,sectionInputSHA256=w['inputSHA256'])
        def table(name,records):
            with (tmp/name).open('w',newline='') as f:
                writer=csv.DictWriter(f,fieldnames=list(records[0])); writer.writeheader(); writer.writerows(records)
        table('strip-witness.csv',rows); dump(tmp/'bars.json',bars); table('quantity.csv',[{k:v for k,v in b.items() if k not in ('start','end')} for b in bars]); digest=sha(tmp/'strip-witness.csv'); geom=sha(tmp/'bars.json')
        doc=ezdxf.new('R2013'); doc.units=6; doc.appids.new('TENSOR'); doc.layers.new('TRIAL_BARS'); doc.layers.new('TRIAL_FOOTING'); ms=doc.modelspace()
        for fid,obj,node,(x,y,z),L,B in scope:
            ms.add_lwpolyline([(x-L/2,y-B/2),(x+L/2,y-B/2),(x+L/2,y+B/2),(x-L/2,y+B/2)],close=True,dxfattribs={'layer':'TRIAL_FOOTING','elevation':z}); ms.add_text(fid,dxfattribs={'height':.08,'insert':(x,y,z)})
        for b in bars:
            line=ms.add_line(b['start'],b['end'],dxfattribs={'layer':'TRIAL_BARS'}); line.set_xdata('TENSOR',[(1000,b['id']),(1000,b['objectId']),(1000,receipt['candidateSHA256']),(1000,digest),(1000,geom),(1040,diameter)])
        doc.saveas(tmp/'footing-trial.dxf'); lookup={b['id']:b for b in bars}
        def readback(path,shift=None):
            d=ezdxf.readfile(path); seen=set(); err=0.
            for line in d.modelspace().query('LINE[layer=="TRIAL_BARS"]'):
                tags=[t.value for t in line.get_xdata('TENSOR')]; bid=tags[0]; b=lookup[bid]; need(bid not in seen and tags[1:]==[b['objectId'],receipt['candidateSHA256'],digest,geom,diameter],'CAD bind'); seen.add(bid)
                points=np.array([b['start'],b['end']]); points+=np.array(shift[1]) if shift and bid==shift[0] else 0
                need(np.max(np.abs(points-np.array([line.dxf.start,line.dxf.end])))<=1e-10,'CAD coords'); err=max(err,abs(math.dist(line.dxf.start,line.dxf.end)-b['lengthM']))
            need(seen==set(lookup) and err<=1e-10,'CAD coverage/length'); return d,err
        d,le=readback(tmp/'footing-trial.dxf'); line=list(d.modelspace().query('LINE[layer=="TRIAL_BARS"]'))[0]; bid=line.get_xdata('TENSOR')[0].value; shift=(.001,.002,.003); line.translate(*shift); d.saveas(tmp/'footing-review.dxf'); readback(tmp/'footing-review.dxf',(bid,shift))
        result=dict(baseSHA=BASE,sourceReceiptSHA256=PIN,sourceCandidateSHA256=receipt['candidateSHA256'],footings=16,cases=['G','GX'],faceRows=len(rows),bars=len(bars),maxPressureResidual=pressure_error,maxStripResidual=strip_error,maxSectionResidual=maxerr,maxFaceMomentNm=max(r['faceMomentNm'] for r in rows),maxFaceForceN=max(r['faceForceN'] for r in rows),lengthM=sum(b['lengthM'] for b in bars),massKg=sum(b['massKg'] for b in bars),CADReadback=len(bars),CADLengthErrorM=le,CADelementEditedReopened=True,engineeringApproved=False,adoptionAllowed=False,readyForConstruction=False,realProjectCoverageDenominator=None,limitations=[SOURCE,'No footing thickness exists in upstream analytical model; explicitly supplied trial not a real project inference. No full design load combination, self weight, shear/punching, torsion, anchorage, concrete solid or IFC; no stiffness feedback. Review edit is not a design revision.'],files={p.name:sha(p) for p in tmp.iterdir()}); dump(tmp/'receipt.json',result); need(not out.exists(),'output appeared'); tmp.rename(out); print(json.dumps(result))
    except BaseException:
        shutil.rmtree(tmp,ignore_errors=True); raise
if __name__=='__main__': main(*map(pathlib.Path,sys.argv[1:]))

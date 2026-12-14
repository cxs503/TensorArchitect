"""Fixed public synthetic three-storey analysis-to-RC equilibrium receipt, not a design."""
import csv, hashlib, json, math, pathlib, subprocess, sys, tempfile, shutil
import numpy as np
import ezdxf

def need(ok, message):
    if not ok: raise ValueError(message)
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def dump(p, value): p.write_text(json.dumps(value, indent=2, allow_nan=False)+'\n')
def load(p): return json.loads(p.read_text())
PINS = {
 'G': ('a69b20ef05f50e7df91035d89e0759b86c39c04a3cc6f807bab72574e95284d0','e9796fcdecb188d77c3f3b3ae0225366102db063264f772e54ad30c445018fd9','7b4e14f32a1a5a143e524db2c48441f836964134327b982901e0d330a963515f'),
 'GX': ('5d77b586ff82f2261206f8e7e22a98b26249d77d5f6a3687d9c8c35f7b398229','3b842a1171b81578905eb0020ac8689b38f757fba1c96f5bfaf59c5a22ffab08','2d568bee93a465a64d748f18f4a20dff814d80183e947801634b8acf3f3abc0e')}
BLOBS={'dist/core/production-data.js':'5f88d705faed12b7321c15f6a4743bce2cc2094e','dist/core/structural-detailing/rc-biaxial-demand.js':'32b3c0194f77da1fca361baeac976bb5842bbc51','dist/core/structural-detailing/rc-biaxial-strain.js':'71a0a967b1f67cd4a28600947cad2b2f89d5ac92'}
MODEL='ebd62100768febe6e560bb079694cbbad1bbad503f05fc5431102895c6565757'
SOURCE='Public synthetic trial; same 400 mm square section, hypothetical 4D20, not approved.'
NODE='''import fs from 'node:fs'; import {pathToFileURL} from 'node:url';
const [modulePath, input, output] = process.argv.slice(1);
const {solveRcBiaxialDemand}=await import(pathToFileURL(modulePath));
const reqs=JSON.parse(fs.readFileSync(input));
const result=[];
for(const p of reqs){const w=await solveRcBiaxialDemand(p);if(!w.converged||w.maxScaledResidual>1e-8)throw Error('equilibrium failed '+p.memberId);result.push(w);}
fs.writeFileSync(output,JSON.stringify(result));'''
# Separate piecewise Gaussian reference, not the kernel's polygon integration.
RULE=list(zip(*np.polynomial.legendre.leggauss(3)))
def rect(bounds,bands,stress,e,gx,gy):
    x0,x1,y0,y1=bounds
    def cuts(a,b,extra): return [a]+sorted(set(v for v in extra if a<v<b))+[b]
    xs=cuts(x0,x1,[(v-e-gy*y)/gx for v in bands for y in (y0,y1)] if gx else [])
    total=np.zeros(3)
    for lo,hi in zip(xs,xs[1:]):
        dx=(hi-lo)/2; cx=(lo+hi)/2
        for t,w in RULE:
            x=cx+dx*t; ys=cuts(y0,y1,[(v-e-gx*x)/gy for v in bands] if gy else [])
            for lo2,hi2 in zip(ys,ys[1:]):
                dy=(hi2-lo2)/2; cy=(lo2+hi2)/2
                for q,z in RULE:
                    y=cy+dy*q; f=dx*dy*w*z*stress(e+gx*x+gy*y); total+=f*np.array([1,y,x])
    return total

def main(root,repo,out):
    need(not out.exists(),'new output required')
    for name,digest in BLOBS.items():
        b=(repo/name).read_bytes(); need(hashlib.sha1(f'blob {len(b)}\0'.encode()+b).hexdigest()==digest,'kernel drift '+name)
    section={'widthMm':400,'depthMm':400,'source':SOURCE,'concrete':{'strengthMPa':25,'peakStrain':.002,'ultimateStrain':.0035,'source':SOURCE},'steel':{'yieldMPa':400,'modulusMPa':200000,'ultimateStrain':.025,'source':SOURCE},'patches':[{'id':f'B{i}','xMm':x,'yMm':y,'widthMm':math.sqrt(math.pi*100),'depthMm':math.sqrt(math.pi*100),'source':SOURCE} for i,(x,y) in enumerate(( (x,y) for x in (-145,145) for y in (-145,145) ))]}
    requests=[]; identities=[]; members=None; nodes=None
    for case,pins in PINS.items():
        d=root/case; paths=[d/'bundle.json',d/'result/receipt.json',d/'result/concurrent-actions.csv']; need(tuple(map(sha,paths))==pins,'stale source '+case)
        manifest=load(paths[0])['manifest']; receipt=load(paths[1]); need(receipt['sourceModelSHA256']==MODEL and receipt['caseId']==case and receipt['files']['concurrent-actions.csv']==pins[2] and receipt['engineeringApproved'] is False,'receipt mismatch')
        m={x['id']:x for x in manifest['members']}; n={x['id']:x['position'] for x in manifest['nodes']}
        need(len(m)==120 and len(n)==64 and (members is None or (m==members and n==nodes)),'scope mismatch'); members,nodes=m,n
        expected={(k,i/4) for k in m for i in range(13)}
        for row in csv.DictReader(paths[2].open()):
            mid=row['memberId'].removeprefix('B0/'); station=float(row['station_m']); key=(mid,station); need(key in expected,'duplicate or unexpected station'); expected.remove(key); member=m[mid]
            need(row['caseId']==case and row['memberId']=='B0/'+mid and row['objectId']=='B0/'+member['objectId'] and row['from']=='B0/'+member['from'] and row['to']=='B0/'+member['to'] and row['sectionId']==member['sectionId'] and row['materialId']==member['materialId'],'member binding')
            p,q=np.array(n[member['from']]),np.array(n[member['to']]); need(np.max(np.abs(p+(q-p)*station/3-np.array([float(row[k]) for k in ('X_m','Y_m','Z_m')])))<1e-10,'station coordinate')
            demand={'axialKN':-float(row['N_N'])/1000,'momentXKNm':-float(row['My_Nm'])/1000,'momentYKNm':float(row['Mz_Nm'])/1000,'source':SOURCE}
            requests.append({'format':'tensorarchitect-rc-biaxial-demand','schemaVersion':1,'memberId':mid,'objectId':member['objectId'],'sourceResultSHA256':pins[2],'section':section,'demand':demand}); identities.append(row)
        need(not expected,'missing station')
    need(len(requests)==3120,'coverage')
    tmp=pathlib.Path(tempfile.mkdtemp(prefix='.rc-receiving-',dir=out.parent))
    try:
        dump(tmp/'requests.json',requests)
        subprocess.run(['node','--input-type=module','-e',NODE,str((repo/'dist/core/structural-detailing/rc-biaxial-demand.js').resolve()),str(tmp/'requests.json'),str(tmp/'witnesses.json')],check=True)
        results=load(tmp/'witnesses.json'); need(len(results)==3120,'result count')
        concrete=lambda v: 0 if v<=0 else 25 if v>=.002 else 25*(2*v/.002-(v/.002)**2)
        steel=lambda v:max(-400,min(400,200000*v)); mx=0.; maxkernel=0.; controls={}
        with (tmp/'section-calculation.csv').open('w',newline='') as f:
            cols=list(identities[0])+['modelSHA256','actionsSHA256','sectionInputSHA256','strain','gx_per_mm','gy_per_mm','kernelResidual','independentResidual','maxAbsSteelStrain','status']; writer=csv.DictWriter(f,fieldnames=cols); writer.writeheader()
            for row,req,w in zip(identities,requests,results):
                need(w['memberId']==req['memberId'] and w['objectId']==req['objectId'] and w['sourceResultSHA256']==req['sourceResultSHA256'] and w['demand']==req['demand'] and w['engineeringApproved'] is False,'result binding')
                s=w['witness']['strain']; e,gx,gy=(s[k] for k in ('center','gradientXPerMm','gradientYPerMm')); val=rect((-200,200,-200,200),[0,.002],concrete,e,gx,gy); steelstrain=0.
                for p in section['patches']:
                    x,y,a,b=(p[k] for k in ('xMm','yMm','widthMm','depthMm')); bounds=(x-a/2,x+a/2,y-b/2,y+b/2); val+=rect(bounds,[-.002,.002],steel,e,gx,gy)-rect(bounds,[0,.002],concrete,e,gx,gy); steelstrain=max(steelstrain,max(abs(e+gx*xx+gy*yy) for xx in bounds[:2] for yy in bounds[2:]))
                target=np.array([req['demand'][k] for k in ('axialKN','momentXKNm','momentYKNm')]); err=float(np.max(np.abs(val/np.array([1000,1e6,1e6])-target)/np.maximum(1,np.abs(target)))); need(err<=1e-8,'independent section equilibrium'); mx=max(mx,err); maxkernel=max(maxkernel,w['maxScaledResidual'])
                rec=dict(row,modelSHA256=MODEL,actionsSHA256=req['sourceResultSHA256'],sectionInputSHA256=w['inputSHA256'],strain=e,gx_per_mm=gx,gy_per_mm=gy,kernelResidual=w['maxScaledResidual'],independentResidual=err,maxAbsSteelStrain=steelstrain,status='EQUILIBRIUM_ONLY_NOT_APPROVED'); writer.writerow(rec)
                mid=req['memberId']; controls[mid]=rec if mid not in controls or steelstrain>controls[mid]['maxAbsSteelStrain'] else controls[mid]
        need(len(controls)==120,'controls coverage')
        with (tmp/'member-witness-index.csv').open('w',newline='') as f:
            writer=csv.DictWriter(f,fieldnames=cols); writer.writeheader(); writer.writerows(controls.values())
        d=ezdxf.new('R2013'); d.units=6; d.appids.new('TENSOR'); d.layers.new('RC_WITNESS'); ms=d.modelspace(); calcsha=sha(tmp/'section-calculation.csv')
        for mid,m in members.items():
            p,q=nodes[m['from']],nodes[m['to']]; c=controls[mid]; ent=ms.add_line(p,q,dxfattribs={'layer':'RC_WITNESS'}); ent.set_xdata('TENSOR',[(1000,mid),(1000,MODEL),(1000,calcsha),(1000,c['caseId']),(1040,float(c['station_m'])),(1040,c['maxAbsSteelStrain'])]); ms.add_text(mid,dxfattribs={'height':.08,'insert':tuple((a+b)/2 for a,b in zip(p,q))})
        d.saveas(tmp/'member-witness-index.dxf')
        def readback(path):
            doc=ezdxf.readfile(path); seen=set()
            for line in doc.modelspace().query('LINE[layer=="RC_WITNESS"]'):
                tags=[x.value for x in line.get_xdata('TENSOR')]; mid=tags[0]; c=controls[mid]; m=members[mid]; need(mid not in seen and tags[1:4]==[MODEL,calcsha,c['caseId']] and abs(tags[4]-float(c['station_m']))<1e-12 and abs(tags[5]-c['maxAbsSteelStrain'])<1e-12,'CAD binding'); need(np.max(np.abs(np.array([line.dxf.start,line.dxf.end])-np.array([nodes[m['from']],nodes[m['to']]])))<1e-10,'CAD position'); seen.add(mid)
            need(len(seen)==120,'CAD coverage'); return doc
        review=readback(tmp/'member-witness-index.dxf'); review.modelspace().add_text('REVIEW ONLY - NOT FOR CONSTRUCTION',dxfattribs={'height':.15}); review.saveas(tmp/'member-witness-review.dxf'); readback(tmp/'member-witness-review.dxf')
        receipt=dict(modelSHA256=MODEL,pins=PINS,kernelBlobs=BLOBS,memberCount=120,stationRows=3120,cases=['G','GX'],maxKernelResidual=maxkernel,maxIndependentResidual=mx,maxSteelStrain=max(c['maxAbsSteelStrain'] for c in controls.values()),cadReadback=120,cadReviewEditedReopened=True,engineeringApproved=False,adoptionAllowed=False,readyForConstruction=False,realProjectCoverageDenominator=None,limitations='Trial 4D20 at +/-145 mm in 400 mm square; G/GX only; gross-section global analysis not updated; no wall/plate/footing RC design, shear, code, capacity, IFC or approved drawing. Index selects maximum steel strain witness, not normative governing case.',files={p.name:sha(p) for p in tmp.iterdir()}); dump(tmp/'receipt.json',receipt); tmp.rename(out); print(json.dumps(receipt))
    except BaseException:
        shutil.rmtree(tmp,ignore_errors=True); raise
if __name__=='__main__': main(*map(pathlib.Path,sys.argv[1:]))

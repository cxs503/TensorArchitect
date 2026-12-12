"""WP-011 public synthetic fixed-source coordination exchange. Not construction approval.
Usage: python rebar_candidate_exchange.py candidate.ifc output_dir
Requires numpy, ezdxf. Only the previously validated fixed public IFC is accepted.
"""
import csv, hashlib, json, math, re, sys
from pathlib import Path
import numpy as np
import ezdxf
from ezdxf import units

SOURCE='0f23c460acda589d3121dbeea2c7d150d3cfb696383edc0f1f12e1389b5baf34'
APP='TENSOR_WP011'
DENSITY=7850.0
VIEWS={'axes3d':(0,1,2),'xy':(0,1),'xz':(0,2),'yz':(1,2)}

def need(ok,msg):
    if not ok: raise ValueError(msg)

def sha(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()

def split(s):
    out=[]; start=0; depth=0; quoted=False; i=0
    while i<len(s):
        c=s[i]
        if c=="'":
            if quoted and i+1<len(s) and s[i+1]=="'": i+=2; continue
            quoted=not quoted
        elif not quoted:
            if c=='(': depth+=1
            elif c==')': depth-=1
            elif c==',' and depth==0: out.append(s[start:i].strip()); start=i+1
        i+=1
    need(depth==0 and not quoted,'unbalanced STEP'); return out+[s[start:].strip()]

def read_bars(path):
    need(sha(path)==SOURCE,'wrong source SHA256; stale or modified IFC')
    entities={}
    for line in Path(path).read_text(encoding='ascii').splitlines():
        if line.startswith('#'):
            m=re.fullmatch(r'#(\d+)=(IFC[A-Z0-9_]+)\((.*)\);',line)
            need(m is not None,'unsupported STEP line'); k=int(m[1]); need(k not in entities,'duplicate entity'); entities[k]=(m[2],split(m[3]))
    need(any(t=='IFCSIUNIT' and a==['*','.LENGTHUNIT.','$','.METRE.'] for t,a in entities.values()),'expected metre IFC')
    def ref(v):
        need(re.fullmatch(r'#\d+',v) is not None,'reference expected'); return int(v[1:])
    def args(v,t):
        typ,a=entities[ref(v)];need(typ==t,'expected '+t);return a
    def seq(v):
        need(v.startswith('(') and v.endswith(')'),'list expected');return split(v[1:-1])
    def one(v):
        a=seq(v);need(len(a)==1,'single item expected');return a[0]
    def vec(v,t):return np.array([float(x) for x in seq(args(v,t)[0])])
    def unit(v):
        n=np.linalg.norm(v);need(np.isfinite(n) and n>1e-12,'invalid axis');return v/n
    def axis(v):
        a=args(v,'IFCAXIS2PLACEMENT3D');p=vec(a[0],'IFCCARTESIANPOINT');z=unit(vec(a[1],'IFCDIRECTION')) if a[1]!='$' else np.array([0.,0.,1.]);x=unit(vec(a[2],'IFCDIRECTION')) if a[2]!='$' else np.array([1.,0.,0.]);x=unit(x-z*np.dot(x,z));m=np.eye(4);m[:3,:3]=np.column_stack((x,np.cross(z,x),z));m[:3,3]=p;return m
    def local(v,seen=()):
        need(v not in seen and len(seen)<32,'placement cycle');a=args(v,'IFCLOCALPLACEMENT');m=axis(a[1]);return m if a[0]=='$' else local(a[0],seen+(v,))@m
    bars={k:a for k,(t,a) in entities.items() if t=='IFCREINFORCINGBAR'};hosts={}
    for t,a in entities.values():
        if t=='IFCRELASSIGNSTOPRODUCT' and a[2]=="'Reinforcement host'":
            for v in seq(a[4]):
                k=ref(v)
                if k in bars:
                    need(k not in hosts,'duplicate host');hosts[k]=entities[ref(a[6])]
    need(len(bars)==98 and bars.keys()==hosts.keys(),'incomplete bar/host set')
    rows=[]
    for k,a in bars.items():
        t,h=hosts[k];need(t in ('IFCWALL','IFCSLAB'),'unsupported host')
        rep=args(a[6],'IFCPRODUCTDEFINITIONSHAPE');shape=args(one(rep[2]),'IFCSHAPEREPRESENTATION');ex=args(one(shape[3]),'IFCEXTRUDEDAREASOLID');p=args(ex[0],'IFCCIRCLEPROFILEDEF');m=local(a[5])@axis(ex[1]);center=np.zeros(2) if p[2]=='$' else vec(args(p[2],'IFCAXIS2PLACEMENT2D')[0],'IFCCARTESIANPOINT');start=(m@[*center,0.,1.])[:3];d=unit(m[:3,:3]@unit(vec(ex[2],'IFCDIRECTION')));length=float(ex[3]);r=float(p[3]);end=start+d*length
        need(abs(float(a[9])-2*r)<1e-9 and abs(float(a[10])-math.pi*r*r)<1e-12 and abs(float(a[11])-length)<1e-9,'bar geometry/quantity mismatch')
        rows.append(dict(guid=a[0].strip("'"),bar_id=a[7].strip("'"),host_guid=h[0].strip("'"),host=h[7].strip("'"),start_m=start.tolist(),end_m=end.tolist(),diameter_mm=2*r*1000,length_m=length,mass_kg=math.pi*r*r*length*DENSITY))
    need(len({r['guid'] for r in rows})==len({r['bar_id'] for r in rows})==98,'duplicate bar identity')
    return sorted(rows,key=lambda r:r['guid'])

def projected(p,axes):return tuple([p[i]*1000 for i in axes]+([0.] if len(axes)==2 else []))

def write_dxf(path,rows,axes):
    doc=ezdxf.new('R2013');doc.units=units.MM;doc.appids.new(APP)
    for host in ('SLAB','WALL'):doc.layers.new(host)
    ms=doc.modelspace()
    for r in rows:
        a,b=[projected(r[k],axes) for k in ('start_m','end_m')];layer=r['host']
        e=ms.add_point(a,dxfattribs={'layer':layer}) if math.dist(a,b)<1e-8 else ms.add_line(a,b,dxfattribs={'layer':layer})
        e.set_xdata(APP,[(1000,SOURCE),(1000,r['guid']),(1000,r['bar_id']),(1000,r['host_guid']),(1040,r['diameter_mm']),(1040,r['length_m'])])
    doc.saveas(path)

def verify_dxf(path,rows,axes):
    doc=ezdxf.readfile(path);need(doc.units==units.MM,'wrong units');a=doc.audit();need(not a.errors and not a.fixes,'DXF audit findings');expected={r['guid']:r for r in rows};seen=set();maxerr=0.;points=0
    for e in doc.modelspace():
        x=[t.value for t in e.get_xdata(APP)];need(len(x)==6 and x[0]==SOURCE and x[1] in expected and x[1] not in seen,'source or identity mismatch');r=expected[x[1]];seen.add(x[1]);need(x[2:4]==[r['bar_id'],r['host_guid']] and abs(x[4]-r['diameter_mm'])<1e-8 and abs(x[5]-r['length_m'])<1e-8 and e.dxf.layer==r['host'],'bar metadata mismatch');a,b=[projected(r[k],axes) for k in ('start_m','end_m')]
        if math.dist(a,b)<1e-8:
            need(e.dxftype()=='POINT','degenerate projection must be point');err=math.dist(a,e.dxf.location);points+=1
        else:
            need(e.dxftype()=='LINE','line expected');err=max(math.dist(a,e.dxf.start),math.dist(b,e.dxf.end))
        maxerr=max(maxerr,err);need(err<=1e-6,'coordinate mismatch')
    need(seen==set(expected),'missing bar');return {'bars':len(seen),'points':points,'lines':len(seen)-points,'max_endpoint_error_mm':maxerr,'audit_errors':0}

def write_csv(path,rows):
    fields=['source_sha256','guid','bar_id','host_guid','host','diameter_mm','length_m','mass_kg','x1_m','y1_m','z1_m','x2_m','y2_m','z2_m']
    with path.open('w',newline='') as f:
        w=csv.writer(f);w.writerow(fields)
        for r in rows:w.writerow([SOURCE,*[r[k] for k in fields[1:8]],*r['start_m'],*r['end_m']])

def verify_csv(path,rows):
    expected={r['guid']:r for r in rows};seen=set();mass=length=0.
    with path.open(newline='') as f:
        for x in csv.DictReader(f):
            g=x['guid'];need(x['source_sha256']==SOURCE and g in expected and g not in seen,'CSV identity/source mismatch');seen.add(g);r=expected[g]
            need(all(x[k]==r[k] for k in ('bar_id','host_guid','host')),'CSV host mismatch')
            for key,vals in [('start_m','x1_m y1_m z1_m'),('end_m','x2_m y2_m z2_m')]:need(math.dist([float(x[v]) for v in vals.split()],r[key])<=1e-9,'CSV coordinates mismatch')
            for k in ('diameter_mm','length_m','mass_kg'):need(abs(float(x[k])-r[k])<=1e-8,'CSV quantity mismatch')
            mass+=float(x['mass_kg']);length+=float(x['length_m'])
    need(seen==set(expected),'missing CSV bars');return {'bars':len(seen),'mass_kg':mass,'length_m':length}

def run(source,out):
    rows=read_bars(source);out=Path(out);out.mkdir(parents=True,exist_ok=False);files={};checks={}
    for name,axes in VIEWS.items():
        path=out/(name+'.dxf');write_dxf(path,rows,axes);checks[name]=verify_dxf(path,rows,axes);files[path.name]=sha(path)
    path=out/'bar_schedule.csv';write_csv(path,rows);checks['schedule']=verify_csv(path,rows);files[path.name]=sha(path)
    report={'source_sha256':SOURCE,'source_revision':3,'scope':'public synthetic straight rebar coordination references; not construction drawings or design approval','engineering_approved':False,'density_kg_m3':DENSITY,'units_dxf':'mm','checks':checks,'files_sha256':files,'ezdxf_version':ezdxf.__version__};(out/'receipt.json').write_text(json.dumps(report,indent=2)+'\n');return report

if __name__=='__main__': print(json.dumps(run(sys.argv[1],sys.argv[2]),indent=2))

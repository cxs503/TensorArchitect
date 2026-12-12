"""Independent bounded IFC4 straight circular bar geometry audit (not a general IFC parser).
Requires numpy and cadquery/OCC. Usage: python validate-surface-bar-ifc-occ.py input.ifc output.json
Only explicit SweptSolid geometry, rigid local placements and simple unvoided rectangular/polygon hosts.
Rejects unsupported geometry rather than approximating it. Input must be a public synthetic fixture.
"""
import hashlib, itertools, json, math, re, sys
from pathlib import Path
import cadquery as cq
import numpy as np


def need(condition, message):
    if not condition:
        raise ValueError(message)


def split(s):
    # Split STEP top-level comma fields; doubled quotes inside a STEP string.
    tokens, start, depth, quoted, i = [], 0, 0, False, 0
    while i < len(s):
        c = s[i]
        if c == "'":
            if quoted and i+1 < len(s) and s[i+1] == "'":
                i += 2
                continue
            quoted = not quoted
        elif not quoted:
            if c == '(': depth += 1
            elif c == ')': depth -= 1
            elif c == ',' and depth == 0:
                tokens.append(s[start:i].strip()); start = i+1
        i += 1
    need(not quoted and depth == 0, 'Unbalanced STEP fields')
    return tokens + [s[start:].strip()]


def refs(s):
    need(s.startswith('(') and s.endswith(')'), 'Expected reference list')
    return split(s[1:-1])


def number(s):
    v = float(s); need(math.isfinite(v), 'Nonfinite number'); return v


def unit(v):
    n = np.linalg.norm(v); need(n > 0, 'Zero direction'); return v/n


def matrix(p, z, x):
    z, x = unit(z), unit(x)
    need(abs(x @ z) < 1e-9, 'Nonorthogonal explicit axes')
    m = np.eye(4); m[:3,:3] = np.column_stack([x, np.cross(z,x), z]); m[:3,3] = p
    return m


class Audit:
    def __init__(self, raw):
        self.e = {}
        s = raw.decode('utf-8')
        need("FILE_SCHEMA(('IFC4'))" in s, 'Expected IFC4')
        for line in s.splitlines():
            if not line.startswith('#'): continue
            m = re.fullmatch(r'(#\d+)=(\w+)\((.*)\);', line)
            need(m is not None, 'Unsupported multiline/complex entity')
            k,t,a = m.groups(); need(k not in self.e, 'Duplicate STEP ID'); self.e[k] = (t,split(a))
        need(any(t=='IFCSIUNIT' and a==['*','.LENGTHUNIT.','$','.METRE.'] for t,a in self.e.values()), 'Expected metre units')

    def get(self, k, t):
        kind, a = self.e[k]; need(kind == t, f'{k}: expected {t}, got {kind}'); return a

    def vec(self, k,t):
        return np.array([number(x) for x in refs(self.get(k,t)[0])])

    def axis(self,k):
        a = self.get(k,'IFCAXIS2PLACEMENT3D')
        return matrix(self.vec(a[0],'IFCCARTESIANPOINT'),np.array([0.,0.,1.]) if a[1]=='$' else self.vec(a[1],'IFCDIRECTION'),np.array([1.,0.,0.]) if a[2]=='$' else self.vec(a[2],'IFCDIRECTION'))

    def place(self,k,seen=()):
        if k=='$': return np.eye(4)
        need(k not in seen and len(seen)<32, 'Placement cycle/depth')
        a=self.get(k,'IFCLOCALPLACEMENT'); return self.place(a[0],(*seen,k)) @ self.axis(a[1])

    def profile2(self,k):
        if k=='$': return np.zeros(2),np.array([1.,0.])
        a=self.get(k,'IFCAXIS2PLACEMENT2D')
        return self.vec(a[0],'IFCCARTESIANPOINT'), np.array([1.,0.]) if a[1]=='$' else unit(self.vec(a[1],'IFCDIRECTION'))

    def geometry(self,k):
        t,a=self.e[k]; m=self.place(a[5]); rep=refs(self.get(a[6],'IFCPRODUCTDEFINITIONSHAPE')[2]); need(len(rep)==1,'Multiple representations unsupported')
        r=self.get(rep[0],'IFCSHAPEREPRESENTATION'); need(r[1:3]==["'Body'","'SweptSolid'"], 'Unsupported representation')
        shapes=refs(r[3]); need(len(shapes)==1,'Multiple solids unsupported')
        g=self.get(shapes[0],'IFCEXTRUDEDAREASOLID'); m=m@self.axis(g[1]); d=unit(self.vec(g[2],'IFCDIRECTION')); h=number(g[3]); need(h>0 and np.linalg.norm(d-[0,0,1])<1e-9,'Expected positive normal extrusion')
        kind,p=self.e[g[0]]
        if t=='IFCREINFORCINGBAR':
            need(kind=='IFCCIRCLEPROFILEDEF','Expected circular bar')
            o,_=self.profile2(p[2]); radius=number(p[3]); need(radius>0,'Invalid radius')
            start=m[:3,:3]@np.r_[o,0]+m[:3,3]; direction=m[:3,2]; end=start+h*direction
            need(abs(number(a[9])-2*radius)<1e-10 and abs(number(a[10])-math.pi*radius**2)<1e-10 and abs(number(a[11])-h)<1e-10,'Bar quantity mismatch')
            solid=cq.Solid.makeCylinder(radius,h,cq.Vector(*start),cq.Vector(*direction))
            return solid, start,end,radius,h
        need(t in ('IFCSLAB','IFCWALL'),'Unsupported host type')
        if kind=='IFCRECTANGLEPROFILEDEF':
            o,x=self.profile2(p[2]); y=np.array([-x[1],x[0]]); w,l=number(p[3]),number(p[4]); need(w>0 and l>0,'Invalid rectangle')
            pts=[o+u*w/2*x+v*l/2*y for u,v in [(-1,-1),(1,-1),(1,1),(-1,1)]]
        elif kind=='IFCARBITRARYCLOSEDPROFILEDEF':
            pts=[self.vec(q,'IFCCARTESIANPOINT') for q in refs(self.get(p[2],'IFCPOLYLINE')[0])]; need(len(pts)>=4 and np.linalg.norm(pts[0]-pts[-1])<1e-9,'Unclosed profile'); pts=pts[:-1]
        else: raise ValueError('Unsupported host profile '+kind)
        plane=cq.Plane(origin=tuple(m[:3,3]), xDir=tuple(m[:3,0]), normal=tuple(m[:3,2]))
        solid=cq.Workplane(plane).polyline([tuple(q) for q in pts]).close().extrude(h).val()
        return solid

    def run(self):
        bars={k:a for k,(t,a) in self.e.items() if t=='IFCREINFORCINGBAR'}; need(bars,'No bars')
        hostmap={}
        for t,a in self.e.values():
            if t!='IFCRELASSIGNSTOPRODUCT' or a[2]!="'Reinforcement host'": continue
            for k in refs(a[4]):
                if k in bars:
                    need(k not in hostmap,'Duplicate host assignment');hostmap[k]=a[6]
        need(set(bars)==set(hostmap),'Incomplete host assignments')
        hosts={k:self.geometry(k) for k in set(hostmap.values())}
        for t,a in self.e.values():
            if t=='IFCRELVOIDSELEMENT': need(a[4] not in hosts,'Host with openings unsupported')
        data={k:self.geometry(k) for k in bars}; tol=1e-10 # m³, explicitly a geometric diagnostic tolerance, not code compliance
        vol_error=0.; outside=[]; invalid=[]; total=0.; pairs=[]; tested=0
        for k,(solid,p,q,r,h) in data.items():
            expected=math.pi*r*r*h; actual=solid.Volume();total+=actual;vol_error=max(vol_error,abs(expected-actual))
            if not solid.isValid(): invalid.append(k)
            common=solid.intersect(hosts[hostmap[k]]).Volume(); delta=actual-common
            if delta>tol:outside.append({'id':bars[k][7].strip("'"),'outside_m3':delta})
        for a,b in itertools.combinations(data,2):
            sa,p,q,r,_=data[a];sb,u,v,s,_=data[b]
            if np.any(np.maximum(np.minimum(p,q)-r,np.minimum(u,v)-s)>np.minimum(np.maximum(p,q)+r,np.maximum(u,v)+s)):continue
            tested+=1; common=sa.intersect(sb).Volume()
            if common>tol:pairs.append({'a':bars[a][7].strip("'"),'b':bars[b][7].strip("'"),'same_host':hostmap[a]==hostmap[b],'volume_m3':common})
        need(not invalid,'Invalid OCC bar solids')
        return {'entities':len(self.e),'bars':len(bars),'hosts':len(hosts),'occ_version':cq.__version__,'sum_solid_volume_m3':total,'max_abs_analytic_volume_error_m3':vol_error,'outside_host_count':len(outside),'outside_host':outside,'all_pairs':len(bars)*(len(bars)-1)//2,'occ_common_pairs_tested':tested,'positive_volume_overlap_pairs':len(pairs),'same_host_overlap_pairs':sum(x['same_host'] for x in pairs),'cross_host_overlap_pairs':sum(not x['same_host'] for x in pairs),'overlap_volume_tolerance_m3':tol,'overlap_pairs':pairs,'status':'requires-correction' if outside or pairs else 'geometry-subset-pass','full_ifc_schema_checked':False,'engineering_approved':False}

if __name__=='__main__':
    raw=Path(sys.argv[1]).read_bytes(); report=Audit(raw).run();report['input_sha256']=hashlib.sha256(raw).hexdigest();Path(sys.argv[2]).write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({k:v for k,v in report.items() if k not in ('outside_host','overlap_pairs')},indent=2))

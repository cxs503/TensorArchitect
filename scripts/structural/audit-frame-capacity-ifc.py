"""Independent limited IFC4 STEP record/geometry receiving audit for public synthetic #320.
Not a full IFC schema parser or engineering approval. Only explicitly checked rectilinear swept solids.
"""
import argparse, collections, hashlib, json, re, zipfile
from functools import lru_cache
from pathlib import Path
import numpy as np

def require(p,msg):
    if not p: raise ValueError(msg)
def sha(b): return hashlib.sha256(b).hexdigest()
STR=r"'(?:[^']|'')*'"
TOKEN=re.compile(STR+r'|#[0-9]+|[(),]')
def args(s):
    depth=0; start=0; out=[]
    for m in TOKEN.finditer(s):
        t=m.group();
        if t=='(': depth+=1
        elif t==')': depth-=1
        elif t==',' and depth==0: out.append(s[start:m.start()].strip());start=m.end()
        require(depth>=0,'negative nesting')
    require(depth==0,'unclosed nesting');out.append(s[start:].strip());return out

def lst(s):
    require(s.startswith('(') and s.endswith(')'),'not aggregate');return args(s[1:-1])
def ref(s):
    require(re.fullmatch(r'#\d+',s)!=None,'not reference '+s);return int(s[1:])
def unquote(s):
    require(re.fullmatch(STR,s)!=None,'not STEP string');return s[1:-1].replace("''", "'")
def vnorm(a):
    require(np.all(np.isfinite(a)) and np.linalg.norm(a)>0,'invalid axis');return a/np.linalg.norm(a)

class IFC:
    def __init__(self,b):
        self.text=b.decode('utf-8');self.records={};self.raw={}
        require("FILE_SCHEMA(('IFC4'));" in self.text,'not IFC4 fixture')
        data=self.text.split('\nDATA;\n',1)[1].split('\nENDSEC;',1)[0]
        for line in data.splitlines():
            if not line.strip():continue
            m=re.fullmatch(r'#(\d+)=(IFC[A-Z0-9_]+)\((.*)\);',line)
            require(m is not None,'unsupported record form');i=int(m[1]);require(i not in self.records,'duplicate STEP ID');self.records[i]=(m[2],args(m[3]));self.raw[i]=line
        self.refs=0
        for i,line in self.raw.items():
            # references in quoted literals are not entity references
            body=re.sub(STR,'',line.split('=',1)[1]);r=re.findall(r'#(\d+)',body);self.refs+=len(r);require(all(int(j) in self.records for j in r),'dangling reference at '+str(i))
        self.counts=collections.Counter(t for t,a in self.records.values())
        roots=[]
        for t,a in self.records.values():
            if a and re.fullmatch(STR,a[0]) and re.fullmatch(r'[0-3][0-9A-Za-z_$]{21}',unquote(a[0])):roots.append(unquote(a[0]))
        require(len(roots)==len(set(roots)),'duplicate GlobalId');self.root_count=len(roots)
        projects=[a for t,a in self.records.values() if t=='IFCPROJECT'];require(len(projects)==1,'expected one project');units=self.get(ref(projects[0][8]),'IFCUNITASSIGNMENT');length_units=[self.get(ref(u),'IFCSIUNIT') for u in lst(units[0]) if self.records[ref(u)][0]=='IFCSIUNIT' and self.records[ref(u)][1][1]=='.LENGTHUNIT.'];require(length_units==[['*','.LENGTHUNIT.','$','.METRE.']],'unsupported length unit')
    def get(self,i,t):
        typ,a=self.records[i];require(typ==t,f'expected {t}, got {typ} at {i}');return a
    def vec(self,s,t):return np.array([float(v) for v in lst(self.get(ref(s),t)[0])])
    def axis(self,i):
        a=self.get(i,'IFCAXIS2PLACEMENT3D');p=self.vec(a[0],'IFCCARTESIANPOINT');z=vnorm(self.vec(a[1],'IFCDIRECTION')) if a[1]!='$' else np.array([0.,0.,1.]);x=self.vec(a[2],'IFCDIRECTION') if a[2]!='$' else np.array([1.,0.,0.]);x=vnorm(x-z*np.dot(x,z));y=np.cross(z,x);return p,np.column_stack((x,y,z))
    @lru_cache(None)
    def placement(self,i,trail=()):
        require(i not in trail,'cyclic placement');a=self.get(i,'IFCLOCALPLACEMENT');p,R=self.axis(ref(a[1]));
        if a[0]=='$':return p,R
        q,Q=self.placement(ref(a[0]),trail+(i,));return q+Q@p,Q@R
    def members(self):
        out={};levels={}
        for i,(t,a) in self.records.items():
            if t=='IFCRELCONTAINEDINSPATIALSTRUCTURE':
                lv=ref(a[5]);l=self.get(lv,'IFCBUILDINGSTOREY');name=unquote(l[2]);
                for s in lst(a[4]):
                    k=ref(s);require(k not in levels,'duplicate containment');levels[k]=name
        for i,(t,a) in self.records.items():
            if t not in ('IFCBEAM','IFCCOLUMN'):continue
            tag=unquote(a[7]);require(tag not in out,'duplicate structural tag');p,R=self.placement(ref(a[5]));d=self.get(ref(a[6]),'IFCPRODUCTDEFINITIONSHAPE');reps=lst(d[2]);require(len(reps)==1,'multiple reps');rep=self.get(ref(reps[0]),'IFCSHAPEREPRESENTATION');require(unquote(rep[2])=='SweptSolid','unsupported representation');items=lst(rep[3]);require(len(items)==1,'multiple solids');solid=ref(items[0]);s=self.get(solid,'IFCEXTRUDEDAREASOLID');q,Q=self.axis(ref(s[1]));direction=vnorm(self.vec(s[2],'IFCDIRECTION'));length=float(s[3]);require(length>0,'nonpositive length');prof=ref(s[0]);pr=self.get(prof,'IFCRECTANGLEPROFILEDEF');w,h=map(float,pr[3:5]);require(w>0 and h>0,'nonpositive section');pp=self.get(ref(pr[2]),'IFCAXIS2PLACEMENT2D');offset=self.vec(pp[0],'IFCCARTESIANPOINT');require(np.max(np.abs(offset))==0,'unsupported noncentered profile');start=p+R@q;end=start+R@Q@direction*length;out[tag]={'id':i,'guid':unquote(a[0]),'type':t,'level':levels[i],'start':start.tolist(),'end':end.tolist(),'width':w,'height':h,'length':length,'profile':prof,'solid':solid,'volume':w*h*length}
        return out

def compare(f,m,p):
    v=f.members();nodes={n['id']:np.array(n['position']) for n in m['nodes']};sections={s['id']:s for s in m['sections']};bim={e['id']:e for e in p['bim']['elements']};expected={e['objectId'] for e in m['members']};require(set(v)==expected==set(bim),'member coverage mismatch');levels={e['id']:e for e in p['levels']};buildings={e['id']:e for e in p['buildings']};errors=collections.defaultdict(float);volume=0;types=collections.Counter()
    for e in m['members']:
        k=e['objectId'];a=v[k];b=bim[k];g=b['geometry'];lv=levels[b['levelId']];bd=buildings[lv['buildingId']];shift=np.array([bd['x'],bd['y'],lv['elevation']]);require(a['level']==b['levelId'] and a['type']=='IFC'+b['category'].upper(),'type/storey mismatch '+k)
        for key,n in [('start','from'),('end','to')]:
            errors['analysis_endpoint_m']=max(errors['analysis_endpoint_m'],float(np.max(np.abs(np.array(a[key])-nodes[e[n]]))))
            errors['bim_endpoint_m']=max(errors['bim_endpoint_m'],float(np.max(np.abs(np.array(a[key])-(np.array(g[key])+shift)))))
        errors['section_dimension_m']=max(errors['section_dimension_m'],abs(a['width']-g['width']),abs(a['height']-g['height']));errors['section_area_m2']=max(errors['section_area_m2'],abs(a['width']*a['height']-sections[e['sectionId']]['A']));volume+=a['volume'];types[a['type']]+=1
    require(max(errors.values())<1e-9,'geometry/section mismatch '+str(dict(errors)));return {'member_count':len(v),'types':dict(types),'maximum_errors':dict(errors),'gross_member_volume_m3':volume}

def main():
    ap=argparse.ArgumentParser();ap.add_argument('archive',type=Path);ap.add_argument('output',type=Path);a=ap.parse_args();a.output.mkdir(exist_ok=True,parents=True);z=zipfile.ZipFile(a.archive);require(z.testzip() is None,'archive CRC failure')
    raw=z.read('output/bim-and-coordination__model-and-coordination__model.ifc');man=z.read('output/manifest-4.json');mraw=z.read('output/model-4.json');praw=z.read('output/project-4.json');manifest=json.loads(man);model=json.loads(mraw);project=json.loads(praw);require(sha(man)=='bfac5bb42017a904951ed6038c53574f0f12893e8370bc6ca94ccfc04dbac3f9' and model['sourceRevision']==project['revision']==1 and model['sourceModelHash']=='7234e0a39ce6b34b7a28b832c21ad142676df026bfe7eaf92c09487ede5db812','historical baseline mismatch');require(project['id']=='PUBLIC-FRAME-CAPACITY-4' and manifest['engineeringApproved'] is False and manifest['readyForConstruction'] is False,'not unapproved synthetic fixture');entry=next(x for x in manifest['files'] if x['name'].endswith('/model.ifc'));require(entry['sha256']==sha(raw) and entry['bytes']==len(raw),'manifest IFC mismatch');f=IFC(raw);report=compare(f,model,project);report.update({'source_archive_sha256':sha(a.archive.read_bytes()),'manifest_sha256':sha(man),'ifc_sha256':sha(raw),'model_sha256':sha(mraw),'project_sha256':sha(praw),'records':len(f.records),'references':f.refs,'unique_guid_candidates':f.root_count,'length_unit':'m','source_revision':model['sourceRevision'],'source_model_hash':model['sourceModelHash'],'reinforcing_bar_entities':f.counts['IFCREINFORCINGBAR'],'entity_counts':dict(f.counts),'engineering_approved':False,'full_schema_or_external_bim_acceptance':False})
    # Change isolated member profile width by 1 mm; do not silently approve/rebind original version.
    members=f.members();tag=sorted(members)[0];target=members[tag];i=target['profile'];old=f.raw[i];at=f.get(i,'IFCRECTANGLEPROFILEDEF');at=at.copy();at[3]=str(float(at[3])+0.001);new=f'#{i}=IFCRECTANGLEPROFILEDEF('+','.join(at)+');';require(f.text.count(old)==1,'edit ambiguous');edited=f.text.replace(old,new,1).encode();path=a.output/'edit-probe.ifc';path.write_bytes(edited);reopened=IFC(path.read_bytes());changed=[k for k in f.raw if f.raw[k]!=reopened.raw[k]];require(changed==[i],'unexpected record change');after=reopened.members();require(set(members)==set(after),'edited member identity loss');affected=[k for k in members if members[k]!=after[k]];require(affected==[tag],'edit affected other members');require(abs(after[tag]['width']-target['width']-0.001)<1e-12,'edited value mismatch');report['edit_probe']={'tag':tag,'record_id':i,'original_width_m':target['width'],'edited_width_m':after[tag]['width'],'unchanged_records':len(f.records)-1,'edited_ifc_sha256':sha(edited),'manifest_binding':'invalidated','not_approved':True}
    negatives={}
    for name,fn in [('edited_against_original_model',lambda:compare(reopened,model,project)),('missing_referenced_profile',lambda:IFC(f.text.replace(old+'\n','',1).encode())),('duplicate_id',lambda:IFC(f.text.replace(old,old+'\n'+old,1).encode())),('wrong_length_unit',lambda:IFC(f.text.replace('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)','IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)',1).encode())),('wrong_source_digest',lambda:require(entry['sha256']==sha(edited),'manifest IFC mismatch'))]:
        try:fn();raise RuntimeError('negative accepted: '+name)
        except ValueError as exc:negatives[name]=str(exc)
    report['negatives']=negatives;report['original_preserved']=sha(z.read('output/bim-and-coordination__model-and-coordination__model.ifc'))==sha(raw);(a.output/'audit.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n');print(json.dumps(report,indent=2,ensure_ascii=False))
if __name__=='__main__':main()

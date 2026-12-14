"""Independent receiver for the narrow synthetic horizontal, room-axis-aligned duct fixture.
Reads physical STEP placement/profile and native CAD coordinates, not embedded project JSON.
Not a general IFC or construction acceptance parser."""
import csv, hashlib, json, math, pathlib, re, sys
import ezdxf
import numpy as np
TOL=1e-7

def require(v, msg):
    if not v: raise ValueError(msg)

def close(a,b,t=TOL): return np.max(np.abs(np.asarray(a)-np.asarray(b)))<=t

def step_ducts(text):
    ent={int(n):(k,a) for n,k,a in re.findall(r'^#(\d+)=(\w+)\((.*)\);$',text,re.M)}
    def obj(n,k):
        kind,args=ent[n];require(kind==k,f'expected {k} for #{n}, got {kind}');return args
    def refs(s):return [int(n) for n in re.findall(r'#(\d+)',s)]
    def vec(n,k):return np.array([float(v) for v in obj(n,k).strip('()').split(',')])
    def frame(n):
        a,x,y=refs(obj(n,'IFCAXIS2PLACEMENT3D'));z=vec(x,'IFCDIRECTION');u=vec(y,'IFCDIRECTION');v=np.cross(z,u);return vec(a,'IFCCARTESIANPOINT'),np.column_stack([u,v,z])
    def placement(n):
        a=refs(obj(n,'IFCLOCALPLACEMENT'));o,R=frame(a[-1]);
        if len(a)==1:return o,R
        base,Q=placement(a[0]);return base+Q@o,Q@R
    result={}
    for entity,(k,args) in ent.items():
        if k!='IFCDUCTSEGMENT':continue
        p,shape=refs(args);match=re.search(r",'([^']+)',\.RIGIDSEGMENT\.$",args);require(match,'duct native id');key=match[1]
        require(key not in result,'duplicate duct');o,R=placement(p);rep,=refs(obj(shape,'IFCPRODUCTDEFINITIONSHAPE'));rep_args=obj(rep,'IFCSHAPEREPRESENTATION');rep_refs=refs(rep_args);require(len(rep_refs)==2 and "'Body','SweptSolid'" in rep_args,'expected exactly one swept solid');solid=rep_refs[-1];s=obj(solid,'IFCEXTRUDEDAREASOLID');profile,position,direction=refs(s);a,Q=frame(position);d=vec(direction,'IFCDIRECTION');require(close(a,[0,0,0]) and close(Q,np.eye(3)) and close(d,[0,0,1]),'unsupported swept solid orientation');L=float(s.split(',')[-1]);pr=obj(profile,'IFCRECTANGLEHOLLOWPROFILEDEF').split(',');w,h,t=map(float,pr[3:6]);require(w>2*t and h>2*t and t>0 and L>0 and pr[6:]==['$','$'],'invalid or unsupported hollow profile');pl,=refs(pr[2]);position2D=obj(pl,'IFCAXIS2PLACEMENT2D');point,*axis=refs(position2D);require(close(vec(point,'IFCCARTESIANPOINT'),[0,0]) and (not axis or len(axis)==1 and close(vec(axis[0],'IFCDIRECTION'),[1,0])),'unsupported duct profile offset or axis');end=o+R[:,2]*L
        corners=np.array([o+R[:,2]*z+R[:,0]*x for z in [0,L] for W in [w,w-2*t] for x in [-W/2,W/2]])
        outer=np.array([o+R[:,2]*z+R[:,0]*x+R[:,1]*y for z in [0,L] for x in [-w/2,w/2] for y in [-h/2,h/2]])
        inner=np.array([o+R[:,2]*z+R[:,0]*x+R[:,1]*y for z in [0,L] for x in [-w/2+t,w/2-t] for y in [-h/2+t,h/2-t]])
        result[key]={'start':o,'end':end,'w':w,'h':h,'t':t,'xy':corners[:,:2],'outerCorners':outer,'innerCorners':inner,'entity':entity,'placement':p}
    return result

def cad_check(file,expected):
    doc=ezdxf.readfile(file);audit=doc.audit();require(not audit.errors and not audit.fixes,'CAD audit');require(doc.units==4,'CAD millimetres');seen={}
    for e in doc.modelspace().query('LINE[layer=="TA_DUCT"]'):
        tags=dict(v.split('=',1) for c,v in e.get_xdata('TA_BIM') if c==1000 and '=' in v);key=tags['objectId'];require(key in expected,'unmapped duct');seen.setdefault(key,[]).extend([np.array(e.dxf.start)[:2]/1000,np.array(e.dxf.end)[:2]/1000]);
    require(set(seen)==set(expected),'missing duct CAD');err=0
    for key,pts in seen.items():
        actual=np.array(pts);want=expected[key]['xy'];err=max(err,max(min(np.linalg.norm(q-p) for p in want) for q in actual),max(min(np.linalg.norm(q-p) for p in actual) for q in want));
    require(err<TOL,f'CAD geometry mismatch {err}');return doc,err

def receive(root):
    root=pathlib.Path(root);report=[];bad=0
    for mode in ['clear','conflict','missing']:
        folder=root/mode;inp=json.loads((folder/'input.json').read_text());p=inp['project'];r=json.loads((folder/'coordination.json').read_text());manifest=json.loads((folder/'manifest.json').read_text());
        for f in manifest['files']:require(hashlib.sha256((folder/f['name']).read_bytes()).hexdigest()==f['sha256'],'file digest mismatch');
        require(manifest['projectSHA256']==r['projectSHA256'] and manifest['inputsSHA256']==r['inputsSHA256'],'manifest identity');actual=step_ducts((folder/'model.ifc').read_text());require(set(actual)=={e['id'] for e in p['bim']['elements']},'IFC duct set mismatch');ifcerr=0;checks=0;caderr=0
        for e in p['bim']['elements']:
            d=actual[e['id']];g=e['geometry'];l=next(l for l in p['levels'] if l['id']==e['levelId']);b=next(b for b in p['buildings'] if b['id']==l['buildingId']);offset=np.array([b['x'],b['y'],l['elevation']]);ifcerr=max(ifcerr,float(np.max(np.abs(d['start']-(np.array(g['start'])+offset)))),float(np.max(np.abs(d['end']-(np.array(g['end'])+offset)))));require(close([d['w'],d['h'],d['t']],[g['width'],g['height'],g['wallThickness']]),'physical IFC dimensions mismatch');
        require(ifcerr<TOL,'IFC endpoints mismatch')
        for l in r['levels']:
            exp={e['id']:actual[e['id']] for e in p['bim']['elements'] if e['levelId']==l['levelId']};filename=folder/f"BIM-plan-{l['levelId']}.dxf";doc,err=cad_check(filename,exp);caderr=max(caderr,err);save=folder/f"BIM-plan-{l['levelId']}-review.dxf";doc.modelspace().add_text('Synthetic receiver review',dxfattribs={'insert':(0,0),'height':10,'layer':'0'});doc.saveas(save);_,err=cad_check(save,exp);caderr=max(caderr,err)
            if mode=='clear':
                e=doc.modelspace().query('LINE[layer=="TA_DUCT"]')[0];e.dxf.start=(e.dxf.start.x+10,e.dxf.start.y,e.dxf.start.z);tampered=folder/f"BIM-plan-{l['levelId']}-tampered.dxf";doc.saveas(tampered)
                try:cad_check(tampered,exp)
                except ValueError:bad+=1
                else:raise ValueError('tampered CAD accepted')
            for room in l['rooms']:
                # Derive basis and bounding interval from actual room model, independently of reported frame.
                obj=next(o for o in p['bim']['authoring']['rooms'] if o['id']==room['spaceId']);pts=np.array(obj['profile'],dtype=float);u=pts[1]-pts[0];u/=np.linalg.norm(u);v=np.array([-u[1],u[0]]);basis=np.array([u,v]);level=next(q for q in p['levels'] if q['id']==l['levelId']);b=next(q for q in p['buildings'] if q['id']==level['buildingId']);origin=pts[0]+[b['x'],b['y']];extent=np.ptp((pts-pts[0])@basis.T,axis=0);opt=next(o for pair in inp['finishOptions']['pairs'] for o in pair['rooms'] if o['spaceId']==room['spaceId']);
                for c in room['checks']:
                    d=actual[c['segmentId']];a,bp=d['start'],d['end'];xy=(np.array([a[:2],bp[:2]])-origin)@basis.T;require(abs(xy[1,1]-xy[0,1])<TOL,'fixture not room-axis-aligned');z=a[2]-level['elevation'];top=opt['ceiling']['offsetM'] if c['kind']=='finished' else opt['floor']['offsetM']+opt['requiredClearHeightM'];lo=np.array([0,0,opt['floor']['offsetM']]);hi=np.array([*extent,top]);require(close(lo,c['zoneMinM']) and close(hi,c['zoneMaxM']),'zone mismatch');
                    def gap(wrap,clear):
                        low=np.array([min(xy[:,0]),xy[0,1]-d['w']/2-wrap,z-d['h']/2-wrap]);high=np.array([max(xy[:,0]),xy[0,1]+d['w']/2+wrap,z+d['h']/2+wrap]);return float(np.max(np.maximum(low-(hi+clear),(lo-clear)-high)))
                    g0,g1,g2=gap(0,0),gap(c['wrappingM'],0),gap(c['wrappingM'],c['requiredClearanceM']);require(close([g0,g1,g2],[c[k]['maxSignedProjectionGapM'] for k in ['bare','wrapped','clearance']]),'independent interval mismatch');checks+=1
        report.append({'mode':mode,'ifcDucts':len(actual),'ifcEndpointMaxErrorM':ifcerr,'cadPlanMaxErrorM':caderr,'independentIntervalChecks':checks,'selectedFinishTotal':r['coordinatedSelectedFinishTotal']})
    require(bad==2,'expected actual CAD negative cases');return {'cases':report,'cadTamperRejected':bad,'scope':'synthetic same-level axis-aligned horizontal duct independent STEP subset and editable plan DXF; not a general IFC validator'}
if __name__=='__main__':
    r=receive(sys.argv[1]);print(json.dumps(r,indent=2));pathlib.Path(sys.argv[1],'independent-receipt.json').write_text(json.dumps(r,indent=2)+'\n')

# Reference-only route exchange. Reuses the existing project/IFC and CAD receiving
# contracts without inserting a cable, tray or quantity-eligible physical object.
REFERENCE_MISSING = ('selected-cable-carrier','bends-joints','supports','ports',
                     'penetration-firestop','service-access','manufacturer','host')


def reference_segment_distance(a,b,c,d):
    """Exact constrained straight-segment distance, including parallel cases."""
    a,b,c,d=map(lambda p:np.asarray(p,dtype=float),(a,b,c,d));u=b-a;v=d-c
    uu=u@u;vv=v@v;require(uu>0 and vv>0,'zero segment')
    clamp=lambda x:max(0.,min(1.,float(x)))
    pairs=[(s,clamp((a+s*u-c)@v/vv)) for s in (0.,1.)]
    pairs += [(clamp((c+t*v-a)@u/uu),t) for t in (0.,1.)]
    matrix=np.column_stack([u,-v]);st,_,rank,_=np.linalg.lstsq(matrix,c-a,rcond=None)
    if rank==2 and np.all(st>=0) and np.all(st<=1):pairs.append(tuple(st))
    return min(float(np.linalg.norm(a+s*u-c-t*v)) for s,t in pairs)


def receive_reference_routes(root, request_file, candidate, cad_files):
    """Bounded additive IFC annotation and native 3D CAD receiving, no adoption.

    All original IFC entities must remain identical. IFC annotations carry
    geometry, never physical cable/quantity semantics. Each CAD line binds the
    entire native project and exact IFC candidate bytes, not just its own route.
    """
    from receive_authored_service_access import source_hashes, verify_native_ifc
    from itertools import combinations
    import cadquery as cq
    root,request_file,candidate=map(pathlib.Path,(root,request_file,candidate));sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
    q=json.loads((root/'input.json').read_text());base=json.loads((root/'ceiling-assembly.json').read_text());project=q['assemblyRequest']['coordinationInput']['project'];project_sha=source_hashes(q,base)['project'];req=json.loads(request_file.read_text());request_sha=sha(request_file);candidate_sha=sha(candidate)
    require(req['sourceProjectSHA256']==project_sha and req['sourceRevision']==project['revision'],'source project/revision mismatch')
    require(req['sourceIFCSHA256']==sha(root/'source-model.ifc'),'source IFC digest mismatch')
    require(type(req['routeRevision']) is int and req['routeRevision']>0,'route revision')
    original=root/'source-model.ifc';verify_native_ifc(original,project)
    levels={l['id']:l for l in project['levels']};buildings={b['id']:b for b in project['buildings']};expected={};routes={}
    for s in req['segments']:
        key=s['objectId'];require(re.fullmatch(r'[A-Za-z0-9_-]+',key) and key not in expected,'invalid/duplicate route id')
        require(s['status']=='candidate-reference' and s['quantityEligible'] is False and s['engineeringApproved'] is False,'reference eligibility/approval')
        require(s['levelId'] in levels and type(s['index']) is int and s['index']>=0 and re.fullmatch(r'[A-Za-z0-9_-]+',s['routeId']),'route level/index/id')
        a,b=np.asarray(s['startM'],float),np.asarray(s['endM'],float);r=s['referenceRadiusM'];require(a.shape==b.shape==(3,) and np.isfinite([a,b]).all() and np.linalg.norm(a-b)>TOL and type(r) in (float,int) and np.isfinite(r) and r>0,'invalid reference geometry')
        l=levels[s['levelId']];bl=buildings[l['buildingId']];offset=np.array([bl['x'],bl['y'],l['elevation']]);expected[key]={**s,'world':(a+offset,b+offset)};routes.setdefault(s['routeId'],[]).append(expected[key])
    require(expected,'no declared reference segments')
    adjacent=set()
    for segs in routes.values():
        segs.sort(key=lambda s:s['index']);require([s['index'] for s in segs]==list(range(len(segs))),'noncontiguous reference route')
        for a,b in zip(segs,segs[1:]):
            require(close(a['world'][1],b['world'][0]),'disconnected consecutive route');adjacent.add(frozenset((a['objectId'],b['objectId'])))
    def parse(path):
        txt=path.read_text();require("FILE_SCHEMA(('IFC4'));" in txt,'IFC4 required');raw=re.findall(r'^#(\d+)=(\w+)\((.*)\);$',txt,re.M);out={int(n):(k,a) for n,k,a in raw};require(len(raw)==len(out),'duplicate IFC entity');return out
    old,new=parse(original),parse(candidate);require(all(new.get(k)==v for k,v in old.items()),'original native model changed');extra=set(new)-set(old);visited=set()
    def args(n,k):
        require(n in new and new[n][0]==k,f'expected {k} #{n}');return new[n][1]
    def refs(a):return [int(n) for n in re.findall(r'#(\d+)',a)]
    def walk(n):
        if n in old or n in visited:return
        require(n in extra,'dangling reference');visited.add(n)
        for m in refs(new[n][1]):walk(m)
    def point(n):
        p=np.array([float(v) for v in args(n,'IFCCARTESIANPOINT').strip('()').split(',')]);require(p.shape==(3,) and np.isfinite(p).all(),'invalid point');return p
    def frame(n):
        p,z,x=refs(args(n,'IFCAXIS2PLACEMENT3D'));vec=lambda i:np.array([float(v) for v in args(i,'IFCDIRECTION').strip('()').split(',')]);u,w=vec(x),vec(z);require(close([u@u,w@w,u@w],[1,1,0]),'invalid frame');return point(p),np.column_stack((u,np.cross(w,u),w))
    def placement(n,seen=()):
        require(n not in seen,'placement cycle');rr=refs(args(n,'IFCLOCALPLACEMENT'));require(len(rr) in (1,2),'invalid placement');o,R=frame(rr[-1]);
        if len(rr)==1:return o,R
        p,Q=placement(rr[0],(*seen,n));return p+Q@o,Q@R
    storeys={a.split(',')[2].strip("'"):(n,refs(a)[0]) for n,(k,a) in old.items() if k=='IFCBUILDINGSTOREY'}
    annotations={};contained={};linked={}
    for n in extra:
        k,a=new[n]
        if k=='IFCANNOTATION':
            m=re.fullmatch(r"'([0-3][0-9A-Za-z_$]{21})',\$,'([A-Za-z0-9_-]+)',\$,'ReferenceRoute',#(\d+),#(\d+)",a);require(m is not None and m[2] not in annotations,'invalid reference annotation');annotations[m[2]]=(n,m[1],int(m[3]),int(m[4]))
        if k=='IFCRELCONTAINEDINSPATIALSTRUCTURE':
            *objects,host=refs(a)
            for obj in objects:contained.setdefault(obj,[]).append((n,host))
        if k=='IFCRELDEFINESBYPROPERTIES':
            *objects,ps=refs(a)
            for obj in objects:linked.setdefault(obj,[]).append((n,ps))
    require(set(annotations)==set(expected),'reference IFC object coverage mismatch')
    guids=[a.split(',',1)[0] for k,a in new.values() if re.match(r"^'[0-3][0-9A-Za-z_$]{21}',\$",a)];require(len(guids)==len(set(guids)),'duplicate IFC identity')
    actual={};objects=[]
    def properties(s):return {'SourceProjectSHA256':project_sha,'SourceIFCSHA256':req['sourceIFCSHA256'],'RouteRequestSHA256':request_sha,'RouteRevision':str(req['routeRevision']),'ObjectId':s['objectId'],'LevelId':s['levelId'],'RouteId':s['routeId'],'SegmentIndex':str(s['index']),'ReferenceRadiusM':str(s['referenceRadiusM']),'QuantityEligible':'false','EngineeringApproved':'false','Status':'candidate-reference','MissingConditions':'|'.join(REFERENCE_MISSING)}
    for key,s in expected.items():
        n,guid,p,shape=annotations[key];lid=s['levelId'];item={'objectId':key,'levelId':lid,'globalId':guid,'quantityEligible':False,'engineeringApproved':False}
        try:
            host,pl=storeys[lid];require(len(contained.get(n,[]))==1 and contained[n][0][1]==host and refs(args(p,'IFCLOCALPLACEMENT'))[0]==pl,'reference storey or placement mismatch');(rel,ps),=linked[n];psa=args(ps,'IFCPROPERTYSET');require(psa.split(',')[2]=="'TA_ReferenceRoute'",'reference property set');props={}
            for prop in refs(psa):
                m=re.fullmatch(r"'([^']+)',\$,IFCTEXT\('([^']*)'\),\$",args(prop,'IFCPROPERTYSINGLEVALUE'));require(m is not None and m[1] not in props,'invalid reference property');props[m[1]]=m[2]
            require(props==properties(s),'reference version/role/eligibility mismatch');rep,=refs(args(shape,'IFCPRODUCTDEFINITIONSHAPE'));ra=args(rep,'IFCSHAPEREPRESENTATION');context,curve=refs(ra);require(context in old and old[context][0]=='IFCGEOMETRICREPRESENTATIONCONTEXT' and "'Axis','Curve3D'" in ra,'non-reference IFC representation');a,b=refs(args(curve,'IFCPOLYLINE'));o,R=placement(p);actual[key]=(o+R@point(a),o+R@point(b));err=float(np.max(np.abs(np.asarray(actual[key])-np.asarray(s['world']))));require(err<TOL,'IFC endpoint mismatch');item.update(status='verified-reference',maxIFCErrorM=err)
            for m in (n,rel,contained[n][0][0]):walk(m)
        except (ValueError,KeyError,TypeError,AssertionError) as e:item.update(status='rejected',reason=str(e))
        objects.append(item)
    if all(o['status']=='verified-reference' for o in objects):require(visited==extra,'unmapped additional IFC entities')
    cad_by_level={};require(len(cad_files)==len(levels),'CAD level coverage mismatch')
    for f in map(pathlib.Path,cad_files):
        doc=ezdxf.readfile(f);audit=doc.audit();require(not audit.errors and not audit.fixes and doc.units==4,'CAD audit or unit mismatch');seen={};lid=None
        for e in doc.modelspace().query('LINE[layer=="TA_REFERENCE_ROUTE"]'):
            tags=[v.split('=',1) for c,v in e.get_xdata('TA_BIM') if c==1000 and '=' in v];tag=dict(tags);key=tag.get('ObjectId');require(len(tag)==len(tags) and key in expected and key not in seen,'unmapped or duplicate reference CAD object');s=expected[key];want=properties(s)|{'CandidateIFCSHA256':candidate_sha};require(tag==want,'CAD source/version/eligibility mismatch');require(lid is None or lid==s['levelId'],'mixed CAD level');lid=s['levelId'];pts=np.array([e.dxf.start,e.dxf.end],float)/1000;err=float(np.max(np.abs(pts-np.array(s['world']))));seen[key]=err
        require(lid is not None and lid not in cad_by_level and set(seen)=={k for k,s in expected.items() if s['levelId']==lid},'CAD reference coverage mismatch');cad_by_level[lid]=seen
    for o in objects:
        err=cad_by_level[o['levelId']][o['objectId']];o['maxCADErrorM']=err
        if err>=TOL:o.update(status='rejected',reason='CAD endpoint mismatch')
    pairs=[];blocked={o['levelId'] for o in objects if o['status']!='verified-reference'};verified={o['objectId'] for o in objects if o['status']=='verified-reference'}
    for a,b in combinations(expected,2):
        sa,sb=expected[a],expected[b];row={'a':a,'b':b,'levels':sorted({sa['levelId'],sb['levelId']})}
        if a not in verified or b not in verified:row['status']='blocked-invalid-object';blocked.update(row['levels'])
        elif frozenset((a,b)) in adjacent:row['status']='shared-endpoint-construction-unverified'
        else:
            p,q=actual[a];r,s=actual[b];distance=reference_segment_distance(p,q,r,s)
            edge=lambda a,b:cq.Edge.makeLine(cq.Vector(*(a*1000)),cq.Vector(*(b*1000)));occ=edge(p,q).distance(edge(r,s))/1000;require(abs(occ-distance)<TOL,'independent OCCT finite segment mismatch');gap=distance-sa['referenceRadiusM']-sb['referenceRadiusM'];row.update(distanceM=distance,occtDistanceM=occ,signedReferenceGapM=gap,status='reference-separated' if gap>TOL else 'reference-overlap' if gap< -TOL else 'reference-contact-review')
            if gap<=TOL:blocked.update(row['levels'])
        pairs.append(row)
    prior=json.loads((root/'authored-access.json').read_text());require(prior['projectSHA256']==project_sha and prior['projectRevision']==project['revision'],'prior coordination version mismatch')
    return {'priorKnownFinishSubtotal':prior['knownFinishSubtotal'],'priorCoordinatedSelectedFinishTotal':prior['coordinatedSelectedFinishTotal'],'priorWholeProjectBudget':prior['wholeProjectBudget'],'scope':'declared reference/reference finite-axis capsule pairs only; not collision against physical building, structural or MEP objects; joint construction not checked','sourceProjectSHA256':project_sha,'sourceIFCSHA256':req['sourceIFCSHA256'],'routeRequestSHA256':request_sha,'candidateIFCSHA256':candidate_sha,'routeRevision':req['routeRevision'],'objects':objects,'pairs':pairs,'levels':[{'levelId':lid,'verifiedReferenceObjects':sum(o['levelId']==lid and o['status']=='verified-reference' for o in objects),'expectedReferenceObjects':sum(o['levelId']==lid for o in objects),'referenceEnvelopeClear':lid not in blocked,'constructionAccepted':False} for lid in levels],'referenceGeometryAccepted':all(o['status']=='verified-reference' for o in objects),'quantityEligible':False,'engineeringApproved':False,'nativeModelAdopted':False,'completeBudget':None,'realCoverageDenominator':None,'missingConditions':list(REFERENCE_MISSING)}

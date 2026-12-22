"""Public synthetic two-floor shared-room CAD source and existing native review reports."""
import hashlib, importlib.util, json, math, subprocess, sys
from pathlib import Path
import ezdxf
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('review',Path(__file__).with_name('dxf-room-wall-opening-review.py'))
review=importlib.util.module_from_spec(spec);spec.loader.exec_module(review)
root=Path(sys.argv[1]);root.mkdir(parents=True,exist_ok=True)
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def write(name,data):
    p=root/name;p.write_text(json.dumps(data),encoding='utf-8');return p
two_windows='--two-windows' in sys.argv[2:]
cross_width=next((float(v.split('=')[1]) for v in sys.argv[2:] if v.startswith('--cross-opening-width=')),None)
args=[v for v in sys.argv[2:] if not v.startswith("--same-level=") and v!='--two-windows' and not v.startswith("--cross-pair=") and not v.startswith("--cross-opening-width=")]
same_level=next((int(v.split("=")[1]) for v in sys.argv[2:] if v.startswith("--same-level=")),None)
cross_pair=next((int(v.split("=")[1]) for v in sys.argv[2:] if v.startswith("--cross-pair=")),None)
assert same_level in (None,0,1) and cross_pair in (None,0,1)
assert cross_pair is None or same_level is None
depths=[float(v) for v in args[:2]] if args else [4.,4.]
assert len(depths)==2 and all(3<=d<=8 for d in depths)
window_widths=[float(v) for v in args[2:4]] if len(args)>2 else []
assert not window_widths or len(window_widths)==2 and all(w in (.8,1.4) for w in window_widths)
assert not two_windows or window_widths
assert cross_pair is None or not window_widths
assert cross_width is None or (cross_pair is not None and cross_width in (.8,1.4))
project=root/'project.json'
subprocess.run(['node','--input-type=module','-e',"""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';const p=createBimProject({id:'PUBLIC-REVIEWED-FINISH',floorCount:2});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.types=[...([.8,1.4].map(width=>({id:'WINDOW-'+width,name:'Explicit synthetic window',category:'window',materialId:null,parameters:{width,height:1.1,frameWidth:.05,frameDepth:.08,panelThickness:.04,operation:'fixed'}}))),{id:'DOOR',name:'Explicit synthetic door',category:'door',materialId:null,parameters:{width:1.2,height:2.1,frameWidth:.05,frameDepth:.08,panelThickness:.04,operation:'fixed'}}];fs.writeFileSync(process.argv[1],JSON.stringify(normalizeBuildingProject(p)));""",str(project)],cwd=ROOT,check=True)
base=json.loads(project.read_text());floors=[];inputs=[]
for li,level in enumerate(base['levels']):
    prefix=f'F{li}-'; unit,angle,fmt=(6,0,'asc') if li==0 else (4,37,'bin');factor=.001 if unit==4 else 1.
    doc=ezdxf.new('R2013',units=unit);b=doc.blocks.new('ROOMS')
    depth=depths[li]
    corners=[[(0,0),(4,0),(4,depth),(0,depth)],[(4.2,0),(8.2,0),(8.2,depth),(4.2,depth)]]
    if cross_pair==li:
        corners += [[(x,y+depth+.2) for x,y in c] for c in corners]
    def line(a,c):return b.add_line(tuple(v/factor for v in a),tuple(v/factor for v in c))
    polys=[b.add_lwpolyline([(x/factor,y/factor) for x,y in c],close=True) for c in corners]
    faces=(line((4,0),(4,depth)),line((4.2,depth),(4.2,0)));pairs=[]
    # Use the identical source line entities for both claims on each physical host.
    if cross_pair==li:
        upper=(line((4,depth+.2),(4,2*depth+.2)),line((4.2,2*depth+.2),(4.2,depth+.2)))
        cross_faces=[(line((x+4,depth),(x,depth)),line((x,depth+.2),(x+4,depth+.2))) for x in (0,4.2)]
    for i,c in enumerate(corners):
        room_pairs=[]
        for j,(a,z) in enumerate(zip(c,c[1:]+c[:1])):
            if (i,j)==(0,1):room_pairs.append(faces);continue
            if (i,j)==(1,3):room_pairs.append(faces[::-1]);continue
            if cross_pair==li:
                if (i,j)==(2,1):room_pairs.append(upper);continue
                if (i,j)==(3,3):room_pairs.append(upper[::-1]);continue
                if i<2 and j==2:room_pairs.append(cross_faces[i]);continue
                if i>=2 and j==0:room_pairs.append(cross_faces[i-2][::-1]);continue
            dx,dy=z[0]-a[0],z[1]-a[1];length=math.hypot(dx,dy);n=(dy/length*.2,-dx/length*.2)
            room_pairs.append((line(a,z),line((a[0]+n[0],a[1]+n[1]),(z[0]+n[0],z[1]+n[1]))))
        pairs.append(room_pairs)
    jambs=[line((4,.8),(4.2,.8)),line((4.2,2),(4,2))]
    upper_jambs=[line((4,depth+1),(4.2,depth+1)),line((4.2,depth+2.2),(4,depth+2.2))] if cross_pair==li else []
    cross_jambs=[]
    if cross_width is not None and cross_pair==li:
        cross_jambs=[('DOOR', 'door', 2.1, 0, [line((.3,depth),(.3,depth+.2)),line((1.5,depth+.2),(1.5,depth))]), ('WINDOW-'+str(cross_width), 'window', 1.1, .9, [line((2.1,depth),(2.1,depth+.2)),line((2.1+cross_width,depth+.2),(2.1+cross_width,depth))])]
    window_jambs=[line((.6,0),(.6,-.2)),line((.6+window_widths[li],-.2),(.6+window_widths[li],0))] if window_widths else []
    second_jambs=[line((2.6,0),(2.6,-.2)),line((3.4,-.2),(3.4,0))] if two_windows else []
    g=doc.blocks.new('GROUP');nested=g.add_blockref('ROOMS',(0,0,0),dxfattribs={'rotation':angle})
    top=doc.modelspace().add_blockref('GROUP',(10/factor,20/factor,3/factor))
    instances=[(prefix,top)]
    if same_level==li:
        rad=math.radians(angle)
        second=doc.modelspace().add_blockref('GROUP',((10+10*math.cos(rad))/factor,(20+10*math.sin(rad))/factor,3/factor))
        instances.append((prefix+'B-',second))
    source=root/(prefix+'source.dxf');doc.saveas(source,fmt=fmt);source_hash=sha(source)
    bind={'sourceSHA256':source_hash,'unitEvidenceSHA256':None}
    plane=write(prefix+'plane.json',{**bind,'frameId':'synthetic','source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,3],'uAxis':[1,0,0],'vAxis':[0,1,0]});bind['projectionEvidenceSHA256']=sha(plane)
    for prefix,instance in instances:
        def handle(e):return [instance.dxf.handle,nested.dxf.handle,e.dxf.handle]
        for idx in range(len(corners)):
            i=idx%2; pair_prefix=prefix+('B-' if idx>=2 else '')
            rid=pair_prefix+f'R{i}';wp=[[handle(a),handle(z)] for a,z in pairs[idx]];door_jambs=upper_jambs if idx>=2 else jambs;jp=list(map(handle,door_jambs if i==0 else door_jambs[::-1]));shared_j=1 if i==0 else 3
            cross_j=(2 if idx<2 else 0) if cross_pair==li else -1
            def wall_id(j):return pair_prefix+'SHARED' if j==shared_j else prefix+f'CROSS-{i}' if j==cross_j else f'{rid}-W{j}' 
            room=write(rid+'-room.json',{**bind,'selectionSource':'explicit synthetic room','outer':[handle(polys[idx])],'holes':[]})
            wb={**bind,'boundarySelectionSHA256':sha(room)};wall=write(rid+'-wall.json',{**wb,'selectionSource':'explicit synthetic wall pairs','pairs':wp})
            opening_selections=[{'wallLinePaths':wp[shared_j],'jambLinePaths':jp,'declaredKind':'door'}]
            if i==0 and window_jambs:opening_selections.append({'wallLinePaths':wp[0],'jambLinePaths':list(map(handle,window_jambs)),'declaredKind':'window'})
            if i==0 and second_jambs:opening_selections.append({'wallLinePaths':wp[0],'jambLinePaths':list(map(handle,second_jambs)),'declaredKind':'window'})
            if cross_jambs and i==0:
                for typ,kind,height,sill,jamb in cross_jambs:
                    opening_selections.append({'wallLinePaths':wp[cross_j],'jambLinePaths':list(map(handle,jamb if idx<2 else jamb[::-1])),'declaredKind':kind})
            op=write(rid+'-opening.json',{**wb,'wallSelectionSHA256':sha(wall),'selectionSource':'explicit synthetic openings','openings':opening_selections})
            rp=write(rid+'-report.json',review.inspect(source,room,sha(room),plane,sha(plane),wall,sha(wall),op,sha(op)));inputs.append([source.name,rp.name])
            floors.append({'sourceSHA256':source_hash,'reportSHA256':sha(rp),'levelId':level['id'],'elevation':level['elevation'],'translation':[7,2] if same_level==li or cross_pair==li else [7,5],'reference':'Explicit common frame/level','room':{'id':rid,'name':rid,'kind':'office','reference':'Explicit synthetic room use'},'walls':[{'id':wall_id(j),'name':wall_id(j),'linePaths':p,'kind':'internal' if j in (shared_j,cross_j) else 'external','height':3.1,'reference':'Explicit wall from '+rid} for j,p in enumerate(wp)],'openings':[{'id':pair_prefix+'SHARED-D','name':pair_prefix+'SHARED-D','jambLinePaths':jp,'kind':'door','typeId':'DOOR','height':2.1,'sill':0,'reference':'Explicit door from '+rid}]})
            if cross_jambs and i==0:
                for typ,kind,height,sill,jamb in cross_jambs:
                    oid=prefix+'CROSS-0-'+kind.upper()
                    floors[-1]['openings'].append({'id':oid,'name':oid,'jambLinePaths':list(map(handle,jamb if idx<2 else jamb[::-1])),'kind':kind,'typeId':typ,'height':height,'sill':sill,'reference':'Explicit synthetic cross-pair '+kind+' from '+rid})
            if i==0 and window_jambs:floors[-1]['openings'].append({'id':prefix+'WINDOW','name':prefix+'WINDOW','jambLinePaths':list(map(handle,window_jambs)),'kind':'window','typeId':'WINDOW-'+str(window_widths[li]),'height':1.1,'sill':.9,'reference':'Explicit synthetic exterior window'})
            if i==0 and second_jambs:floors[-1]['openings'].append({'id':prefix+'WINDOW-B','name':prefix+'WINDOW-B','jambLinePaths':list(map(handle,second_jambs)),'kind':'window','typeId':'WINDOW-0.8','height':1.1,'sill':.9,'reference':'Explicit synthetic second exterior window'})
write('admission.json',{'projectSHA256':sha(project),'projectId':base['id'],'projectRevision':base['revision'],'reference':'Public synthetic shared wall admission','sharedWallMode':'opposite-source-pairs-v1','floors':floors});write('inputs.json',inputs)

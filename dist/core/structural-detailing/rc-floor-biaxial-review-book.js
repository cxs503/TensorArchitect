/** Group current, unapproved straight-bar previews into editable local-section
 * sheets by source BIM level. Not a global structural plan or a release. */
import {exportProductionSheetDXF} from '../production-drawings.js';
import {hashJSON,sha256,id,finite,validateFileNames} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const flags=['fullLengthVerified','engineeringApproved','regulatoryComplianceChecked','readyForConstruction','quantityRelease'];
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export async function buildFloorBiaxialReviewBook(preview,expectedPreviewBindingSHA256){
 if(preview?.format!=='tensorarchitect-reviewed-floor-biaxial-preview'||preview.schemaVersion!==1||preview.reviewOnly!==true||flags.some(k=>preview[k]!==false))fail('Expected review-only biaxial preview');
 if(!digest(expectedPreviewBindingSHA256)||preview.bindingSHA256!==expectedPreviewBindingSHA256||await hashJSON(preview.binding)!==expectedPreviewBindingSHA256)fail('Stale or invalid preview binding');
 const members=preview.members,originalFiles=preview.files;
 if(!Array.isArray(members)||members.length>128||!Array.isArray(originalFiles))fail('Invalid preview members or files');
 const coverage=members.map(({geometry,...m})=>m);
 if(await hashJSON(coverage)!==preview.binding.coverageSHA256)fail('Preview coverage mismatch');
 if(preview.counts.sourceMembers!==members.length||preview.counts.editable!==members.filter(m=>m.geometry!==null).length)fail('Preview count mismatch');
 validateFileNames(originalFiles);
 const byName=new Map();
 for(const f of originalFiles){if(typeof f.content!=='string'||await sha256(f.content)!==f.sha256)fail('Preview file digest mismatch');byName.set(f.name,f);}
 const groups=new Map(),seen=new Set(),used=new Set();
 for(const m of members){
  id(m.memberId);id(m.objectId);
  if(seen.has(m.memberId))fail('Duplicate source member');seen.add(m.memberId);
  const level=m.levelId===null?null:id(m.levelId,'source level');
  if(!groups.has(level))groups.set(level,[]);groups.get(level).push(m);
  if(!Array.isArray(m.fileRefs)||!Array.isArray(m.childIds)||!m.childIds.length)fail('Missing member references');
  if(m.geometry===null){if(m.fileRefs.length||m.binding!==null||m.bindingSHA256!==null||m.status==='editable-biaxial-review-preview')fail('Blocked member has released geometry references');continue;}
  if(m.status!=='editable-biaxial-review-preview'||m.calculationStatus!=='discrete-witnesses'||m.geometry.hostId!==m.objectId||m.geometry.engineeringApproved!==false||m.geometry.readyForConstruction!==false||m.fileRefs.length!==2)fail('Invalid review geometry status');
  if(m.binding.calculationBindingSHA256!==preview.binding.calculationBindingSHA256||m.binding.calculationMemberSHA256!==m.calculationMemberSHA256||await hashJSON(m.binding)!==m.bindingSHA256||await hashJSON(m.geometry)!==m.binding.geometrySHA256)fail('Member geometry binding mismatch');
  for(const f of m.fileRefs){if(used.has(f.name)||byName.get(f.name)?.sha256!==f.sha256)fail('Missing or duplicated member drawing reference');used.add(f.name);}
 }
 if(originalFiles.length!==used.size+1||!byName.has('review-coverage.json'))fail('Unexpected preview files');
 const stored=JSON.parse(byName.get('review-coverage.json').content);
 if(stored.bindingSHA256!==preview.bindingSHA256||await hashJSON(stored.coverage)!==preview.binding.coverageSHA256)fail('Stored coverage mismatch');
 const levels=[],files=[];
 const label=(p,value,at,size=12)=>p.push({type:'text',value,at,size,layer:'NOTE'});
 const line=(p,a,b)=>p.push({type:'line',a,b,layer:'GEOMETRY'});
 for(const [levelId,group] of groups){
  const levelNo=levels.length+1,level={levelId,sourceMembers:group.length,editable:group.filter(m=>m.geometry!==null).length,pages:[]};levels.push(level);
  for(let offset=0;offset<group.length;offset+=12){
   const slice=group.slice(offset,offset+12),pageNo=level.pages.length+1,primitives=[],entries=[];
   const name='level-'+String(levelNo).padStart(3,'0')+'/review-sections-'+String(pageNo).padStart(3,'0')+'.dxf';
   const w=Math.max(1000,...slice.map(m=>Math.max((m.geometry?.widthMm??0)+120,(m.memberId.length+m.objectId.length+30)*18)));
   const h=Math.max(400,...slice.map(m=>(m.geometry?.heightMm??0)+180));
   label(primitives,'REVIEW ONLY - LOCAL SECTIONS 1:1 mm - NOT A FLOOR PLAN', [0,90],16);
   label(primitives,'SOURCE LEVEL '+(levelId??'UNASSIGNED')+' PAGE '+pageNo,[0,60]);
   label(primitives,'PREVIEW SHA256 '+expectedPreviewBindingSHA256,[0,30],10);
   for(const [i,m] of slice.entries()){
    const x=(i%3)*w,y=-Math.floor(i/3)*h-60,entry={memberId:m.memberId,objectId:m.objectId,childIds:m.childIds,status:m.status,reason:m.reason??null,memberBindingSHA256:m.bindingSHA256,sourceDrawingRefs:m.fileRefs,sectionCenterMm:null};
    entries.push(entry);
    label(primitives,'MEMBER '+m.memberId+' OBJECT '+m.objectId,[x,y]);
    label(primitives,m.status,[x,y-22],10);
    if(m.geometry===null)continue;
    const g=m.geometry,b=finite(g.widthMm,'width',1,1e5),d=finite(g.heightMm,'depth',1,1e5),cx=x+b/2+20,cy=y-65-d/2;
    entry.sectionCenterMm=[cx,cy];
    const c=[[cx-b/2,cy-d/2],[cx+b/2,cy-d/2],[cx+b/2,cy+d/2],[cx-b/2,cy+d/2]];
    c.forEach((a,j)=>line(primitives,a,c[(j+1)%4]));
    if(!Array.isArray(g.solids)||!g.solids.length)fail('Missing straight bars');
    for(const bar of g.solids){
     const u=finite(bar.xMm,'bar x',-b/2,b/2),v=finite(bar.yMm,'bar y',-d/2,d/2),r=finite(bar.diameterMm,'diameter',1,100)/2;
     if(Math.abs(u)+r>b/2||Math.abs(v)+r>d/2)fail('Bar outside section');
     primitives.push({type:'circle',center:[cx+u,cy+v],radius:r,layer:'GEOMETRY'});
    }
   }
   const content=exportProductionSheetDXF({primitives}),file={name,content,sha256:await sha256(content)};
   files.push(file);level.pages.push({name,sha256:file.sha256,entries});
  }
 }
 const binding={previewBindingSHA256:expectedPreviewBindingSHA256,calculationBindingSHA256:preview.binding.calculationBindingSHA256,levelsSHA256:await hashJSON(levels)},bindingSHA256=await hashJSON(binding);
 const common={format:'tensorarchitect-floor-biaxial-review-book',schemaVersion:1,reviewOnly:true,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,binding,bindingSHA256,levels,counts:{sourceMembers:members.length,editable:preview.counts.editable,levels:levels.length,sheets:files.length},limitations:['Local sections tiled in model space, not a floor plan, fabrication schedule, IFC or approved quantities. Blocked members are text only.','Discrete equilibrium and straight bars only; no continuous capacity, transverse steel, anchorage, seismic or construction approval.']};
 const content=JSON.stringify(common,null,2)+'\n';files.push({name:'review-book-index.json',content,sha256:await sha256(content)});
 validateFileNames(files);return {...common,files};
}

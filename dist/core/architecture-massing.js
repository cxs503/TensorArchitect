/** Original parametric composition studies. These meshes are never original-building BIM. */
import {normalizeBuildingProject,normalizeDesignProfile,generateBuildingLayout} from './building-project.js';
import {resolveBuildingProfile,createProjectForType} from './building-types.js';

export const MASSING_FORMAT='tensorarchitect-massing-study';
export const MASSING_STRATEGIES=['courtyard','pilotis','terraces','cluster','stack','tower','bridge','shells','atrium','shed','ring','bar'];
export const MASSING_PARAMETER_LIMITS=Object.freeze({width:[12,300],depth:[12,300],height:[4,200],levels:[1,40],voidRatio:[.1,.65],spacing:[0,40],rotation:[-180,180]});
const defaults={width:48,depth:36,height:18,levels:4,voidRatio:.3,spacing:6,rotation:0};
const palette={wall:'#e3e0d6',roof:'#738d7c',glazing:'#9bbec5',accent:'#be7958'};
const clone=v=>structuredClone(v),round=v=>Math.round(v*1e6)/1e6;
const string=(v,label,max=300)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw new TypeError(label+'须为有界文本');return v.trim();};
const identifier=(v,label)=>{const s=string(v,label,80);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s))throw new TypeError(label+'格式无效');return s;};
const object=(v,label)=>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(label+'须为普通对象');return v;};
const keys=(v,allowed,label)=>{object(v,label);if(Object.keys(v).some(k=>!allowed.includes(k)))throw new TypeError(label+'包含未知字段');};
const boundedStrings=(v,label,maxCount,maxLength)=>{if(!Array.isArray(v)||v.length>maxCount)throw new TypeError(label+'数量超限');return v.map(x=>string(x,label,maxLength));};
const assumptions=[
  '所有尺寸、层数和比例均为可编辑的研究假设，不是原建筑测绘数据。',
  '体量网格没有墙体层次、房间、门窗、楼梯、结构受力或机电系统语义。',
  '对象可能交叠；未执行实体布尔合并，外包络面积不是建筑面积或工程量。',
];

export function normalizeMassingStudy(input){
  keys(input,['format','schemaVersion','caseId','typeId','name','strategy','parameters','appearance','provenance','designProfile'],'构成研究');
  if(input.format!==MASSING_FORMAT||input.schemaVersion!==1)throw new TypeError('构成研究文件格式或版本无效');
  if(!MASSING_STRATEGIES.includes(input.strategy))throw new TypeError('不支持该构成策略');
  keys(input.parameters,Object.keys(defaults),'构成参数');const parameters={};
  for(const [k,[min,max]] of Object.entries(MASSING_PARAMETER_LIMITS)){const v=input.parameters[k];if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(k==='levels'&&!Number.isInteger(v)))throw new RangeError(k+'须在'+min+'–'+max+'内'+(k==='levels'?'，且为整数':''));parameters[k]=Object.is(v,-0)?0:v;}
  keys(input.appearance,Object.keys(palette),'研究外观');const appearance={};for(const k of Object.keys(palette)){const v=input.appearance[k];if(typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v))throw new TypeError(k+'须为#RRGGBB');appearance[k]=v.toLowerCase();}
  keys(input.provenance,['kind','reference','assumptions','sourceUrls','isOriginalBuildingModel'],'研究来源');
  if(input.provenance.kind!=='original-parametric-study'||input.provenance.isOriginalBuildingModel!==false)throw new TypeError('构成研究必须保留原创示意模型标识');
  const sourceUrls=boundedStrings(input.provenance.sourceUrls??[],'资料网址',8,1500);for(const url of sourceUrls){const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw new TypeError('资料须为无凭据的HTTPS网址');}
  const designProfile=normalizeDesignProfile(input.designProfile),typeId=identifier(input.typeId,'建筑类型');
  if(designProfile&&designProfile.typeId!==typeId)throw new TypeError('研究类型与任务书类型不一致');
  if(designProfile&&(designProfile.sourceCaseId??null)!==(input.caseId??null))throw new TypeError('研究案例与类型任务书来源不一致');
  return {format:MASSING_FORMAT,schemaVersion:1,caseId:input.caseId==null?null:identifier(input.caseId,'案例ID'),typeId,name:string(input.name,'研究名称',180),strategy:input.strategy,parameters,appearance,designProfile,
    provenance:{kind:'original-parametric-study',reference:string(input.provenance.reference,'来源说明',1000),assumptions:boundedStrings(input.provenance.assumptions,'研究假设',16,600),sourceUrls,isOriginalBuildingModel:false}};
}

export function createMassingStudy(caseOrProfile,{overrides={}}={}){
  object(caseOrProfile,'案例或类型任务书');keys(overrides,['name','strategy','parameters','appearance','designProfile'],'研究覆盖值');
  const isCase=Boolean(caseOrProfile.demo),profile=resolveBuildingProfile(overrides.designProfile??(isCase?{typeId:caseOrProfile.typeId,sourceCaseId:caseOrProfile.id}:caseOrProfile));
  const typeId=profile.typeId,caseId=isCase?caseOrProfile.id:profile.sourceCaseId??null;
  const forms={bar:'bar',point:'tower',courtyard:'courtyard',atrium:'atrium',tower:'tower',campus:'cluster',hall:'shed',terraced:'terraces',freeform:'shells',mixed:'bridge'},families={housing:'courtyard',workplace:'tower',retail:'atrium',hospitality:'terraces',dining:'bar',education:'cluster',healthcare:'bar',care:'courtyard',culture:'atrium',sport:'ring',research:'courtyard',industry:'shed',logistics:'shed',transport:'shells',civic:'atrium',sacred:'shells',agriculture:'shed',utilities:'bar',digital:'bar',special:'cluster'};
  const fromProfile=isCase?{}:{width:profile.inputs.width,depth:profile.inputs.depth,height:profile.inputs.floorCount*profile.inputs.floorHeight,levels:profile.inputs.floorCount};
  return normalizeMassingStudy({format:MASSING_FORMAT,schemaVersion:1,caseId,typeId,name:overrides.name??(isCase?caseOrProfile.name+' · 构成研究':'建筑类型 · 构成研究'),strategy:overrides.strategy??caseOrProfile.demo?.strategy??forms[profile.axes.form]??families[typeId.split('.')[0]]??'courtyard',
    parameters:{...defaults,...fromProfile,...caseOrProfile.demo?.parameters,...overrides.parameters},appearance:{...palette,...overrides.appearance},designProfile:profile,
    provenance:{kind:'original-parametric-study',reference:isCase?caseOrProfile.name+'的公开资料提供研究线索；几何为原创参数化构成。':'按类型任务书构建的原创体量研究。',assumptions:[...assumptions,...(caseOrProfile.demo?.assumptions??[])].slice(0,16),sourceUrls:(caseOrProfile.sources??[]).map(s=>s.url).slice(0,8),isOriginalBuildingModel:false}});
}

/** Closed polygon components, with zero-based indices. Intersections are not Booleaned. */
export function massingMesh(input){
  const study=normalizeMassingStudy(input),p=study.parameters,a=study.appearance,vertices=[],faces=[],objects=[];
  const {width:w,depth:d,height:h,levels:n,voidRatio:v,spacing:gap}=p;
  const begin=(name,kind='mass')=>{const o={id:'M'+String(objects.length+1).padStart(3,'0'),name,kind,firstVertex:vertices.length,firstFace:faces.length};objects.push(o);return o;};
  const face=(indices,o,kind='wall',color=a.wall)=>faces.push({indices,objectId:o.id,kind,color});
  const box=(name,x,y,z,bw,bd,bh,color=a.wall)=>{
    if(Math.min(bw,bd,bh)<=0)throw new RangeError('体量尺寸必须为正');const o=begin(name),q=vertices.length;
    vertices.push([x,y,z],[x+bw,y,z],[x+bw,y+bd,z],[x,y+bd,z],[x,y,z+bh],[x+bw,y,z+bh],[x+bw,y+bd,z+bh],[x,y+bd,z+bh]);
    for(const f of [[0,3,2,1],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]])face(f.map(i=>q+i),o,'wall',color);face([4,5,6,7].map(i=>q+i),o,'roof',a.roof);return o;
  };
  const frustum=(name,cx,cy,z,rx,ry,height,topScale=1,segments=24,color=a.wall)=>{
    const o=begin(name),q=vertices.length;for(const top of [false,true])for(let i=0;i<segments;i++){const t=i*2*Math.PI/segments;vertices.push([cx+Math.cos(t)*rx*(top?topScale:1),cy+Math.sin(t)*ry*(top?topScale:1),z+(top?height:0)]);}
    face(Array.from({length:segments},(_,i)=>q+segments-1-i),o,'base',color);face(Array.from({length:segments},(_,i)=>q+segments+i),o,'roof',a.roof);
    for(let i=0;i<segments;i++){const j=(i+1)%segments;face([q+i,q+j,q+segments+j,q+segments+i],o,'wall',color);}return o;
  };
  const vault=(name,x,y,z,bw,bd,bh)=>{
    const o=begin(name,'shell'),q=vertices.length,segments=24,t=Math.min(bw*.035,bh*.15,1.2);
    for(const end of [0,bd])for(const inner of [false,true])for(let i=0;i<=segments;i++){const theta=i*Math.PI/segments;vertices.push([x+bw/2+(bw/2-(inner?t:0))*Math.cos(theta),y+end,z+(bh-(inner?t:0))*Math.sin(theta)]);}
    const at=(end,inner,i)=>q+(end*2+inner)*(segments+1)+i;
    for(let i=0;i<segments;i++){
      face([at(0,0,i),at(0,0,i+1),at(1,0,i+1),at(1,0,i)],o,'roof',a.roof);
      face([at(0,1,i),at(1,1,i),at(1,1,i+1),at(0,1,i+1)],o,'inner',a.wall);
      face([at(0,0,i),at(0,1,i),at(0,1,i+1),at(0,0,i+1)],o,'wall',a.wall);
      face([at(1,0,i),at(1,0,i+1),at(1,1,i+1),at(1,1,i)],o,'wall',a.wall);
    }
    for(const i of [0,segments])face(i===0?[at(0,0,i),at(1,0,i),at(1,1,i),at(0,1,i)]:[at(0,0,i),at(0,1,i),at(1,1,i),at(1,0,i)],o,'edge',a.accent);
  };
  switch(study.strategy){
    case 'courtyard':{const tx=w*(1-v)/2,ty=d*(1-v)/2;box('南翼',0,0,0,w,ty,h);box('北翼',0,d-ty,0,w,ty,h);box('西翼',0,ty,0,tx,d-2*ty,h);box('东翼',w-tx,ty,0,tx,d-2*ty,h);break;}
    case 'pilotis':{const base=h*.24,r=Math.max(.18,Math.min(w,d)*.015),count=Math.max(3,Math.min(7,Math.round(w/(gap+5))));for(let i=0;i<count;i++)for(const y of [d*.18,d*.82])frustum('独立柱',w*(.1+.8*i/(count-1)),y,0,r,r,base,1,12,a.accent);box('架空主层',0,0,base,w,d,h*.6);box('屋面上部',w*.16,d*.2,h*.84,w*.35,d*.45,h*.16);break;}
    case 'terraces':{const steps=Math.min(n,16),step=h/steps;for(let i=0;i<steps;i++){const inset=i/steps*v;box('退台层 '+(i+1),w*inset/2,d*inset,step*i,w*(1-inset),d*(1-inset),step);}break;}
    case 'cluster':{const g=Math.min(gap,Math.min(w,d)*.2),bw=(w-g)/2,bd=(d-g)/2;for(let i=0;i<4;i++)box('院落组团 '+(i+1),(i%2)*(bw+g),Math.floor(i/2)*(bd+g),0,bw,bd,h*[.55,.8,1,.65][i]);break;}
    case 'stack':{const count=Math.min(n,24),levelH=h/count;for(let i=0;i<count;i++){const inset=i%3*v*.18;box('叠合层 '+(i+1),w*inset,d*(i%2?v*.2:0),i*levelH,w*(1-inset),d*(1-v*.2),levelH,i%2?a.wall:a.accent);}break;}
    case 'tower':{box('公共基座',0,0,0,w,d,h*.12);frustum('渐变塔身',w/2,d/2,h*.12,w*.34,d*.34,h*.88,1-v,8,a.glazing);break;}
    case 'bridge':{const bw=w/(3+2*v),space=(w-3*bw)/2;for(let i=0;i<3;i++)box('支撑塔 '+(i+1),i*(bw+space),d*.15,0,bw,d*.7,h*.85);box('空中连体',0,0,h*.85,w,d,h*.15,a.accent);break;}
    case 'shells':{const count=3,g=Math.min(gap,w*.08),bw=(w-(count-1)*g)/count;box('公共基座',0,0,0,w,d,h*.08);for(let i=0;i<count;i++)vault('薄壳研究 '+(i+1),i*(bw+g),d*(i%2?.12:0),h*.08,bw,d*(i%2?.88:1),h*(i===1?.92:.68));break;}
    case 'atrium':{const tx=w*(1-v)/2,ty=d*(1-v)/2;box('南侧空间',0,0,0,w,ty,h);box('北侧空间',0,d-ty,0,w,ty,h);box('西侧空间',0,ty,0,tx,d-2*ty,h);box('东侧空间',w-tx,ty,0,tx,d-2*ty,h);box('中庭轻屋盖',tx,ty,h*.92,w*v,d*v,h*.03,a.glazing);break;}
    case 'shed':{const count=Math.max(2,Math.min(8,n+1)),bw=w/count;for(let i=0;i<count;i++){const o=begin('锯齿跨 '+(i+1)),q=vertices.length,x=i*bw;vertices.push([x,0,0],[x+bw,0,0],[x+bw,d,0],[x,d,0],[x,0,h*.7],[x+bw,0,h],[x+bw,d,h],[x,d,h*.7]);for(const f of [[0,3,2,1],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]])face(f.map(j=>q+j),o,'wall',a.wall);face([4,5,6,7].map(j=>q+j),o,'roof',a.roof);}break;}
    case 'ring':{const o=begin('环形体量'),q=vertices.length,segs=64;for(const z of [0,h])for(const inner of [false,true])for(let i=0;i<segs;i++){const t=i*2*Math.PI/segs,scale=inner?v:1;vertices.push([w/2+Math.cos(t)*w/2*scale,d/2+Math.sin(t)*d/2*scale,z]);}const at=(top,inner,i)=>q+(top*2+inner)*segs+i%segs;for(let i=0;i<segs;i++){const j=i+1;face([at(0,0,i),at(0,0,j),at(1,0,j),at(1,0,i)],o);face([at(0,1,i),at(1,1,i),at(1,1,j),at(0,1,j)],o);face([at(1,0,i),at(1,0,j),at(1,1,j),at(1,1,i)],o,'roof',a.roof);face([at(0,0,i),at(0,1,i),at(0,1,j),at(0,0,j)],o,'base',a.wall);}break;}
    case 'bar':{const g=Math.min(gap,d*.3),depth=(d-g)/2;box('平行长条 A',0,0,0,w,depth,h);box('平行长条 B',w*v*.3,depth+g,0,w*(1-v*.3),depth,h*.7);box('横向联系',w*.4,depth,0,w*.15,Math.max(g,.05),h*.25,a.accent);break;}
  }
  // Storeys are a research parameter, not an inferred gross-floor-area calculation.
  const angle=p.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);for(const point of vertices){const x=point[0]-w/2,y=point[1]-d/2;point[0]=x*c-y*s;point[1]=x*s+y*c;}
  const low=[0,1,2].map(axis=>Math.min(...vertices.map(p=>p[axis]))),high=[0,1,2].map(axis=>Math.max(...vertices.map(p=>p[axis])));
  for(const point of vertices)for(let i=0;i<3;i++)point[i]=round(point[i]-low[i]);
  const bounds={min:[0,0,0],max:high.map((v,i)=>round(v-low[i])),width:round(high[0]-low[0]),depth:round(high[1]-low[1]),height:round(high[2]-low[2])};
  objects.forEach((o,i)=>{o.vertexCount=(objects[i+1]?.firstVertex??vertices.length)-o.firstVertex;o.faceCount=(objects[i+1]?.firstFace??faces.length)-o.firstFace;});
  return {vertices,faces,objects,bounds,units:'m',isOriginalBuildingModel:false,engineeringApproved:false};
}

export function analyzeMassingStudy(input){const s=normalizeMassingStudy(input),mesh=massingMesh(s);return {footprintEnvelopeArea:round(mesh.bounds.width*mesh.bounds.depth),maxHeight:mesh.bounds.height,objectCount:mesh.objects.length,vertexCount:mesh.vertices.length,faceCount:mesh.faces.length,bounds:mesh.bounds,assumptions:[...s.provenance.assumptions],engineeringApproved:false};}
export function serializeMassingStudy(input){return JSON.stringify(normalizeMassingStudy(input),null,2)+'\n';}
export function parseMassingStudy(text){if(typeof text!=='string'||text.length>120000)throw new TypeError('研究文件须为小于120KB的JSON文本');return normalizeMassingStudy(JSON.parse(text));}
export function exportMassingOBJ(input){const s=normalizeMassingStudy(input),m=massingMesh(s),lines=['# TensorArchitect original parametric composition study','# Units: metres. NOT the original building BIM; no engineering approval.', '# '+s.name.replace(/[\r\n]/g,' ')];for(const v of m.vertices)lines.push('v '+v.join(' '));let current=null;for(const f of m.faces){if(f.objectId!==current){current=f.objectId;lines.push('o '+current);}lines.push('f '+f.indices.map(i=>i+1).join(' '));}return lines.join('\n')+'\n';}
const xml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
export function exportMassingPlanSVG(input){const s=normalizeMassingStudy(input),m=massingMesh(s),scale=720/Math.max(m.bounds.width,m.bounds.depth),w=m.bounds.width*scale+80,h=m.bounds.depth*scale+115;const paths=m.faces.filter(f=>f.kind==='roof').map(f=>'<polygon points="'+f.indices.map(i=>[40+m.vertices[i][0]*scale,40+(m.bounds.depth-m.vertices[i][1])*scale].join(',')).join(' ')+'" fill="'+f.color+'" stroke="#425b50" stroke-width="0.7"/>').join('');return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img"><title>${xml(s.name)} · 构成研究平面投影</title><rect width="100%" height="100%" fill="#fafbf8"/>${paths}<text x="40" y="${h-40}" font-family="sans-serif" font-size="15">${xml(s.name)}</text><text x="40" y="${h-18}" font-family="sans-serif" font-size="12">原创参数化构成 · 非原建筑 BIM · 非施工图 · 单位 m</text></svg>\n`;}

/** Explicit envelope translation, never presented as a shape-preserving BIM conversion. */
export function createBuildingFromStudy(input,profile,options={}){
  if(options.mode==='preserve-blocks')return createBuildingsFromOrthogonalStudy(input,profile);
  if(options.mode!==undefined&&options.mode!=='envelope')throw new RangeError('不支持该研究转译方式');
  const s=normalizeMassingStudy(input),base=resolveBuildingProfile({...profile??s.designProfile??{typeId:s.typeId},sourceCaseId:s.caseId}),m=massingMesh(s),floorHeight=s.parameters.height/s.parameters.levels;
  if(floorHeight<2.4||floorHeight>20)throw new RangeError('矩形空间草案的层高须在2.4–20m；请调整研究高度或层数后转换。大跨壳体本身仍保留在研究模型中。');
  const inputs={...base.inputs,width:m.bounds.width,depth:m.bounds.depth,floorCount:s.parameters.levels,floorHeight};
  const resolved=resolveBuildingProfile({...base,inputs,mixedUses:base.mixedUses.map(u=>u.typeId===base.typeId?{...u,inputs}:u)}),p=clone(createProjectForType(resolved));
  p.name=s.name+' · 矩形包络空间草案';p.appearance=clone(s.appearance);p.designProfile={...resolved,sourceCaseId:s.caseId??resolved.sourceCaseId};
  p.site.width=m.bounds.width+24;p.site.depth=m.bounds.depth+24;p.site.setbacks={north:6,south:6,east:6,west:6};p.buildings=[{id:'B01',name:'研究包络空间草案',x:12,y:12,width:m.bounds.width,depth:m.bounds.depth,locked:false}];
  p.levels=Array.from({length:s.parameters.levels},(_,i)=>({id:'L'+String(i+1).padStart(2,'0'),buildingId:'B01',name:(i+1)+'层',elevation:i*floorHeight,height:floorHeight,slabThickness:.25,locked:false}));p.spaces=[];p.walls=[];p.openings=[];p.versions=[];p.designRuns=[];p.issues=[];
  p.provenance={kind:'massing-envelope-translation',reference:s.provenance.reference,note:'使用研究网格的轴对齐外包络，按类型空间需求重新生成正交空间草案。未保留曲面、庭院空洞、退台、架空、悬挑及原体量形状；不是原建筑BIM或原形体转BIM。完整研究模型须另存研究JSON。研究参数：'+JSON.stringify(s.parameters),geometryReviewed:false};
  const next=generateBuildingLayout(normalizeBuildingProject(p),{strategy:'horizontal',corridorWidth:Math.min(4.5,Math.max(1.2,p.constraints.minCorridorWidth))});next.revision=1;return next;
}

/** Only ground-supported orthogonal boxes have a lossless footprint mapping in this kernel.
 * Each box remains a separate building, with its own exterior access and vertical circulation.
 * Adjoining wings are not silently claimed to be connected internal spaces.
 */
export function massingTransferCapabilities(input){
  const study=normalizeMassingStudy(input);
  if(!['courtyard','cluster'].includes(study.strategy))return {preserveBlocks:false,reason:'当前保形转换支持庭院和组团；其他形体可保留研究文件，或明确选择矩形简化。'};
  if(Math.abs(study.parameters.rotation/90-Math.round(study.parameters.rotation/90))>1e-8)return {preserveBlocks:false,reason:'保形转换要求整体旋转为90°的整数倍；任意角度不会被外包框替代。'};
  const mesh=massingMesh(study);
  const blocks=mesh.objects.map(object=>{
    const points=mesh.vertices.slice(object.firstVertex,object.firstVertex+object.vertexCount);
    const low=[0,1,2].map(axis=>Math.min(...points.map(point=>point[axis]))),high=[0,1,2].map(axis=>Math.max(...points.map(point=>point[axis])));
    if(object.vertexCount!==8||Math.abs(low[2])>1e-6)throw new RangeError('保形转换要求每个构成单元是落地矩形体块');
    return {sourceId:object.id,name:object.name,x:low[0],y:low[1],width:round(high[0]-low[0]),depth:round(high[1]-low[1]),height:round(high[2]-low[2])};
  });
  if(blocks.some(block=>block.width<8||block.depth<8))return {preserveBlocks:false,reason:'部分体块净尺度不足以容纳当前走道与楼梯内核；请加宽翼部或调整庭院比例。'};
  return {preserveBlocks:true,reason:'保留每个矩形体块的位置、宽深、高度及庭院/组团间隙；各体块生成独立楼栋。内部连通与专业设计另行核验。',blocks,bounds:mesh.bounds};
}

export function createBuildingsFromOrthogonalStudy(input,profile){
  const study=normalizeMassingStudy(input),capability=massingTransferCapabilities(study);
  if(!capability.preserveBlocks)throw new RangeError(capability.reason);
  const nominalHeight=study.parameters.height/study.parameters.levels;
  if(nominalHeight<2.4||nominalHeight>20)throw new RangeError('保形空间草案的名义层高须在2.4–20m');
  const base=resolveBuildingProfile({...profile??study.designProfile??{typeId:study.typeId},sourceCaseId:study.caseId});
  const inputs={...base.inputs,width:capability.bounds.width,depth:capability.bounds.depth,floorCount:study.parameters.levels,floorHeight:nominalHeight};
  const resolved=resolveBuildingProfile({...base,inputs,mixedUses:base.mixedUses.map(use=>use.typeId===base.typeId?{...use,inputs}:use)});
  const p=clone(createProjectForType(resolved));
  p.name=study.name+' · 保形分栋草案';p.appearance=clone(study.appearance);
  p.site={...p.site,width:capability.bounds.width+24,depth:capability.bounds.depth+24,setbacks:{north:6,south:6,east:6,west:6}};
  p.buildings=capability.blocks.map((block,index)=>({id:'B'+String(index+1).padStart(2,'0'),name:block.name,x:round(block.x+12),y:round(block.y+12),width:block.width,depth:block.depth,locked:false}));
  p.levels=capability.blocks.flatMap((block,index)=>{
    const building=p.buildings[index];let count=Math.max(1,Math.round(block.height/nominalHeight));
    while(count>1&&block.height/count<2.4)count--;
    const height=block.height/count;if(height<2.4||height>20)throw new RangeError(building.name+' 的体块高度无法形成当前支持的楼层');
    return Array.from({length:count},(_,i)=>({id:building.id+'-L'+String(i+1).padStart(2,'0'),buildingId:building.id,name:building.name+' / '+(i+1)+'层',elevation:round(i*height),height:round(height),slabThickness:.25,locked:false}));
  });
  if(p.levels.length>100)throw new RangeError('保形分栋后的楼层总数超过100，请调整研究层数');
  p.spaces=[];p.walls=[];p.openings=[];p.versions=[];p.designRuns=[];p.issues=[];
  p.brief.intent+='\n保形转译：各体块为独立楼栋，保留外形与院落间隙；楼栋间内部连接、连廊及整体疏散尚需设计。';
  p.provenance={kind:'massing-orthogonal-blocks',reference:study.provenance.reference,
    note:'从原创研究的真实矩形体块建立独立楼栋，保留位置、外轮廓、高度及庭院/组团间隙。不是原建筑重建。相接翼部仍为独立外墙，未建立跨翼室内门；各楼栋独立交通。场地为研究假设，项目阈值原样保留，冲突须复核。完整构成参数：'+JSON.stringify(study.parameters),geometryReviewed:false};
  const next=generateBuildingLayout(normalizeBuildingProject(p),{strategy:'horizontal',corridorWidth:Math.min(4.5,Math.max(1.2,p.constraints.minCorridorWidth))});
  next.revision=1;return next;
}

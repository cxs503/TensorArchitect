/** Package independently reopened Blender scenes; never marks a missing model complete. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ARCHITECTURE_CASES} from '../dist/core/architecture-cases.js';

const root=path.resolve(import.meta.dirname,'..');
const input=path.resolve(root,process.argv.find(a=>a.startsWith('--input='))?.slice(8)||'artifacts/world-buildings');
const revision=process.argv.find(a=>a.startsWith('--asset-revision='))?.slice(17)||'pending';
if(revision!=='pending'&&!/^[a-f0-9]{40}$/.test(revision))throw new Error('Expected immutable asset commit SHA');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sourceGroups=Object.fromEntries(['a','b','c'].map(g=>[g,read(path.join(root,`docs/world-case-sources-${g}.json`))]));
const dimensions={
  lengthM:'长度（米）',widthM:'宽度（米）',heightM:'高度（米）',overallWidthM:'总体宽度（米）',
  portalCount:'主框架榀数',portalSpacingM:'主框架间距（米）',primarySpanM:'主跨（米）',columnDiameterM:'主柱直径（米）',
  sideApproxM:'平面边长约（米）',currentOfficialMaximumHeightM:'运营方现列最大高度（米）',historicalConstructionHeightM:'早期建设资料高度（米）',aboveGroundFloors:'地上层数',tubeCount:'管状结构组数',
  sphereRadiusFt:'共同球面半径（英尺）',sphereRadiusMConverted:'共同球面半径换算（米）',
  envelopeM:'平面外包络（米）',patioCount:'庭院数量',overallRoofWidthM:'屋顶总体宽度（米）',diameterM:'主建筑直径（米）',mainRoofMaxHeightM:'屋面最大高度（米）',basementDepthM:'地下深度（米）',readingTerraces:'阅览台地层数',
  floorsPerTower:'每座酒店塔楼层数',towerHeightM:'酒店塔楼约高（米）',skyparkHeightM:'空中花园标高约（米）',modeledPoolLengthM:'泳池长度（米）',compoundMastGroups:'组合桅杆组数',laboratoryFloorM:'实验室楼层长 × 宽（米）',mainStoreys:'主楼层数',storehouseStoreys:'仓储楼层数',
  sunBalconyLevels:'日光阳台层数',externalLeaves:'外部花瓣片数',internalDomeShells:'内部穹顶壳片数',entrances:'入口数量',pools:'水池数量',heightDescriptionM:'公开描述高度（米）',
  northSouthLengthM:'南北外包络（米）',eastWestWidthM:'东西外包络（米）',maximumHeightM:'主体公开最大高度（米）',mainTrussColumns:'主桁架柱组数',seatingTiers:'看台层数',
  nominalLengthM:'名义长度（米）',maximumWidthM:'最大宽度（米）',roofHeightCurrentKewPageM:'Kew 现列屋顶高度（米）',roofHeightNominationApproxM:'申遗资料约高（米）',upperWalkwayM:'高处步道标高（米）',
  approximateLengthM:'大致长度（米）',approximateWidthM:'大致宽度（米）',archHeightM:'拱顶高度（米）',marketStallsAndShopUnits:'摊位及商铺数量',
  architecturalHeightM:'建筑总高度（米）',planArms:'平面翼数',sourceStoryCountConventions:'不同资料的层数口径',interiorDiameterM:'室内直径（米）',interiorTheoreticalHeightM:'室内理论高度（米）',oculusApproximateDiameterM:'天窗约直径（米）',porticoColumns:'前廊柱数',bronzeDoorHeightM:'铜门高度（米）',bronzeDoorApproximateWidthM:'铜门约宽（米）',
};
const extraScope={
  'villa-savoye':'包括主屋、架空柱、带窗、坡道及屋顶空间；门房、全部原装家具及隐蔽构造未完整复原。',
  'fallingwater':'包括主屋、石砌核心、叠层露台与示意水景；地形、瀑布断面和室内布置未按实测复原。',
  'unite-marseille':'包括主要楼体、架空支撑、立面居住网格、公共层及屋顶构筑物；未逐户复原全楼套型。',
  'sesc-pompeia':'包括旧厂房、体育塔体、连桥和场地组织；桥梁节点、原工厂结构及全部室内设施未完整复原。',
  'centre-pompidou':'包括主框架、主要楼层、外置交通和服务管线；管线分类用于表达体系，不是机电施工模型。',
  'sydney-opera-house':'包括公共基座、成组曲面壳体、支承肋与玻璃端墙；各壳片裁切参数及剧场声学内厅未按竣工图复原。',
  'guggenheim-bilbao':'包括主要钛曲面、石材展厅体量和中庭关系；曲面控制点、展厅细部及滨水场地属于研究估计。',
  'sendai-mediatheque':'包括七个地上楼层、十三组管状结构、楼板孔洞与玻璃围护；未复原全部设备、书架和隔断。',
  'rolex-learning-center':'包括起伏楼板与屋面、十四个真实庭院开口、幕墙和选择性阅览陈设；地下层及完整服务房间未复原。',
  'twa-flight-center':'范围为历史航站主厅与通道；后建酒店楼、全部登机设施和运营设备未包含。',
  'therme-vals':'包括石材浴室组群、池体、屋顶和坡地；浴室位置与尺寸为研究估计，未复原全部浴池和地下更衣设施。',
  'bibliotheca-alexandrina':'包括倾斜圆形主楼、七级阅览台地、锯齿采光开口及邻近天文馆；外墙文字使用原创抽象笔画。',
  'marina-bay-sands':'范围为三座酒店塔楼、空中花园、泳池与入口中庭；整个综合度假区和逐间客房未包含。',
  'hsbc-hong-kong':'包括八组组合桅杆、悬挂楼体、桁架和开放底层；构件节点与内部机电未按施工图复原。',
  'salk-institute':'包括对称实验楼、书房、中央庭院与水渠；后续扩建及全部地下空间未完整复原。',
  'fagus-factory':'范围为主办公／生产楼与相邻体量；完整遗产地总平面、设备和厂房内部未按实测复原。',
  'paimio-sanatorium':'复原早期病房翼、七层日光阳台、斜交公共翼及入口；后期改建、职工住宅和逐室家具未完整复原。',
  'lotus-temple':'包括二十七片外部花瓣、十八片内壳、九个入口及九个水池；壳面控制点、配筋和完整室内设施未按原图复原。',
  'beijing-national-stadium':'包括二十四组主桁架、交错杆件和三层看台；杆件截面、连接节点、膜材及全部看台座席未按施工图复原。',
  'kew-palm-house':'包括铁骨玻璃中央厅、两翼、步道、螺旋楼梯和选择性植物；完整植物藏品和结构节点未复原。',
  'markthal-rotterdam':'包括可穿行市场大厅、住宅拱壳、楼层、玻璃端墙和九十六个摊位；墙面采用原创色板，未复制原作壁画或逐套住宅。',
  'burj-khalifa':'包括三翼平面、逐翼退台、一百六十张楼板、幕墙与塔尖；一百六十／一百六十二层是不同资料口径，内部房间、设备及结构设计未复原。',
  'pantheon-rome':'包括圆厅、开放天窗、穹顶凹格、十六根前廊柱和入口；七个礼拜堂未全部掏空，全部雕塑、地面图案及历史构造未复原。',
  'new-gourna':'仅复原新古尔纳清真寺、汗馆与剧场这一公共建筑组群；不是整个村落。三者相对位置、尺寸和部分空间依据公开形态估计。',
};
const reports=[],models=[];
for(const item of ARCHITECTURE_CASES){
  const dir=path.join(input,item.id),manifest=read(path.join(dir,'manifest.json')),validation=read(path.join(dir,'validation.json'));
  const group=Object.keys(sourceGroups).find(g=>sourceGroups[g].cases[item.id]);
  if(!group)throw new Error('Missing source record: '+item.id);
  const source=sourceGroups[group].cases[item.id];
  if(manifest.caseId!==item.id||manifest.status!=='rendered'||manifest.renders.length!==2||new Set(manifest.renders.map(v=>v.view)).size!==2)throw new Error('Incomplete renders: '+item.id);
  if(validation.caseId!==item.id||validation.status!=='passed'||!validation.checks?.length||validation.checks.some(v=>v.passed!==true))throw new Error('Independent scene validation failed: '+item.id);
  if(validation.blendSHA256!==manifest.blend.sha256||validation.sceneDefinitionSHA256!==manifest.sceneDefinitionSHA256)throw new Error('Stale independent validation: '+item.id);
  const defFiles=[`scripts/blender/world_common.py`,`scripts/blender/build_world_cases.py`,`scripts/blender/world_cases_${group}.py`,`docs/world-case-sources-${group}.json`];
  const definition=hash(Buffer.concat(defFiles.map(p=>fs.readFileSync(path.join(root,p)))));
  if(definition!==manifest.sceneDefinitionSHA256)throw new Error('Stale model source: '+item.id);
  const dest=path.join(root,'examples/world-buildings',item.id);fs.mkdirSync(dest,{recursive:true});
  const files={};
  const copy=(key,record,mime)=>{
    if(!/^[a-z0-9.-]+$/.test(record.filename))throw new Error('Invalid asset name');
    const file=path.join(dir,record.filename),bytes=fs.readFileSync(file);
    if(bytes.length!==record.bytes||hash(bytes)!==record.sha256)throw new Error('Asset integrity mismatch: '+file);
    fs.copyFileSync(file,path.join(dest,record.filename));files[key]={...record,mime};
  };
  copy('blend',manifest.blend,'application/octet-stream');
  copy('mesh',{filename:manifest.webMesh.filename,bytes:manifest.webMesh.bytes,sha256:manifest.webMesh.sha256},'application/gzip');
  for(const view of ['exterior','opposite']){
    const render=manifest.renders.find(v=>v.view===view);
    copy(view,render.jpeg,'image/jpeg');copy(view+'Png',render.png,'image/png');
  }
  for(const key of ['manifest','validation']){
    const filename=key+'.json',bytes=fs.readFileSync(path.join(dir,filename));
    copy(key,{filename,bytes:bytes.length,sha256:hash(bytes)},'application/json');
  }
  const published=Array.isArray(source.publishedDimensions)?source.publishedDimensions:Object.entries(source.publishedDimensions||{}).map(([field,value])=>({field,value}));
  const dimensionRows=published.filter(p=>p.field!=='sourceId').map(p=>({label:dimensions[p.field]||p.field,value:Array.isArray(p.value)?p.value.join(p.field==='sourceStoryCountConventions'?' / ':' × '):String(p.value),note:p.field==='modeledPoolLengthM'?'建筑师资料为 151 米，运营方使用约 150 米。':p.field==='historicalConstructionHeightM'?'与现行运营方页面统计口径不同。':''}));
  models.push({id:item.id,name:item.name,englishName:item.englishName,region:item.region,location:item.location,architect:item.architect,status:'verified-rendered',features:manifest.model.features,
    scope:[extraScope[item.id],...(manifest.model.notes||[]),'公开参数列于下表；其余几何比例、分格和细部采用明确的研究估计。模型不代表原建筑的完整竣工 BIM 或工程签审成果。'].filter((v,i,a)=>v&&a.indexOf(v)===i),
    dimensionRows,sources:source.sources.map(s=>({title:s.title||s.publisher||s.url,url:s.url,evidence:s.evidence||s.facts})),sourceRecord:`docs/world-case-sources-${group}.json`,
    publishedDimensions:source.publishedDimensions,estimatedDimensions:source.estimatedDimensions,omissions:source.omissions,
    blenderVersion:manifest.blenderVersion,meshObjects:manifest.meshObjects,triangles:manifest.webMesh.triangles,bounds:manifest.bounds,
    sceneDefinitionSHA256:manifest.sceneDefinitionSHA256,renders:manifest.renders,files,engineeringApproved:false,asBuilt:false});
  reports.push({caseId:item.id,status:validation.status,blendSHA256:validation.blendSHA256,sceneDefinitionSHA256:validation.sceneDefinitionSHA256,validationSHA256:files.validation.sha256,triangles:manifest.webMesh.triangles,meshObjects:manifest.meshObjects,renderViews:manifest.renders.length,checks:validation.checks.length});
}
const generatedAt=new Date().toISOString();
fs.writeFileSync(path.join(root,'dist/world-models.json'),JSON.stringify({format:'tensorarchitect-world-catalogue',schemaVersion:1,assetRevision:revision,generatedAt,models,engineeringApproved:false},null,2)+'\n');
fs.writeFileSync(path.join(root,'docs/world-model-validation.json'),JSON.stringify({format:'tensorarchitect-world-validation-summary',schemaVersion:1,generatedAt,execution:'independent-reopen-of-saved-blend-scenes',caseCount:models.length,renderCount:models.reduce((n,m)=>n+m.renders.length,0),status:'passed',cases:reports,engineeringApproved:false,asBuilt:false,limits:'Verifies saved model geometry, evidence and export integrity; does not certify survey accuracy, structural performance, BIM completeness or code compliance.'},null,2)+'\n');
console.log(JSON.stringify({cases:models.length,renders:48,assetRevision:revision,totalAssetBytes:models.reduce((n,m)=>n+Object.values(m.files).reduce((s,f)=>s+f.bytes,0),0)}));

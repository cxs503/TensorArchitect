import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createProjectDossier,addProjectDocument} from '../dist/core/project-dossier.js';
import {executeAgentTool} from '../dist/core/agent-tool-catalog.js';

function request({wkid=2926,site={},trail={},ring,paths}={}) {
  let dossier=createProjectDossier({name:'GIS 路径复核',brief:'保留公园边界，对比步道方案。'});
  const boundary=[[100,100],[200,100],[200,200],[100,200],[100,100]];
  function attach(id,data){
    const text=JSON.stringify(data);
    dossier=addProjectDocument(dossier,{id,role:'site-survey',originalName:id+'.json',sha256:createHash('sha256').update(text).digest('hex'),bytes:Buffer.byteLength(text)});
    return {documentId:id,text,objectIds:[7]};
  }
  const common={spatialReference:{wkid},objectIdFieldName:'oid'};
  const b=attach('outline',{...common,geometryType:'esriGeometryPolygon',features:[{attributes:{oid:7},geometry:{rings:ring??[boundary]}}],...site});
  const t=attach('lines',{...common,geometryType:'esriGeometryPolyline',features:[{attributes:{oid:7},geometry:{paths:paths??[[[115,115],[185,115]]]}}],...trail});
  return {dossier,projectId:dossier.id,sourceRevision:dossier.sourceRevision,boundary:b,trails:t,widthM:1.5};
}
const run=r=>executeAgentTool('scene.import.park-gis',r);

test('project GIS intake retains projected coordinates, feature IDs, document hashes, goal and explicit design width',async()=>{
  for(const wkid of [2926,26910]){
    const r=request({wkid}),a=await run(r),f=wkid===2926?1200/3937:1;
    assert.equal(a.frame.metresPerGridUnit,f);assert.deepEqual(a.frame.originXY,[100,100]);
    assert.equal(a.projectId,r.projectId);assert.equal(a.sourceRevision,r.sourceRevision);assert.equal(a.brief,r.dossier.brief);
    assert.equal(a.sources.trails.sha256,r.dossier.documents[1].sha256);assert.deepEqual(a.sources.trails.objectIds,[7]);
    const path=a.scene.objects[0];assert.equal(path.id,'trail-7');assert.equal(path.geometry.width,1.5);assert.ok(Math.abs(path.geometry.points[1][0]-85*f)<1e-6);
  }
});

test('project GIS intake rejects stale or changed originals, lost geometry and ambiguous selections',async()=>{
  const r=request();
  for(const opts of [{sourceRevision:0},{projectId:'wrong'},{widthM:0},{boundary:{...r.boundary,text:r.boundary.text.replace('200','210')}},{trails:{...r.trails,objectIds:[7,7]}},{trails:{...r.trails,objectIds:[8]}}]) await assert.rejects(run({...r,...opts}));
  for(const options of [{wkid:4326},{trail:{spatialReference:{wkid:26910}}},{site:{exceededTransferLimit:true}},{trail:{hasZ:true}},{ring:[[[0,0],[5,0],[5,5],[0,5]]]},{ring:[[],[]]},{paths:[[],[]]},{paths:[[[0,0,0],[1,1,1]]]}]) await assert.rejects(run(request(options)));
});

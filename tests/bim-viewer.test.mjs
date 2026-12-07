import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject,createBimDemoProject,applyBimCommands,listBimObjects} from '../dist/core/bim-model.js';
import {defaultBimElement} from '../dist/bim-ui.js';
import {bimViewFaces,bimSectionCaps,clipBimFace,matchesBimFilters,BimViewer} from '../dist/bim-viewer.js';
import {projectBuildingFaces,rasterizeBuildingFaces} from '../dist/building-viewer.js';

const visible=(raster,faces,point)=>faces[raster.owners[Math.floor(point.y)*raster.width+Math.floor(point.x)]];

test('BIM object filters combine level, discipline, category and query without modifying the saved model', () => {
  const project=createBimDemoProject(),before=structuredClone(project),objects=listBimObjects(project);
  const column=objects.find(value=>value.category==='column');
  assert.ok(matchesBimFilters(column,{levelId:column.levelId,discipline:column.discipline,category:'column',search:column.id}));
  assert.equal(matchesBimFilters(column,{category:'duct'}),false);
  assert.equal(matchesBimFilters(objects.find(value=>value.category==='space'),{showSpaces:false}),false);
  const view=bimViewFaces(project,objects,{filters:{category:'column'},ground:false});
  assert.ok(view.faces.length);assert.ok(view.faces.every(value=>value.category==='column'));
  assert.deepEqual(project,before);
});

test('view clipping intersects actual sloped edges and never changes the source polygon', () => {
  const points=[[0,0,0],[2,0,2],[2,2,2],[0,2,0]],copy=structuredClone(points);
  const clipped=clipBimFace(points,{axis:'z',position:1});
  assert.deepEqual(clipped,[[0,0,0],[1,0,1],[1,2,1],[0,2,0]]);
  assert.deepEqual(points,copy);
  assert.deepEqual(clipBimFace(points,{axis:'x',position:-1}),[]);
});

test('plan cut fills a real column cross-section and depth picking identifies the model object', () => {
  let project=createBimProject({floorCount:1});
  const element=defaultBimElement(project,'column',{id:'test-column'});
  element.geometry={kind:'box',x:4,y:4,z:0,width:1,depth:1,height:3,rotation:0};
  project=applyBimCommands(project,[{op:'add',collection:'elements',value:element}]);
  const objects=listBimObjects(project),view=bimViewFaces(project,objects,{mode:'plan',filters:{category:'column'},ground:false});
  assert.equal(view.faces.filter(value=>value.meshKind==='section-cap').length,1);
  const projected=projectBuildingFaces(view.faces,project.site,{width:500,height:400,yaw:0,pitch:Math.PI/2});
  const raster=rasterizeBuildingFaces(projected.faces,500,400,{outlines:false}),building=project.buildings[0];
  const point=projected.projectPoint([building.x+4.5,building.y+4.5,1.2]);
  assert.equal(visible(raster,projected.faces,point).id,'test-column');
  assert.deepEqual(BimViewer.prototype.pick3D.call({width:500,height:400,rasterFrame:{...raster,faces:projected.faces}},point),{kind:'bim',id:'test-column'});
});

test('cut caps preserve a hollow vertical pipe bore; no decorative cap conceals its void', () => {
  let project=createBimProject({floorCount:1});const element=defaultBimElement(project,'pipe',{id:'hollow-riser'});
  element.geometry={kind:'segment',start:[4,4,0],end:[4,4,3],section:'circle',diameter:1,wallThickness:.1};
  project=applyBimCommands(project,[{op:'add',collection:'elements',value:element}]);
  const objects=listBimObjects(project),pipe=objects.find(value=>value.id===element.id),caps=bimSectionCaps(pipe,{axis:'z',position:1.2});
  assert.ok(caps.length>8);
  const view=bimViewFaces(project,objects,{mode:'plan',filters:{category:'pipe'},ground:false});
  const projected=projectBuildingFaces(view.faces,project.site,{width:500,height:400,yaw:0,pitch:Math.PI/2});
  const raster=rasterizeBuildingFaces(projected.faces,500,400,{outlines:false}),building=project.buildings[0];
  const centre=projected.projectPoint([building.x+4,building.y+4,1.2]);
  assert.equal(visible(raster,projected.faces,centre),undefined,'pipe interior is empty at the cut');
  const material=projected.projectPoint([building.x+4.45,building.y+4,1.2]);
  assert.equal(visible(raster,projected.faces,material).id,'hollow-riser');
});

test('vertical section stays at its world plane and leaves source geometry and quantities intact', () => {
  const project=createBimDemoProject(),objects=listBimObjects(project),copy=structuredClone(objects),position=project.buildings[0].x+5;
  const view=bimViewFaces(project,objects,{mode:'section',section:{axis:'x',position},ground:false});
  assert.ok(view.faces.some(value=>value.meshKind==='section-cap'));
  assert.ok(view.faces.every(face=>face.points.every(point=>point[0]<=position+1e-8)));
  assert.deepEqual(objects,copy);
});

test('full BIM faces preserve the exact surface coordinates from the model kernel', () => {
  const project=createBimDemoProject(),objects=listBimObjects(project),view=bimViewFaces(project,objects,{ground:false,colourByDiscipline:false});
  for(const object of objects){const faces=view.faces.filter(value=>value.id===object.id);assert.equal(faces.length,object.faces.length);assert.deepEqual(faces.map(value=>value.points),object.faces.map(value=>value.points));}
});

test('upper-storey plan includes the real crossing riser owned by a lower level', () => {
  const project=createBimDemoProject(),objects=listBimObjects(project),upper=project.levels[1];
  const riser=objects.find(value=>value.name==='给水立管');
  assert.notEqual(riser.levelId,upper.id);
  const view=bimViewFaces(project,objects,{mode:'plan',levelId:upper.id,filters:{levelId:upper.id},ground:false});
  assert.ok(view.objects.some(value=>value.id===riser.id));
  assert.ok(view.faces.some(value=>value.id===riser.id&&value.meshKind==='section-cap'));
  assert.ok(view.faces.filter(value=>value.id===riser.id).every(face=>face.points.every(point=>point[2]<=upper.elevation+1.2+1e-8)));
});

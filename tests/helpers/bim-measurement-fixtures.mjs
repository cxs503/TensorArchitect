import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';

export const measurementBox=(id,category,x,y,z,width=2,depth=2,height=2,rotation=0)=>({id,name:id,category,levelId:'L01',geometry:{kind:'box',x,y,z,width,depth,height,rotation}});
export function measurementProject(elements,{id='measurement-fixture',x=12,y=12,elevation=0}={}){
  const project=createBimProject({id});project.spaces=[];project.walls=[];project.openings=[];project.buildings[0].x=x;project.buildings[0].y=y;
  project.site.width=Math.max(project.site.width,x+project.buildings[0].width+10);project.site.depth=Math.max(project.site.depth,y+project.buildings[0].depth+10);
  for(const level of project.levels)level.elevation+=elevation;
  project.bim.suppressedDerivedIds=project.levels.map(level=>'slab-'+level.id);project.bim.elements=structuredClone(elements);return normalizeBuildingProject(project);
}
export const tripleElements=()=>[measurementBox('A','foundation',0,0,0),measurementBox('B','column',1,0,0),measurementBox('C','beam',.5,1,0)];

export function measurementAcceptanceCases(){
  const cases=[
    {name:'three-way-joint',elements:tripleElements()},
    {name:'rotated-three-way',elements:[measurementBox('A','foundation',0,0,0,4,1.3,1.5,31),measurementBox('B','column',1.5,-.2,.3,2.6,1.2,2.2,-24),measurementBox('C','beam',1,0,.8,3,.6,1.7,14)]},
    {name:'concave-profile-and-void',elements:[measurementBox('C-HOLE','column',1,.75,-.5,.5,.5,2),measurementBox('C-CUT','column',2.7,1,-.5,1,1,2),measurementBox('C-NOTCH','column',3.2,3,-.5,.5,.5,2),{id:'S',name:'带孔凹楼板',category:'slab',levelId:'L01',geometry:{kind:'extrusion',profile:[[0,0],[6,0],[6,2],[3,2],[3,5],[0,5]],holes:[[[.5,.5],[2.5,.5],[2.5,1.5],[.5,1.5]]],z:0,height:1}}]},
    {name:'hollow-rectangular-sweep',elements:[measurementBox('C-HOLE','column',-.25,-.25,1,.5,.5,2),measurementBox('C-CUT','column',.8,-.5,0,.4,1,4),{id:'D','name':'矩形空心风管',category:'duct',levelId:'L01',geometry:{kind:'segment',section:'rectangle',start:[0,0,0],end:[0,0,4],width:2,height:2,wallThickness:.25}}]},
    {name:'tilted-hollow-joint',elements:[measurementBox('F','foundation',-1,-1,0,4,4,1),measurementBox('C','column',1,-.4,.5,.8,.8,4),{id:'B',name:'倾斜矩形空心梁',category:'beam',levelId:'L01',geometry:{kind:'segment',section:'rectangle',start:[-1,.5,.2],end:[4,2,3.6],width:.7,height:.9,wallThickness:.08}}]},
    {name:'large-world-offset',elements:tripleElements(),placement:{x:9000,y:8000,elevation:50}},
  ];
  // Reproducible independently checked rotations and varying Z intervals.
  let seed=73941;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  for(let i=0;i<8;i++){const elements=['foundation','column','beam','slab'].map((category,index)=>measurementBox('R'+index,category,random()*2,random()*2,random(),.5+random()*2,.5+random()*2,.5+random()*2,random()*120-60));cases.push({name:'seeded-rotated-joint-'+i,elements});}
  return cases.map(({name,elements,placement})=>({name,project:measurementProject(elements,{id:'measurement-'+name,...placement})}));
}

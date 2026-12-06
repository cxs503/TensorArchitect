import {createBuildingProject,normalizeBuildingProject} from '../dist/core/building-project.js';

/** Synthetic geometry-only fixture; it deliberately does not claim a real project. */
export function stairFixture({width=3,depth=7,height=3.6,sides=['south','south']}={}){
  const p=createBuildingProject();p.name='Synthetic stair geometry verification';p.program=[];p.spaces=[];p.walls=[];p.openings=[];p.versions=[];p.issues=[];
  p.buildings=[{...p.buildings[0],width:Math.max(14,width+2),depth:Math.max(14,depth+2)}];
  const levelTemplate=p.levels[0],building=p.buildings[0];p.levels=[];
  for(let i=0;i<sides.length;i++){
    const level={...levelTemplate,id:'S-L'+i,name:'Synthetic level '+i,buildingId:building.id,elevation:i*height,height};p.levels.push(level);
    const space={id:level.id+'-STAIR',name:'Synthetic stair space',levelId:level.id,programId:null,kind:'stair',x:1,y:1,width,depth,locked:false};p.spaces.push(space);
    const t=.2,edges={south:[.9,.9,1+width+.1,.9],north:[.9,1+depth+.1,1+width+.1,1+depth+.1],west:[.9,.9,.9,1+depth+.1],east:[1+width+.1,.9,1+width+.1,1+depth+.1]};
    for(const [side,coordinates] of Object.entries(edges)){const [x1,y1,x2,y2]=coordinates,w={id:level.id+'-W-'+side,name:'Synthetic '+side+' boundary',levelId:level.id,x1,y1,x2,y2,thickness:t,height:height-level.slabThickness,kind:'internal',locked:false};p.walls.push(w);
      if(side===sides[i]){const span=Math.hypot(x2-x1,y2-y1);p.openings.push({id:level.id+'-DOOR',name:'Synthetic stair access',wallId:w.id,kind:'door',offset:(span-1.2)/2,width:1.2,height:2.2,sill:0,locked:false});}
    }
  }
  return normalizeBuildingProject(p);
}

export function multibuildingStairFixture(){
  const p=stairFixture(),q=stairFixture({height:3.2,width:9,depth:1.4,sides:['west','east']});
  const prefix='SECOND-',rename=id=>prefix+id;
  for(const b of q.buildings){b.id=rename(b.id);b.x=32;b.y=18;}
  for(const l of q.levels){l.id=rename(l.id);l.buildingId=rename(l.buildingId);l.elevation+=1.7;}
  for(const s of q.spaces){s.id=rename(s.id);s.levelId=rename(s.levelId);}
  for(const w of q.walls){w.id=rename(w.id);w.levelId=rename(w.levelId);}
  for(const o of q.openings){o.id=rename(o.id);o.wallId=rename(o.wallId);}
  for(const key of ['buildings','levels','spaces','walls','openings'])p[key].push(...q[key]);
  p.site.width=80;p.site.depth=60;
  return normalizeBuildingProject(p);
}

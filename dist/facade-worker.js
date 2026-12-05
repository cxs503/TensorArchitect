import {sceneKey,alignBaseline} from './core/facade-scene.js';
import {evaluateScene} from './core/facade-solver.js';
import {searchScene} from './core/facade-search.js';

self.onmessage=({data})=>{
  const {id,key,kind,scene,baseline,windowIds,quality='standard'}=data;
  try{
    if(sceneKey(scene)!==key)throw new Error('计算请求与场景不一致。');
    const search=kind==='search'?searchScene(scene,{windowIds,quality}):null;
    const result=search?search.baseline:evaluateScene(scene,{quality});
    const aligned=alignBaseline(baseline,scene);
    const baselineResult=aligned.missingIds.length?null:sceneKey(aligned.scene)===key?result:evaluateScene(aligned.scene,{quality});
    self.postMessage({id,key,result,baselineResult,missingIds:aligned.missingIds,search});
  }catch(error){self.postMessage({id,key,error:error.message||String(error)});}
};

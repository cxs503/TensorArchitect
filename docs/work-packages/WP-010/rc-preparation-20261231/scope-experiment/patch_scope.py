from pathlib import Path
root=Path('/mnt/data/ta899-new/core')
def replace(path, changes):
 p=root/path;s=p.read_text()
 for a,b in changes:
  assert s.count(a)==1,(path,a,s.count(a));s=s.replace(a,b)
 p.write_text(s)
replace('structural/multi-surface-load-combinations.js',[("export async function solveMultiSurfaceLoadCombinations(raw){return solveCombinations(raw,false);}","""// One ephemeral, single-basis scope; only the real solver can populate it.
const combinationScopes=new WeakMap();
export async function withMultiSurfaceCombinationReuse(run){
 const token=Object.freeze({});combinationScopes.set(token,{key:null,promise:null});
 try{return await run(token);}finally{combinationScopes.delete(token);}
}
export async function solveMultiSurfaceLoadCombinations(raw,scope){
 if(scope===undefined)return solveCombinations(raw,false);
 const state=combinationScopes.get(scope);
 if(!state)fail('Invalid or closed combination reuse scope');
 const snapshot=structuredClone(checkJSON(raw)),key=await hashJSON(snapshot);
 if(!combinationScopes.has(scope))fail('Invalid or closed combination reuse scope');
 if(state.promise&&state.key!==key)fail('Mixed combination reuse basis');
 if(!state.promise){state.key=key;state.promise=solveCombinations(snapshot,false);}
 const pending=state.promise;
 try{return structuredClone(await pending);}catch(error){if(state.promise===pending){state.key=null;state.promise=null;}throw error;}
}""")])
replace('structural/coupled-frame-stability.js',[("export async function solveMultiSurfaceCombinationStability(raw){","export async function solveMultiSurfaceCombinationStability(raw,scope){"),("await solveMultiSurfaceLoadCombinations(p.combinationRequest);","await solveMultiSurfaceLoadCombinations(p.combinationRequest,scope);")])
replace('structural-detailing/multi-surface-native-bars.js',[("export async function prepareMultiSurfaceNativeBars(raw){","export async function prepareMultiSurfaceNativeBars(raw,scope){"),("await buildMultiSurfaceDesignReference(raw.designRequest);","await buildMultiSurfaceDesignReference(raw.designRequest,scope);")])
replace('structural-detailing/multi-surface-design-reference.js',[("export async function buildMultiSurfaceDesignReference(raw){","export async function buildMultiSurfaceDesignReference(raw,scope){"),("await solveMultiSurfaceCombinationStability(p.stabilityRequest),","await solveMultiSurfaceCombinationStability(p.stabilityRequest,scope),"),("members:memberMappings}):null;","members:memberMappings},scope):null;")])
replace('structural-detailing/bim-footing-native-bars.js',[("export async function prepareBimFootingNativeBars(raw,materialSelections){","export async function prepareBimFootingNativeBars(raw,materialSelections,scope){"),("await buildBimFootingScreenedReference(raw);","await buildBimFootingScreenedReference(raw,scope);")])
replace('structural-detailing/bim-footing-screened-reference.js',[("export async function buildBimFootingScreenedReference(raw){","export async function buildBimFootingScreenedReference(raw,scope){"),("await solveMultiSurfaceLoadCombinations(p.combinationRequest),","await solveMultiSurfaceLoadCombinations(p.combinationRequest,scope),")])
replace('structural-detailing/surface-footing-native-preview.js',[("import {prepareBimFootingNativeBars} from './bim-footing-native-bars.js';","import {prepareBimFootingNativeBars} from './bim-footing-native-bars.js';\nimport {withMultiSurfaceCombinationReuse} from '../structural/multi-surface-load-combinations.js';"),(" const surface=await prepareMultiSurfaceNativeBars(s),footing=await prepareBimFootingNativeBars(f,p.footingMaterialSelections);"," const {surface,footing}=await withMultiSurfaceCombinationReuse(async scope=>({surface:await prepareMultiSurfaceNativeBars(s,scope),footing:await prepareBimFootingNativeBars(f,p.footingMaterialSelections,scope)}));")])
replace('structural-detailing/rc-multi-surface-frame-replay.js',[("export async function replayRcMultiSurfaceFrame(raw){return replayFrame(raw,false);}","export async function replayRcMultiSurfaceFrame(raw,scope){return replayFrame(raw,false,scope);}"),("async function replayFrame(raw,unilateral){","async function replayFrame(raw,unilateral,scope){"),(" const r=await (unilateral?solveMultiSurfaceUnilateralLoadCombinations:solveMultiSurfaceLoadCombinations)(p.combinationRequest);"," const r=await (unilateral?solveMultiSurfaceUnilateralLoadCombinations(p.combinationRequest):solveMultiSurfaceLoadCombinations(p.combinationRequest,scope));")])

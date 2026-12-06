import {validateDesignProposal,applyDesignAlternative,compositionMetrics} from './core/design-agent.js';
import {evaluateScene} from './core/facade-solver.js';

// The language model proposes changes. Only this deterministic worker creates
// the performance numbers shown on design cards; no model score is substituted.
self.onmessage=({data})=>{
  const {id,scene,scope,proposal,key}=data;
  try{
    const clean=validateDesignProposal(proposal,scene,{scope});
    const candidates=[];
    for(const alternative of clean.alternatives){
      const applied=applyDesignAlternative(scene,alternative,{scope});
      const result=evaluateScene(applied.scene,{quality:'standard'});
      candidates.push({alternative,...applied,result,composition:compositionMetrics(applied.scene)});
      self.postMessage({id,key,progress:candidates.length,total:clean.alternatives.length});
    }
    self.postMessage({id,key,candidates,proposal:clean});
  }catch(error){self.postMessage({id,key,error:error.message});}
};

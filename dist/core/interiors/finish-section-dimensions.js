/** Append editable, actual-size witness geometry for diagrammatic finish sections.
 * All coordinates and thicknesses are millimetres; no installed direction inferred. */
export function appendFinishSectionDimensions(primitives,spanMm,layers){
  const dimensions=[];
  const line=(a,b)=>primitives.push({type:'line',layer:'SYSTEM',a,b});
  const add=(kind,ordinal,a,b,p,q,at)=>{
    const lengthMm=Math.hypot(b[0]-a[0],b[1]-a[1]);
    const label=(kind==='layer-thickness'?'L'+ordinal:kind==='total-thickness'?'TOTAL':'CUT')+' '+Number(lengthMm.toPrecision(12))+' mm';
    const firstEntityOrdinal=primitives.length+1;
    line(a,p);line(b,q);line(p,q);
    primitives.push({type:'text',layer:'SYSTEM',value:label,at:at(label),size:4});
    dimensions.push({kind,layerOrdinal:ordinal,localEndpointsMm:[a,b],lengthMm,firstEntityOrdinal,entityCount:4,label});
  };
  add('cut-length',null,[0,0],[spanMm,0],[0,-20],[spanMm,-20],()=>[0,-28]);
  let lane=-20;
  const thickness=(kind,ordinal,from,to)=>{
    const x=lane;
    add(kind,ordinal,[0,from],[0,to],[x,from],[x,to],label=>{
      const width=4*label.length;
      lane=x-width-12;
      return [x-width-4,(from+to)/2];
    });
  };
  for(const layer of layers)thickness('layer-thickness',layer.ordinal,layer.fromMm,layer.toMm);
  thickness('total-thickness',null,0,layers.at(-1).toMm);
  return dimensions;
}

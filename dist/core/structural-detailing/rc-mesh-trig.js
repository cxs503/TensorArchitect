/** Deterministic mesh samples for signed geometry receipts. Math.sin/cos
 * implementations may differ by an ulp across JS runtimes. Reduce a single
 * turn to [-pi/4, pi/4] and evaluate fixed Taylor polynomials using only
 * binary64 arithmetic. The first omitted cosine term is below 4e-24.
 * Not for arbitrary angles, design actions or rounding received evidence. */
function sample(t,offset) {
  if(!Number.isFinite(t)||Math.abs(t)>2*Math.PI)throw new RangeError('Mesh angle outside one turn');
  const k=Math.round(t/(Math.PI/2)),x=t-k*(Math.PI/2),z=-x*x;
  const quadrant=(k+offset+4)%4,odd=quadrant%2===0;
  let value=1;
  for(let i=10;i>=1;i--){
    const n=2*i+(odd?1:0);
    value=1+z*value/(n*(n-1));
  }
  return (quadrant>=2?-1:1)*(odd?x:1)*value;
}
const portable=Object.freeze({sin:t=>sample(t,0),cos:t=>sample(t,1)});
export function meshTrig(sampling) {
  if(sampling===undefined)return Math; // exact historical geometry path
  if(sampling!=='binary64-v1')throw new RangeError('Unknown circular mesh sampling');
  return portable;
}

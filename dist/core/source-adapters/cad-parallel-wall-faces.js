/** Reconstruct editable wall-band candidates from source-bound CAD straight faces.
 * Full-length mutual uniqueness only; no invented thickness, height, host, material
 * or engineering admission. Coordinates in metres in one declared frame per level.
 */
export function pairCADWallFaces(faces,{sourceSHA256,toleranceM=.002,minLengthM=.2,minThicknessM=.08,maxThicknessM=.5}={}){
  if(!/^[0-9a-f]{64}$/.test(sourceSHA256??''))throw new TypeError('Source SHA256 required');
  if(!Array.isArray(faces)||faces.length>2400||!Number.isFinite(toleranceM)||toleranceM<=0||toleranceM>.002||![minLengthM,minThicknessM,maxThicknessM].every(v=>Number.isFinite(v)&&v>0)||minThicknessM>maxThicknessM)throw new RangeError('Invalid bounded CAD pairing input');
  const seen=new Set(),valid=[],excluded=[];
  const sub=(a,b)=>a.map((v,k)=>v-b[k]),add=(a,b)=>a.map((v,k)=>v+b[k]),mul=(a,s)=>a.map(v=>v*s),dot=(a,b)=>a[0]*b[0]+a[1]*b[1],norm=a=>Math.hypot(...a),mid=(a,b)=>mul(add(a,b),.5),normal=a=>[-a[1],a[0]];
  const point=p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=10000);
  for(const f of faces){
    if(!f||typeof f.id!=='string'||!f.id||f.id.length>160||seen.has(f.id)||typeof f.levelId!=='string'||!f.levelId||typeof f.frameId!=='string'||!f.frameId||!point(f.start)||!point(f.end))throw new TypeError('Invalid or duplicate source face');
    seen.add(f.id);const length=norm(sub(f.end,f.start));if(length<=minLengthM){excluded.push({id:f.id,reason:'short-or-zero-length'});continue;}valid.push({...f,length});
  }
  const matches=new Map(valid.map(f=>[f.id,[]]));
  for(let i=0;i<valid.length;i++)for(let j=i+1;j<valid.length;j++){
    const a=valid[i],b=valid[j];if(a.levelId!==b.levelId||a.frameId!==b.frameId)continue;
    const p=a.start,q=a.end,u=mul(sub(q,p),1/a.length),n=normal(u);
    let v=b.start,w=b.end;if(dot(sub(w,v),u)<0)[v,w]=[w,v];
    const offsets=[dot(sub(v,p),n),dot(sub(w,q),n)],ends=[dot(sub(v,p),u),dot(sub(w,q),u)],thicknessM=Math.abs((offsets[0]+offsets[1])/2);
    if(Math.max(...ends.map(Math.abs))>toleranceM||Math.abs(offsets[0]-offsets[1])>toleranceM||offsets[0]*offsets[1]<=0||thicknessM<minThicknessM||thicknessM>maxThicknessM)continue;
    const start=mid(p,v),end=mid(q,w),d=sub(end,start),nn=mul(normal(d),1/norm(d)),half=mul(nn,Math.sign(offsets[0])*thicknessM/2);
    const profileM=[sub(start,half),sub(end,half),add(end,half),add(start,half)];
    const maxCornerDeviationM=Math.max(...[p,q,w,v].map((x,k)=>norm(sub(x,profileM[k]))));if(maxCornerDeviationM>toleranceM)continue;
    const candidate={levelId:a.levelId,frameId:a.frameId,sourceSHA256,sourceFaceIds:[a.id,b.id].sort(),centerlineM:[start,end],profileM,thicknessM,maxCornerDeviationM,physicalHeightM:null,material:null,approval:null,solverEligible:false,quantityEligible:false};
    matches.get(a.id).push({other:b.id,candidate});matches.get(b.id).push({other:a.id,candidate});
  }
  const used=new Set(),candidates=[];
  for(const f of valid){const m=matches.get(f.id);if(m.length===1&&matches.get(m[0].other).length===1){if(!used.has(f.id)){candidates.push(m[0].candidate);used.add(f.id);used.add(m[0].other);}}else excluded.push({id:f.id,reason:m.length?'ambiguous-opposite-face':'no-complete-opposite-face',possibleFaceIds:m.map(v=>v.other).sort()});}
  return {sourceSHA256,toleranceM,candidates,excluded,coverageDenominator:null,engineeringApproved:false,readyForConstruction:false};
}

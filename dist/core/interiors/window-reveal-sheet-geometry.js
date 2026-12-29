/** Verify the existing finish-kernel vertex order in the selected host frame.
 * u, z, v in metres; no inferred frame, sealant, flashing or fixing.
 */
export function verifyWindowRevealPatch(p, q, opening, face, thickness) {
  const need=(ok)=>{if(!ok)throw new RangeError('Finish sheets: invalid reveal geometry or source');};
  const eq=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8;
  const [u0,u1,z0,z1]=[opening.offset,opening.offset+opening.width,opening.sill,opening.sill+opening.height];
  need(typeof p.source==='string'&&p.source.trim()&&p.openingId===opening.id&&
    ['start','end','head','sill'].includes(p.edge)&&q.length===4&&q.every(v=>v.length===3&&v.every(Number.isFinite))&&
    Number.isFinite(thickness)&&thickness>0&&eq(Math.abs(face),thickness/2));
  const vertical=p.edge==='start'||p.edge==='end';
  const inner=vertical?q[1][2]:q[2][2], depth=(face-inner)*Math.sign(face);
  need(depth>0&&depth<=thickness+1e-8);
  let expected,length;
  if(vertical){
    const u=p.edge==='start'?u0:u1, a=q[0][1],b=q[2][1];
    need(a>=z0-1e-8&&b<=z1+1e-8&&b>a);
    expected=[[u,a,face],[u,a,inner],[u,b,inner],[u,b,face]];length=b-a;
  }else{
    const z=p.edge==='head'?z1:z0;
    expected=[[u0,z,face],[u1,z,face],[u1,z,inner],[u0,z,inner]];length=u1-u0;
  }
  need(length>0&&expected.every((v,i)=>v.every((x,j)=>eq(x,q[i][j])))&&eq(depth*length,p.areaM2));
  return {source:p.source,edgeLengthM:length,depthM:depth,faceOffsetM:face,innerOffsetM:inner,candidateOnly:true,quantityEligible:false};
}

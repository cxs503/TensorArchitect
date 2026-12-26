/** WP-010 independent reduced lateral/torsional shear-building witness. Synthetic only. */
import {StaticSparseMatrix,factorStaticSkyline} from '../../dist/core/structural/static-skyline.js';
function run(StaticSparseMatrix,factorStaticSkyline){
 const must=(x,msg)=>{if(!x)throw Error(msg)};
 const relative=(a,b)=>Math.abs(a-b)/Math.max(1e-12,Math.abs(b));
 const max=(a)=>Math.max(...a);
 function scenario(n,changed=false,missing=false,reverse=false){
  const count=3*(n+1),K=new StaticSparseMatrix(count);
  // Each floor has ux, uy (m) and rz (rad). Springs in N/m at explicit offsets (m).
  const story=Array.from({length:n},(_,i)=>{
   const z=1+.13*i,scale=1e6*(1+.08*n);
   return {x:[{k:scale*z*(changed&&i===1?1.4:1),a:-2.1},{k:scale*z*.63,a:3.4}],
    y:[{k:scale*z*.91,a:-1.3},{k:scale*z*.48,a:2.7}]};
  });
  const loads=Array.from({length:n},(_,i)=>[1200*(i+1),-380*(i+2),850*(i%3+1)]);
  for(let i=0;i<n;i++){
   if(missing&&i===0)continue;
   for(const [key,axis,sign] of [['x',0,-1],['y',1,1]])for(const s of story[i][key]){
    const v=[[3*i+axis,-1],[3*i+2,-sign*s.a],[3*(i+1)+axis,1],[3*(i+1)+2,sign*s.a]];
    for(const [a,c] of v)for(const [b,d] of v)K.add(a,b,s.k*c*d);
   }
  }
  const free=Array.from({length:3*n},(_,i)=>i+3);if(reverse)free.reverse();
  const flat=[0,0,0,...loads.flat()], rhs=free.map(i=>flat[i]);
  if(missing){let error="";try{factorStaticSkyline(K,free)}catch(e){error=e.message}must(/Singular|ill-conditioned/.test(error),"unrestrained building accepted: "+error);return error;}
  const factor=factorStaticSkyline(K,free),sol=factor.solve(rhs),u=Array(count).fill(0);
  free.forEach((d,i)=>u[d]=sol[i]);
  // Independent equilibrium cut at each floor, then solve the three scalar
  // constitutive equations explicitly; no use of assembled K or factor.
  const oracle=[0,0,0],cuts=[];
  for(let i=0;i<n;i++){
   const [fx,fy,m]=loads.slice(i).reduce((a,b)=>a.map((x,j)=>x+b[j]),[0,0,0]), s=story[i];
   const sum=(arr,f)=>arr.reduce((a,b)=>a+f(b),0);
   const kx=sum(s.x,b=>b.k),ky=sum(s.y,b=>b.k),sx=sum(s.x,b=>b.k*b.a),sy=sum(s.y,b=>b.k*b.a);
   const kt=sum([...s.x,...s.y],b=>b.k*b.a*b.a)-sx*sx/kx-sy*sy/ky;
   const t=(m+sx*fx/kx-sy*fy/ky)/kt;
   const dx=(fx+sx*t)/kx,dy=(fy-sy*t)/ky;
   const prev=oracle.slice(-3);oracle.push(prev[0]+dx,prev[1]+dy,prev[2]+t);
   const actual=u.slice(3*(i+1),3*(i+2)).map((x,j)=>x-u[3*i+j]);
   const xx=s.x.map(b=>b.k*(actual[0]-b.a*actual[2])),yy=s.y.map(b=>b.k*(actual[1]+b.a*actual[2]));
   const cut=[xx.reduce((a,b)=>a+b,0),yy.reduce((a,b)=>a+b,0),xx.reduce((a,b,j)=>a-b*s.x[j].a,0)+yy.reduce((a,b,j)=>a+b*s.y[j].a,0)];
   cuts.push(max(cut.map((x,j)=>relative(x,[fx,fy,m][j]))));
  }
  const action=K.multiply(u),total=loads.reduce((a,b)=>a.map((x,j)=>x+b[j]),[0,0,0]);
  const residual=max(free.map(i=>relative(action[i],flat[i])));
  const reaction=max(total.map((x,j)=>relative(action[j],-x)));
  const displacement=max(u.slice(3).map((x,i)=>relative(x,oracle[i+3])));
  const cut=max(cuts);
  must(max([residual,reaction,displacement,cut])<=1e-8,"equilibrium or oracle mismatch");
  const doubled=factor.solve(rhs.map(x=>2*x));
  const linearity=max([...doubled].map((x,i)=>relative(x,2*sol[i])));
  must(linearity<=1e-8,"load linearity");
  return {u,summary:{stories:n,freeDofs:free.length,changed,reverse,displacementRelativeError:displacement,freeResidualRelativeError:residual,baseReactionRelativeError:reaction,storyCutRelativeError:cut,linearityRelativeError:linearity,topUxM:u[count-3],topUyM:u[count-2],topRzRad:u[count-1],baseReactionN_N_Nm:action.slice(0,3),stats:factor.stats}};
 }
 return [4,9].map(n=>{
  const a=scenario(n),b=scenario(n,false,false,true),c=scenario(n,true);
  const orderError=max(a.u.slice(3).map((x,i)=>relative(x,b.u[i+3])));
  const unaffected=max(a.u.slice(3,6).map((x,i)=>relative(x,c.u[i+3])));
  const topChange=Math.abs(a.u.at(-1)-c.u.at(-1));
  must(orderError<=1e-8&&unaffected<=1e-8&&topChange>1e-10,"order or changed-story isolation");
  return {base:a.summary,reordered:b.summary,revised:c.summary,orderRelativeError:orderError,unaffectedFirstFloorRelativeError:unaffected,topRotationChangeRad:topChange,missingBaseRestraintRejection:scenario(n,false,true)};
 });
}
console.log(JSON.stringify(run(StaticSparseMatrix,factorStaticSkyline),null,2));

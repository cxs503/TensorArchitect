/** Compression-only Winkler reaction and consistent tangent of a rigid rectangular footing.
 * Center DOFs c=[uz,rx,ry], uz upward, rotations right-handed. SI.
 * Internal force is the derivative of soil strain energy; physical soil reaction is its negative.
 */
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
// Integrate the clipped region in strips along its dominant slope. Polynomial
// coefficients are centered on each strip, so odd moments vanish analytically
// rather than by subtracting almost equal quadrature contributions.
function clippedMoments(d,a,b){
 const swap=Math.abs(b)>Math.abs(a);if(swap)[a,b]=[b,a];
 const sign=Math.sign(a);a=Math.abs(a);
 const cuts=[-1,1];if(b!==0)for(const x of [-1,1]){const y=(-d-a*x)/b;if(y>-1&&y<1)cuts.push(y);}cuts.sort((x,y)=>x-y);
 const M=Array.from({length:3},()=>[0,0,0]);
 const multiply=(p,q)=>{const r=Array(p.length+q.length-1).fill(0);p.forEach((x,i)=>q.forEach((y,j)=>r[i+j]+=x*y));return r;};
 for(let j=1;j<cuts.length;j++){
  const m=(cuts[j]+cuts[j-1])/2,h=(cuts[j]-cuts[j-1])/2;if(h<=0)continue;
  const cut=(-d-b*m)/a;if(cut>=1)continue;
  const w=cut<=-1?[2,0]:[1-cut,b/a],w2=multiply(w,w),w3=multiply(w2,w),x1=[w[0]-w2[0]/2,w[1]-w2[1]/2,-w2[2]/2],x2=w3.map((v,i)=>v/3-(w2[i]??0)+(w[i]??0));
  const X=[w,x1,x2],Y=[[1],[m,1],[m*m,2*m,1]];
  for(let i=0;i<=2;i++)for(let k=0;k<=2-i;k++){const p=multiply(X[i],Y[k]);M[i][k]+=sign**i*p.reduce((z,v,n)=>n%2?z:z+2*v*h**(n+1)/(n+1),0);}
 }
 return swap?[[M[0][0],M[1][0],M[2][0]],[M[0][1],M[1][1],0],[M[0][2],0,0]]:M;
}
export function evaluateUnilateralFooting(lengthM,widthM,k,c){
 if(![lengthM,widthM,k].every(v=>Number.isFinite(v)&&v>0)||!Array.isArray(c)||c.length!==3||!c.every(Number.isFinite))throw new RangeError('Invalid unilateral footing state');
 const L=lengthM,B=widthM,basis=([x,y])=>[1,y*B/2,-x*L/2],penetration=p=>-dot(basis(p),c);
 const values=corners.map(penetration),poly=[];
 if(Math.max(...values)>0){
  for(let i=0;i<4;i++){
   const a=corners[i],b=corners[(i+1)%4],s=values[i],t=values[(i+1)%4];
   if(s>=0)poly.push(a);
   if((s<0&&t>0)||(s>0&&t<0)){const f=s/(s-t);poly.push(a.map((v,j)=>v+f*(b[j]-v)));}
  }
 }
 let area=0;const tangent=Array.from({length:3},()=>[0,0,0]);
 if(Math.min(...values)>=0&&poly.length){area=L*B;tangent[0][0]=k*area;tangent[1][1]=k*area*B**2/12;tangent[2][2]=k*area*L**2/12;}
 else if(poly.length){
  const m=clippedMoments(-c[0],c[2]*L/2,-c[1]*B/2),scale=L*B/4;area=scale*m[0][0];
  const entries=[[m[0][0],B/2*m[0][1],-L/2*m[1][0]],[B/2*m[0][1],B**2/4*m[0][2],-L*B/4*m[1][1]],[-L/2*m[1][0],-L*B/4*m[1][1],L**2/4*m[2][0]]];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)tangent[i][j]=k*scale*entries[i][j];
 }
 const internal=tangent.map(r=>dot(r,c)),energyJ=.5*dot(c,internal),cornerPressurePa=[-1,1].flatMap(x=>[-1,1].map(y=>k*Math.max(0,penetration([x,y]))));
 if(![area,energyJ,...internal,...tangent.flat(),...cornerPressurePa].every(Number.isFinite)||area<0||area>L*B*(1+1e-12)||energyJ<0)throw new RangeError('Nonfinite or invalid contact integrals');
 return {contactStatus:area===0?'open':Math.min(...values)>=0?'full-contact':'partial-contact',contactAreaM2:area,contactPolygonM:poly.map(([x,y])=>[x*L/2,y*B/2]),cornerPressurePa,internal,tangent,energyJ};
}

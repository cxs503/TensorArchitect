import test from 'node:test';
import assert from 'node:assert/strict';
import {solveRectangularMindlinPlate} from '../../dist/core/structural/rectangular-mindlin-plate.js';
function runPlateVerification(solve,assert) {
  const make=(n,t,k,a=4,b=3)=>{
    const e=(fixed)=>({fixed,source:'Synthetic explicit hard simply supported edge'});
    return {format:'tensorarchitect-rectangular-mindlin-plate',schemaVersion:1,lengthM:a,widthM:b,thicknessM:t,EPa:30e9,nu:.2,shearCorrection:5/6,subdivisionsX:n,subdivisionsY:n,pressurePa:100,foundationModulusNPerM3:k,edgeRestraints:{left:e([true,false,true]),right:e([true,false,true]),bottom:e([true,true,false]),top:e([true,true,false])},sources:{geometry:'Synthetic rectangular geometry',material:'Synthetic isotropic elastic constants',pressure:'Synthetic uniform 100 Pa',foundation:'Synthetic uniform bilateral Winkler stiffness, including explicit zero',shearCorrection:'Synthetic specified 5/6 shear factor'}};
  };
  // Independent separated-variable solution for a hard simply supported
  // rectangular Mindlin plate. For each Fourier mode, eliminate rotations:
  // stiffness = D lambda^2 S/(S+D lambda) + k. Uniform-load sine coefficients
  // are 16q/(pi²mn) for odd m,n; center sine signs alternate.
  const ref=(p,n)=>{
    const D=p.EPa*p.thicknessM**3/(12*(1-p.nu**2)),S=p.shearCorrection*p.EPa*p.thicknessM/(2*(1+p.nu));let z=0;
    for(let i=1;i<=n;i+=2)for(let j=1;j<=n;j+=2){const lambda=(i*Math.PI/p.lengthM)**2+(j*Math.PI/p.widthM)**2;z+=16*p.pressurePa/(Math.PI**2*i*j)*Math.sin(i*Math.PI/2)*Math.sin(j*Math.PI/2)/(D*lambda**2*S/(S+D*lambda)+p.foundationModulusNPerM3)}
    return z;
  };
  const rel=(a,b)=>Math.abs(a-b)/Math.max(1e-30,Math.abs(b)),rows=[];
  for(const [name,t,k] of [['thin',.03,0],['moderate',.3,0],['foundation',.2,2e7]]){
    const p=make(4,t,k),r=ref(p,201);assert(rel(ref(p,101),r)<1e-6,'reference convergence '+name);let prev=Infinity;
    for(const n of [4,8,12]){const a=make(n,t,k),s=solve(a),center=s.nodes.find(x=>x.id==='N'+(n/2*(n+1)+n/2)).deflectionM,error=rel(center,r);
      rows.push({case:name,n,centerM:center,analyticM:r,relativeError:error,...s.execution});
      assert(error<prev,'mesh convergence '+name+' '+n+' '+error);prev=error;
      assert(s.execution.verticalForceRelativeResidual<1e-6&&s.execution.energyRelativeResidual<1e-6&&s.execution.maxFreeBackwardError<1e-9,'balance');assert(!s.engineeringApproved&&!s.readyForConstruction,'approval boundaries');
    }assert(prev<.025,'12x12 center deflection <2.5% '+name+' '+prev);
  }
  const p=make(4,.2,2e7);for(const e of Object.values(p.edgeRestraints))e.fixed=[false,false,false];
  const s=solve(p);const patch=Math.max(...s.nodes.map(n=>rel(n.deflectionM,p.pressurePa/p.foundationModulusNPerM3)));assert(patch<1e-8,'free plate constant foundation patch');assert(Math.abs(s.execution.edgeSupportForceN)<1e-9,'free edge reaction');assert(rel(s.execution.foundationResistingForceN,1200)<1e-8,'foundation reaction');
  rows.push({case:'free foundation patch',relativeError:patch,...s.execution});
  const c=make(8,.2,0);for(const e of Object.values(c.edgeRestraints))e.fixed=[true,true,true];const cs=solve(c);const ci=4*9+4;assert(cs.nodes[ci].deflectionM>0&&cs.nodes[ci].deflectionM<solve(make(8,.2,0)).nodes[ci].deflectionM,'clamped vs simply supported');
  const negative=[
    ['unrestrained no foundation',()=>{const p=make(4,.2,0);for(const e of Object.values(p.edgeRestraints))e.fixed=[false,false,false];return p}],
    ['negative foundation',()=>({...make(4,.2,0),foundationModulusNPerM3:-1})],
    ['missing source',()=>{const p=make(4,.2,0);p.sources.material='';return p}],
    ['bad poisson',()=>({...make(4,.2,0),nu:.5})],
    ['unsupported mesh',()=>({...make(4,.2,0),subdivisionsX:13})],
    ['bad restraint',()=>{const p=make(4,.2,0);p.edgeRestraints.left.fixed=[true,false,0];return p}],
    ['unsupported thick geometry',()=>({...make(4,.2,0),thicknessM:1})]
  ];
  for(const [name,m] of negative){let failed=false;try{solve(m())}catch(e){failed=e instanceof RangeError}assert(failed,'negative '+name)}
  return {reference:'Independent hard-simply-supported Mindlin separated sine-series elimination of rotations; odd modes through 201, 101 truncation crosscheck.',criteria:{referenceTruncation:1e-6,meshMonotonic:true,maxFineRelativeCenterError:.025,freeFoundationPatch:1e-8,maxBalance:1e-6,maxBackwardError:1e-9},rows,clampedCenterM:cs.nodes[ci].deflectionM,negativePassed:negative.map(x=>x[0])};
}
test('rectangular Mindlin plate independent continuum, mesh, foundation and rejection checks',()=>{runPlateVerification(solveRectangularMindlinPlate,(ok,msg)=>assert.ok(ok,msg));});

/** Fixed public four-storey trial. Reuse unmodified WP-011 geometry and shear screen. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRcClosedHoopGeometry} from '../../dist/core/structural-detailing/rc-closed-hoop-geometry.js';
import {screenRcClosedHoopShearTorsion} from '../../dist/core/structural-detailing/rc-closed-hoop-shear-torsion.js';
const root=process.argv[2], mode=process.argv[3]??'narrow';
const need=(v,m)=>{if(!v)throw Error(m);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const get=(name,pin)=>{const b=fs.readFileSync(path.join(root,name));need(sha(b)===pin,`stale or changed ${name}`);return JSON.parse(b);};
const g=get('trial/candidate-geometry.json','0371f5edce908052632253a7f24c6323965308e2a04fcf36f1419969fb693d69');
const c=get('offset-v2/offset-candidate.json','4c9a1f21c17b821bb0c392b95686180319ef6109c0253fb1966e33f434fb049f');
const a=get('analysis/calculation-4.json','f930b159cab115239e2014e70da02d9152c33d0a7a59dc5d9d8be748ec82f8c3');
const r=get('recheck/receipt.json','79b0b36394e81d5d26b8da45bbd58cdf53dcfe527642bc08f4995b4f99ca44e4');
need(sha(fs.readFileSync(path.join(root,'recheck/section-recheck.csv')))===r.files['section-recheck.csv'],'changed section receipt');
need(r.candidateSHA256==='4c9a1f21c17b821bb0c392b95686180319ef6109c0253fb1966e33f434fb049f'&&r.analysisSHA256===c.analysisSHA256&&r.failed===0&&r.stations===6240&&a.sourceModelHash===g.sourceModelSHA256&&c.sourceModelSHA256===g.sourceModelSHA256&&c.adoptionAllowed===false,'identity');
need(['narrow','original','weak'].includes(mode),'unknown trial');
const source='Public synthetic ring-shape trial only; not an approved material, design, lever arm or code rule';
// Geometry and effective arms are explicit synthetic assumptions. Retain old 300 mm
// upper bound, reduce to new centerline dimension where narrower; not a code derivation.
const dims=mode==='original'?[[330,330],[330,330],[330,330]]:[[250,330],[250,250],[330,330]];
const rings=dims.map(([w,h])=>{const z=createRcClosedHoopGeometry({diameterMm:10,outerWidthMm:w+10,outerHeightMm:h+10,innerRadiusMm:15,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:16,stationMm:0,geometrySource:source,densitySource:source});return {widthMm:w,heightMm:h,leverArmXmm:Math.min(300,h),leverArmYmm:Math.min(300,w),centerlineMm:z.centerlineMm,centerlineLengthMm:z.centerlineLengthMm,enclosedCenterlineAreaMm2:z.enclosedCenterlineAreaMm2,nominalMassKg:z.nominalMassKg,diameterMm:z.diameterMm,maxAxialSurfaceSagittaMm:z.maxAxialSurfaceSagittaMm,innerRadiusMm:z.innerRadiusMm};});
const cases=[...a.loadCases,...a.combinations];need(cases.map(x=>x.selection.id).join(',')==='G,X,GX','case coverage');
const byCase=cases.map(x=>new Map(x.members.map(m=>[m.id,m])));need(byCase.every(x=>x.size===160)&&g.members.length===160&&new Set(g.members.map(x=>x.memberId)).size===160,'member coverage');
const results=[];let rowCount=0;
for(const m of g.members){
 const axis=m.axes.z.findIndex(x=>Math.abs(x)===1);need(axis>=0,'non-axis-aligned source');const ring=rings[axis];
 const rows=cases.flatMap((x,i)=>{const b=byCase[i].get(m.memberId);need(b&&b.objectId===m.objectId&&b.samples.length===13,'action coverage');return b.samples.map(s=>({id:`${x.selection.id}:${s.x}`,VxN:s.Vy,VyN:s.Vz,torqueNmm:s.T*1000,source}));});rowCount+=rows.length;
 const L=byCase[0].get(m.memberId).length*1000; const stress=mode==='weak'?.01:300;
 const z=screenRcClosedHoopShearTorsion({format:'tensorarchitect-rc-closed-hoop-shear-torsion',schemaVersion:1,hostId:m.objectId,sourceActionSHA256:m.actionHash,model:{effectiveCellAreaMm2:ring.enclosedCenterlineAreaMm2,leverArmXmm:ring.leverArmXmm,leverArmYmm:ring.leverArmYmm,diameterUm:10000,steelYieldMPa:400,effectiveSteelStressMPa:stress,cotTheta:1,geometrySource:source,steelSource:source,applicabilitySource:source},stations:{lengthUm:Math.round(L*1000),endCoverUm:20000,minimumClearGapUm:5000,firstCenterUm:50000,lastCenterUm:Math.round(L*1000)-50000,source},cases:rows,candidates:[{id:'P200',maximumPitchUm:200000,source}]});
 const t=z.trials[0];need(t.layout.pass&&t.layout.stationsUm.length===m.stationsMm.length&&t.layout.stationsUm.every((s,i)=>s===Math.round(m.stationsMm[i]*1000)),'station change');
 results.push({memberId:m.memberId,objectId:m.objectId,actionHash:m.actionHash,axis,stationsMm:m.stationsMm,spanMm:L,maximumPitchMm:t.effectivePitchUm/1000,maxUtilization:t.maxUtilization,status:t.status,caseChecks:t.caseChecks});
}
need(rowCount===6240,'action denominator');
console.log(JSON.stringify({mode,source,sourceModelSHA256:g.sourceModelSHA256,parentOffsetSHA256:r.candidateSHA256,analysisSHA256:c.analysisSHA256,priorSectionReceiptSHA256:'79b0b36394e81d5d26b8da45bbd58cdf53dcfe527642bc08f4995b4f99ca44e4',rings,results,rowCount,engineeringApproved:false,adoptionAllowed:false}));

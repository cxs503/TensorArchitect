/** Bounded explicit straight-bar / open U-link assembly, not a design or code check. */
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {createRcULinkGeometry} from './rc-u-link-geometry.js';
import {layoutRcLinkStations} from './rc-link-stations.js';
import {checkRcLinkBarClearance} from './rc-link-bar-clearance.js';
import {createRcPlanarLinkSweep} from './rc-planar-link-sweep.js';
import {checkJSON,plain,finite,text,id,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const flags={engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,nonlocalIntersectionChecked:false};
const guard=1e-7;
export async function assembleRcOpenCage(input){
 checkJSON(input);const p=structuredClone(input);
 plain(p,['format','schemaVersion','host','longitudinal','link','densityKgM3','densitySource','sourceResultSHA256'],'open cage');
 if(p.format!=='tensorarchitect-rc-open-cage'||p.schemaVersion!==1)fail('Unsupported format');
 if(typeof p.sourceResultSHA256!=='string'||! /^[0-9a-f]{64}$/.test(p.sourceResultSHA256))fail('Invalid source result SHA-256');
 const h=plain(p.host,['id','objectId','originMm','endMm','sectionX','widthMm','heightMm','source'],'host');
 const hostId=id(h.id),objectId=id(h.objectId),geometrySource=text(h.source,'host source',4000),densitySource=text(p.densitySource,'density source',4000);
 const l=plain(p.longitudinal,['sideCoverMm','startCoverMm','endCoverMm','minimumGapMm','radialSides','bars','source'],'longitudinal');
 const u=plain(p.link,['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','tailLengthMm','chordToleranceMm','radialSides','minimumSideCoverMm','minimumBarGapMm','clearanceSource','geometrySource','stations'],'link');
 const s=plain(u.stations,['endCoverUm','minimumClearGapUm','firstCenterUm','lastCenterUm','zones','source'],'stations');
 const longSource=text(l.source,'longitudinal source',4000),clearanceSource=text(u.clearanceSource,'link clearance source',4000),spacingSource=text(s.source,'station source',4000);
 for(const b of l.bars??[]){plain(b,['id','xMm','yMm','diameterMm'],'bar');id(b.id);}
 for(const z of s.zones??[])plain(z,['id','startUm','endUm','maxPitchUm','source'],'station zone');
 const longitudinal=createRcLongitudinalBarSolids({hostId,geometrySource,densitySource,clearanceSource:longSource,originMm:h.originMm,endMm:h.endMm,sectionX:h.sectionX,widthMm:h.widthMm,heightMm:h.heightMm,sideCoverMm:l.sideCoverMm,startCoverMm:l.startCoverMm,endCoverMm:l.endCoverMm,minimumGapMm:l.minimumGapMm,densityKgM3:p.densityKgM3,sides:l.radialSides,bars:l.bars});
 const link=createRcULinkGeometry({geometrySource:u.geometrySource,densitySource,diameterMm:u.diameterMm,outerWidthMm:u.outerWidthMm,outerHeightMm:u.outerHeightMm,innerRadiusMm:u.innerRadiusMm,tailLengthMm:u.tailLengthMm,densityKgM3:p.densityKgM3,chordToleranceMm:u.chordToleranceMm});
 const toUm=(x,label)=>{const n=Math.round(x*1000);if(!Number.isSafeInteger(n)||Math.abs(x-n/1000)>guard)fail(label+' must be representable in integer micrometres');return n;};
 const layout=layoutRcLinkStations({hostId,basis:geometrySource,spacingSource,lengthUm:toUm(longitudinal.lengthMm,'host length'),diameterUm:toUm(link.diameterMm,'link diameter'),endCoverUm:s.endCoverUm,minimumClearGapUm:s.minimumClearGapUm,firstCenterUm:s.firstCenterUm,lastCenterUm:s.lastCenterUm,zones:s.zones});
 const minimumSideCoverMm=finite(u.minimumSideCoverMm,'link side cover',0,1e5),minimumBarGapMm=finite(u.minimumBarGapMm,'link-bar gap',0,1e5);
 const coverMm=Math.min((h.widthMm-link.outerWidthMm)/2,(h.heightMm-link.outerHeightMm)/2);
 const sweep=createRcPlanarLinkSweep({geometrySource:u.geometrySource,diameterMm:link.diameterMm,stationMm:0,surfaceChordToleranceMm:u.chordToleranceMm,radialSides:u.radialSides,segments:link.segments});
 const common={format:'tensorarchitect-rc-open-cage-result',schemaVersion:1,hostId,objectId,sourceResultSHA256:p.sourceResultSHA256,inputSHA256:await hashJSON(p),units:'mm',host:{...h,axes:longitudinal.axes,lengthMm:longitudinal.lengthMm},sources:{geometrySource,longSource,linkGeometrySource:u.geometrySource,clearanceSource,spacingSource,densitySource},layout,cover:{actualLinkSideCoverMm:coverMm,minimumSideCoverMm,pass:coverMm-guard>=minimumSideCoverMm},...flags,limitations:['Explicit open U-links, no closed hoop, seismic detailing, bond, resistance or automatic bar selection.','Only nominal supplied cover and spacing plus conservative link-to-straight-bar distance are checked; global nonlocal link self-intersection, installation and normative checks are not established.','Caller-supplied source digest is retained, not authenticated against a current project. Meshes approximate circular swept surfaces; quantities are nominal analytic values.']};
 const blocked=(reasons,clearance=null)=>({...common,status:'requires-correction',reasons,clearance,geometry:null,quantities:null});
 if(!layout.pass||!common.cover.pass)return blocked([...(layout.pass?[]:['station-spacing']),...(common.cover.pass?[]:['link-side-cover'])]);
 const vertices=longitudinal.solids.reduce((n,b)=>n+b.mesh.verticesMm.length,0)+layout.count*sweep.verticesMm.length;
 const triangles=longitudinal.solids.reduce((n,b)=>n+b.mesh.triangles.length,0)+layout.count*sweep.triangles.length;
 if(vertices>100000||triangles>200000)fail('Cage mesh budget exceeded');
 const stationsMm=layout.stationsUm.map(v=>v/1000);
 const clearance=checkRcLinkBarClearance({hostId,geometrySource,clearanceSource,lengthMm:longitudinal.lengthMm,minimumGapMm:minimumBarGapMm,link:{diameterMm:link.diameterMm,polylineMm:link.polylineMm,maxChordErrorMm:link.maxChordErrorMm,boundSource:'Computed U-link centerline chord bound'},stationsMm,bars:longitudinal.solids.map(b=>({id:b.id,xMm:b.xMm,yMm:b.yMm,diameterMm:b.diameterMm,startZMm:l.startCoverMm,endZMm:longitudinal.lengthMm-l.endCoverMm}))});
 if(!clearance.pass)return blocked(['link-bar-clearance-not-demonstrated'],clearance);
 // Transform the same local sweep into the host's right-handed world frame at each station.
 const {x,y,z}=longitudinal.axes,world=(a,b,c)=>h.originMm.map((o,i)=>o+a*x[i]+b*y[i]+c*z[i]);
 const transverse=stationsMm.map((stationMm,i)=>({id:`link-${i+1}`,stationMm,mesh:{verticesMm:sweep.verticesMm.map(([a,b,c])=>world(a,b,c+stationMm)),triangles:sweep.triangles.map(t=>t.slice())},lengthMm:link.cutLengthMm,volumeM3:link.volumeM3,massKg:link.massKg}));
 const quantities={longitudinalCount:longitudinal.solids.length,linkCount:layout.count,longitudinalLengthMm:longitudinal.totalLengthMm,linkLengthMm:link.cutLengthMm*layout.count,totalMassKg:longitudinal.totalMassKg+link.massKg*layout.count,nominal:true};
 return {...common,status:'nominal-spacing-demonstrated',reasons:[],clearance,geometry:{longitudinal:longitudinal.solids,transverse,vertices,triangles,linkCenterline:link.segments,linkMeshBoundsMm:{radial:sweep.radialSagittaMm,axial:sweep.maxAxialSurfaceSagittaMm}},quantities};
}

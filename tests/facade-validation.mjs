/** Refresh the numerical release record from actual tests and actual engine evidence. */
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DEFAULT_SCENE,SCENE_ENGINE_VERSION,normalizeScene} from '../dist/core/facade-scene.js';
import {evaluateScene,traceSceneRays} from '../dist/core/facade-solver.js';
import {searchScene} from '../dist/core/facade-search.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const files=readdirSync(new URL('./',import.meta.url)).filter(f=>f.endsWith('.test.mjs')).sort().map(f=>`tests/${f}`);
const execution=spawnSync(process.execPath,['--test','--test-reporter=tap',...files],{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024});
const output=(execution.stdout??'')+(execution.stderr??'');
const count=label=>Number(output.match(new RegExp(`^# ${label} (\\d+)$`,'m'))?.[1]??NaN);
const sha=value=>createHash('sha256').update(value).digest('hex');
writeFileSync(new URL('../docs/facade-tests.tap',import.meta.url),output);
if(execution.status!==0||count('fail')!==0||!Number.isFinite(count('tests')))throw new Error(`实际自动化测试未通过；详见 docs/facade-tests.tap，exit=${execution.status}`);

const standard=evaluateScene(DEFAULT_SCENE),fine=evaluateScene(DEFAULT_SCENE,{quality:'fine'}),search=searchScene(DEFAULT_SCENE);
const radianceBytes=readFileSync(new URL('../docs/facade-radiance-validation.json',import.meta.url));
const radiance=JSON.parse(radianceBytes.toString('utf8'));
const s=normalizeScene(DEFAULT_SCENE);s.obstacles=[];s.windows=[{...s.windows[0],u:1,v:1,width:2,height:2,overhang:1,leftFin:0,rightFin:0}];
const lit=direction=>{
  const rays=[];for(let y=0;y<20;y++)for(let x=0;x<20;x++)rays.push({u:1+(x+.5)/10,v:1+(y+.5)/10,direction});
  return traceSceneRays(s,rays).filter(r=>!r.blocked).length/rays.length;
};
const overhang=lit({u:0,v:1,n:1});s.windows[0].overhang=0;s.windows[0].rightFin=1;const sideFin=lit({u:1,v:0,n:1});
const dense=radiance.cases.find(c=>c.denseReference)?.denseReference;
const record={engineVersion:SCENE_ENGINE_VERSION,status:'executed',recordedAt:new Date().toISOString(),
  passed:execution.status===0&&radiance.passed&&overhang===.5&&sideFin===.5,
  automated:{command:'node --test --test-reporter=tap tests/*.test.mjs',exitCode:execution.status,tests:count('tests'),passed:count('pass'),failed:count('fail'),skipped:count('skipped'),files,
    rawRecord:'docs/facade-tests.tap',outputSha256:sha(output),
    scope:'全部现有 Node 测试，包括 v0.1、v0.2、导出与独立引擎归档数值回归；该命令本身不启动 Radiance。'},
  analytic:{overhang45:{windowHeightM:2,projectionM:1,expectedSunlitFraction:.5,actualSunlitFraction:overhang},
    sideFin45:{windowWidthM:2,projectionM:1,expectedSunlitFraction:.5,actualSunlitFraction:sideFin}},
  convergence:fine.diagnostics.convergence,
  example:{scene:normalizeScene(DEFAULT_SCENE),standard:{summary:standard.summary,windows:standard.windows.map(({grid,...w})=>w)},fine:{summary:fine.summary,windows:fine.windows.map(({grid,...w})=>w)},
    search:{evaluatedCount:search.evaluatedCount,search:search.search,candidates:search.candidates.map(c=>({id:c.id,label:c.label,criteria:c.criteria,feasible:c.feasible,changes:c.changes,summary:c.result.summary}))}},
  radiance:{status:radiance.status,passed:radiance.passed,record:'docs/facade-radiance-validation.json',recordSha256:sha(radianceBytes),
    pyradianceVersion:radiance.pyradianceVersion,radianceVersion:radiance.radianceVersion,executedAt:radiance.executedAt,
    randomRays:radiance.cases.reduce((n,c)=>n+c.randomRays.count,0),rayMismatches:radiance.cases.reduce((n,c)=>n+c.randomRays.mismatches,0),
    maxInstantIrradianceDifferenceWm2:Math.max(...radiance.cases.map(c=>c.instantIrradiance.maxAbsoluteDifferenceWm2)),
    maxDenseIncidentRelativeDifference:Math.max(...dense.windows.map(w=>w.fineIncidentRelativeDifference)),maxDenseSkyAbsoluteDifference:Math.max(...dense.windows.map(w=>w.fineSkyAbsoluteDifference)),
    scope:'独立 Radiance 二进制、独立构造遮阳/箱体、12000 射线与直接 -I 辐照度；更密且不同的积分验证默认案例。共用场景尺寸与 NOAA 太阳方向。'},
  limitations:['人工验证样例，不代表真实项目、实测建筑或专业 CAD 收件验证。','天空可见率是外部几何立体角比例，不是室内采光或规范 DF/sDA。','恒定 DNI、直射与 SHGC 代理，不是实际天气、全年能耗、冷热负荷或节能量。','采样差值与独立数值参考差值不是现实预测误差上界，不提供结构、施工或法规认证。']};
writeFileSync(new URL('../docs/facade-validation.json',import.meta.url),JSON.stringify(record,null,2)+'\n');
console.log(JSON.stringify({passed:record.passed,tests:record.automated.tests,radiance:record.radiance,record:'docs/facade-validation.json'},null,2));

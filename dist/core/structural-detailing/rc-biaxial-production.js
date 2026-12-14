import {evaluateRcBiaxialStrain} from './rc-biaxial-strain.js';

export const biaxialToolId='structure.rc.biaxial-strain';
const limitations=[
  '显式平截面应变产生的局部轴力与应力一阶矩；未求承载力面、需求反解或构件全局弯矩。',
  '仅支持矩形截面和互不重叠的等效矩形钢区；圆钢等面积替代的位置、形状及误差须说明。',
  '混凝土仅受压，峰前抛物线、峰后平台；钢材对称弹性理想塑性。应变上下限和材料均来自本次输入。'
];
const sources=[{title:'TensorArchitect 双向应变分段积分与独立回归',url:'https://github.com/cxs503/TensorArchitect/pull/122',use:'矩形截面、分段材料曲线、局部应力积分及几何对称性验证。'}];

export function biaxialDescriptor(){
  const source='合成截面演示条件';
  return {id:biaxialToolId,name:'矩形混凝土截面双向应变积分',discipline:'structure',
    description:'给定中心应变、两个方向的应变梯度及钢区位置，计算轴力和双方向局部应力矩。',
    inputExample:{format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section:{widthMm:300,depthMm:500,source,
      patches:[{id:'P1',xMm:60,yMm:170,widthMm:20,depthMm:20,source}],
      concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source},
      steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source}},strain:{center:.0003,gradientXPerMm:3e-6,gradientYPerMm:4e-6,source}},
    inputUnits:{sectionLength:'mm',stress:'MPa',strain:'1',gradient:'1/mm'},
    inputPathUnits:{'section.widthMm':'mm','section.depthMm':'mm','section.patches.*.xMm':'mm','section.patches.*.yMm':'mm',
      'section.patches.*.widthMm':'mm','section.patches.*.depthMm':'mm','section.concrete.strengthMPa':'MPa',
      'section.steel.yieldMPa':'MPa','section.steel.modulusMPa':'MPa','strain.center':'1','strain.gradientXPerMm':'1/mm','strain.gradientYPerMm':'1/mm'},
    outputUnits:{'results.axialKN':'kN','results.momentXKNm':'kN·m','results.momentYKNm':'kN·m','results.steelAreaMm2':'mm²','results.concreteAreaMm2':'mm²'},
    limitations:[...limitations],sources:structuredClone(sources)};
}

function rectangle(x,y,w,d) {
  const points=[[x-w/2,y-d/2],[x+w/2,y-d/2],[x+w/2,y+d/2],[x-w/2,y+d/2]].map(p=>p.map(v=>v/1000));
  return points.map((a,i)=>({a,b:points[(i+1)%4]}));
}

function sectionDrawing(s,f) {
  const b=s.widthMm/2000,h=s.depthMm/2000;
  return {id:'section-patches',title:'截面与等效钢区（局部 x / y）',kind:'geometry',units:'m',
    lines:[...rectangle(0,0,s.widthMm,s.depthMm),...s.patches.flatMap(p=>rectangle(p.xMm,p.yMm,p.widthMm,p.depthMm))],
    dimensions:[{a:[-b,-h],b:[b,-h],offset:-Math.max(.02,h/3)},{a:[b,-h],b:[b,h],offset:-Math.max(.02,h/3)}],
    notes:['外框及等效矩形钢区按本次截面输入绘制。','中心应变 '+f.center+'；梯度 x / y = '+f.gradientXPerMm+' / '+f.gradientYPerMm+' 每毫米。','原点位于截面几何中心。实际圆钢和配筋详图另行核对。']};
}

export function runBiaxialProduction(input) {
  const r=evaluateRcBiaxialStrain(input);
  const table={id:'section-resultants',title:'局部截面响应（受压为正）',
    columns:[{key:'metric',label:'量'},{key:'value',label:'积分结果'},{key:'unit',label:'单位'}],
    rows:[{metric:'轴力 N',value:r.axialKN,unit:'kN'},{metric:'Mx = ∫σy dA',value:r.momentXKNm,unit:'kN·m'},
      {metric:'My = ∫σx dA',value:r.momentYKNm,unit:'kN·m'},{metric:'等效钢区面积',value:r.steelAreaMm2,unit:'mm²'},
      {metric:'净混凝土面积',value:r.concreteAreaMm2,unit:'mm²'}]};
  return {toolId:biaxialToolId,status:'calculated',results:r,tables:[table],diagrams:[sectionDrawing(input.section,input.strain)],issues:[],
    limitations:[...limitations],sources:structuredClone(sources),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}

/** A3 production schedules and system schematics. Geometry and schematic scales stay explicit. */
import {checkJSON,rows,text,finite,escapeHTML,clone} from './production-data.js';
const WIDTH=420,HEIGHT=297,LEFT=15,RIGHT=405,TOP=260,BOTTOM=45;
const plotLayers={FRAME:[7,25],TEXT:[7,18],TABLE:[8,18],SYSTEM:[4,25],GEOMETRY:[3,25],NOTE:[2,18]};
const clean=v=>String(v??'').replace(/[\r\n\u0000-\u001f]/g,' ');
// A CAD TEXT height is cap height, not CSS em. Reserve 1.5 heights per glyph
// for wide Latin/CJK glyphs; the receiver still checks its installed fonts.
const units=s=>[...s].length*1.5;
function wrap(value,width,size=2.7){
  const source=typeof value==='object'&&value!==null?JSON.stringify(value):clean(value),limit=Math.max(1,width/size),out=[];let line='',used=0;
  for(const c of source){const n=units(c);if(used+n>limit&&line){out.push(line);line='';used=0;}line+=c;used+=n;}out.push(line);return out;
}
function fit(value,width,size){const source=clean(value);if(units(source)*size<=width)return source;let out='';for(const c of source){if(units(out+c+'…')*size>width)break;out+=c;}return out+'…';}
const fmt=n=>{finite(n,'图纸坐标',-1e12,1e12);return String(Number(n.toFixed(8)));};
// Preserve literal DXF Unicode escape spellings while writing ordinary text as R2007 UTF-8.
const dxfText = value => clean(value).replace(/\\(?=U\+[0-9a-f]{4})/gi, '\\U+005C');
function line(sheet,a,b,layer='TABLE'){sheet.primitives.push({type:'line',a,b,layer});}
function label(sheet,value,x,y,size=2.7,layer='TEXT'){sheet.primitives.push({type:'text',value:clean(value),at:[x,y],size,layer});}
function box(sheet,x,y,w,h,layer='TABLE'){for(const [a,b] of [[[x,y],[x+w,y]],[[x+w,y],[x+w,y+h]],[[x+w,y+h],[x,y+h]],[[x,y+h],[x,y]]])line(sheet,a,b,layer);}
function newSheet(meta,title,kind,scaleLabel='示意 / 表格'){
  const sheet={format:'tensorarchitect-production-sheet',schemaVersion:1,id:'',title,projectName:meta.projectName,kind,discipline:meta.discipline,taskId:meta.taskId,sourceInputSHA256:meta.inputSHA256,paper:{name:'A3',widthMm:WIDTH,heightMm:HEIGHT},modelSpaceUnit:'mm',scaleLabel,primitives:[],sourceReferences:[],engineeringApproved:false};
  box(sheet,10,10,400,277,'FRAME');box(sheet,10,10,400,25,'FRAME');
  for(const x of [230,330])line(sheet,[x,10],[x,35],'FRAME');
  label(sheet,fit(meta.projectName??'设计生产工作区',210,3.3),15,27,3.3);label(sheet,fit('专业：'+meta.discipline+'  任务：'+meta.taskId,210,2.7),15,19,2.7);
  label(sheet,'输入 '+meta.inputSHA256?.slice(0,20),15,12.5,2.2);label(sheet,'INPUT SHA256 '+meta.inputSHA256,LEFT,39,2.2,'NOTE');label(sheet,fit('版次 '+meta.revision+' · '+scaleLabel,90,2.7),235,27,2.7);
  label(sheet,'设计阶段成果 / 待专业校审',235,18,2.6,'NOTE');label(sheet,'TensorArchitect',335,27,3);
  label(sheet,fit(title,390,4.3),LEFT,273,4.3);sheet.fullTextLocation='完整项目名、图名和任务编号见 drawing-index.json；节点全称见节点表。';return sheet;
}
function tableSheets(table,meta){
  rows(table.columns,'表格列',40);rows(table.rows,'表格行',10000);if(!table.columns.length)throw new TypeError('表格缺少列');
  const columns=table.columns.map(c=>({key:text(c.key,'列字段',160),label:text(c.label??c.key,'列标题',300),unit:clean(c.unit??'')}));
  const groups=[];if(columns.length<=8)groups.push(columns);else for(let i=1;i<columns.length;i+=7)groups.push([columns[0],...columns.slice(i,i+7)]);
  const output=[];
  for(let gi=0;gi<groups.length;gi++){
    const group=groups[gi],width=(RIGHT-LEFT)/group.length;let sheet,y;
    function begin(){if(output.length>=400)throw new RangeError('单表出图超过400页，请拆分任务');sheet=newSheet(meta,table.title+(groups.length>1?' · 列组 '+(gi+1):''),'schedule');output.push(sheet);y=TOP;
      // Visible native text on every schedule sheet, including standalone DXF.
      // The metadata remains the machine contract; these are additive receiving marks.
      const tableIdLines=wrap(table.id,320,2);
      tableIdLines.forEach((part,i)=>label(sheet,'TABLE-ID '+(i+1)+'/'+tableIdLines.length+' '+part,LEFT,266-i*4,2,'NOTE'));
      const headers=group.map(c=>wrap(c.label+(c.unit?' / '+c.unit:''),width-4,2.7)),h=Math.max(14,Math.max(...headers.map(r=>r.length))*3.6+5);if(h>180)throw new RangeError('列标题过长，需缩短标题并将完整说明列入表内');box(sheet,LEFT,y-h,RIGHT-LEFT,h);group.forEach((c,i)=>{if(i)line(sheet,[LEFT+i*width,y],[LEFT+i*width,y-h]);headers[i].forEach((s,k)=>label(sheet,s,LEFT+i*width+2,y-4-k*3.6));});y-=h;}
    begin();
    if(!table.rows.length){label(sheet,'当前输入没有明细行。',LEFT+3,y-8);sheet.sourceReferences.push({tableId:table.id,emptyTable:true,rowCount:0,columnKeys:group.map(c=>c.key)});continue;}
    for(let ri=0;ri<table.rows.length;ri++){
      const row=table.rows[ri];if(!row||typeof row!=='object')throw new TypeError('表格明细必须为对象');
      const cells=group.map(c=>wrap(row[c.key]??'',width-4)),length=Math.max(...cells.map(c=>c.length));
      for(let start=0;start<length;){
        let capacity=Math.floor((y-BOTTOM-5)/3.6);if(capacity<1){begin();capacity=Math.floor((y-BOTTOM-5)/3.6);}
        const count=Math.min(length-start,capacity,12),h=count*3.6+4;box(sheet,LEFT,y-h,RIGHT-LEFT,h);
        group.forEach((c,i)=>{if(i)line(sheet,[LEFT+i*width,y],[LEFT+i*width,y-h]);for(let k=0;k<count;k++)if(cells[i][start+k]!==undefined)label(sheet,cells[i][start+k],LEFT+i*width+2,y-3.5-k*3.6);});
        // Existing 4 mm bottom padding leaves a dedicated 2 mm receiving mark
        // below the last data baseline, without changing any cell or pagination.
        label(sheet,'ROW '+(ri+1)+' | LINES '+(start+1)+'-'+(start+count)+'/'+length+' | GROUP '+(gi+1)+'/'+groups.length+(start>0?' | CONT-IN':'')+(start+count<length?' | CONT-OUT':''),LEFT+2,y-h+0.6,2,'NOTE');
        sheet.sourceReferences.push({tableId:table.id,rowIndex:ri,lineStart:start,lineCount:count,columnKeys:group.map(c=>c.key)});y-=h;start+=count;
      }
    }
  }
  return output;
}
// Encode the complete view ID reversibly; no reliance on shortened title or sidecar.
function viewIdentity(sheet,diagram,page){
  const parts=wrap(JSON.stringify(diagram.id),320,2);
  parts.forEach((part,i)=>label(sheet,'VIEW-ID '+(i+1)+'/'+parts.length+' '+part,LEFT,266-i*4,2,'NOTE'));
  label(sheet,'VIEW '+sheet.kind+' PAGE '+page,LEFT,249,2,'NOTE');
}
function geometrySheets(diagram,meta){
  if(diagram.units!=='m')throw new TypeError('几何图须明确输入单位 m');
  const point=(p,label)=>{if(!Array.isArray(p)||p.length!==2)throw new TypeError(label+' 只接受二维点');return p.map(v=>finite(v,label,-1e8,1e8));};
  const input=rows(diagram.lines??[],'几何线段',20000).map(l=>({a:point(l.a,'线段端点'),b:point(l.b,'线段端点')}));
  const circles=rows(diagram.circles??[],'圆形截面',2000).map(c=>({center:point(c.center,'圆心'),radius:finite(c.radius,'圆半径 m',1e-9,1e8)}));
  const dimensions=rows(diagram.dimensions??[],'尺寸',200).map(d=>{const a=point(d.a,'尺寸起点'),b=point(d.b,'尺寸终点'),offset=finite(d.offset,'尺寸偏移 m',-1e8,1e8),length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(length<1e-9)throw new TypeError('尺寸端点不能重合');const normal=[-(b[1]-a[1])/length,(b[0]-a[0])/length];return {a,b,offset,length,normal,da:a.map((v,i)=>v+normal[i]*offset),db:b.map((v,i)=>v+normal[i]*offset)};});
  const notes=rows(diagram.notes??[],'图注',8).map(v=>text(v,'图注',300));
  if(!input.length&&!circles.length)return [];
  const points=[...input.flatMap(l=>[l.a,l.b]),...circles.flatMap(c=>[c.center.map(v=>v-c.radius),c.center.map(v=>v+c.radius)]),...dimensions.flatMap(d=>[d.a,d.b,d.da,d.db])],min=[0,1].map(i=>Math.min(...points.map(p=>p[i]))),max=[0,1].map(i=>Math.max(...points.map(p=>p[i])));
  const view={x:30,y:75,width:360,height:165},required=Math.max((max[0]-min[0])*1000/view.width,(max[1]-min[1])*1000/view.height,1),scale=[1,2,5,10,20,25,50,75,100,150,200,250,500,1000,2000,5000,10000,50000,100000,500000,1000000].find(x=>x>=required);
  if(!scale)throw new RangeError('几何图范围过大');const s=newSheet(meta,diagram.title,'measured-geometry','1:'+scale),factor=1000/scale;
  const offset=[view.x+(view.width-(max[0]-min[0])*factor)/2,view.y+(view.height-(max[1]-min[1])*factor)/2],map=p=>p.map((v,i)=>(v-min[i])*factor+offset[i]);
  viewIdentity(s,diagram,1);
  label(s,'SOURCE CONTROL M '+min.map(fmt).join(',')+' PAPER MM '+offset.map(fmt).join(',')+' SCALE 1:'+scale,LEFT,67,2.2,'NOTE');
  input.forEach(l=>line(s,map(l.a),map(l.b),'GEOMETRY'));
  circles.forEach(c=>s.primitives.push({type:'circle',center:map(c.center),radius:c.radius*factor,layer:'GEOMETRY'}));
  for(const d of dimensions){const a=map(d.a),b=map(d.b),da=map(d.da),db=map(d.db);line(s,a,da);line(s,b,db);line(s,da,db);for(const p of [da,db])line(s,[p[0]-1.1,p[1]-1.1],[p[0]+1.1,p[1]+1.1]);const value=fmt(d.length*1000),x=(da[0]+db[0])/2,y=(da[1]+db[1])/2;label(s,value,Math.min(390-units(value)*2.5,Math.max(LEFT,x-units(value)*1.25)),y+3,2.5);}
  s.sourceReferences.push({diagramId:diagram.id,sourceUnit:'m',sourceOrigin:min,paperOriginMm:offset,scale,sourceLineCount:input.length,sourceCircleCount:circles.length,dimensions:dimensions.map(d=>({a:d.a,b:d.b,lengthMm:d.length*1000})),notes});
  notes.slice(0,3).forEach((v,i)=>label(s,fit(v,390,2.5),LEFT,61-i*4,2.5,'NOTE'));
  label(s,'坐标原点 m：'+min.map(x=>fmt(x)).join(', ')+'；尺寸标注 mm；原始坐标见任务结果。',LEFT,42,2.5);return [s];
}
function graphSheets(diagram,meta){
  const nodes=rows(diagram.nodes??[],'系统节点',2000),edges=rows(diagram.edges??[],'系统连线',6000),ids=new Set();
  for(const n of nodes){text(n.id,'节点ID',160);if(ids.has(n.id))throw new TypeError('系统节点重复');ids.add(n.id);}
  for(const e of edges)if(!ids.has(e.from)||!ids.has(e.to))throw new TypeError('系统连线引用不存在的节点');
  if(!nodes.length)return [];
  const output=[],perPage=16,pageFor=new Map(nodes.map((n,i)=>[n.id,Math.floor(i/perPage)+1]));
  for(let start=0;start<nodes.length;start+=perPage){
    const page=start/perPage+1,s=newSheet(meta,diagram.title+' · 系统 '+page,'system-schematic','不按比例'),local=nodes.slice(start,start+perPage),positions=new Map();
    viewIdentity(s,diagram,page);
    local.forEach((n,i)=>{const col=i%4,row=Math.floor(i/4),x=22+col*97,y=220-row*48;positions.set(n.id,[x+41,y+12]);});
    for(const e of edges){const a=positions.get(e.from),b=positions.get(e.to);if(!a||!b)continue;const d=[b[0]-a[0],b[1]-a[1]],length=Math.hypot(...d);if(length===0)continue;
      const unit=d.map(v=>v/length),end=b.map((v,i)=>v-unit[i]*15);line(s,a,end,'SYSTEM');const normal=[-unit[1],unit[0]];for(const sign of [-1,1])line(s,end,end.map((v,i)=>v-unit[i]*3+normal[i]*sign*1.5),'SYSTEM');
    }
    local.forEach(n=>{const [cx,cy]=positions.get(n.id);box(s,cx-41,cy-12,82,24,'SYSTEM');wrap(fit(n.label??n.id,78*3,2.6),78,2.6).slice(0,3).forEach((t,i)=>label(s,t,cx-39,cy+7-i*3.8,2.6));label(s,fit(n.id,78,2.1),cx-39,cy-9,2.1);s.sourceReferences.push({diagramId:diagram.id,nodeId:n.id});});
    const crossings=edges.filter(e=>(positions.has(e.from)||positions.has(e.to))&&!(positions.has(e.from)&&positions.has(e.to)));
    label(s,'连线方向与标签详见系统连接表；跨页连线 '+crossings.length+' 条。',LEFT,47,2.6,'NOTE');output.push(s);
  }
  output.push(...tableSheets({id:diagram.id+'-nodes',title:diagram.title+' · 节点完整名称',columns:[{key:'id',label:'节点ID'},{key:'label',label:'完整名称与说明'},{key:'page',label:'系统局部页'}],rows:nodes.map(n=>({id:n.id,label:n.label??n.id,page:pageFor.get(n.id)}))},meta));
  if(edges.length)output.push(...tableSheets({id:diagram.id+'-connections',title:diagram.title+' · 系统连接表',columns:[{key:'from',label:'起点'},{key:'fromPage',label:'起点系统局部页'},{key:'to',label:'终点'},{key:'toPage',label:'终点系统局部页'},{key:'label',label:'连接及计算说明'}],rows:edges.map(e=>({from:e.from,fromPage:pageFor.get(e.from),to:e.to,toPage:pageFor.get(e.to),label:e.label??''}))},meta));
  return output;
}
export function createProductionSheets(result,metadata){
  checkJSON(result,{maxBytes:32*1024*1024});checkJSON(metadata);const meta={projectName:text(metadata.projectName,'项目名称',500),discipline:text(metadata.discipline,'专业',100),taskId:text(metadata.taskId,'任务',160),revision:finite(metadata.revision,'修订',1),inputSHA256:text(metadata.inputSHA256,'输入摘要',64)};
  if(!/^[a-f0-9]{64}$/.test(meta.inputSHA256))throw new TypeError('出图须绑定真实输入 SHA-256');
  const sheets=[];
  for(const table of rows(result.tables??[],'成果表',100)){
    text(table.id,'表格ID',160);text(table.title,'表名',300);
    if(table.drawingPolicy!==undefined&&!['sheet','report-only'].includes(table.drawingPolicy))throw new TypeError('未识别的表格出图策略');
    if(table.drawingPolicy==='report-only'){text(table.drawingReason,'全量表不转图的说明',2000);rows(table.columns,'表格列',40);rows(table.rows,'全量表格行',20000);if(!table.columns.length)throw new TypeError('表格缺少列');for(const c of table.columns){text(c.key,'列字段',160);text(c.label??c.key,'列标题',300);}for(const row of table.rows)if(!row||typeof row!=='object'||Array.isArray(row))throw new TypeError('表格明细必须为对象');continue;}
    sheets.push(...tableSheets(table,meta));if(sheets.length>400)throw new RangeError('单任务出图超过400页');
  }
  for(const diagram of rows(result.diagrams??[],'系统图',100)){text(diagram.id,'系统图ID',160);text(diagram.title,'系统图名',300);sheets.push(...(diagram.kind==='geometry'?geometrySheets(diagram,meta):graphSheets(diagram,meta)));if(sheets.length>400)throw new RangeError('单任务出图超过400页');}
  sheets.forEach((s,i)=>{s.id=meta.taskId+'-'+String(i+1).padStart(3,'0');label(s,String(i+1)+' / '+sheets.length,335,18,3);label(s,fit(s.id,68,2.1),335,12,2.1);});return sheets;
}
export function exportProductionSheetSVG(sheet){
  const items=sheet.primitives.map(p=>p.type==='circle'?'<circle cx="'+fmt(p.center[0])+'" cy="'+fmt(HEIGHT-p.center[1])+'" r="'+fmt(p.radius)+'" fill="none" stroke="#20352f" stroke-width=".25"/>':p.type==='line'?'<line x1="'+fmt(p.a[0])+'" y1="'+fmt(HEIGHT-p.a[1])+'" x2="'+fmt(p.b[0])+'" y2="'+fmt(HEIGHT-p.b[1])+'" stroke="'+(p.layer==='SYSTEM'?'#245d75':'#20352f')+'" stroke-width="'+(p.layer==='FRAME'?'.35':'.18')+'"/>':'<text x="'+fmt(p.at[0])+'" y="'+fmt(HEIGHT-p.at[1])+'" font-size="'+fmt(p.size)+'" fill="'+(p.layer==='NOTE'?'#7b4d0a':'#172d25')+'">'+escapeHTML(p.value)+'</text>').join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297"><title>'+escapeHTML(sheet.title)+'</title><metadata>'+escapeHTML(JSON.stringify({...sheet,primitives:undefined}))+'</metadata><rect width="420" height="297" fill="white"/><g font-family="Noto Sans CJK SC,Microsoft YaHei,sans-serif">'+items+'</g></svg>\n';
}
export function exportProductionSheetDXF(sheet){
  const out=[],pair=(k,v)=>out.push(String(k),String(v));pair(0,'SECTION');pair(2,'HEADER');pair(9,'$ACADVER');pair(1,'AC1021');pair(9,'$DWGCODEPAGE');pair(3,'ANSI_1252');pair(9,'$INSUNITS');pair(70,4);pair(9,'$MEASUREMENT');pair(70,1);pair(0,'ENDSEC');
  pair(0,'SECTION');pair(2,'TABLES');pair(0,'TABLE');pair(2,'LTYPE');pair(5,'A0');pair(70,1);pair(0,'LTYPE');pair(2,'CONTINUOUS');pair(70,0);pair(3,'Continuous');pair(72,65);pair(73,0);pair(40,0);pair(0,'ENDTAB');
  pair(0,'TABLE');pair(2,'STYLE');pair(5,'A1');pair(70,2);
  for(const [name,font] of [['STANDARD','Arial.ttf'],['noto-sans-sc','NotoSansCJKsc-Regular.otf']]){
    pair(0,'STYLE');pair(2,name);pair(70,0);pair(40,0);pair(41,1);pair(50,0);pair(71,0);pair(42,2.7);pair(3,font);pair(4,'');
  }
  pair(0,'ENDTAB');
  pair(0,'TABLE');pair(2,'LAYER');pair(5,'A2');pair(70,Object.keys(plotLayers).length);for(const [layer,[color,lineweight]] of Object.entries(plotLayers)){pair(0,'LAYER');pair(2,'TA_'+layer);pair(70,0);pair(62,color);pair(6,'CONTINUOUS');pair(370,lineweight);}pair(0,'ENDTAB');pair(0,'ENDSEC');
  pair(0,'SECTION');pair(2,'ENTITIES');
  for(const p of sheet.primitives){pair(0,p.type==='line'?'LINE':p.type==='circle'?'CIRCLE':'TEXT');pair(8,'TA_'+p.layer);if(p.type==='circle'){pair(10,fmt(p.center[0]));pair(20,fmt(p.center[1]));pair(30,0);pair(40,fmt(p.radius));}else if(p.type==='line'){pair(10,fmt(p.a[0]));pair(20,fmt(p.a[1]));pair(30,0);pair(11,fmt(p.b[0]));pair(21,fmt(p.b[1]));pair(31,0);}else{pair(10,fmt(p.at[0]));pair(20,fmt(p.at[1]));pair(30,0);pair(40,fmt(p.size));pair(1,dxfText(p.value));pair(7,'noto-sans-sc');}}
  pair(0,'ENDSEC');pair(0,'EOF');return out.join('\n')+'\n';
}
export function productionSheetFiles(sheets,prefix='drawings'){
  return sheets.flatMap(s=>[{name:prefix+'/'+s.id+'.dxf',mime:'application/dxf',content:exportProductionSheetDXF(s)},{name:prefix+'/'+s.id+'.svg',mime:'image/svg+xml',content:exportProductionSheetSVG(s)}]);
}

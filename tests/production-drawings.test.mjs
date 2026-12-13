import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionSheets,exportProductionSheetSVG,exportProductionSheetDXF} from '../dist/core/production-drawings.js';
import {inspectNativeDwgDXF} from '../dist/core/native-dwg.js';
const meta={projectName:'公共合成项目',discipline:'electrical',taskId:'sheet-test',revision:1,inputSHA256:'b'.repeat(64)};
test('wide metadata is explicitly shortened, while full names remain in the drawing index and node schedule',()=>{const projectName='W'.repeat(500),title='W'.repeat(300),label='设备全名'.repeat(100);const sheets=createProductionSheets({diagrams:[{id:'system',title,nodes:[{id:'node-1',label}],edges:[]}]},{...meta,projectName});assert.equal(sheets[0].projectName,projectName);assert.equal(sheets[0].title,title+' · 系统 1');assert.ok(sheets[0].primitives.some(p=>p.type==='text'&&p.value.includes('…')));const data=sheets.slice(1).flatMap(s=>s.primitives).filter(p=>p.type==='text'&&p.value.includes('设备'));assert.ok(data.length>1);for(const s of sheets)for(const p of s.primitives.filter(p=>p.type==='text'))assert.ok(p.at[0]+[...p.value].length*p.size*1.5<=421, p.value.slice(0,40));});
test('extra table columns are split with the identifier column repeated and every source cell retained',()=>{const columns=Array.from({length:17},(_,i)=>({key:'c'+i,label:'列'+i})),row=Object.fromEntries(columns.map((c,i)=>[c.key,'value-'+i])),sheets=createProductionSheets({tables:[{id:'wide',title:'宽表',columns,rows:[row]}]},meta);assert.equal(sheets.length,3);const drawn=sheets.flatMap(s=>s.primitives.filter(p=>p.type==='text').map(p=>p.value)).join('|');for(let i=0;i<17;i++)assert.ok(drawn.includes('value-'+i));assert.equal(sheets.filter(s=>s.sourceReferences[0].columnKeys.includes('c0')).length,3);});
test('every cross-page system edge retains both endpoints and local page numbers',()=>{const nodes=Array.from({length:18},(_,i)=>({id:'n'+i,label:'Node '+i})),edges=[{from:'n0',to:'n17',label:'跨页回路'}],sheets=createProductionSheets({diagrams:[{id:'distribution',title:'配电拓扑',nodes,edges}]},meta);const connection=sheets.find(s=>s.title.includes('连接表'));assert.ok(connection);assert.ok(connection.primitives.some(p=>p.value==='n17'));assert.ok(connection.primitives.some(p=>p.value==='2'));assert.ok(sheets.some(s=>s.title.includes('系统 2')));});
test('SVG and CAD export source strings safely, without active HTML or multiline DXF injection',()=>{const sheets=createProductionSheets({tables:[{id:'text',title:'文本',columns:[{key:'name',label:'名称'}],rows:[{name:'<script>alert(1)</script>\n0\nEOF'}]}]},meta);const svg=exportProductionSheetSVG(sheets[0]),dxf=exportProductionSheetDXF(sheets[0]);assert.ok(!svg.includes('<script>'));assert.match(svg,/&lt;script&gt;/);assert.equal(dxf.split('\n').filter(v=>v==='EOF').length,1);assert.match(dxf,/AC1021/);assert.ok(dxf.includes('文本'));});

test('design ZIP has a distinct 128 MiB capacity while BCF limits stay unchanged',async()=>{const {createBCFArchive,createDesignArchive}=await import('../dist/core/bim-exchange.js');const files=[{name:'payload.bin',content:new Uint8Array(33*1024*1024)}];assert.throws(()=>createBCFArchive(files),/32 MiB/);const bytes=createDesignArchive(files);assert.equal(bytes[0],80);assert.equal(bytes[1],75);assert.ok(bytes.length>33*1024*1024);assert.throws(()=>createDesignArchive(Array.from({length:8193},()=>({name:'x',content:''}))),/数量/);});

test('R2007 DXF TEXT retains UTF-8, including supplementary characters and ordinary backslashes', () => {
 const sheet = createProductionSheets({diagrams:[{id:'label',title:'图纸文字',nodes:[{id:'a',label:'单位'}],edges:[]}]},meta)[0];
 const value=String.raw`管道🧰 Ø150 · C:\CAD · 字面 \U+4E2D`;
 sheet.primitives.push({type:'text',value,at:[10,20],size:3,layer:'NOTE'});
 const dxf=exportProductionSheetDXF(sheet);
 assert.ok(dxf.includes('管道🧰 Ø150'));
 assert.ok(dxf.includes(String.raw`C:\CAD`));
 assert.ok(dxf.includes(String.raw`\U+005CU+4E2D`));
 const inspected=inspectNativeDwgDXF(new TextEncoder().encode(dxf));
 assert.equal(inspected.insunits,4);
 assert.ok(dxf.includes('$DWGCODEPAGE\n3\nANSI_1252\n9\n$INSUNITS'));
 assert.deepEqual(Object.fromEntries(inspected.layers.filter(l=>l.name.startsWith('TA_')).map(l=>[l.name,l.lineweight])),{TA_FRAME:25,TA_TEXT:18,TA_TABLE:18,TA_SYSTEM:25,TA_GEOMETRY:25,TA_NOTE:18});
 assert.ok(inspected.texts.includes(value));
 assert.ok(inspected.styles.some(s=>s.name==='NOTO-SANS-SC'&&s.font==='NotoSansCJKsc-Regular.otf'));
 assert.ok(inspected.records.filter(r=>r.type==='TEXT').every(r=>r.style==='NOTO-SANS-SC'));
});


test('standalone schedule DXF exposes full input, table identity and every continued row segment',()=>{
 const columns=Array.from({length:10},(_,i)=>({key:'c'+i,label:'C'+i})),tableId='source-table-'+'x'.repeat(140),value='Z'.repeat(1500);
 const sheets=createProductionSheets({tables:[{id:tableId,title:'Source receiving',columns,rows:[{c0:value,c9:'end'},{c0:'second'}]}]},meta);
 assert.ok(sheets.length>2);let continued=0;
 for(const sheet of sheets){const text=inspectNativeDwgDXF(new TextEncoder().encode(exportProductionSheetDXF(sheet))).texts;
  assert.ok(text.includes('INPUT SHA256 '+meta.inputSHA256));
  const ids=text.filter(s=>s.startsWith('TABLE-ID '));assert.equal(ids.length,2);assert.equal(ids.map(s=>s.replace(/^TABLE-ID \d+\/\d+ /,'')).join(''),tableId);
  const marks=text.filter(s=>s.startsWith('ROW '));assert.equal(marks.length,sheet.sourceReferences.length);
  for(const [i,r] of sheet.sourceReferences.entries()){assert.ok(marks[i].startsWith('ROW '+(r.rowIndex+1)+' | LINES '+(r.lineStart+1)+'-'+(r.lineStart+r.lineCount)+'/'));assert.equal(marks[i].includes('CONT-IN'),r.lineStart>0);if(r.lineStart>0)continued++;}
 }
 assert.ok(continued>0);
});

const viewMeta={projectName:'Synthetic receiving',discipline:'coordination',taskId:'view-receiving',revision:2,inputSHA256:'a'.repeat(64)};
const viewId='view-'+ 'x'.repeat(145)+'\n"\\';
const viewResult={diagrams:[{id:viewId,title:'Measured',kind:'geometry',units:'m',lines:[{a:[-12.12345678,4.5],b:[-8.12345678,4.5]},{a:[-8.12345678,4.5],b:[-8.12345678,8.1]}]},{id:'network',title:'System',nodes:Array.from({length:18},(_,i)=>({id:'n'+i,label:'node '+i})),edges:[{from:'n0',to:'n1'},{from:'n0',to:'n17'}]}]};
function viewTexts(s){const p=exportProductionSheetDXF(s).trimEnd().split('\n'),out=[];for(let i=0;i<p.length;i+=2)if(p[i]==='1')out.push(p[i+1]);return out;}
test('every sheet binds full digest; non-table views bind reversible ID and page',()=>{
 const sheets=createProductionSheets(viewResult,viewMeta);assert.equal(sheets.filter(s=>s.kind==='measured-geometry').length,1);assert.equal(sheets.filter(s=>s.kind==='system-schematic').length,2);
 for(const s of sheets){const t=viewTexts(s);assert.equal(t.filter(x=>x==='INPUT SHA256 '+viewMeta.inputSHA256).length,1);if(s.kind==='schedule')continue;const id=JSON.parse(t.filter(x=>x.startsWith('VIEW-ID ')).map(x=>x.replace(/^VIEW-ID \d+\/\d+ /,'')).join(''));assert.equal(id,s.kind==='measured-geometry'?viewId:'network');assert.ok(t.includes('VIEW '+s.kind+' PAGE '+(s.kind==='measured-geometry'?1:s.title.endsWith('2')?2:1)));}
});
test('measured geometry control reconstructs source metres from native CAD coordinates',()=>{
 const s=createProductionSheets(viewResult,viewMeta)[0], t=viewTexts(s),mark=t.find(x=>x.startsWith('SOURCE CONTROL M '));assert.ok(mark);const m=mark.match(/^SOURCE CONTROL M ([^ ]+) PAPER MM ([^ ]+) SCALE 1:(\d+)$/),origin=m[1].split(',').map(Number),paper=m[2].split(',').map(Number),scale=Number(m[3]);assert.deepEqual(origin,s.sourceReferences[0].sourceOrigin);assert.deepEqual(paper,s.sourceReferences[0].paperOriginMm.map(x=>Number(x.toFixed(8))));const p=s.primitives.filter(p=>p.type==='line'&&p.layer==='GEOMETRY');for(const [i,l] of p.entries())for(const k of ['a','b'])for(let j=0;j<2;j++)assert.ok(Math.abs(origin[j]+(l[k][j]-paper[j])*scale/1000-viewResult.diagrams[0].lines[i][k][j])<1e-7);assert.equal(s.engineeringApproved,false);
});

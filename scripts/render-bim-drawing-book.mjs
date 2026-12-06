/** Print the exact editable A3 HTML book with a real browser and its CJK fonts. */
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),source=path.resolve(process.argv[2]??path.join(root,'artifacts/bim-integrated/BIM-drawing-book.html')),output=path.resolve(process.argv[3]??path.join(root,'artifacts/bim-integrated/output/pdf/BIM-drawing-book.pdf'));
fs.mkdirSync(path.dirname(output),{recursive:true});const playwright=await import(process.env.BIM_PLAYWRIGHT_MODULE||'playwright'),launch={headless:true,args:['--no-sandbox']};if(process.env.BIM_CHROMIUM_MODULE){const{default:chromium}=await import(process.env.BIM_CHROMIUM_MODULE);launch.executablePath=await chromium.executablePath();launch.args=chromium.args;}
const browser=await playwright.chromium.launch(launch);let sourceSHA256,browserVersion;
try{const page=await browser.newPage();await page.goto(pathToFileURL(source).href);await page.evaluate(()=>document.fonts.ready);await page.emulateMedia({media:'print'});await page.pdf({path:output,printBackground:true,preferCSSPageSize:true,displayHeaderFooter:false,tagged:true});sourceSHA256=createHash('sha256').update(fs.readFileSync(source)).digest('hex');browserVersion=await browser.version();}finally{await browser.close();}
const validation=spawnSync(process.env.PYTHON||'python',['-c',`import io,json,sys,unicodedata
from pathlib import Path
from pypdf import PdfReader,PdfWriter
r=PdfReader(sys.argv[1]);expected=int(sys.argv[2]);assert len(r.pages)==expected,(len(r.pages),expected)
# Chromium rounds the physical page bounds to device units (about 0.2 mm).
# Canonicalise the blank outer paper only; leave all vector content unscaled.
w=PdfWriter();w.clone_document_from_reader(r)
for p in w.pages:
 width=float(p.mediabox.width)*25.4/72;height=float(p.mediabox.height)*25.4/72;assert abs(width-420)<.5 and abs(height-297)<.5,(width,height)
 p.mediabox.upper_right=(420*72/25.4,297*72/25.4);p.cropbox.upper_right=(420*72/25.4,297*72/25.4)
out=io.BytesIO();w.write(out);Path(sys.argv[1]).write_bytes(out.getvalue());r=PdfReader(sys.argv[1])
pages=[]
for i,p in enumerate(r.pages):
 w=float(p.mediabox.width)*25.4/72;h=float(p.mediabox.height)*25.4/72;assert abs(w-420)<.15 and abs(h-297)<.15,(i,w,h);text=p.extract_text();assert 'BIM-' in text and '1:100' in text,text[:300];pages.append({'page':i+1,'widthMillimetres':w,'heightMillimetres':h,'textCharacters':len(text)})
assert '庭院教学中心' in unicodedata.normalize('NFKC',r.pages[0].extract_text()),'CJK title did not survive PDF printing'
print(json.dumps({'status':'passed','pages':pages,'pageCount':len(pages),'cjkTextExtraction':'passed'}))`,output,String((fs.readFileSync(source,'utf8').match(/<svg /g)||[]).length)],{encoding:'utf8',maxBuffer:1024*1024});if(validation.status!==0)throw new Error(validation.stderr||validation.stdout);
const report={...JSON.parse(validation.stdout),method:'Chromium printed exact HTML / SVG book; pypdf canonical A3 media/crop box without rescaling content, page size and CJK extraction',browserVersion,sourceHTML:path.relative(root,source),sourceHTMLSHA256:sourceSHA256,pdf:path.relative(root,output),pdfSHA256:createHash('sha256').update(fs.readFileSync(output)).digest('hex'),bytes:fs.statSync(output).size,visualReview:'render-and-inspect-before-delivery'};fs.writeFileSync(path.join(root,'docs/bim-integrated-pdf-validation.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));

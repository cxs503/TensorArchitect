/** Export a repeatable architectural drawing draft from an editable parameter snapshot.
 * No vision call, measurement claim or engineering approval is performed here.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {normalizePhotoStairProject,buildPhotoStairModel,exportPhotoStairOBJ,exportPhotoStairDAE} from '../dist/core/photo-reconstruction.js';
import {normalizePhotoDrawingSettings, buildPhotoDrawingSet, exportPhotoDrawingDXF} from '../dist/core/photo-drawing-set.js';

const sha = data => createHash('sha256').update(data).digest('hex');
const escapeHTML = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function exportPhotoDrawingSet({input, settings = {}, outputDirectory}) {
  const envelope = input?.format === 'tensorarchitect-photo-drawing-workspace';
  if (envelope && input.version !== 1) throw new Error('Unsupported drawing workspace version.');
  const project = normalizePhotoStairProject(envelope ? input.project : input);
  const drawingSettings = normalizePhotoDrawingSettings({...(envelope ? input.drawingSettings : {}), ...settings});
  const set = buildPhotoDrawingSet(project, drawingSettings);
  if (!Array.isArray(set.sheets) || !set.sheets.length) throw new Error('Drawing set did not produce any sheets.');
  const out = path.resolve(outputDirectory);
  fs.mkdirSync(out, {recursive:true});
  const files = {};
  const write = (name, value) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)) throw new Error('Unsafe drawing output filename.');
    fs.writeFileSync(path.join(out,name),value);
    const bytes = fs.readFileSync(path.join(out,name));
    files[name] = {bytes:bytes.length,sha256:sha(bytes)};
  };
  const json = (name,value) => write(name,JSON.stringify(value,null,2)+'\n');
  json('stair-project.json',project);
  const model=buildPhotoStairModel(project);
  json('stair-model.json',model);
  write('stair-model.obj',exportPhotoStairOBJ(project));
  write('stair-model.dae',exportPhotoStairDAE(project));
  json('drawing-settings.json',drawingSettings);
  json('drawing-set.json',set);
  write('stair-drawing-set.dxf',exportPhotoDrawingDXF(project,drawingSettings));
  for (const sheet of set.sheets) write(sheet.id+'.svg',sheet.svg);
  const title = project.name+' · '+drawingSettings.revision+' · 建筑施工图初稿';
  write('drawing-book.html',`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHTML(title)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>
  *{box-sizing:border-box}body{margin:0;background:#e9eeec;color:#183e35;font-family:Arial,"Noto Sans CJK SC",sans-serif}.intro{max-width:1100px;margin:24px auto;padding:0 20px}.intro h1{font-size:24px}.sheet{width:420mm;height:297mm;margin:18px auto;background:white;box-shadow:0 2px 12px #233b3330}.sheet svg{display:block;width:420mm;height:297mm}@page{size:A3 landscape;margin:0}@media print{body{background:white}.intro{display:none}.sheet{margin:0;box-shadow:none;break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}}
  </style></head><body><header class="intro"><h1>${escapeHTML(title)}</h1><p>修改参数后重新生成整套图纸。暂定尺寸保留标记，图册各页标注实际绘图比例。</p><p>打印设置：A3 横向、100% 实际大小、关闭浏览器页眉页脚；请核对图中比例尺。缩放打印会改变纸上比例。</p><button onclick="window.print()">打印图册 / 保存 PDF</button></header>${set.sheets.map(s=>`<section class="sheet" aria-label="${escapeHTML(s.title)}">${s.svg}</section>`).join('')}</body></html>`);
  const receipt = {
    format:'tensorarchitect-photo-drawing-set-export',version:1,
    projectId:project.id,projectName:project.name,revision:drawingSettings.revision,
    issueDate:drawingSettings.issueDate,units:'mm',paper:{widthMm:420,heightMm:297},
    modelFingerprint:project.review.geometryFingerprint,
    objectCount:model.objects.length,
    parameterSHA256:sha(JSON.stringify(project.parameters)),
    settingsSHA256:sha(JSON.stringify(drawingSettings)),
    sheetCount:set.sheets.length,
    sheets:set.sheets.map(({id,title,scale,scaleLabel})=>({id,title,scale,scaleLabel})),
    constructionReady:false,engineeringApproved:false,
    scope:'Architectural drawing draft; dimensions remain editable and retain their evidence status. Hidden structural details are not invented.',
    files,
  };
  fs.writeFileSync(path.join(out,'drawing-set-export.json'),JSON.stringify(receipt,null,2)+'\n');
  return receipt;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2);let projectPath,settingsPath,out;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--project')projectPath=args[++i];
    else if(args[i]==='--settings')settingsPath=args[++i];
    else if(args[i]==='--out')out=args[++i];
    else throw new Error('Usage: node scripts/export-photo-drawing-set.mjs --project FILE [--settings FILE] --out DIRECTORY');
  }
  if(!projectPath||!out)throw new Error('--project and --out are required.');
  const receipt=exportPhotoDrawingSet({input:JSON.parse(fs.readFileSync(path.resolve(projectPath),'utf8')),settings:settingsPath?JSON.parse(fs.readFileSync(path.resolve(settingsPath),'utf8')):{},outputDirectory:out});
  console.log(JSON.stringify({status:'exported',revision:receipt.revision,sheetCount:receipt.sheetCount,outputDirectory:path.resolve(out),modelFingerprint:receipt.modelFingerprint}));
}

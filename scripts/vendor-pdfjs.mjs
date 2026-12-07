/** Reproducibly prepare the pinned PDF renderer for same-origin, offline use.
 * These are generated dependencies, never a remote CDN or uploaded document.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=path.resolve(import.meta.dirname,'..');
export function preparePDFJSAssets(projectRoot=root){
  const pkg=JSON.parse(fs.readFileSync(path.join(projectRoot,'package.json'),'utf8'));
  const source=path.join(projectRoot,'node_modules/pdfjs-dist');
  const installed=JSON.parse(fs.readFileSync(path.join(source,'package.json'),'utf8'));
  if(installed.version!==pkg.devDependencies?.['pdfjs-dist'])throw new Error('PDF.js must match the exact package.json version; run npm ci.');
  const target=path.join(projectRoot,'dist/vendor/pdfjs');
  if(fs.lstatSync(target,{throwIfNoEntry:false})?.isSymbolicLink())throw new Error('PDF renderer output must be a real directory.');
  fs.mkdirSync(target,{recursive:true});
  const files={};
  const copy=(from,to)=>{
    const bytes=fs.readFileSync(path.join(source,from)),out=path.join(target,to);
    fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,bytes);
    files[to]={bytes:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  copy('build/pdf.min.mjs','pdf.js');
  copy('build/pdf.worker.min.mjs','pdf.worker.js');
  copy('LICENSE','PDFJS.license');
  for(const folder of ['cmaps','standard_fonts','wasm','iccs']){
    if(!fs.existsSync(path.join(source,folder)))continue;
    for(const name of fs.readdirSync(path.join(source,folder)).sort()){
      if(!fs.statSync(path.join(source,folder,name)).isFile())continue;
      if(name.endsWith('.map'))continue;
      const renamed=path.extname(name)?name:name+'.license';
      copy(folder+'/'+name,folder+'/'+renamed);
    }
  }
  // Remove only stale files inside this explicitly generated dependency folder.
  const clean=dir=>{for(const name of fs.readdirSync(dir)){const p=path.join(dir,name),s=fs.lstatSync(p);if(s.isSymbolicLink())throw new Error('Unexpected link in PDF renderer output');if(s.isDirectory())clean(p);else if(name!=='manifest.json'&&!Object.hasOwn(files,path.relative(target,p).split(path.sep).join('/')))fs.unlinkSync(p);}};
  clean(target);
  const manifest={package:'pdfjs-dist',version:installed.version,source:'https://github.com/mozilla/pdf.js',files};
  fs.writeFileSync(path.join(target,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  return {version:installed.version,files:Object.keys(files).length,bytes:Object.values(files).reduce((n,f)=>n+f.bytes,0)};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(preparePDFJSAssets()));

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {preparePDFJSAssets} from './vendor-pdfjs.mjs';
const root = path.resolve(import.meta.dirname, '..');
preparePDFJSAssets(root);
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(item => item.isDirectory() ? walk(path.join(dir, item.name)) : [path.join(dir, item.name)]);
const runtime = [...walk(path.join(root, 'dist')).filter(p => !p.includes('/dist/server/')), ...walk(path.join(root, 'server'))].filter(p => p.endsWith('.js'));
for (const file of runtime) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding:'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || `Syntax check failed: ${file}`);
  const text = fs.readFileSync(file,'utf8');
  for(const match of text.matchAll(/(?:from\s+|import\s*)['"](\.[^'"]+)['"]/g)) {
    const target = path.resolve(path.dirname(file), match[1]);
    if (!fs.existsSync(target)) throw new Error(`Missing module ${match[1]} in ${file}`);
  }
}
for(const entry of ['index.html','project-intake.html','construction.html','engineering.html','design-production.html','photo-reconstruction.html','agent.html','building-mission.html','atlas.html','world.html','building.html','bim.html','facade.html','legacy.html']){
  const html = fs.readFileSync(path.join(root,'dist',entry),'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  if(new Set(ids).size!==ids.length) throw new Error('Duplicate HTML IDs in '+entry);
  for(const match of html.matchAll(/(?:href|src)="(\.\/[^"#]+)"/g)) {
    if(!fs.existsSync(path.resolve(root,'dist',match[1]))) throw new Error(`Missing linked asset in ${entry}: ${match[1]}`);
  }
}
const tests = fs.readdirSync(path.join(root,'tests')).filter(n=>n.endsWith('.test.mjs')).sort().map(n=>path.join(root,'tests',n));
const result = spawnSync(process.execPath,['--test','--test-concurrency=4','--test-reporter=tap',...tests],{encoding:'utf8'});
fs.writeFileSync(path.join(root,'docs/test-results.tap'),result.stdout + result.stderr);
if(result.status!==0) { process.stdout.write(result.stdout);process.stderr.write(result.stderr);process.exit(result.status||1); }
const passed = Number(result.stdout.match(/^# pass (\d+)$/m)?.[1]);
const failed = Number(result.stdout.match(/^# fail (\d+)$/m)?.[1]);
if(!Number.isFinite(passed)||failed!==0) throw new Error('Test summary missing or failing');
console.log(JSON.stringify({syntaxFiles:runtime.length,tests:{passed,failed},status:'passed'}));

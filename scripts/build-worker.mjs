/** Package the static workbench and a same-origin API proxy as a portable Worker. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.tap': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.zip': 'application/zip', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.dxf': 'application/dxf', '.obj': 'text/plain; charset=utf-8' };
if (!fs.lstatSync(dist).isDirectory()) throw new Error('Static asset root must be a real directory, not a symbolic link');
const excludedDirectories = new Set(['artifacts', 'node_modules']);
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(item => {
  if (item.isSymbolicLink() || item.name.startsWith('.') || excludedDirectories.has(item.name) || (dir === dist && item.name === 'server')) return [];
  const filename = path.join(dir, item.name);
  return item.isDirectory() ? walk(filename) : item.isFile() ? [filename] : [];
});
const assets = {};
for (const filename of walk(dist).sort()) {
  const name = '/' + path.relative(dist, filename).replaceAll(path.sep, '/');
  const data = fs.readFileSync(filename);
  assets[name] = { mime: types[path.extname(filename)] || 'application/octet-stream', content: data.toString('base64'), etag: createHash('sha256').update(data).digest('hex') };
}
const serverDirectory = path.join(root, 'server'), sourceFile = path.join(serverDirectory, 'site-worker.js');
if (!fs.lstatSync(serverDirectory).isDirectory() || !fs.lstatSync(sourceFile).isFile()) throw new Error('Site handler must be a regular source file without symbolic links');
const source = fs.readFileSync(sourceFile, 'utf8');
const output = source + '\nconst ASSETS = ' + JSON.stringify(assets) + `;
const lookup = (pathname, request) => {
  const key = pathname === '/' ? '/index.html' : pathname;
  const asset = ASSETS[key];
  if (!asset) return null;
  const headers = {'content-type':asset.mime,'cache-control':'no-cache','etag':'"'+asset.etag+'"','x-content-type-options':'nosniff'};
  if(request.headers.get('if-none-match')===headers.etag) return new Response(null,{status:304,headers});
  const data = Uint8Array.from(atob(asset.content), c => c.charCodeAt(0));
  return new Response(data,{headers});
};
export default createSiteWorker(lookup);
`;
const outputDirectory = path.join(dist, 'server'), outputFile = path.join(outputDirectory, 'index.js');
const directoryStat = fs.lstatSync(outputDirectory, { throwIfNoEntry: false });
const fileStat = fs.lstatSync(outputFile, { throwIfNoEntry: false });
if ((directoryStat && !directoryStat.isDirectory()) || (fileStat && !fileStat.isFile())) throw new Error('Worker output must not replace a symbolic link or special file');
fs.mkdirSync(outputDirectory, { recursive: true });
fs.writeFileSync(outputFile, output);
console.log(JSON.stringify({ status: 'worker-built', assets: Object.keys(assets).length, bytes: Buffer.byteLength(output), sha256: createHash('sha256').update(output).digest('hex') }));

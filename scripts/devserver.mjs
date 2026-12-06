/** Local QA server; production uses the identical Site request handler. */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createSiteWorker } from '../server/site-worker.js';
const root = path.resolve(import.meta.dirname, '../dist');
const types = { '.wasm':'application/wasm', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8', '.zip': 'application/zip', '.csv': 'text/csv; charset=utf-8', '.jpg':'image/jpeg', '.png':'image/png', '.gz':'application/gzip', '.blend':'application/octet-stream' };
const app = createSiteWorker(async pathname => {
  const match=pathname.match(/^\/world-assets\/([a-z0-9-]+)\/([a-z0-9.-]+)$/);
  if(match){
    const file=path.resolve(root,'../examples/world-buildings',match[1],match[2]);
    try{return new Response(await fs.readFile(file),{headers:{'content-type':types[path.extname(file)]||'application/octet-stream','cache-control':'no-store'}});}catch{return null;}
  }
  let filename;
  try { filename = path.resolve(root, '.' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname)); } catch { return null; }
  if (!filename.startsWith(root + path.sep) || path.relative(root, filename).split(path.sep).some(p => p.startsWith('.') || p === 'server')) return null;
  try { return new Response(await fs.readFile(filename), { headers: { 'content-type': types[path.extname(filename)] || 'application/octet-stream', 'cache-control': 'no-store' } }); } catch { return null; }
});
const server = http.createServer(async (incoming, outgoing) => {
  try {
    const request = new Request('http://' + (incoming.headers.host || 'localhost') + incoming.url, {
      method: incoming.method, headers: incoming.headers,
      ...(!['GET', 'HEAD'].includes(incoming.method) ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}),
    });
    const response = await app.fetch(request, process.env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch { outgoing.writeHead(500); outgoing.end('Request failed'); }
});
const args = process.argv.slice(2);
const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const port = Number(option('--port') || process.env.PORT || 5173);
const host = option('--host') || '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65535 || !['127.0.0.1', '0.0.0.0', 'localhost'].includes(host)) throw new Error('Invalid development host or port');
server.listen(port, host, () => console.log('TensorArchitect preview listening on ' + host + ':' + port));

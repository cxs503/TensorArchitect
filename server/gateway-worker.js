import {handleBimAgentRequest} from './bim-agent-service.js';
import { handleDesignRequest, jsonResponse } from './design-service.js';
import { handleBuildingRequest } from './building-service.js';
import { handleSketchRequest } from './sketch-service.js';
import { handlePhotoReconstructionRequest } from './photo-reconstruction-service.js';

/** Dedicated model gateway: every route requires a server-to-server secret. No browser CORS. */
export async function authorizedGatewayRequest(request, env) {
  const secret = env.DESIGN_SERVICE_TOKEN;
  if (typeof secret !== 'string' || secret.length < 32 || secret.length > 512) return false;
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ') || authorization.length > 519) return false;
  const received = authorization.slice(7);
  const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(received), digest(secret)]);
  let difference = 0; for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

export default {
  async fetch(request, env, ctx) {
    if (!await authorizedGatewayRequest(request, env)) return jsonResponse({ error: { code: 'unauthorized', message: '此设计服务仅接受已授权的站点请求。' } }, 401, { 'WWW-Authenticate': 'Bearer', Vary: 'Authorization' });
    if(new URL(request.url).pathname.startsWith('/api/photo-reconstruction/'))return handlePhotoReconstructionRequest(request,env,ctx);
    if(new URL(request.url).pathname.startsWith('/api/sketch/'))return handleSketchRequest(request,env,ctx);
    if(new URL(request.url).pathname.startsWith('/api/bim/'))return handleBimAgentRequest(request,env,ctx);
    return new URL(request.url).pathname.startsWith('/api/building/') ? handleBuildingRequest(request, env, ctx) : handleDesignRequest(request, env, ctx);
  }
};

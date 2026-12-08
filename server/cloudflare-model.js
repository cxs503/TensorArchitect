/**
 * In-process model capability for the owner-private Cloudflare application.
 * Only the authenticated Cloudflare entry point constructs this object. The
 * shared Site proxy still enforces origin, route, body, timeout and output limits.
 * No copied service token or browser-provided credential authorizes this path.
 */
import { handleDesignRequest } from './design-service.js';
import { handleBuildingRequest } from './building-service.js';
import { handleBimAgentRequest } from './bim-agent-service.js';
import { handleSketchRequest } from './sketch-service.js';
import { handlePhotoReconstructionRequest } from './photo-reconstruction-service.js';

export function createCloudflareModelGateway(env, ctx = {}) {
  return {
    fetch(request) {
      if(new URL(request.url).pathname.startsWith('/api/photo-reconstruction/'))return handlePhotoReconstructionRequest(request,env,ctx);
      if(new URL(request.url).pathname.startsWith('/api/sketch/'))return handleSketchRequest(request,env,ctx);
      if(new URL(request.url).pathname.startsWith('/api/bim/'))return handleBimAgentRequest(request,env,ctx);
      return new URL(request.url).pathname.startsWith('/api/building/')
        ? handleBuildingRequest(request, env, ctx)
        : handleDesignRequest(request, env, ctx);
    },
  };
}

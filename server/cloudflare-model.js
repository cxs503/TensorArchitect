/**
 * In-process model capability for the owner-private Cloudflare application.
 * Only the authenticated Cloudflare entry point constructs this object. The
 * shared Site proxy still enforces origin, route, body, timeout and output limits.
 * No copied service token or browser-provided credential authorizes this path.
 */
import { handleDesignRequest } from './design-service.js';
import { handleBuildingRequest } from './building-service.js';
import { handleBimAgentRequest } from './bim-agent-service.js';

export function createCloudflareModelGateway(env, ctx = {}) {
  return {
    fetch(request) {
      if(new URL(request.url).pathname.startsWith('/api/bim/'))return handleBimAgentRequest(request,env,ctx);
      return new URL(request.url).pathname.startsWith('/api/building/')
        ? handleBuildingRequest(request, env, ctx)
        : handleDesignRequest(request, env, ctx);
    },
  };
}

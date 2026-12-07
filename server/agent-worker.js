import {DurableObject} from 'cloudflare:workers';
import {runAgentTaskStep} from './agent-runner.js';
import {createAgentStore,requireAgentTaskId} from './agent-store.js';
import {AgentError} from './agent-contract.js';

/** One durable alarm coordinator per task. D1 snapshots and versions are authoritative. */
export class AgentTaskCoordinator extends DurableObject {
  async start(ref) {
    requireAgentTaskId(ref?.id);
    if(typeof ref.ownerScope!=='string'||!/^[A-Za-z0-9._:@/-]{8,200}$/.test(ref.ownerScope))throw new AgentError('owner_required','缺少任务身份。',401);
    const previous=await this.ctx.storage.get('taskRef');
    if(previous&&(previous.id!==ref.id||previous.ownerScope!==ref.ownerScope))throw new AgentError('coordinator_scope','任务执行器身份不匹配。',403);
    const task=await createAgentStore(this.env).get(ref.ownerScope,ref.id);
    await this.ctx.storage.put('taskRef',{id:ref.id,ownerScope:ref.ownerScope});
    if(['queued','running'].includes(task.status)&&!await this.ctx.storage.getAlarm())await this.ctx.storage.setAlarm(Date.now()+50);
    return {id:ref.id,status:task.status,scheduled:['queued','running'].includes(task.status)};
  }
  async alarm() {
    const ref=await this.ctx.storage.get('taskRef');if(!ref)return;
    // A watchdog survives eviction/crash. A recorded uncertain model call is not reissued.
    await this.ctx.storage.setAlarm(Date.now()+120000);
    try {
      const task=await runAgentTaskStep(ref,this.env);
      if(['queued','running'].includes(task.status))await this.ctx.storage.setAlarm(Date.now()+(task.execution?.operation?.status==='running'||task.modelRuns?.some(r=>r.status==='running')?2000:100));
      else await this.ctx.storage.deleteAlarm();
    }catch(error){
      if(error.code==='revision_conflict')await this.ctx.storage.setAlarm(Date.now()+1000);
      else throw error;
    }
  }
}

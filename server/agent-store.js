import {AgentError,agentText,hashAgentValue,normalizeAgentProjectBasis,validateAgentInputSchema} from './agent-contract.js';
import {prepareAgentModuleExecution} from './agent-module-runtime.js';
import {isPublicMissionScope,PUBLIC_AGENT_STORAGE_LIMITS} from './public-visitor-budget.js';
const clone=structuredClone;
export const requireAgentTaskId=id=>{if(typeof id!=='string'||!/^a_[a-f0-9-]{36}$/.test(id))throw new AgentError('task_not_found','设计任务不存在。',404);return id;};
const encoded=value=>{const text=JSON.stringify(value),maximum=isPublicMissionScope(value.ownerScope)?PUBLIC_AGENT_STORAGE_LIMITS.taskSnapshotBytes:1750000;if(new TextEncoder().encode(text).byteLength>maximum)throw new AgentError('task_capacity','当前任务成果超过存储上限，请减少对象或拆分任务。',413);return text;};
const changed=result=>result?.meta?.changes??result?.changes??0;
const hashPattern=/^[a-f0-9]{64}$/;
/** Retained evidence is valid only for the exact source, dependencies, input contract and wrapper. */
async function moduleIdentity(module) {
  validateAgentInputSchema(module.inputSchema);
  const {receipt}=await prepareAgentModuleExecution(module),v=module.validation||{},inputSchemaHash=await hashAgentValue(module.inputSchema);
  const sameExecution=c=>c?.executed===true&&c.codeHash===receipt.codeHash&&c.dependencyHash===receipt.dependencyHash&&c.wrapperHash===receipt.wrapperHash&&hashPattern.test(c.inputHash||'')&&hashPattern.test(c.outputHash||'')&&hashPattern.test(c.executionFingerprint||'')&&['cloudflare-dynamic-worker','workerd-local'].includes(c.runtime);
  const cases=v.cases||[],repeat=v.repeat;
  if(v.status!=='contract-verified'||v.executed!==true||v.deterministic!==true||v.codeHash!==receipt.codeHash||v.dependencyHash!==receipt.dependencyHash||v.wrapperHash!==receipt.wrapperHash||v.inputSchemaHash!==inputSchemaHash||v.runtimeVersion!==receipt.version||typeof v.kernelVersion!=='string'||!Array.isArray(cases)||cases.length<2||new Set(cases.map(c=>c.inputHash)).size<2||cases.some(c=>!sameExecution(c)||!Array.isArray(c.checks)||!c.checks.length||c.checks.some(check=>check.status==='fail'))||!sameExecution(repeat)||repeat.inputHash!==cases[0].inputHash||repeat.outputHash!==cases[0].outputHash)throw new AgentError('module_evidence','模块缺少与当前源码、依赖及参数接口一致的实际执行验证证据。',422);
  const assetHash=await hashAgentValue({codeHash:receipt.codeHash,inputSchemaHash,dependencyHash:receipt.dependencyHash,wrapperHash:receipt.wrapperHash,runtimeVersion:v.runtimeVersion,kernelVersion:v.kernelVersion});
  return {codeHash:receipt.codeHash,assetHash};
}
export function createAgentStore(env,{db=env.MISSION_DB,now=()=>new Date().toISOString(),uuid=()=>crypto.randomUUID()}={}) {
  if(!db?.prepare||!db?.batch)throw new AgentError('storage_unconfigured','Agent 任务存储尚未连接。',503);
  const rowTask=row=>{if(!row)throw new AgentError('task_not_found','设计任务不存在。',404);return JSON.parse(row.snapshot_json);};
  const get=async(owner,id)=>rowTask(await db.prepare('SELECT snapshot_json FROM agent_tasks WHERE owner_scope = ? AND id = ?').bind(owner,requireAgentTaskId(id)).first());
  async function getModule(owner,id) {if(typeof id!=='string'||!/^mod_[a-f0-9]{32}$/.test(id))throw new AgentError('module_not_found','工具模块不存在。',404);const row=await db.prepare('SELECT module_json, reuse_count FROM agent_modules WHERE owner_scope = ? AND id = ?').bind(owner,id).first();if(!row)throw new AgentError('module_not_found','工具模块不存在。',404);const m={...JSON.parse(row.module_json),reuseCount:row.reuse_count};const identity=await moduleIdentity(m);if(m.ownerScope!==owner||m.id!==id||m.codeHash!==identity.codeHash||m.assetHash!==identity.assetHash||id!=='mod_'+identity.assetHash.slice(0,32)||m.version!==identity.codeHash.slice(0,12))throw new AgentError('module_integrity','工具源码、接口或验证证据与已保存版本不一致。',409);return m;}
  async function save(task,event={type:'task.updated',message:'任务记录已更新。'}) {
    if(event.type!=='module.reused')return writeSnapshot(task,event);
    // The counter belongs to the same commit as the validated geometry. If
    // another task reused this asset first, only retry the database write.
    while(true){
      const asset=await getModule(task.ownerScope,task.module.id),count=asset.reuseCount+1;
      const snapshot={...task,module:{...asset,reused:true,reuseCount:count}};
      const receipt={...event,data:{...event.data,reuseCount:count}};
      const saved=await writeSnapshot(snapshot,receipt,asset.reuseCount);
      if(saved)return saved;
    }
  }
  async function writeSnapshot(task,event,previousReuseCount) {
    const next=clone(task),instant=now();next.revision=task.revision+1;next.updatedAt=instant;
    next.events=[...(task.events||[]),{type:event.type,message:event.message,createdAt:instant,data:event.data||{}}].slice(-100);
    const content=encoded(next),reuse=previousReuseCount!==undefined;
    let sql='UPDATE agent_tasks SET revision = ?, status = ?, stage = ?, title = ?, updated_at = ?, snapshot_json = ? WHERE owner_scope = ? AND id = ? AND revision = ?';
    const args=[next.revision,next.status,next.stage,next.title,instant,content,task.ownerScope,task.id,task.revision];
    if(reuse){
      sql+=' AND EXISTS (SELECT 1 FROM agent_modules WHERE owner_scope = ? AND id = ? AND reuse_count = ?)';
      args.push(task.ownerScope,task.module.id,previousReuseCount);
    }
    const update=db.prepare(sql).bind(...args);
    let result;
    if(reuse){
      const increment=db.prepare('UPDATE agent_modules SET reuse_count = reuse_count + 1, updated_at = ? WHERE owner_scope = ? AND id = ? AND reuse_count = ? AND EXISTS (SELECT 1 FROM agent_tasks WHERE owner_scope = ? AND id = ? AND revision = ? AND snapshot_json = ?)')
        .bind(instant,task.ownerScope,task.module.id,previousReuseCount,task.ownerScope,task.id,next.revision,content);
      [result]=await db.batch([update,increment]);
      if(!changed(result)&&(await get(task.ownerScope,task.id)).revision===task.revision)return null;
    }else if(['completed','needs-review','failed'].includes(next.status)&&next.stage==='finished') {
      const snapshot=clone(next);snapshot.iterations=[];
      // A terminal task and its immutable iteration become visible in one D1 transaction.
      const archive=db.prepare('INSERT OR IGNORE INTO agent_task_versions (task_id, owner_scope, iteration, revision, created_at, snapshot_json) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM agent_tasks WHERE id = ? AND owner_scope = ? AND revision = ? AND snapshot_json = ?)')
        .bind(next.id,next.ownerScope,next.iteration,next.revision,instant,encoded(snapshot),next.id,next.ownerScope,next.revision,encoded(next));
      [result]=await db.batch([update,archive]);
    } else result=await update.run();
    if(changed(result)!==1)throw new AgentError('revision_conflict','任务已有更新，请重新读取后继续。',409);
    return next;
  }
  return {
    now,get,save,
    async list(owner) {const result=await db.prepare('SELECT snapshot_json FROM agent_tasks WHERE owner_scope = ? ORDER BY updated_at DESC LIMIT 50').bind(owner).all();return (result.results||[]).map(row=>{const t=rowTask(row);return {id:t.id,title:t.title,brief:t.brief,...(t.projectBasis?{projectBasis:t.projectBasis}:{}),status:t.status,stage:t.stage,revision:t.revision,iteration:t.iteration,createdAt:t.createdAt,updatedAt:t.updatedAt,objectCount:t.scene?.objects?.length??0,module:t.module?{id:t.module.id,name:t.module.name,reused:t.module.reused}:null};});},
    async create(owner,input,{initialState}={}) {
      const brief=agentText(input.brief,'设计目标',6000),title=agentText(input.title,'任务名称',120,true)||brief.slice(0,60),key=agentText(input.idempotencyKey,'提交标识',160,true)||uuid();
      const basis=input.projectBasis===undefined?{}:{projectBasis:normalizeAgentProjectBasis(input.projectBasis)};
      const requestHash=await hashAgentValue({brief,title,...basis,...(input.requestIdentity?{identity:input.requestIdentity}:{})});
      const existing=await db.prepare('SELECT snapshot_json FROM agent_tasks WHERE owner_scope = ? AND create_key = ?').bind(owner,key).first();
      if(existing){const task=rowTask(existing);if(task.requestHash!==requestHash)throw new AgentError('idempotency_conflict','提交标识已用于不同任务。',409);return {task,created:false};}
      const instant=now(),task={format:'tensorarchitect-agent-task',version:1,id:'a_'+uuid(),ownerScope:owner,createKey:key,requestHash,title,brief,...basis,revision:1,iteration:1,status:'queued',stage:'planning',createdAt:instant,updatedAt:instant,requirements:null,plan:null,module:null,scene:null,analysis:null,artifacts:[],iterations:[],modelRuns:[],events:[{type:'task.created',message:'目标已保存。Agent 将检索可复用能力并补齐缺口。',createdAt:instant,data:{}}],budget:{maxModelCalls:isPublicMissionScope(owner)?6:12,modelCalls:0,maxRounds:isPublicMissionScope(owner)?3:6,moduleAttempts:0,maxModuleAttempts:3},execution:{step:'plan',feedback:null,lastError:null},error:null};
      if(initialState){for(const field of ['requirements','requirementsHash','plan','module'])task[field]=clone(initialState[field]);task.execution.step='execute';task.stage='executing';
        if(initialState.draftModule){task.execution.draftModule=clone(initialState.draftModule);task.execution.draftModule.createdBy={kind:'agent-supplied',taskId:task.id,...(initialState.draftModule.createdBy?.goalTaskId?{goalTaskId:initialState.draftModule.createdBy.goalTaskId}:{})};task.budget.maxModelCalls=0;task.budget.maxModuleAttempts=1;task.events.push({type:'module.source_submitted',message:'Agent 提交的源码已保存，将直接执行、验证并在通过后入库。',createdAt:instant,data:{modelCallsRequired:false}});}
        else task.events.push({type:'module.direct_reuse',message:'已保存参数化复用任务，将重新检查本次成果。',createdAt:instant,data:{moduleId:task.module.id}});
      }
      let result;try{result=await db.prepare('INSERT INTO agent_tasks (id, owner_scope, create_key, request_hash, revision, status, stage, title, created_at, updated_at, snapshot_json) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM agent_tasks WHERE owner_scope = ?) < ?')
        .bind(task.id,owner,key,requestHash,1,task.status,task.stage,title,instant,instant,encoded(task),owner,isPublicMissionScope(owner)?20:100).run();}
      catch(error){const duplicate=await db.prepare('SELECT snapshot_json FROM agent_tasks WHERE owner_scope = ? AND create_key = ?').bind(owner,key).first();if(!duplicate)throw error;const t=rowTask(duplicate);if(t.requestHash!==requestHash)throw new AgentError('idempotency_conflict','提交标识已用于不同任务。',409);return {task:t,created:false};}
      if(changed(result)!==1)throw new AgentError('task_limit','当前工作区的任务数量已达上限。已有成果仍可查看和下载。',429);
      return {task,created:true};
    },
    async archive(task) {
      const snapshot=clone(task);snapshot.iterations=[];
      await db.prepare('INSERT OR IGNORE INTO agent_task_versions (task_id, owner_scope, iteration, revision, created_at, snapshot_json) VALUES (?, ?, ?, ?, ?, ?)').bind(task.id,task.ownerScope,task.iteration,task.revision,now(),encoded(snapshot)).run();
    },
    async getVersion(owner,id,iteration) {
      requireAgentTaskId(id);if(!Number.isSafeInteger(iteration)||iteration<1)throw new AgentError('invalid_version','成果版本无效。');
      return rowTask(await db.prepare('SELECT snapshot_json FROM agent_task_versions WHERE task_id = ? AND owner_scope = ? AND iteration = ?').bind(id,owner,iteration).first());
    },
    async listModules(owner) {const result=await db.prepare('SELECT module_json, reuse_count FROM agent_modules WHERE owner_scope = ? ORDER BY updated_at DESC LIMIT 100').bind(owner).all();return(result.results||[]).map(r=>({...JSON.parse(r.module_json),reuseCount:r.reuse_count}));},
    getModule,
    async registerModule(owner,module) {
      const {codeHash,assetHash}=await moduleIdentity(module);
      const instant=now(),record={...clone(module),id:'mod_'+assetHash.slice(0,32),ownerScope:owner,version:codeHash.slice(0,12),codeHash,assetHash,createdAt:instant,updatedAt:instant,reuseCount:0};
      const content=JSON.stringify(record),maximum=isPublicMissionScope(owner)?PUBLIC_AGENT_STORAGE_LIMITS.moduleBytes:780000;if(new TextEncoder().encode(content).byteLength>maximum)throw new AgentError('module_capacity','模块及其依赖超过保存上限。',413);
      const r=await db.prepare('INSERT OR IGNORE INTO agent_modules (owner_scope, id, code_hash, asset_hash, name, created_at, updated_at, reuse_count, module_json) SELECT ?, ?, ?, ?, ?, ?, ?, 0, ? WHERE (SELECT COUNT(*) FROM agent_modules WHERE owner_scope = ?) < 100').bind(owner,record.id,codeHash,assetHash,record.name,instant,instant,content,owner).run();
      if(!changed(r)){const exists=await db.prepare('SELECT id FROM agent_modules WHERE owner_scope = ? AND id = ?').bind(owner,record.id).first();if(!exists)throw new AgentError('module_limit','当前工作区的工具模块数量已达上限。',429);}
      return this.getModule(owner,record.id);
    },
    async recordReuse(owner,id) {await db.prepare('UPDATE agent_modules SET reuse_count = reuse_count + 1, updated_at = ? WHERE owner_scope = ? AND id = ?').bind(now(),owner,id).run();return this.getModule(owner,id);}
  };
}

/** Private immutable small-object adapter using actual D1 rows.
 * A manifest is readable only after every chunk and the complete SHA-256 have
 * been verified. Reservations and quotas are one SQL transaction; identical
 * concurrent uploads can safely cooperate because hash-addressed chunks never
 * change. Authentication/RBAC remain the outer CDE service's responsibility.
 */
export const D1_BLOB_CHUNK_BYTES=64*1024;
export const D1_BLOB_LIMITS=Object.freeze({
  maxSnapshotBytes:4*1024*1024,
  workspaceBytes:32*1024*1024,globalBytes:128*1024*1024,
  workspaceObjects:1024,globalObjects:4096,
  dailyWorkspaceBytes:16*1024*1024,dailyGlobalBytes:32*1024*1024,
  dailyWorkspaceObjects:128,dailyGlobalObjects:512
});
export class CdeStorageError extends Error{constructor(status,code,message,details={}){super(message);this.name='CdeStorageError';this.status=status;this.code=code;this.details=details;}}
const fail=(status,code,message,details)=>{throw new CdeStorageError(status,code,message,details);};
const sha=async data=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(v=>v.toString(16).padStart(2,'0')).join('');
const keyParts=key=>{const m=typeof key==='string'&&/^cde\/([A-Za-z0-9][A-Za-z0-9_.:-]{0,159})\/(models|jobs)\/([A-Za-z0-9][A-Za-z0-9_.:-]{0,159})\/([a-f0-9]{64})\.json$/.exec(key);if(!m)fail(400,'OBJECT_KEY_INVALID','对象地址必须包含工作空间、模型或任务以及 SHA-256');return {workspaceId:m[1],sha256:m[4]};};
const toBase64=data=>{if(typeof data.toBase64==='function')return data.toBase64();let binary='';for(let i=0;i<data.length;i+=8192)binary+=String.fromCharCode(...data.subarray(i,i+8192));return btoa(binary);};
function fromBase64(text){try{if(typeof text!=='string'||text.length>87384)throw new Error();if(typeof Uint8Array.fromBase64==='function')return Uint8Array.fromBase64(text);const raw=atob(text);return Uint8Array.from(raw,c=>c.charCodeAt(0));}catch{fail(503,'OBJECT_INTEGRITY','D1 对象块编码损坏；未加载内容');}}
function configuredLimits(input={}){const out={...D1_BLOB_LIMITS};for(const [key,value]of Object.entries(input)){if(!(key in out)||!Number.isSafeInteger(value)||value<1||value>D1_BLOB_LIMITS[key])throw new RangeError('D1 blob quota override invalid: '+key);out[key]=value;}return out;}
const metadataOf=options=>{const value={httpMetadata:options.httpMetadata??{},customMetadata:options.customMetadata??{}},text=JSON.stringify(value);if(text.length>8192)fail(413,'OBJECT_METADATA_TOO_LARGE','对象附加元数据超过 8 KiB');return text;};
const missingTable=error=>/no such table:\s*cde_blob_(objects|chunks|usage|daily_usage)/i.test(String(error?.message??error));
export async function hasD1BlobSchema(db){const names=['cde_blob_objects','cde_blob_chunks','cde_blob_usage','cde_blob_daily_usage','cde_blob_complete_immutable','cde_blob_manifest_no_delete','cde_blob_chunk_no_update','cde_blob_chunk_no_delete','cde_blob_chunk_closed'],rows=(await db.prepare('SELECT name FROM sqlite_master WHERE name IN (?,?,?,?,?,?,?,?,?)').bind(...names).all()).results??[];return rows.length===names.length;}

export function createD1BlobStore(db,{limits={},now=()=>new Date().toISOString(),uuid=()=>crypto.randomUUID()}={}){
  if(!db?.prepare||!db?.batch)throw new TypeError('D1 binding is required');const config=configuredLimits(limits);
  const manifest=key=>db.prepare('SELECT * FROM cde_blob_objects WHERE object_key = ?').bind(key).first();
  async function decodeObject(record){
    if(!record||record.bytes<1||record.bytes>D1_BLOB_LIMITS.maxSnapshotBytes||record.chunk_count!==Math.ceil(record.bytes/D1_BLOB_CHUNK_BYTES))fail(503,'OBJECT_INTEGRITY','D1 对象清单损坏；未加载内容');
    const chunks=(await db.prepare('SELECT chunk_index,bytes,sha256,body FROM cde_blob_chunks WHERE object_key = ? ORDER BY chunk_index').bind(record.object_key).all()).results??[];
    if(chunks.length!==record.chunk_count)fail(503,'OBJECT_INTEGRITY','D1 对象块不完整；未加载内容');
    const data=new Uint8Array(record.bytes);let offset=0;
    for(let i=0;i<chunks.length;i++){const chunk=chunks[i],bytes=fromBase64(chunk.body),expected=Math.min(D1_BLOB_CHUNK_BYTES,record.bytes-offset);if(chunk.chunk_index!==i||chunk.bytes!==expected||bytes.length!==expected||await sha(bytes)!==chunk.sha256)fail(503,'OBJECT_INTEGRITY','D1 对象块摘要不匹配；未加载内容');data.set(bytes,offset);offset+=bytes.length;}
    if(offset!==record.bytes||await sha(data)!==record.sha256)fail(503,'OBJECT_INTEGRITY','D1 完整对象摘要不匹配；未加载内容');return data;
  }
  async function reserve(key,parts,data,options){
    const timestamp=new Date(now()).toISOString(),day=timestamp.slice(0,10),scope='workspace:'+parts.workspaceId,reservation=uuid(),count=Math.ceil(data.length/D1_BLOB_CHUNK_BYTES),statements=[];
    for(const s of ['global',scope])statements.push(db.prepare('INSERT OR IGNORE INTO cde_blob_usage (scope,reserved_bytes,object_count,updated_at) VALUES (?,0,0,?)').bind(s,timestamp));
    for(const s of ['global',scope])statements.push(db.prepare('INSERT OR IGNORE INTO cde_blob_daily_usage (scope,day,reserved_bytes,object_count,updated_at) VALUES (?,?,0,0,?)').bind(s,day,timestamp));
    statements.push(db.prepare("INSERT OR IGNORE INTO cde_blob_objects (object_key,workspace_id,sha256,bytes,chunk_count,state,reservation_id,metadata_json,created_at,committed_at) SELECT ?,?,?,?,?,'uploading',?,?,?,NULL WHERE (SELECT reserved_bytes FROM cde_blob_usage WHERE scope = 'global') <= ? AND (SELECT object_count FROM cde_blob_usage WHERE scope = 'global') < ? AND (SELECT reserved_bytes FROM cde_blob_usage WHERE scope = ?) <= ? AND (SELECT object_count FROM cde_blob_usage WHERE scope = ?) < ? AND (SELECT reserved_bytes FROM cde_blob_daily_usage WHERE scope = 'global' AND day = ?) <= ? AND (SELECT object_count FROM cde_blob_daily_usage WHERE scope = 'global' AND day = ?) < ? AND (SELECT reserved_bytes FROM cde_blob_daily_usage WHERE scope = ? AND day = ?) <= ? AND (SELECT object_count FROM cde_blob_daily_usage WHERE scope = ? AND day = ?) < ?").bind(key,parts.workspaceId,parts.sha256,data.length,count,reservation,metadataOf(options),timestamp,config.globalBytes-data.length,config.globalObjects,scope,config.workspaceBytes-data.length,scope,config.workspaceObjects,day,config.dailyGlobalBytes-data.length,day,config.dailyGlobalObjects,scope,day,config.dailyWorkspaceBytes-data.length,scope,day,config.dailyWorkspaceObjects));
    for(const s of ['global',scope])statements.push(db.prepare('UPDATE cde_blob_usage SET reserved_bytes = reserved_bytes + ?,object_count = object_count + 1,updated_at = ? WHERE scope = ? AND changes() = 1 AND EXISTS (SELECT 1 FROM cde_blob_objects WHERE object_key = ? AND reservation_id = ?)').bind(data.length,timestamp,s,key,reservation));
    for(const s of ['global',scope])statements.push(db.prepare('UPDATE cde_blob_daily_usage SET reserved_bytes = reserved_bytes + ?,object_count = object_count + 1,updated_at = ? WHERE scope = ? AND day = ? AND changes() = 1 AND EXISTS (SELECT 1 FROM cde_blob_objects WHERE object_key = ? AND reservation_id = ?)').bind(data.length,timestamp,s,day,key,reservation));
    statements.push(db.prepare('SELECT * FROM cde_blob_objects WHERE object_key = ?').bind(key));
    const results=await db.batch(statements),record=results.at(-1)?.results?.[0];
    if(!record)fail(507,'D1_STORAGE_QUOTA_EXCEEDED','D1 小模型存储已达到总容量、对象数量或当日增长配额；未发布版本。可启用 R2 扩容。',{limits:config});
    if(record.sha256!==parts.sha256||record.bytes!==data.length||record.chunk_count!==count)fail(503,'OBJECT_INTEGRITY','相同对象地址的清单与输入不匹配');return record;
  }
  const store={backend:'d1-chunked',maxSnapshotBytes:config.maxSnapshotBytes,limits:config,
    async get(key){keyParts(key);const record=await manifest(key);if(!record||record.state!=='complete')return null;const data=await decodeObject(record);let metadata;try{metadata=JSON.parse(record.metadata_json);}catch{fail(503,'OBJECT_INTEGRITY','D1 对象元数据损坏');}return {key,size:data.length,etag:record.sha256,body:new Response(data).body,customMetadata:metadata.customMetadata??{},httpMetadata:metadata.httpMetadata??{},arrayBuffer:async()=>data.slice().buffer};},
    async put(key,value,options={}){
      const parts=keyParts(key),data=value instanceof Uint8Array?value:value instanceof ArrayBuffer?new Uint8Array(value):null;
      if(!data)fail(400,'OBJECT_BYTES_REQUIRED','D1 对象写入需要完整字节数组');
      if(data.length<1||data.length>config.maxSnapshotBytes)fail(413,'SNAPSHOT_TOO_LARGE','D1 单个模型版本或任务结果超过 4 MiB 上限；未发布内容',{maxBytes:config.maxSnapshotBytes});
      const digest=await sha(data);if(digest!==parts.sha256||(options.sha256!==undefined&&options.sha256!==digest))fail(422,'OBJECT_DIGEST_MISMATCH','输入字节与对象地址的 SHA-256 不匹配');
      if(!(options.onlyIf instanceof Headers)||options.onlyIf.get('if-none-match')!=='*')fail(400,'IMMUTABLE_PUT_REQUIRED','D1 对象仅支持 If-None-Match: * 不可变写入');
      let record=await manifest(key);if(!record)record=await reserve(key,parts,data,options);
      if(record.sha256!==digest||record.bytes!==data.length)fail(503,'OBJECT_INTEGRITY','对象地址与已有清单不一致');
      if(record.state==='complete'){await decodeObject(record);return null;}
      const chunks=[];for(let offset=0,index=0;offset<data.length;offset+=D1_BLOB_CHUNK_BYTES,index++){const bytes=data.subarray(offset,offset+D1_BLOB_CHUNK_BYTES);chunks.push({index,bytes:bytes.length,sha256:await sha(bytes),body:toBase64(bytes)});}
      // Eight chunks keep each D1 request comfortably below one MiB. A failed
      // group leaves the uploading manifest unreadable; the same SHA resumes.
      for(let start=0;start<chunks.length;start+=8){const batch=chunks.slice(start,start+8).map(c=>db.prepare("INSERT OR IGNORE INTO cde_blob_chunks (object_key,chunk_index,bytes,sha256,body) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM cde_blob_objects WHERE object_key = ? AND state = 'uploading')").bind(key,c.index,c.bytes,c.sha256,c.body,key));await db.batch(batch);}
      record=await manifest(key);await decodeObject(record);
      const timestamp=new Date(now()).toISOString(),result=await db.batch([db.prepare("UPDATE cde_blob_objects SET state = 'complete',committed_at = ? WHERE object_key = ? AND state = 'uploading' AND chunk_count = (SELECT count(*) FROM cde_blob_chunks WHERE object_key = ?) AND bytes = (SELECT sum(bytes) FROM cde_blob_chunks WHERE object_key = ?) AND (SELECT min(chunk_index) FROM cde_blob_chunks WHERE object_key = ?) = 0 AND (SELECT max(chunk_index) FROM cde_blob_chunks WHERE object_key = ?) = chunk_count - 1").bind(timestamp,key,key,key,key,key),db.prepare('SELECT state FROM cde_blob_objects WHERE object_key = ?').bind(key)]);
      if(result[1]?.results?.[0]?.state!=='complete')fail(503,'OBJECT_INTEGRITY','D1 对象未完成原子提交；未发布内容');
      return result[0]?.meta?.changes===1?{key,size:data.length,etag:digest}:null;
    }
  };return store;
}

/** Prefer bound R2 for new writes. Existing D1 versions remain readable when
 * R2 is subsequently enabled. An R2 service error is never hidden by a fallback.
 */
export function createCdeStorage(env,options={}){
  const d1=createD1BlobStore(env.DB,options);
  if(env.BIM_BUCKET?.get&&env.BIM_BUCKET?.put)return {backend:'r2',maxSnapshotBytes:16*1024*1024,limits:null,put:(...args)=>env.BIM_BUCKET.put(...args),async get(key){const result=await env.BIM_BUCKET.get(key);if(result)return result;try{return await d1.get(key);}catch(error){if(missingTable(error))return null;throw error;}}};
  return d1;
}

/** Data contracts for open-ended agent work. No building type or sample is implicit. */
import {missionSHA256, stableMissionJSON} from './mission-store.js';

export const AGENT_TASK_VERSION = '1.0.0';
export const AGENT_MAX_BODY = 1024 * 1024;
export class AgentError extends Error {
  constructor(code, message, status = 400) { super(message); this.name = 'AgentError'; this.code = code; this.status = status; }
}
export const hashAgentValue = value => missionSHA256(typeof value === 'string' ? value : stableMissionJSON(value));
export function agentText(value, label, max = 6000, optional = false) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000\u0008]/.test(value)) throw new AgentError('invalid_text', `${label}须为 1–${max} 字的文本。`);
  return value.trim();
}
export function agentObject(value, label = '输入') {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new AgentError('invalid_object', `${label}须为 JSON 对象。`);
  return value;
}
export function agentKeys(value, allowed, label) {
  agentObject(value, label);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new AgentError('unknown_field', `${label || '输入'}不接受字段 ${key}。`);
}
export function parseAgentJSON(value, label = '参数', max = 150000) {
  if (typeof value !== 'string' || value.length > max) throw new AgentError('invalid_json', `${label}必须为有界 JSON 文本。`);
  try { return JSON.parse(value); } catch { throw new AgentError('invalid_json', `${label}不是有效 JSON。`); }
}
const TYPES = new Set(['object', 'array', 'number', 'integer', 'string', 'boolean', 'null']);
const SCHEMA_KEYS = new Set(['type','description','properties','required','additionalProperties','items','enum','minimum','maximum','minItems','maxItems','minLength','maxLength','default']);
/** A deliberately small, fully checked parameter schema; unsupported keywords are rejected. */
export function validateAgentInputSchema(schema, depth = 0) {
  agentObject(schema, '模块输入 schema');
  if (depth > 6 || !TYPES.has(schema.type)) throw new AgentError('invalid_schema', '模块参数 schema 需要支持的显式 type，嵌套最多 6 层。');
  for (const key of Object.keys(schema)) if (!SCHEMA_KEYS.has(key)) throw new AgentError('invalid_schema', `暂不支持参数 schema 关键字 ${key}。`);
  if (schema.type === 'object') {
    const props = schema.properties ?? {}; agentObject(props, 'schema.properties');
    if (Object.keys(props).length > 40 || Object.keys(props).some(k => !/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(k) || ['constructor','prototype','__proto__'].includes(k))) throw new AgentError('invalid_schema', '参数名称或数量无效。');
    for (const child of Object.values(props)) validateAgentInputSchema(child, depth + 1);
    if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(k => !Object.hasOwn(props,k)) || new Set(schema.required).size !== schema.required.length)) throw new AgentError('invalid_schema', 'required 需要引用现有参数且不重复。');
    if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') throw new AgentError('invalid_schema', 'additionalProperties 仅支持布尔值。');
  }
  if (schema.type === 'array') { if (!schema.items) throw new AgentError('invalid_schema', '数组参数必须声明 items。'); validateAgentInputSchema(schema.items, depth + 1); }
  for (const key of ['minimum','maximum','minItems','maxItems','minLength','maxLength']) if (schema[key] !== undefined && (!Number.isFinite(schema[key]) || ((key.includes('Items') || key.includes('Length')) && (!Number.isInteger(schema[key]) || schema[key] < 0)))) throw new AgentError('invalid_schema', `${key} 无效。`);
  for (const [min,max] of [['minimum','maximum'],['minItems','maxItems'],['minLength','maxLength']]) if (schema[min] !== undefined && schema[max] !== undefined && schema[min] > schema[max]) throw new AgentError('invalid_schema','参数 schema 下界大于上界。');
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length || schema.enum.length > 100 || schema.enum.some(v=>v!==null&&typeof v==='object'))) throw new AgentError('invalid_schema','enum 必须包含有限个标量。');
  return schema;
}
export function validateAgentModuleInput(input, schema, path = 'input', depth = 0) {
  if (depth === 0) { validateAgentInputSchema(schema); if (JSON.stringify(input).length > 150000) throw new AgentError('invalid_input','模块输入过大。'); }
  const type = input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input;
  if (schema.type === 'integer' ? !Number.isSafeInteger(input) : type !== schema.type) throw new AgentError('invalid_input',`${path} 必须为 ${schema.type}。`);
  if (schema.enum && !schema.enum.some(value=>Object.is(value,input))) throw new AgentError('invalid_input',`${path} 不在允许值中。`);
  if (type === 'number') {
    if (!Number.isFinite(input) || Math.abs(input)>1e8 || schema.minimum!==undefined&&input<schema.minimum || schema.maximum!==undefined&&input>schema.maximum) throw new AgentError('invalid_input',`${path} 超出模块验证输入范围。`);
  } else if (type === 'object') {
    agentObject(input,path); const properties = schema.properties || {};
    for (const key of schema.required || []) if (!Object.hasOwn(input,key)) throw new AgentError('invalid_input',`${path}.${key} 缺失。`);
    for (const [key,value] of Object.entries(input)) {
      if (['__proto__','prototype','constructor'].includes(key)) throw new AgentError('invalid_input','参数包含无效键。');
      if (!Object.hasOwn(properties,key)) { if (schema.additionalProperties !== true) throw new AgentError('invalid_input',`${path}.${key} 未在模块接口中声明。`); }
      else validateAgentModuleInput(value,properties[key],`${path}.${key}`,depth+1);
    }
  } else if (type === 'array' || type === 'string') {
    const min = type==='array'?schema.minItems:schema.minLength, max = type==='array'?schema.maxItems:schema.maxLength;
    if (input.length>(max??(type==='array'?10000:10000)) || min!==undefined&&input.length<min) throw new AgentError('invalid_input',`${path} 长度不符合模块接口。`);
    if (type==='array') input.forEach((v,i)=>validateAgentModuleInput(v,schema.items,`${path}[${i}]`,depth+1));
  }
  return input;
}
export function normalizeAgentRequirements(value) {
  agentKeys(value,['intent','assumptions','criteria','manualChecks'],'任务要求');
  const list=(v,label,max)=> { if(!Array.isArray(v)||v.length>max)throw new AgentError('invalid_requirements',`${label}数量无效。`);return v.map(x=>agentText(x,label,1000)); };
  if(!Array.isArray(value.criteria)||value.criteria.length>40)throw new AgentError('invalid_requirements','可计算检查数量无效。');
  const criteria=value.criteria.map((v,i)=>{agentObject(v,'检查');if(typeof v.type!=='string'||v.type.length>60)throw new AgentError('invalid_requirements','检查需要明确类型。');return {...v,id:typeof v.id==='string'?v.id:`criterion-${i+1}`};});
  if(JSON.stringify(criteria).length>16000)throw new AgentError('invalid_requirements','检查定义过大。');
  return {intent:agentText(value.intent,'任务理解',3000),assumptions:list(value.assumptions||[],'假设',20),criteria,manualChecks:list(value.manualChecks||[],'待评议要求',30)};
}
/** Caller-declared design brief provenance. This reference grants no access to a project. */
export function normalizeAgentProjectBasis(raw){
  agentKeys(raw,['projectId','dossierId','sourceRevision','briefSHA256'],'项目任务书来源');
  const identifier=(value,label)=>{
    if(typeof value!=='string'||!/^[A-Za-z0-9_.:-]{1,180}$/.test(value))throw new AgentError('invalid_project_basis',label+' 无效。');
    return value;
  };
  if(!Number.isSafeInteger(raw.sourceRevision)||raw.sourceRevision<1||typeof raw.briefSHA256!=='string'||!/^[a-f0-9]{64}$/.test(raw.briefSHA256))
    throw new AgentError('invalid_project_basis','请提供有效的资料版本和任务书 SHA-256。');
  return {projectId:identifier(raw.projectId,'项目编号'),dossierId:identifier(raw.dossierId,'资料档案编号'),
    sourceRevision:raw.sourceRevision,briefSHA256:raw.briefSHA256};
}

export function taskPublicView(task) {
  const result=structuredClone(task); delete result.ownerScope; delete result.requestHash; delete result.createKey; delete result.execution;
  if(result.module){delete result.module.dependencies;delete result.module.ownerScope;}
  if(task.execution?.draftModule)result.development={...modulePublicView(task.execution.draftModule,{source:true}),status:'unverified'};
  return result;
}
export function modulePublicView(module,{source=false}={}) {
  const result=structuredClone(module);delete result.ownerScope;
  if(!source)delete result.source;
  result.dependencies=(result.dependencies||[]).map(v=>({id:v.id,specifier:v.specifier,codeHash:v.codeHash}));
  return result;
}

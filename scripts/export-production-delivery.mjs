#!/usr/bin/env node
/** Export explicitly supplied engineering inputs to a new local directory.
 * Existing directories and files are never overwritten. No engineering approval is inferred.
 */
import {open,realpath,lstat,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createProductionDelivery,PRODUCTION_MAX_BYTES as PRODUCTION_WORKSPACE_MAX_BYTES} from '../dist/core/design-production.js';

export const PRODUCTION_ZIP_NAME='production-delivery.zip';
const fail=(code,message)=>Object.assign(new Error(message),{code});
const sha=value=>createHash('sha256').update(value).digest('hex');
const help={
  name:'tensorarchitect-production-delivery',
  usage:'node scripts/export-production-delivery.mjs --workspace input.json --output NEW_DIRECTORY [--created-at ISO_TIMESTAMP]',
  input:'Explicit local tensorarchitect-design-production JSON, maximum 16 MiB. No default model or calculation inputs.',
  output:'The parent directory must already exist. The output directory must not exist, even if empty. Every delivery file and production-delivery.zip are written with exclusive creation.',
  scope:'Professional design development delivery. Actual native tasks, structural preparation and pending external calculation remain distinct. Input gaps only block dependent work. No construction approval or native DWG conversion is implied.',
  exitCodes:{0:'Stage files written; requested tasks have no blocked, stale, correction-required or waiting-external result.',1:'Arguments, input, output path or export failed.',2:'Stage files written with blocked, stale, correction-required or waiting-external tasks.'}
};

function parse(argv){
  const options={};
  for(let i=0;i<argv.length;i++){
    const key=argv[i];
    if(!['--workspace','--output','--created-at','--help'].includes(key))throw fail('unknown_argument','未知参数 '+key+'；使用 --help 查看用法。');
    if(Object.hasOwn(options,key))throw fail('duplicate_argument','参数重复 '+key);
    if(key==='--help'){options[key]=true;continue;}
    const value=argv[++i];
    if(!value||value.startsWith('--'))throw fail('missing_value',key+' 需要明确值。');
    options[key]=value;
  }
  if(options['--help']){if(Object.keys(options).length!==1)throw fail('unexpected_argument','--help 不能与导出参数同时使用。');return options;}
  if(!options['--workspace']||!options['--output'])throw fail('explicit_paths_required','必须明确提供 --workspace 本地 JSON 和 --output 全新目录。');
  for(const key of ['--workspace','--output'])if(options[key]==='-'||/^[a-z][a-z0-9+.-]*:\/\//i.test(options[key])||/[\u0000-\u001f]/.test(options[key]))throw fail('local_path_required',key+' 只接受明确本地路径。');
  if(options['--created-at']&&!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(options['--created-at']))throw fail('invalid_timestamp','--created-at 必须是带时区的 ISO 时间。');
  return options;
}

async function readWorkspace(filename){
  const file=await open(filename,'r');
  try{
    const info=await file.stat();
    if(!info.isFile()||info.size>PRODUCTION_WORKSPACE_MAX_BYTES)throw fail('invalid_input_file','工程工作区必须是最多 16 MiB 的普通 JSON 文件。');
    const bytes=await file.readFile();
    if(bytes.length>PRODUCTION_WORKSPACE_MAX_BYTES)throw fail('input_too_large','工程工作区超过 16 MiB。');
    try{return JSON.parse(bytes.toString('utf8'));}catch{throw fail('invalid_json','工程工作区不是有效 JSON。');}
  }finally{await file.close();}
}

async function newOutputPath(filename){
  const absolute=path.resolve(filename),basename=path.basename(absolute);
  if(!basename)throw fail('invalid_output_path','--output 必须指定新的子目录。');
  const parent=await realpath(path.dirname(absolute)),output=path.join(parent,basename);
  try{await lstat(output);throw fail('output_exists','输出路径已经存在；请指定全新目录，不会覆盖已有内容。');}
  catch(error){if(error.code!=='ENOENT')throw error;}
  return output;
}

/** Portable relative names, unique across case-insensitive filesystems, without path/file conflicts. */
export function validateProductionDeliveryFiles(files){
  if(!Array.isArray(files)||!files.length||files.length>10000)throw fail('invalid_delivery_files','交付文件列表为空或超限。');
  const seen=new Set(),result=[];
  for(const file of files){
    const name=file?.name;
    if(typeof name!=='string'||!name||name.startsWith('/')||/[\\\u0000-\u001f\u007f:*?"<>|]/.test(name))throw fail('unsafe_delivery_path','交付文件名必须是安全相对路径。');
    const parts=name.split('/');
    if(parts.some(part=>!part||part==='.'||part==='..'||/[. ]$/.test(part)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw fail('unsafe_delivery_path','交付路径含无效目录或文件名：'+name);
    const key=name.toLowerCase();
    if(key===PRODUCTION_ZIP_NAME||key.startsWith(PRODUCTION_ZIP_NAME+'/')||seen.has(key))throw fail('duplicate_delivery_path','交付文件名重复或与 ZIP 保留名称冲突：'+name);
    if(typeof file.content!=='string'&&!(file.content instanceof Uint8Array))throw fail('invalid_delivery_content','交付内容必须是文字或字节：'+name);
    seen.add(key);result.push({name,content:file.content,bytes:typeof file.content==='string'?Buffer.byteLength(file.content):file.content.byteLength});
  }
  const directoryNames=new Map();
  for(const file of result){
    const parts=file.name.split('/');
    for(let i=1;i<parts.length;i++){
      const original=parts.slice(0,i).join('/'),key=original.toLowerCase();
      if(seen.has(key))throw fail('conflicting_delivery_path','交付文件与目录名称冲突：'+file.name);
      if(directoryNames.has(key)&&directoryNames.get(key)!==original)throw fail('conflicting_delivery_path','交付目录大小写冲突：'+file.name);
      directoryNames.set(key,original);
    }
  }
  return result;
}

export async function runProductionDeliveryCLI(argv=process.argv.slice(2)){
  const options=parse(argv);
  if(options['--help'])return {value:{ok:true,...help},exitCode:0};
  const outputDirectory=await newOutputPath(options['--output']);
  const workspace=await readWorkspace(options['--workspace']);
  const delivery=await createProductionDelivery(workspace,options['--created-at']?{createdAt:options['--created-at']}:{});
  const files=validateProductionDeliveryFiles(delivery.files);
  if(!(delivery.bytes instanceof Uint8Array)||delivery.bytes.length<4||delivery.bytes[0]!==80||delivery.bytes[1]!==75)throw fail('invalid_zip','核心没有返回有效 ZIP 字节。');
  try{await mkdir(outputDirectory,{mode:0o700});}
  catch(error){if(error.code==='EEXIST')throw fail('output_exists','导出期间输出路径已被创建；没有写入，请使用全新目录。');throw error;}
  try{
    const directories=new Set();
    for(const file of files){const parts=file.name.split('/');for(let i=1;i<parts.length;i++)directories.add(parts.slice(0,i).join('/'));}
    for(const directory of [...directories].sort((a,b)=>a.split('/').length-b.split('/').length||a.localeCompare(b)))await mkdir(path.join(outputDirectory,...directory.split('/')),{mode:0o700});
    for(const file of files)await writeFile(path.join(outputDirectory,...file.name.split('/')),file.content,{flag:'wx',mode:0o600});
    await writeFile(path.join(outputDirectory,PRODUCTION_ZIP_NAME),delivery.bytes,{flag:'wx',mode:0o600});
  }catch(error){
    // Keep partial files for inspection; never recursively remove a directory that may have acquired other work.
    error.outputDirectory=outputDirectory;error.partialOutput=true;throw error;
  }
  const summary=delivery.report.summary;
  const issues=summary.blockedCount+summary.staleCount+summary.correctionCount+summary.waitingExternalCount;
  const value={
    ok:true,exported:true,status:issues?'written-with-calculation-issues':'stage-delivery-written',
    input:path.resolve(options['--workspace']),outputDirectory,stage:'professional-design-development',
    createdAt:delivery.report.createdAt,workspaceSHA256:delivery.report.workspaceSHA256,
    fileCount:files.length,writtenFileCount:files.length+1,fileBytes:files.reduce((total,file)=>total+file.bytes,0),
    zip:{name:PRODUCTION_ZIP_NAME,bytes:delivery.bytes.length,sha256:sha(delivery.bytes)},
    summary,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,
  };
  return {value,exitCode:issues?2:0};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const {value,exitCode}=await runProductionDeliveryCLI();process.stdout.write(JSON.stringify(value,null,2)+'\n');process.exitCode=exitCode;}
  catch(error){process.stdout.write(JSON.stringify({ok:false,exported:false,error:{code:error.code??'production_export_failed',message:String(error.message).slice(0,1600)},...(error.partialOutput?{partialOutput:true,outputDirectory:error.outputDirectory}:{}),readyForConstruction:false},null,2)+'\n');process.exitCode=1;}
}

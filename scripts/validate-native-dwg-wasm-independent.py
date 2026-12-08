#!/usr/bin/env python3
"""Independent native LibreDWG + ezdxf check of actually WASM-produced DWGs."""
import hashlib,importlib.util,json,pathlib,re,subprocess,sys
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUT=ROOT/'artifacts/native-dwg-wasm'
BIN=pathlib.Path(sys.argv[1]).resolve()
spec=importlib.util.spec_from_file_location('cad_libredwg',ROOT/'scripts/cad-libredwg.py')
cad=importlib.util.module_from_spec(spec);spec.loader.exec_module(cad)
import ezdxf
execution_bytes=(OUT/'wasm-execution.json').read_bytes()
execution=json.loads(execution_bytes)
execution_sha=hashlib.sha256(execution_bytes).hexdigest()
reader_sha=hashlib.sha256((BIN/'dwg2dxf').read_bytes()).hexdigest()
records=[];failures=[]
for record in execution['records']:
 stem=record.get('stem')
 report={'name':record['name'],'batchNumber':record.get('batchNumber'),'batchSourceSHA256':record.get('batchSourceSHA256'),'checks':[]}
 try:
  if not isinstance(stem,str) or not re.fullmatch(r'\d{3,}',stem):
   raise ValueError('unsafe native verification output stem')
  # Hash actual inputs before invoking the independent reader, and bind them to
  # this exact WASM execution. Names/counts alone cannot identify a prior run.
  input_paths=[]
  for field,suffix,source_field,size_field in (
   ('sourceSHA256','source.dxf','sourceSHA256','sourceBytes'),
   ('preparedSHA256','prepared.dxf','preparedSHA256','preparedBytes'),
   ('outputSHA256','dwg','dwgSHA256','dwgBytes'),
   ('wasmReadbackSHA256','readback.dxf','readbackSHA256','readbackBytes')):
   target=OUT/(stem+'.'+suffix);raw=target.read_bytes();actual=hashlib.sha256(raw).hexdigest()
   report[field]=actual;input_paths.append((target,actual))
   if actual!=record.get(source_field) or len(raw)!=record.get(size_field):
    raise ValueError('actual '+suffix+' bytes differ from the declared WASM execution')
  native=OUT/(stem+'.native.dxf')
  native.unlink(missing_ok=True)
  result=subprocess.run([str(BIN/'dwg2dxf'),'-v0','--as','r2007','-o',str(native),str(OUT/(stem+'.dwg'))],capture_output=True,timeout=30)
  if native.is_file():
   report['nativeReadbackSHA256']=hashlib.sha256(native.read_bytes()).hexdigest()
   input_paths.append((native,report['nativeReadbackSHA256']))
  if result.returncode or not native.is_file():
   raise RuntimeError('independent native conversion failed: '+str(result.returncode)+' '+result.stderr.decode('utf-8','replace')[-1500:])
  source=cad.inspect_document(ezdxf.readfile(OUT/(stem+'.source.dxf')))
  prepared_document=ezdxf.readfile(OUT/(stem+'.prepared.dxf'));prepared=cad.inspect_document(prepared_document)
  readback_document=ezdxf.readfile(native)
  back=cad.inspect_document(readback_document)
  wasmback=cad.inspect_document(ezdxf.readfile(OUT/(stem+'.readback.dxf')))
  checks=[{'name':'normalization:'+c['name'],'passed':c['passed']} for c in cad.compare(source,prepared)]
  _,prepared_view_checks=cad.check_view(prepared_document)
  checks.extend({'name':'prepared:'+c['name'],'passed':c['passed']} for c in prepared_view_checks)
  checks.extend(cad.compare(source,back))
  checks.append({'name':'wasmReadbackMatchesNative','passed':wasmback['records']==back['records'] and wasmback['texts']==back['texts']})
  view,view_checks=cad.check_view(readback_document)
  checks.extend(view_checks)
  checks.append({'name':'opensModelSpace','passed':readback_document.header.get('$TILEMODE')==1})
  checks.append({'name':'hashedInputsAndNativeOutputUnchangedDuringReadback','passed':all(hashlib.sha256(p.read_bytes()).hexdigest()==digest for p,digest in input_paths)})
  bad=[c['name'] for c in checks if not c['passed']]
  report.update(checks=checks,prepared=cad.compact_inspection(prepared),source=cad.compact_inspection(source),nativeReadback=cad.compact_inspection(back),nativeView=view)
  if bad:
   report['differences']={key:{'source':source.get(key),'native':back.get(key)} for key in bad if key in source}
   failures.append({'name':record['name'],'failedChecks':bad})
 except Exception as error:
  report['exception']=str(error)[:1500]
  failures.append({'name':record['name'],'reason':str(error)[:1500]})
 records.append(report)
if (OUT/'wasm-execution.json').read_bytes()!=execution_bytes:
 failures.append({'name':'wasm-execution.json','reason':'WASM execution report changed during independent verification'})
if hashlib.sha256((BIN/'dwg2dxf').read_bytes()).hexdigest()!=reader_sha:
 failures.append({'name':'dwg2dxf','reason':'native reader bytes changed during independent verification'})
summary={'format':'tensorarchitect-native-dwg-wasm-independent-validation','schemaVersion':1,
 'actualWasmExecution':True,'independentNativeLibreDWG':True,'ezdxfVersion':ezdxf.__version__,
 'drawingCount':len(execution['records']),'checked':len(records),'checks':sum(len(r['checks']) for r in records),
 'failedDrawings':len(failures),'failures':failures,'records':records,'engineeringApproved':False,
 'wasmExecutionSHA256':execution_sha,'nativeDwg2DxfSHA256':reader_sha}
(OUT/'independent-validation.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:v for k,v in summary.items() if k not in ('records','failures')}|{'firstFailures':failures[:10]},ensure_ascii=False))
for r in records[:1]:
 print('FIRST_DIAGNOSTIC',json.dumps({k:v for k,v in r.items() if k!='differences'},ensure_ascii=False)[:12000])
 for key,value in list(r.get('differences',{}).items())[:10]:print('DIFFERENCE',key,json.dumps({k:(v[:2] if isinstance(v,list) else v) for k,v in value.items()},ensure_ascii=False)[:1500])
sys.exit(1 if failures else 0)

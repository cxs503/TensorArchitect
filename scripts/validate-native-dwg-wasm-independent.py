#!/usr/bin/env python3
"""Independent native LibreDWG + ezdxf check of actually WASM-produced DWGs."""
import hashlib,importlib.util,json,pathlib,subprocess,sys
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUT=ROOT/'artifacts/native-dwg-wasm'
BIN=pathlib.Path(sys.argv[1]).resolve()
spec=importlib.util.spec_from_file_location('cad_libredwg',ROOT/'scripts/cad-libredwg.py')
cad=importlib.util.module_from_spec(spec);spec.loader.exec_module(cad)
import ezdxf
execution=json.loads((OUT/'wasm-execution.json').read_text())
records=[];failures=[]
for record in execution['records']:
 stem=record['stem'];native=OUT/(stem+'.native.dxf')
 report={'name':record['name'],'checks':[]}
 try:
  result=subprocess.run([str(BIN/'dwg2dxf'),'-v0','--as','r2007','-o',str(native),str(OUT/(stem+'.dwg'))],capture_output=True,timeout=30)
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
  bad=[c['name'] for c in checks if not c['passed']]
  report.update(checks=checks,prepared=cad.compact_inspection(prepared),source=cad.compact_inspection(source),nativeReadback=cad.compact_inspection(back),nativeView=view)
  if bad:
   report['differences']={key:{'source':source.get(key),'native':back.get(key)} for key in bad if key in source}
   failures.append({'name':record['name'],'failedChecks':bad})
 except Exception as error:
  report['exception']=str(error)[:1500]
  failures.append({'name':record['name'],'reason':str(error)[:1500]})
 records.append(report)
summary={'format':'tensorarchitect-native-dwg-wasm-independent-validation','schemaVersion':1,
 'actualWasmExecution':True,'independentNativeLibreDWG':True,'ezdxfVersion':ezdxf.__version__,
 'drawingCount':len(execution['records']),'checked':len(records),'checks':sum(len(r['checks']) for r in records),
 'failedDrawings':len(failures),'failures':failures,'records':records,'engineeringApproved':False,
 'nativeDwg2DxfSHA256':hashlib.sha256((BIN/'dwg2dxf').read_bytes()).hexdigest()}
(OUT/'independent-validation.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:v for k,v in summary.items() if k not in ('records','failures')}|{'firstFailures':failures[:10]},ensure_ascii=False))
for r in records[:1]:
 print('FIRST_DIAGNOSTIC',json.dumps({k:v for k,v in r.items() if k!='differences'},ensure_ascii=False)[:12000])
 for key,value in list(r.get('differences',{}).items())[:10]:print('DIFFERENCE',key,json.dumps({k:(v[:2] if isinstance(v,list) else v) for k,v in value.items()},ensure_ascii=False)[:1500])
sys.exit(1 if failures else 0)

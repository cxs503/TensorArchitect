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
 result=subprocess.run([str(BIN/'dwg2dxf'),'-v0','-o',str(native),str(OUT/(stem+'.dwg'))],capture_output=True,timeout=30)
 if result.returncode or not native.is_file():
  failures.append({'name':record['name'],'reason':'independent native conversion failed','code':result.returncode,'stderr':result.stderr.decode('utf-8','replace')[-1500:]})
  continue
 source=cad.inspect_document(ezdxf.readfile(OUT/(stem+'.source.dxf')))
 back=cad.inspect_document(ezdxf.readfile(native))
 wasmback=cad.inspect_document(ezdxf.readfile(OUT/(stem+'.readback.dxf')))
 checks=cad.compare(source,back)
 checks.append({'name':'wasmReadbackMatchesNative','passed':wasmback['records']==back['records'] and wasmback['texts']==back['texts']})
 bad=[c['name'] for c in checks if not c['passed']]
 report={'name':record['name'],'checks':checks,'source':cad.compact_inspection(source),'nativeReadback':cad.compact_inspection(back)}
 if bad:
  report['differences']={key:{'source':source.get(key),'native':back.get(key)} for key in bad if key in source}
  failures.append({'name':record['name'],'failedChecks':bad})
 records.append(report)
summary={'format':'tensorarchitect-native-dwg-wasm-independent-validation','schemaVersion':1,
 'actualWasmExecution':True,'independentNativeLibreDWG':True,'ezdxfVersion':ezdxf.__version__,
 'drawingCount':len(execution['records']),'checked':len(records),'checks':sum(len(r['checks']) for r in records),
 'failedDrawings':len(failures),'failures':failures,'records':records,'engineeringApproved':False,
 'nativeDwg2DxfSHA256':hashlib.sha256((BIN/'dwg2dxf').read_bytes()).hexdigest()}
(OUT/'independent-validation.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:v for k,v in summary.items() if k!='records'},ensure_ascii=False))
sys.exit(1 if failures else 0)

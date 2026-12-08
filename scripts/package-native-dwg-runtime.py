#!/usr/bin/env python3
"""Package only a fully validated WASM runtime; never publish sample DWG as assets."""
import hashlib,json,os,pathlib,zipfile
root=pathlib.Path(__file__).resolve().parents[1];out=root/'artifacts/native-dwg-wasm';assets=root/'dist/vendor/native-dwg'
independent=json.loads((out/'independent-validation.json').read_text());browser=json.loads((out/'browser-validation.json').read_text());browser_independent=json.loads((out/'browser-independent-validation.json').read_text())
assert independent['failedDrawings']==0 and independent['checked']==58
assert browser.get('fatal') is None and len(browser['checks'])>=12 and all(c['passed'] for c in browser['checks'])
assert any(c['name']=='actualBrowser58SheetBatchConversionAndReadback' and c['passed'] for c in browser['checks'])
assert browser_independent['checked']==59 and browser_independent['failedDrawings']==0 and len(browser_independent['checks'])>200 and all(c['passed'] for c in browser_independent['checks'])
provenance_path=assets/'PROVENANCE.json';provenance=json.loads(provenance_path.read_text())
provenance['validation']={'status':'passed','sourceCommit':os.environ['GITHUB_SHA'],'workflowRun':os.environ['GITHUB_RUN_ID'],'nodeProductionSheets':58,'browserDrawings':59,'independentNativeReadback':True,'independentParser':'ezdxf '+independent['ezdxfVersion'],'cadApplicationVisualReview':'not-run'}
provenance_path.write_text(json.dumps(provenance,indent=2)+'\n')
names=['native-dwg-engine.js','native-dwg-engine.wasm','GPL-3.0.txt','PROVENANCE.json','corresponding-source.zip']
archive=out/'TensorArchitect-native-dwg-runtime.zip';files=[]
with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_STORED) as z:
 for name in names:
  b=(assets/name).read_bytes();assert 0<len(b)<=25*1024*1024
  info=zipfile.ZipInfo(name,date_time=(2026,12,8,0,0,0));info.compress_type=zipfile.ZIP_STORED;z.writestr(info,b)
  files.append({'name':name,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()})
data=archive.read_bytes();commit=os.environ['GITHUB_SHA'];tag='native-dwg-wasm-'+commit
pin={'format':'tensorarchitect-native-dwg-runtime-pin','schemaVersion':1,'status':'validated','sourceCommit':commit,'sourceTree':'GitHub commit '+commit,
 'url':'https://github.com/cxs503/TensorArchitect/releases/download/'+tag+'/TensorArchitect-native-dwg-runtime.zip',
 'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'files':files,
 'validation':{'productionSheets':58,'independentChecks':independent['checks'],'browserChecks':len(browser['checks']),'browserIndependentChecks':len(browser_independent['checks']),'browserNativeReadbacks':59}}
(out/'native-dwg-runtime.json').write_text(json.dumps(pin,indent=2)+'\n')
(out/'RELEASE.md').write_text('Standalone LibreDWG 0.15 WebAssembly runtime.\n\nActual execution: 58 current public synthetic production DXFs converted to R2018 DWG and independently read by native LibreDWG plus ezdxf. Real Chromium converted and downloaded the four-entity sample plus all 58 current production drawings. Native LibreDWG plus ezdxf independently verified all 59 browser-generated DWGs; cancellation preserved all 58 input outcomes.\n\nThis archive contains the runtime, license, provenance and corresponding source. Synthetic DWGs remain in the validation artifact and are not deployed as static project data. No engineering approval or receiving CAD visual acceptance is implied.\n')
print(json.dumps(pin))

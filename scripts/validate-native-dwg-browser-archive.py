#!/usr/bin/env python3
"""Read real browser ZIP, verify its bytes and independently decode the DWG."""
import hashlib,importlib.util,json,pathlib,subprocess,sys,zipfile
root=pathlib.Path(__file__).resolve().parents[1];out=root/'artifacts/native-dwg-wasm'
with zipfile.ZipFile(out/'browser-native-dwg.zip') as z:
 assert z.testzip() is None
 manifest=json.loads(z.read('manifest.json'))
 assert len(z.namelist())==5 and len(manifest['files'])==4
 for row in manifest['files']:
  data=z.read(row['name'])
  assert len(data)==row['bytes'] and hashlib.sha256(data).hexdigest()==row['sha256']
 dwg=next(n for n in z.namelist() if n.startswith('dwg/'))
 source=next(n for n in z.namelist() if n.startswith('source/'))
 (out/'browser-example.dwg').write_bytes(z.read(dwg))
 assert (out/'browser-example.source.dxf').read_bytes()==z.read(source)
assert (out/'browser-example.dwg').read_bytes()[:6]==b'AC1032'
target=out/'browser-example.native.dxf'
subprocess.run([str(pathlib.Path(sys.argv[1]).resolve()/'dwg2dxf'),'-v0','-o',str(target),str(out/'browser-example.dwg')],check=True,capture_output=True,timeout=30)
spec=importlib.util.spec_from_file_location('cad_libredwg',root/'scripts/cad-libredwg.py');cad=importlib.util.module_from_spec(spec);spec.loader.exec_module(cad)
import ezdxf
source=cad.inspect_document(ezdxf.readfile(out/'browser-example.source.dxf'));result=cad.inspect_document(ezdxf.readfile(target));checks=cad.compare(source,result)
report={'format':'tensorarchitect-browser-dwg-independent-validation','zipCRC':'passed','manifestHashes':4,'nativeSignature':'AC1032','checks':checks,'source':cad.compact_inspection(source),'nativeReadback':cad.compact_inspection(result),'engineeringApproved':False}
(out/'browser-independent-validation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(report,ensure_ascii=False))
assert all(row['passed'] for row in checks),[row['name'] for row in checks if not row['passed']]

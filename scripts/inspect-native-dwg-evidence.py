#!/usr/bin/env python3
import json,pathlib,sys
folder=pathlib.Path(sys.argv[1])
p=folder/'artifacts/native-dwg-wasm/independent-validation.json'
d=json.loads(p.read_text())
print(json.dumps({k:v for k,v in d.items() if k!='records'},ensure_ascii=False))
for r in d['records'][:2]:
 print('DRAWING',r['name'])
 for key,diff in r.get('differences',{}).items():
  print('DIFFERENCE',key)
  for side,value in diff.items():
   if isinstance(value,list):print(side,'length',len(value),'sample',json.dumps(value[:3],ensure_ascii=False)[:5000])
   else:print(side,json.dumps(value,ensure_ascii=False)[:3000])
 print('AUDIT',json.dumps(r['nativeReadback'].get('auditFixes'),ensure_ascii=False)[:5000])
 print('AUDIT_ERRORS',json.dumps(r['nativeReadback'].get('auditErrors'),ensure_ascii=False)[:5000])
provenance=json.loads((folder/'dist/vendor/native-dwg/PROVENANCE.json').read_text())
print('PROVENANCE',json.dumps(provenance))

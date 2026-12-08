#!/usr/bin/env python3
import json,pathlib,sys
folder=pathlib.Path(sys.argv[1])
files=sorted(p.relative_to(folder).as_posix() for p in folder.rglob('*') if p.is_file())
print('ARTIFACT_FILES',len(files),json.dumps(files[:8]+files[-8:]))
log=folder/'failed-step.log'
if log.is_file():
 lines=log.read_text(errors='replace').splitlines()
 print('FAILED_STEP_LAST_LINES',len(lines))
 print('\n'.join(line[:1500] for line in lines[-60:]))
reports=list(folder.rglob('independent-validation.json'))
if not reports: print('INDEPENDENT_REPORT_MISSING')
for p in reports[:1]:
 d=json.loads(p.read_text())
 print(json.dumps({k:v for k,v in d.items() if k not in ('records','failures')},ensure_ascii=False))
 print('FIRST_FAILURES',json.dumps(d.get('failures',[])[:10],ensure_ascii=False)[:5000])
 for r in d.get('records',[])[:2]:
  print('DRAWING',r['name'])
  for key,diff in list(r.get('differences',{}).items())[:5]:
   print('DIFFERENCE',key)
   for side,value in diff.items():
    if isinstance(value,list):print(side,'length',len(value),'sample',json.dumps(value[:2],ensure_ascii=False)[:2500])
    else:print(side,json.dumps(value,ensure_ascii=False)[:2000])
  print('AUDIT',json.dumps(r['nativeReadback'].get('auditFixes'),ensure_ascii=False)[:2000])
  print('AUDIT_ERRORS',json.dumps(r['nativeReadback'].get('auditErrors'),ensure_ascii=False)[:2000])
for p in list(folder.rglob('PROVENANCE.json'))[:1]: print('PROVENANCE',p.read_text()[:5000])

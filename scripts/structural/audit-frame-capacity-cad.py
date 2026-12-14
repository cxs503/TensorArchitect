import csv,collections,hashlib,io,json,sys,zipfile,tempfile,pathlib
import ezdxf
from ezdxf import units
src=pathlib.Path(sys.argv[1]); out=pathlib.Path(sys.argv[2]); out.mkdir(exist_ok=True)
sha=lambda b:hashlib.sha256(b).hexdigest()
with zipfile.ZipFile(src) as z:
 assert z.testzip() is None
 mb=z.read('output/manifest-4.json'); m=json.loads(mb)
 expected={f['name']:f for f in m['files']}; names=set(z.namelist()); rows=[]; missing=[]; verified=[]
 with tempfile.TemporaryDirectory() as td:
  for name,f in expected.items():
   member='output/'+name.replace('/','__')
   if member not in names: missing.append(f);continue
   raw=z.read(member); assert len(raw)==f['bytes'] and sha(raw)==f['sha256'],name
   verified.append(name)
   if not name.endswith('.dxf'):continue
   row={'name':name,'sha256':sha(raw),'bytes':len(raw)}
   try:
    p=pathlib.Path(td)/'original.dxf'; p.write_bytes(raw); d=ezdxf.readfile(p); a=d.audit(); ms=d.modelspace(); before=collections.Counter(e.dxftype() for e in ms)
    row.update(entities=sum(before.values()),entity_types=dict(before),audit_errors=len(a.errors),audit_fixes=len(a.fixes),insunits=d.units)
    # Save an independent review copy with one new annotation; do not alter original geometry.
    if a.errors or a.fixes: raise ValueError('original audit not clean')
    mark='TA_RECEIVING_PROBE_20261215'; layer='TA_RECEIVING_PROBE'; d.layers.new(layer); e=ms.add_text(mark,dxfattribs={'layer':layer,'insert':(1,2,0),'height':1}); handle=e.dxf.handle
    pp=pathlib.Path(td)/'edited.dxf'; d.saveas(pp); dd=ezdxf.readfile(pp); aa=dd.audit(); mm=dd.modelspace(); ent=dd.entitydb.get(handle); after=collections.Counter(e.dxftype() for e in mm)
    assert after==before+collections.Counter({'TEXT':1}) and ent.dxf.text==mark and tuple(ent.dxf.insert)==(1,2,0) and ent.dxf.layer==layer and not aa.errors and not aa.fixes and sha(p.read_bytes())==row['sha256']
    row.update(edit_reopen=True,edited_audit_errors=len(aa.errors),edited_audit_fixes=len(aa.fixes))
   except Exception as e:row.update(edit_reopen=False,error=repr(e))
   rows.append(row)
 report={'source_archive':src.name,'source_sha256':sha(src.read_bytes()),'manifest_sha256':sha(mb),'manifest_entries':len(expected),'verified_entries':len(verified),'missing_entries':len(missing),'missing_by_mime':dict(collections.Counter(f['mime'] for f in missing)),'dxf_count':len(rows),'dxf_entity_count':sum(r.get('entities',0) for r in rows),'edit_reopen_pass':sum(r['edit_reopen'] for r in rows),'audit_errors':sum(r.get('audit_errors',0) for r in rows),'audit_fixes':sum(r.get('audit_fixes',0) for r in rows),'insunits':dict(collections.Counter(r.get('insunits') for r in rows)),'entity_types':dict(sum((collections.Counter(r.get('entity_types',{})) for r in rows),collections.Counter())),'ifc_edit_verified':False,'engineeringApproved':m['engineeringApproved'],'readyForConstruction':m['readyForConstruction'],'ezdxf':ezdxf.__version__,'rows':rows,'missing':missing}
 (out/'audit.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
 print(json.dumps({k:v for k,v in report.items() if k not in ('rows','missing')},indent=2));print('failures',[(r['name'],r.get('error')) for r in rows if not r['edit_reopen']][:10])

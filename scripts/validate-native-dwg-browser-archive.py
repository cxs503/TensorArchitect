#!/usr/bin/env python3
"""Verify actual browser archives and independently decode all 59 real DWGs."""
import hashlib,importlib.util,json,pathlib,subprocess,sys,zipfile
root=pathlib.Path(__file__).resolve().parents[1];out=root/'artifacts/native-dwg-wasm';binary=pathlib.Path(sys.argv[1]).resolve()/'dwg2dxf'
spec=importlib.util.spec_from_file_location('cad_libredwg',root/'scripts/cad-libredwg.py');cad=importlib.util.module_from_spec(spec);spec.loader.exec_module(cad)
import ezdxf
checks=[];records=[];failures=[];manifest_hashes=0
def require(name,condition):
 checks.append({'name':name,'passed':bool(condition)})
 if not condition: raise AssertionError(name)
def verified_archive(name):
 global manifest_hashes
 z=zipfile.ZipFile(out/name);names=z.namelist()
 require(name+':crc',z.testzip() is None)
 require(name+':unique-members',len(names)==len(set(names)))
 m=json.loads(z.read('manifest.json'));listed=[r['name'] for r in m['files']]
 require(name+':complete-manifest',len(listed)==len(set(listed)) and set(listed)==set(names)-{'manifest.json'})
 for row in m['files']:
  data=z.read(row['name'])
  require(name+':hash:'+row['name'],len(data)==row['bytes'] and hashlib.sha256(data).hexdigest()==row['sha256'])
  manifest_hashes+=1
 return z,m
production=(out/'production-input.zip').read_bytes();production_hash=hashlib.sha256(production).hexdigest()
with zipfile.ZipFile(out/'production-input.zip') as sourcezip:
 index=json.loads(sourcezip.read('drawing-index.json'))
 originals={row['dxf']:sourcezip.read(row['dxf']) for row in index}
for label,archive_name,count in [('example','browser-native-dwg.zip',1),('batch','browser-native-dwg-batch.zip',58)]:
 z,m=verified_archive(archive_name)
 require(label+':complete-converted-count',m['converted']==count and not m['failed'] and not m['cancelled'])
 reports=sorted(n for n in z.namelist() if n.startswith('reports/') and n.endswith('.json'))
 require(label+':one-report-per-drawing',len(reports)==count)
 observed=[]
 for number,name in enumerate(reports,1):
  report=json.loads(z.read(name));stem=name[len('reports/'):-len('.json')]
  source=z.read('source/'+stem+'.dxf');prepared=z.read('prepared/'+stem+'.dxf');dwg=z.read('dwg/'+stem+'.dwg')
  require(label+':native-signature:'+stem,dwg[:6]==b'AC1032')
  require(label+':execution-report:'+stem,report['conversionExecuted'] and report['readbackExecuted'] and report['comparison']['passed'] and report['normalization']['passed'] and all(c['passed'] for c in report['comparison']['checks']+report['normalization']['checks']+report['viewChecks']+report['preparedViewChecks']))
  require(label+':source-and-output-hashes:'+stem,hashlib.sha256(source).hexdigest()==report['source']['sha256'] and hashlib.sha256(prepared).hexdigest()==report['prepared']['sha256'] and hashlib.sha256(dwg).hexdigest()==report['output']['sha256'])
  if label=='batch':
   original_path=report['source']['originalArchivePath'];observed.append(original_path)
   require(label+':original-bytes:'+stem,originals.get(original_path)==source)
  else:require(label+':original-example-bytes',source==(out/'browser-example.source.dxf').read_bytes())
  native=out/(label+'-'+str(number).zfill(3)+'.native.dxf');dwgfile=out/(label+'-'+str(number).zfill(3)+'.dwg');sourcefile=out/(label+'-'+str(number).zfill(3)+'.source.dxf')
  dwgfile.write_bytes(dwg);sourcefile.write_bytes(source);preparedfile=out/(label+'-'+str(number).zfill(3)+'.prepared.dxf');preparedfile.write_bytes(prepared)
  local_checks=[]
  try:
   subprocess.run([str(binary),'-v0','--as','r2007','-o',str(native),str(dwgfile)],check=True,capture_output=True,timeout=30)
   document=ezdxf.readfile(native);original=cad.inspect_document(ezdxf.readfile(sourcefile));back=cad.inspect_document(document)
   normalized=cad.inspect_document(ezdxf.readfile(preparedfile));local_checks=[{'name':'normalized:'+c['name'],'passed':c['passed']} for c in cad.compare(original,normalized)]
   local_checks.extend(cad.compare(original,back));_,view_checks=cad.check_view(document);local_checks.extend(view_checks);local_checks.append({'name':'opensModelSpace','passed':document.header.get('$TILEMODE')==1})
   bad=[c['name'] for c in local_checks if not c['passed']]
   if bad:failures.append({'name':name,'label':label,'checks':bad})
   records.append({'name':name,'label':label,'checks':local_checks,'source':cad.compact_inspection(original),'nativeReadback':cad.compact_inspection(back)})
  except Exception as error:
   failures.append({'name':name,'label':label,'error':str(error)[:1000]});records.append({'name':name,'label':label,'checks':local_checks,'error':str(error)[:1000]})
 if label=='batch':
  require('batch:all-original-paths-once',len(observed)==len(set(observed)) and set(observed)==set(originals))
  require('batch:source-archive-hash',m['sourceArchive']['sha256']==production_hash)
 z.close()
z,m=verified_archive('browser-native-dwg-cancelled.zip')
require('cancelled:complete-accounting',m['cancelled'] and m['converted']+len(m['failed'])==58)
require('cancelled:source-archive-hash',m['sourceArchive']['sha256']==production_hash)
paths=[f['originalPath'] for f in m['failed']]
for name in z.namelist():
 if name.startswith('reports/'):paths.append(json.loads(z.read(name))['source']['originalArchivePath'])
require('cancelled:all-original-paths-once',len(paths)==len(set(paths)) and set(paths)==set(originals))
require('cancelled:failed-source-hashes',all(f['sourceBytes']==len(originals[f['originalPath']]) and f['sourceSHA256']==hashlib.sha256(originals[f['originalPath']]).hexdigest() for f in m['failed']))
z.close()
checks.append({'name':'all-59-native-readbacks-and-geometry', 'passed':len(records)==59 and not failures})
report={'format':'tensorarchitect-browser-dwg-independent-validation','checked':len(records),'failedDrawings':len(failures),'failures':failures,'manifestHashes':manifest_hashes,'nativeSignature':'AC1032','checks':checks,'records':records,'engineeringApproved':False}
(out/'browser-independent-validation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:v for k,v in report.items() if k not in ('checks','records','failures')}|{'checkCount':len(checks),'firstFailures':failures[:10]},ensure_ascii=False))
assert all(row['passed'] for row in checks) and len(records)==59 and not failures

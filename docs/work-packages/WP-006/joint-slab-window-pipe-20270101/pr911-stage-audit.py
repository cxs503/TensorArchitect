import csv,hashlib,importlib.util,io,json,math,pathlib,sys,zipfile
from decimal import Decimal as D
root=pathlib.Path(sys.argv[1]); old=pathlib.Path(sys.argv[2]); output=pathlib.Path(sys.argv[3]);spec=importlib.util.spec_from_file_location('previous',old);prev=importlib.util.module_from_spec(spec);spec.loader.exec_module(prev)
def digest(b):return hashlib.sha256(b).hexdigest()
def rows(z,p):return list(csv.reader(io.StringIO(z.read(p).decode('utf-8-sig'))))
def area(poly):
 p=[tuple(D(str(v)) for v in xy[:2]) for xy in poly];return abs(sum(x*y2-x2*y for (x,y),(x2,y2) in zip(p,p[1:]+p[:1])))/2
def close(a,b,tol=D('1e-10')):assert abs(a-b)<=tol, (str(a),str(b),str(tol))
result={'scope':'synthetic replay of exact PR911 merge-tree source; independent numerical and DXF checks; no client receiving or approval','ezdxf':prev.ezdxf.__version__,'stages':{},'comparisons':{}}; sheets={}; records={}
for p in sorted(root.glob('*.zip')):
 raw=p.read_bytes(); label=p.stem; s,draws=prev.audit_stage(raw);sheets[label]=draws;rec={};records[label]=rec
 with zipfile.ZipFile(io.BytesIO(raw)) as z:
  assert len(z.namelist())==len(set(z.namelist()));m=json.loads(z.read('manifest.json'));assert not m['engineeringApproved'] and not m['readyForConstruction'];assert {f['name'] for f in m['files']}==set(z.namelist())-{'manifest.json'}
  for f in m['files']:
   b=z.read(f['name']);assert digest(b)==f['sha256'] and len(b)==f['bytes']
  s['manifestHashes']=len(m['files']);s['tasks']=m['summary'];s['plateChecks']={}
  for id in ['slab-change','slab-control']:
   prefix='tasks/'+id+'/';task=json.loads(z.read(prefix+'execution.json'));rec[id]=task
   if task['status']!='calculated':
    assert label=='residential-missing-price' and id=='slab-change' and task['status']=='blocked';assert not any(n.startswith(prefix+'tables/') for n in z.namelist());s['plateChecks'][id]={'status':'blocked','tables':0};continue
   g=next(x['geometry'] for x in task['input']['project']['bim']['elements'] if x['id']==id); expected=area(g['profile'])-sum(area(h) for h in g['holes']);nod=rows(z,prefix+'tables/plate-nodes.csv')[1:];el=rows(z,prefix+'tables/plate-elements.csv')[1:];loads=rows(z,prefix+'tables/plate-element-loads.csv')[1:]; summary={r[0]:D(r[1]) for r in rows(z,prefix+'tables/plate-summary.csv')[1:]}; coords={r[0]:(D(r[1]),D(r[2])) for r in nod};ell={r[0]:area([coords[v] for v in r[1].split('/')]) for r in el};assert len(ell)==len(el)==len(loads); assert set(ell)=={r[0] for r in loads}
   for r in loads:close(ell[r[0]],D(r[1]));assert D(r[2])==D('1000')
   close(sum(ell.values()),expected);close(summary['areaM2'],expected);force=expected*D('1000');close(summary['appliedForceN'],force,D('1e-8'));close(summary['foundationResistingForceN']+summary['edgeSupportForceN'],force,D('1e-8'));err=max(abs(D(r[3])-D('1000')/summary['foundationModulusNPerM3']) for r in nod);assert err<=D('1e-12');s['plateChecks'][id]={'status':'calculated','areaM2':float(expected),'nodes':len(nod),'elements':len(el),'forceN':float(force),'forceAbsoluteErrorN':float(abs(summary['foundationResistingForceN']+summary['edgeSupportForceN']-force)),'maxDeflectionErrorM':float(err)}
 result['stages'][label]=s
for k in ['residential','office']:
 a,b=sheets[k+'-before'],sheets[k+'-after'];assert a.keys()==b.keys();same=[p for p in a if a[p]['content']==b[p]['content']];changed=[p for p in a if p not in same];control=[p for p in a if a[p]['task']=='slab-control' or (a[p]['task'].startswith(('drain-','finish-')) and a[p]['task'] not in ['drain-R0-0','finish-R0-0'])];assert set(control)<=set(same);assert records[k+'-before']['slab-control']['result']['results']['analysis']==records[k+'-after']['slab-control']['result']['results']['analysis'];result['comparisons'][k]={'paired':len(a),'same':len(same),'changed':len(changed),'unchangedControlSheets':len(control),'changedPaths':changed}
# Re-use binding test against latest generated slab sheets rather than predecessor pipes.
with zipfile.ZipFile(root/'residential-before.zip') as a,zipfile.ZipFile(root/'residential-after.zip') as b:
 idx=next(x for x in json.loads(b.read('drawing-index.json')) if x['taskId']=='slab-change'); t=json.loads(b.read('tasks/slab-change/execution.json')); old=prev.load(a.read(idx['dxf']));
 try:prev.check_binding(old,idx,t)
 except AssertionError:pass
 else:raise AssertionError('old slab sheet accepted')
result['negativeChecks']=['old slab DXF rejected','stale mesh blocked; no tables','all controls retain supported drawing content']
output.write_text(json.dumps(result,indent=2,ensure_ascii=False)+'\n');print(json.dumps(result,indent=2,ensure_ascii=False))

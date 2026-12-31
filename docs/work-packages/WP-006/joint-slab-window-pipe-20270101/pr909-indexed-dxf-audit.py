"""Independent DXF diagnostic on public synthetic stage archives; not DWG/print/signoff."""
import argparse, collections, hashlib, io, json, math, pathlib, zipfile
import ezdxf

def digest(b): return hashlib.sha256(b).hexdigest()
def vec(v): return tuple(float(x) for x in v)
def signature(doc, ignore_revision=False):
    rows=[]
    for e in doc.modelspace():
        t=e.dxftype(); a=e.dxf
        if t=='LINE': rows.append((t,a.layer,vec(a.start),vec(a.end)))
        elif t=='TEXT':
            text=a.text
            if ignore_revision and (text.startswith('INPUT SHA256 ') or text.startswith('输入 ')):
                text='<source hash>'
            rows.append((t,a.layer,vec(a.insert),float(a.height),float(a.rotation),a.style,text))
        else: raise ValueError('unsupported entity: '+t)
    return rows

def load(b): return ezdxf.read(io.StringIO(b.decode('utf-8')))
def save_read(d):
    f=io.StringIO(); d.write(f); return ezdxf.read(io.StringIO(f.getvalue()))
def check_binding(doc, index, task):
    expected=task['inputSHA256']
    assert index['sourceInputSHA256']==expected
    texts=[e.dxf.text for e in doc.modelspace().query('TEXT')]
    assert texts.count('INPUT SHA256 '+expected)==1
    assert texts.count('输入 '+expected[:20])==1
    assert doc.units==4 and index['modelSpaceUnit']=='mm'
    assert index['engineeringApproved'] is False
    assert len(list(doc.modelspace()))==index['primitiveCount']

def audit_stage(raw):
    output={}; bindings=edits=0; entities=0
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        assert z.testzip() is None
        index=json.loads(z.read('drawing-index.json'))
        assert len({x['dxf'] for x in index})==len(index)
        assert {x['dxf'] for x in index}=={x for x in z.namelist() if x.startswith('drawings/') and x.endswith('.dxf')}
        for x in index:
            path=x['dxf']; b=z.read(path); d=load(b)
            task=json.loads(z.read('tasks/'+x['taskId']+'/execution.json'))
            check_binding(d,x,task); bindings+=1
            a=d.audit(); assert not a.errors and not a.fixes,(path,a.errors,a.fixes)
            original=signature(d); entities+=len(original)
            assert all(math.isfinite(v) for row in original for item in row if isinstance(item,tuple) for v in item)
            output[path]={'task':x['taskId'],'source':x['sourceInputSHA256'],'sha256':digest(b),'entities':len(original),'content':signature(d,True)}
            line=d.modelspace().query('LINE')[0]; p=vec(line.dxf.end); line.dxf.end=(p[0]+1,p[1],p[2])
            edited=signature(d); assert sum(x!=y for x,y in zip(original,edited))==1
            re=save_read(d); assert signature(re)==edited
            line2=re.modelspace().query('LINE')[0]; line2.dxf.end=p
            restored=save_read(re); assert signature(restored)==original
            assert not restored.audit().errors
            assert digest(z.read(path))==digest(b); edits+=1
        return {'sha256':digest(raw),'indexedSheets':len(index),'entities':entities,'sourceBindings':bindings,'editRestore':edits,'unindexedDXFs':sum(n.endswith('.dxf') for n in z.namelist())-len(index)},output

def run(path):
    summary={}; stages={}; raw={}
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if name.startswith('stages/') and name.endswith('.zip'):
                label=pathlib.Path(name).stem; raw[label]=z.read(name); summary[label],stages[label]=audit_stage(raw[label])
    comparisons={}
    for kind in ('residential','office'):
        a,b=stages[kind+'-before'],stages[kind+'-after']; assert a.keys()==b.keys()
        same=[]; changed=[]; unchanged_tasks=collections.Counter(); metadata=0
        for p in a:
            assert a[p]['source']!=b[p]['source'],p
            metadata+=1
            if a[p]['content']==b[p]['content']:
                same.append(p); unchanged_tasks[b[p]['task']]+=1
            else: changed.append(p)
        # All unrelated drain and finish sheets must retain full supported content, excluding input hashes only.
        controls=[p for p,x in a.items() if (x['task'].startswith('drain-') and x['task']!='drain-R0-0') or (x['task'].startswith('finish-') and x['task']!='finish-R0-0')]
        failures=[p for p in controls if p not in same]
        assert not failures, failures
        comparisons[kind]={'pairedSheets':len(a),'sourceHashesChanged':metadata,'contentSame':len(same),'contentChanged':len(changed),'unchangedTaskSheets':len(controls),'unchangedTaskContentFailures':failures,'changedPaths':changed}
    # Independently test wrong-version DXF with correct current task/index; also change visible hash only.
    with zipfile.ZipFile(io.BytesIO(raw['residential-after'])) as b, zipfile.ZipFile(io.BytesIO(raw['residential-before'])) as a:
        idx=next(x for x in json.loads(b.read('drawing-index.json')) if x['taskId']=='drain-R0-0'); task=json.loads(b.read('tasks/drain-R0-0/execution.json')); old=load(a.read(idx['dxf']))
        try: check_binding(old,idx,task)
        except AssertionError: pass
        else: raise AssertionError('old sheet accepted')
        bad=load(b.read(idx['dxf'])); next(e for e in bad.modelspace().query('TEXT') if e.dxf.text.startswith('INPUT SHA256 ')).dxf.text='INPUT SHA256 '+'0'*64
        try: check_binding(bad,idx,task)
        except AssertionError: pass
        else: raise AssertionError('tampered visible hash accepted')
    return {'format':'independent-indexed-dxf-diagnostic-v1','ezdxf':ezdxf.__version__,'sourceBundleSHA256':digest(path.read_bytes()),'stages':summary,'comparisons':comparisons,'negativeChecks':['wrong revision DXF rejected','tampered visible input hash rejected'],'limits':'LINE/TEXT indexed production sheets only; no native DWG, print, full semantic IFC, client acceptance, signature or construction approval.'}
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('bundle',type=pathlib.Path);p.add_argument('output',type=pathlib.Path);args=p.parse_args(); result=run(args.bundle); args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n');print(json.dumps(result,ensure_ascii=False,indent=2))

"""Offline candidate exchange only; never a v1 structure.external.import response.
Issue from independently pinned assembly/input bytes, receive from a separate
result directory. The old assembly must already have been replay-verified;
this receiver repeats the algebraic solve, not the assembly or code review.
"""
import csv, hashlib, importlib.util, json, math, os, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
FILES = ('nodes.csv', 'concurrent-actions.csv', 'footings.csv', 'surfaces.json')
CODE = ('sparse-coupled-assembly.mjs', 'sparse-coupled-execute.py')


def need(ok, why):
    if not ok:
        raise ValueError(why)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def read(p):
    return json.loads(p.read_text(), parse_constant=lambda x: (_ for _ in ()).throw(ValueError(x)))


def emit(p, value):
    # No output at all on a validation failure; never overwrite a receipt.
    with tempfile.TemporaryDirectory(dir=p.parent) as d:
        stage=Path(d)/'receipt.json'
        stage.write_text(json.dumps(value, indent=2, allow_nan=False)+'\n')
        os.link(stage,p)


def pins(root, cases, task_id, source_sha, revision):
    need(len(cases) == len(set(cases)) > 0, 'duplicate/missing case')
    records = []
    for c in cases:
        need(c.isalnum(), 'invalid case identifier')
        req = root/c/f'generated-{c}.json'
        ass = root/c/f'generated-{c}-assembly.json'
        r, a = read(req), read(ass)
        need(a['caseId'] == r['model']['caseId'] == c and a['sourceRevision'] == r['model']['sourceRevision'] == revision and a['sourceModelSHA256'] == r['model']['sourceModelSHA256'] == source_sha, 'stale source or case')
        need(a['requestByteSHA256'] == sha(req) and a['inputSHA256'] == r['expectedSHA256'], 'request/assembly mismatch')
        records.append(dict(caseId=c, requestSHA256=sha(req), assemblySHA256=sha(ass), inputSHA256=a['inputSHA256']))
    return dict(format='TA-offline-coupled-task/1', taskId=task_id, sourceModelSHA256=source_sha, sourceRevision=revision, sourceKind='synthetic-analysis-label-not-BIM-digest', cases=records, code={n:sha(HERE/n) for n in CODE}, engineeringApproved=False)


def envelope(task, results):
    t = read(task)
    return dict(format='TA-offline-coupled-response/1', taskId=t['taskId'], taskSHA256=sha(task), cases=[dict(caseId=c['caseId'], files={n:sha(results/c['caseId']/'result'/n) for n in (*FILES,'receipt.json')}) for c in t['cases']])


def same(a, b, path):
    if isinstance(b, dict):
        need(isinstance(a, dict) and a.keys()==b.keys(), path+' keys')
        for k in b: same(a[k], b[k], path+'.'+k)
    elif isinstance(b, (list, tuple)):
        need(isinstance(a, (list, tuple)) and len(a)==len(b), path+' length')
        for x,y in zip(a,b): same(x,y,path)
    elif isinstance(b, str) or isinstance(b, bool) or b is None:
        need(a==b, path+' identity')
    else:
        need(not isinstance(a,bool) and math.isclose(float(a), float(b), rel_tol=1e-8, abs_tol=1e-8), path+' numeric replay')


def receive(task, response, root, results, current_sha, revision, expected_task_sha):
    t, r = read(task), read(response)
    need(sha(task)==expected_task_sha and t['sourceModelSHA256']==current_sha and t['sourceRevision']==revision, 'current task/source mismatch')
    need(t==pins(root,[x['caseId'] for x in t['cases']],t['taskId'],current_sha,revision), 'issued task pins changed')
    need(r==envelope(task,results), 'response binding, file digest or case coverage mismatch')
    spec=importlib.util.spec_from_file_location('offline_solver',HERE/CODE[1]); solver=importlib.util.module_from_spec(spec); spec.loader.exec_module(solver)
    checks=[]
    for c in t['cases']:
        cid=c['caseId']; folder=results/cid/'result'; a=read(root/cid/f'generated-{cid}-assembly.json'); q=read(folder/'receipt.json')
        need(q['engineeringApproved'] is False and q['readyForConstruction'] is False, 'not a candidate')
        for key,val in dict(caseId=cid,sourceModelSHA256=current_sha,sourceRevision=revision,inputSHA256=c['inputSHA256'],requestByteSHA256=c['requestSHA256'],assemblyByteSHA256=c['assemblySHA256'],assemblerSHA256=t['code'][CODE[0]],executorSHA256=t['code'][CODE[1]],files={n:sha(folder/n) for n in FILES}).items():
            need(q[key]==val,'receipt '+key)
        metrics,*rows,surfaces=solver.solve(a)
        for name,expected in zip(FILES[:3], rows):
            with (folder/name).open(newline='') as f: actual=list(csv.reader(f))
            # Fixed column identity/units as emitted by the original executor.
            headers=(['caseId','nodeId','X_m','Y_m','Z_m','ux_m','uy_m','uz_m','rx_rad','ry_rad','rz_rad','Fx_N','Fy_N','Fz_N','Mx_Nm','My_Nm','Mz_Nm'],['caseId','memberId','objectId','from','to','materialId','sectionId','station_m','X_m','Y_m','Z_m','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm'],['caseId','footingId','objectId','uz_m','rx_rad','ry_rad','Fz_N','Mx_Nm','My_Nm','p00_Pa','p01_Pa','p10_Pa','p11_Pa'])
            need(actual[0]==headers[FILES.index(name)],name+' header'); same(actual[1:],expected,name)
        same(read(folder/'surfaces.json'),surfaces,'surfaces')
        for key,val in metrics.items(): same(q[key],val,'metric '+key)
        checks.append(dict(caseId=cid,nodes=len(rows[0]),stations=len(rows[1]),footings=len(rows[2]),surfaces=len(surfaces),backward=metrics['backward'],denseRelative=metrics['denseRelative']))
    return dict(format='TA-offline-coupled-receipt/1',taskId=t['taskId'],taskSHA256=sha(task),responseSHA256=sha(response),cases=checks,engineeringApproved=False,platformImportAccepted=False,assemblyReplayedByReceiver=False)


if __name__=='__main__':
    cmd,*v=sys.argv[1:]
    if cmd=='issue':
        root,out,tid,src,rev,*cases=v; emit(Path(out),pins(Path(root),cases,tid,src,int(rev)))
    elif cmd=='envelope':
        task,results,out=v; emit(Path(out),envelope(Path(task),Path(results)))
    elif cmd=='receive':
        task,response,root,results,src,rev,digest,out=v; emit(Path(out),receive(Path(task),Path(response),Path(root),Path(results),src,int(rev),digest))
    else: raise ValueError('unknown command')

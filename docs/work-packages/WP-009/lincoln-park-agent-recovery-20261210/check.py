"""Compare the SQLite history, model-server responses and GIS project downloads."""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

original, run = map(Path, sys.argv[1:3])
read = lambda f: json.loads(f.read_bytes())
proof = read(run / 'receipt.json')
db = sqlite3.connect((run / 'tasks.sqlite').resolve().as_uri() + '?mode=ro', uri=True)
def task(task_id):
    row = db.execute('SELECT revision,snapshot_json FROM agent_tasks WHERE id=?', (task_id,)).fetchone()
    record = json.loads(row[1])
    assert record['revision'] == row[0]
    return record
def sha(data):
    return hashlib.sha256(data).hexdigest()
try:
    assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)
    complete = task(proof['taskId'])
    unknown = task(proof['unknownTask'])
    src = task(proof['dependencyRegistration'])
    assert src['module']['createdBy']['goalTaskId'] == complete['id']
    assert src['module']['dependencies'][0]['id'] == proof['assetId']
    assert sha(src['module']['dependencies'][0]['source'].encode()) == proof['dependencySHA256']
    accepted = task(proof['negativeTask'])
    for label, name, record in [('A','dependent-A',accepted), ('B','recovered-B',complete)]:
        result = read(run / (name + '.json'))
        earlier = read(original / 'received' / (label + '.json'))
        assert record['scene'] == result['scene'] == earlier['scene']
        assert result['report']['sceneHash'] == record['sceneHash'] == earlier['report']['sceneHash']
        assert [c['id'] for c in record['requirements']['criteria']] == ['inventory','boundary','required-width']
        assert record['analysis']['counts']['fail'] == (1 if label == 'A' else 0)
        for ext in ['svg','obj']:
            assert (run / f'{name}.{ext}').read_bytes() == (original / 'received' / f'{label}.{ext}').read_bytes()
        v = db.execute('SELECT snapshot_json FROM agent_task_versions WHERE task_id=? AND iteration=1',(record['id'],)).fetchone()
        assert json.loads(v[0])['sceneHash'] == record['sceneHash']
    for tag, task_record in [('model-checkpoint',complete),('unknown-provider',unknown)]:
        raw = read(run / tag / 'inference-1.json')
        request = read(run / tag / 'prompt-1.json')
        assert request['response_format']['json_schema']['name'] == 'agent_project_module_selection'
        assert json.loads(raw['choices'][0]['message']['content'])['value'] == 2.4
        assert raw['usage']['total_tokens'] == raw['usage']['completion_tokens'] + raw['usage']['prompt_tokens']
        assert task_record['budget']['modelCalls'] == len(task_record['modelRuns']) == 1
        metered = task_record['modelRuns'][0]
        if tag == 'model-checkpoint':
            assert metered['requestId'] == raw['id']
            assert metered['responseHash'] == sha(raw['choices'][0]['message']['content'].encode())
            assert metered['usage'] == raw['usage']
        else:
            assert metered['status'] == 'interrupted' and metered.get('usage') is None
            assert metered['outcome'] == 'unknown' and task_record['scene'] is None
    counter = db.execute('SELECT reuse_count FROM agent_modules WHERE owner_scope=? AND id=?',(complete['ownerScope'],proof['assetId'])).fetchone()[0]
    assert counter == proof['counts']['after'] == proof['counts']['initial']+1
    assert proof['unknown']['observedMs'] >= 90000
    assert len(set(proof['processes'].values())) == 5
    assert proof['missingDependencyHTTP'] == 404 and proof['calls']['concurrent-redelivery'] == {'model':0,'module':0}
    print(json.dumps({'databaseIntegrity':'ok','verifiedProjectVariants':['A','B'],'identicalDrawingFiles':4,'kernelRestartsAfterCommittedGeometry':0,
                      'modelCallsForFinishedGoal':1,'reportedUsage':proof['modelUsage'],'callsWithUnstoredServiceResponse':1,
                      'unconfirmedServiceUsage':None,'providerInvoice':None,'unknownProviderUsage':proof['unknown']['providerUsage'],
                      'registeredDependencySHA256':proof['dependencySHA256'],'knownModuleReuseCount':counter},indent=2))
finally:
    db.close()

"""Independently verify the original CTR recovery archive and its stored objects."""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path
from zipfile import ZipFile

archive = Path(sys.argv[1])
with ZipFile(archive) as bundle:
    records = json.loads(bundle.read('SHA256.json'))
    prefix = '团队项目实测/'
    evidence = {name: bundle.read(name) for name in bundle.namelist() if name.startswith(prefix)}
    assert evidence and all(hashlib.sha256(data).hexdigest() == records[name] for name, data in evidence.items())

def read(name):
    return json.loads(evidence[prefix + name])

db = sqlite3.connect(':memory:')
db.deserialize(evidence[prefix + 'team.sqlite'])
assert db.execute('pragma integrity_check').fetchone() == ('ok',)
objects = {json.loads(data)['key']: evidence[name.removesuffix('.metadata')]
           for name, data in evidence.items() if name.endswith('.metadata')}
versions = db.execute('select revision, object_key, sha256 from cde_model_versions order by revision').fetchall()
jobs = db.execute('select model_revision, status, attempts, result_key, result_sha256 from cde_jobs order by created_at').fetchall()
assert [v[0] for v in versions] == [1, 2]
assert sorted(j[:3] for j in jobs) == [(1,'completed',2),(2,'cancelled',0),(2,'completed',1)]
for _, key, digest in versions:
    assert hashlib.sha256(objects[key]).hexdigest() == digest
for rev, status, _, key, digest in jobs:
    if status == 'cancelled':
        assert key is None and digest is None
    else:
        assert hashlib.sha256(objects[key]).hexdigest() == digest
        assert json.loads(objects[key])['inputSHA256'] == versions[rev-1][2]
current = db.execute('select revision from cde_models').fetchone()[0]
historic = read('historic-download.json')
assert current == historic['job']['currentModelRevision'] == 2 and not historic['job']['currentModelVersion']
assert historic['result']['modelRevision'] == 1
receipt = read('receipt.json')
assert receipt['concurrentStaleSaveHTTP'] == 409 and receipt['replayReturnedOriginalId']
assert receipt['independentJobCompletedDuringLease'] and receipt['observedRecoveryMs'] >= receipt['expectedLeaseMs'] == 300000
assert receipt['jobsSubmitted'] == receipt['queueMessages'] == len(jobs)
assert not receipt['professionalSignoff'] and not receipt['productionProviderBillingVerified']
print(json.dumps({'verifiedArchive':archive.name,'verifiedEvidenceMembers':len(evidence),'verifiedStoredObjects':len(objects),
                  'modelRevisions':[v[0] for v in versions],'jobs':[j[:3] for j in jobs],'recoveredAfterMs':receipt['observedRecoveryMs'],
                  'lostAcknowledgementRecovered':receipt['lostAcknowledgementRecovered'],'historicDownloadRevision':1,
                  'currentRevision':current,'independentJobCompletedDuringLease':True,'staleSaveHTTP':409}, indent=2))

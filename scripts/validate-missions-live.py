"""Live integration verification under an explicit synthetic service actor.

Never supplies a production human identity. The service token is read from the
terminal without echo, stays in memory and is never saved with the evidence.
"""
import argparse
import getpass
import hashlib
import json
from pathlib import Path
import time
import urllib.request
import urllib.error
import uuid

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--mode', choices=['status', 'create', 'resume', 'feedback', 'inspect'], default='create')
parser.add_argument('--mission')
parser.add_argument('--output', default='/tmp/tensorarchitect-mission-live')
parser.add_argument('--scope', default='site:qa-missions-20261207')
args = parser.parse_args()
token = getpass.getpass('Mission service token (hidden): ')
base = 'https://tensorarchitect-missions.cxs503.workers.dev'
out = Path(args.output)
out.mkdir(parents=True, exist_ok=True)

def call(path, method='GET', body=None, scope=None):
    headers = {'Authorization': 'Bearer ' + token, 'X-Mission-Owner-Scope': scope or args.scope}
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode()
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=120) as response:
            content = response.read(16 * 1024 * 1024 + 1)
            assert len(content) <= 16 * 1024 * 1024
            return response.status, content, response.headers.get('content-type')
    except urllib.error.HTTPError as error:
        return error.code, error.read(100000), error.headers.get('content-type')

def api(path, method='GET', body=None, scope=None):
    status, data, _ = call(path, method, body, scope)
    try:
        value = json.loads(data)
    except ValueError:
        raise RuntimeError('Upstream returned non-JSON HTTP ' + str(status) + ': ' + data.decode(errors='replace').replace(token, '[redacted]')[:400])
    if status >= 400:
        raise RuntimeError(json.dumps({'status': status, 'error': value.get('error')}, ensure_ascii=False))
    return value

status = api('/api/missions/status')
print(json.dumps({'capabilities': status}, ensure_ascii=False), flush=True)
if args.mode == 'status':
    raise SystemExit(0)
if args.mode == 'create':
    project = json.loads((root / 'examples/courtyard-learning-centre.tensorarchitect-building.json').read_text())
    created = api('/api/missions', 'POST', {'title': '云端验收 · 庭院学习中心 AI 设计任务', 'brief': '保留两层四翼建筑、24间普通教室和6间专用教室的数量及面积。改善教学空间实际外窗及室内公共交通，给出三个不同的空间组织，真实检查修复并保留未解问题。', 'project': project, 'idempotencyKey': 'qa-' + str(uuid.uuid4()), 'budget': {'maxModelCalls': 6, 'maxRounds': 3, 'maxRepairPasses': 2, 'maxRenderJobs': 1, 'maxTensorJobs': 1}})
    mission = created['mission']
    (out / 'mission-id.txt').write_text(mission['id'])
    print(json.dumps({'created': mission['id'], 'status': mission['status'], 'revision': mission['revision']}, ensure_ascii=False), flush=True)
    # No browser or GET request keeps this execution alive.
    time.sleep(20)
else:
    mission_id = args.mission or (out / 'mission-id.txt').read_text().strip()
    mission = api('/api/missions/' + mission_id)['mission']
    if args.mode == 'resume':
        mission = api('/api/missions/' + mission_id + '/control', 'POST', {'action': 'resume', 'expectedRevision': mission['revision']})['mission']
    if args.mode == 'feedback':
        parent = min((c for c in mission['candidates'] if c.get('project')), key=lambda c: c['evaluation']['counts']['fail'])
        mission = api('/api/missions/' + mission_id + '/feedback', 'POST', {'candidateId': parent['id'], 'text': '保留数量与面积，适当加宽公共走道到2.6米，改善教室比例；明确哪些交通连接仍未解决。', 'expectedRevision': mission['revision']})['mission']
previous = None
for index in range(80):
    mission = api('/api/missions/' + mission['id'])['mission']
    summary = {'id': mission['id'], 'status': mission['status'], 'stage': mission['stage'], 'revision': mission['revision'], 'candidates': len(mission.get('candidates', [])), 'modelCalls': mission['budget']['consumed']['modelCalls']}
    if summary != previous:
        print(json.dumps(summary, ensure_ascii=False), flush=True)
        previous = summary
    if mission['status'] not in ['queued', 'running']:
        break
    time.sleep(4)
(out / 'mission.json').write_text(json.dumps(mission, ensure_ascii=False, indent=2) + '\n')
assert mission['status'] in ['awaiting_selection', 'completed', 'blocked'], json.dumps(mission.get('execution'), ensure_ascii=False)
assert mission.get('candidates'), 'No actual candidates produced'
assert any(run['status'] == 'completed' and run.get('executed') is True for run in mission['modelRuns']), 'No executed model run'
foreign_status, _, _ = call('/api/missions/' + mission['id'], scope='site:qa-missions-other-owner')
assert foreign_status == 404, 'Foreign actor could read a mission'
files = []
for candidate in mission['candidates']:
    if not candidate.get('project'):
        continue
    for artifact in candidate.get('artifacts', []):
        status, data, mime = call(artifact['url'])
        assert status == 200, (artifact['filename'], status)
        assert hashlib.sha256(data).hexdigest() == artifact['sha256']
        assert artifact['sourceHash'] == candidate['sourceHash']
        assert artifact['sourceRevision'] == candidate['project']['revision']
        if artifact['kind'] == 'model':
            assert hashlib.sha256(data).hexdigest() == candidate['sourceHash']
        files.append({'candidateId': candidate['id'], 'filename': artifact['filename'], 'bytes': len(data), 'sha256': artifact['sha256'], 'mime': mime})
report = {'format': 'tensorarchitect-live-mission-validation', 'schemaVersion': 1, 'actor': args.scope, 'actorType': 'synthetic service integration test', 'backend': base, 'missionId': mission['id'], 'status': mission['status'], 'revision': mission['revision'], 'round': mission['round'], 'modelRuns': mission['modelRuns'], 'foreignOwnerDenied': foreign_status == 404, 'survivedNoPollingSeconds': 20 if args.mode == 'create' else None, 'candidateSummaries': [{'id': c['id'], 'name': c['name'], 'sourceHash': c.get('sourceHash'), 'checks': c.get('evaluation', {}).get('counts'), 'metrics': c.get('metrics'), 'render': c.get('render', {}).get('status'), 'tensor': c.get('tensor', {}).get('status')} for c in mission['candidates']], 'files': files, 'engineeringApproved': False}
(out / 'validation.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'validated': True, 'missionId': mission['id'], 'revision': mission['revision'], 'round': mission['round'], 'files': len(files), 'foreignOwnerDenied': True}, ensure_ascii=False), flush=True)

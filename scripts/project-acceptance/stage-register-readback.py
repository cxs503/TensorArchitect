"""Read real registered stage drawings and the coordination IFC on disposable copies.

Require the independently retained issued ZIP digest. The normal receiver must
rebuild the register first. Neither an editable file nor a row here grants
professional approval. No program from the received bundle is executed.
"""
import argparse
from collections import Counter
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
LIMIT = 128 * 1024 * 1024
REPLAY = """
import fs from 'node:fs';
import {receiveStageDelivery} from './dist/core/project-delivery/stage-receipt.js';
const [filename,expectedSHA256] = process.argv.slice(1);
const receipt=await receiveStageDelivery(new Uint8Array(fs.readFileSync(filename)),{expectedSHA256});
console.log(JSON.stringify(receipt));
"""


def require(condition, error):
    if not condition:
        raise ValueError(error)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def unique(rows, key):
    result = {r[key]: r for r in rows}
    require(len(result) == len(rows), 'Duplicate ' + key)
    return result


def reader():
    source = Path(__file__).with_name('stage-register-geometry.py')
    spec = importlib.util.spec_from_file_location('stage_register_geometry', source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def plan(index, sheets, receipt):
    reg = index['drawingRegister']
    counts = reg['summary']
    require(reg['format'] == 'tensorarchitect-stage-drawing-register' and reg['schemaVersion'] == 1,
            'Expected a current drawing register')
    require(receipt['drawingRegister'] == dict(counts, reconstructed=True)
            and reg['engineeringApproved'] is False and reg['readyForConstruction'] is False
            and receipt['readyForConstruction'] is False and counts['dwgCount'] == 0,
            'Replayed register or release flags disagree')
    require(reg['modelSHA256'] == receipt['model']['sha256'] == index['model']['sha256']
            and reg['projectId'] == receipt['project']['id']
            and reg['workspaceSHA256'] == receipt['production']['workspaceSHA256'],
            'Project, workspace or model mismatch')
    jobs = unique(index['tasks'], 'id')
    pages = unique(sheets, 'id')
    files = unique(index['files'], 'name')
    visited, rows, probes = set(), [], {}
    types = Counter()
    uses = Counter()

    def probe(name, role, discipline=None, task=None):
        require(name in files and name not in probes, 'Missing or repeated registered file')
        require(name.lower().endswith('.ifc' if role == 'source-ifc' else '.dxf'), 'Unexpected CAD path')
        types[role] += 1
        probes[name] = dict(role=role, discipline=discipline, taskId=task and task['id'],
                            use=task and task['use'], sha256=files[name]['sha256'])

    def track(task):
        key = task['id']
        ref = jobs.pop(key)
        require(all(task[k] == ref[k] for k in ('toolId', 'discipline', 'status', 'inputSHA256', 'resultSHA256')),
                'Task provenance mismatch')
        require(task['use'] in ('current', 'diagnostic', 'independent', 'key-only', 'missing'),
                'Unknown drawing use')
        order = unique(ref['drawings'], 'id')
        for drawing in task['drawings']:
            sheet = pages.pop(drawing['id'])
            link = order.pop(drawing['id'])
            require(all(drawing[k] == sheet[k] == link[k] for k in ('dxf', 'svg'))
                    and sheet['sourceInputSHA256'] == task['inputSHA256']
                    and sheet['discipline'] == task['discipline'] and drawing['svg'] in files,
                    'Sheet and task basis disagree')
            probe(drawing['dxf'], 'task', task['discipline'], task)
            uses[task['use']] += 1
        require(not order, 'Task omits indexed drawing')
        for view in task['modelspace']:
            probe(view['dxf'], 'modelspace', task['discipline'], task)

    disciplines = unique(reg['disciplines'], 'id')
    for key, group in disciplines.items():
        mapping = unique(group['tasks'], 'id')
        for job in mapping.values():
            require(job['discipline'] == key, 'Wrong task discipline')
            track(job)
        for view in group['references']:
            require(view['discipline'] == key, 'Wrong reference discipline')
            probe(view['dxf'], 'reference', key)
        for item in group['deliverables']:
            refs = item['taskIds']
            require(len(set(refs)) == len(refs) and
                    all(t in mapping and mapping[t]['use'] == 'current' for t in refs),
                    'Non-current task credited to family')
            projection = item['id'] == 'architecture-geometry' or item['id'].endswith('-drawings')
            status = 'partial' if refs else 'reference-only' if projection and group['references'] else 'missing'
            require(item['status'] == status, 'Family status changed')
            rows.append(dict(discipline=key, label=group['label'], id=item['id'], title=item['title'],
                             status=status, taskIds=refs,
                             taskDXF=[d['dxf'] for t in refs for d in mapping[t]['drawings']]))
    for task in reg['otherTasks']:
        require(task['discipline'] not in disciplines, 'Commission mismatch')
        track(task)
    require(not pages and not jobs, 'Unaccounted sheets or tasks')
    unique(rows, 'id')
    coord = reg['coordination']
    require(coord and coord['sourceIFC'], 'A frozen primary coordination model is required')
    for view in coord['sheets']:
        probe(view['dxf'], 'coordination')
    source = coord['sourceIFC']
    candidates = [m for m in index['models'] if m['role'] == 'source-model-coordination'
                  and m['name'].lower().endswith('.ifc')]
    require(len(candidates) == 1 and candidates[0]['name'] == source
            and candidates[0]['sha256'] == files[source]['sha256'], 'Primary IFC basis mismatch')
    probe(source, 'source-ifc')
    totals = dict(disciplineCount=len(disciplines), deliverableCount=len(rows), sourceIFCCount=1,
                  missingDeliverableCount=sum(r['status'] == 'missing' for r in rows),
                  referenceOnlyDeliverableCount=sum(r['status'] == 'reference-only' for r in rows),
                  taskDrawingCount=types['task'], referenceDrawingCount=types['reference'],
                  coordinationDrawingCount=types['coordination'], modelspaceDrawingCount=types['modelspace'],
                  independentDrawingCount=uses['independent'], diagnosticDrawingCount=uses['diagnostic'],
                  currentDrawingCount=uses['current'], keyOnlyDrawingCount=uses['key-only'])
    require(all(counts[k] == n for k, n in totals.items()), 'Register totals disagree')
    return rows, probes


def inspect(path, expected):
    require(re.fullmatch('[a-f0-9]{64}', expected) and 0 < path.stat().st_size <= LIMIT,
            'Issued SHA-256 and a stage ZIP within 128 MiB required')
    with path.open('rb') as handle:
        data = handle.read(LIMIT + 1)
    require(len(data) <= LIMIT and digest(data) == expected, 'Issued digest mismatch')
    with tempfile.TemporaryDirectory() as folder, zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        require(len(entries) <= 8192 and len({i.filename for i in entries}) == len(entries)
                and all(i.compress_type == zipfile.ZIP_STORED for i in entries)
                and sum(i.file_size for i in entries) <= LIMIT, 'Expected unique, bounded stage members')
        # The platform's reader owns path validation, logical replay and byte reconstruction.
        copy = Path(folder) / 'stage.zip'
        copy.write_bytes(data)
        p = subprocess.run(['node', '--input-type=module', '-e', REPLAY, str(copy), expected], cwd=ROOT,
                           text=True, capture_output=True, timeout=300)
        require(p.returncode == 0, 'Platform stage replay failed ' + p.stderr[-700:])
        receipt = json.loads(p.stdout)
        require(receipt['archiveSHA256'] == expected and receipt['verification'] == 'matched-issued-archive',
                'Missing issued receipt')
        index = json.loads(archive.read('delivery-index.json'))
        rows, probes = plan(index, json.loads(archive.read('drawing-index.json')), receipt)
        native = reader()
        for number, (name, record) in enumerate(probes.items()):
            raw = archive.read(name)
            require(digest(raw) == record['sha256'], 'Indexed CAD digest mismatch')
            is_ifc = record['role'] == 'source-ifc'
            with tempfile.TemporaryDirectory(dir=folder) as work:
                local = Path(work) / (str(number) + ('.ifc' if is_ifc else '.dxf'))
                local.write_bytes(raw)
                result = (native.check_ifc if is_ifc else native.check_dxf)(local)
                require(result['editedReadback'] is True and digest(local.read_bytes()) == record['sha256'],
                        'Geometry readback failed or input changed')
                record['readback'] = result
    require(path.stat().st_size == len(data) and digest(path.read_bytes()) == expected, 'Source changed')
    return dict(format='tensorarchitect-stage-register-readback', schemaVersion=1, archiveSHA256=expected,
                modelSHA256=index['model']['sha256'], summary=index['drawingRegister']['summary'],
                families=rows, files=probes, registeredDXF=len(probes)-1, primaryIFC=1,
                excludes=['non-register attachments', 'native DWG', 'GUI editing', 'design approval'],
                engineeringApproved=False, readyForConstruction=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--expected-sha256', required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    checked = inspect(args.archive, args.expected_sha256)
    text = json.dumps(checked, ensure_ascii=False, allow_nan=False, indent=2)
    with args.out.open('x', encoding='utf8') as output:
        output.write(text + '\n')
    print(json.dumps({k: checked[k] for k in ('archiveSHA256', 'registeredDXF', 'primaryIFC', 'readyForConstruction')}))

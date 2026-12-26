"""Independent receiving regression on the actual ten-discipline synthetic export."""
from copy import deepcopy
from hashlib import sha256
import io
import json
from pathlib import Path
import runpy
import sys
import tempfile
from zipfile import ZipFile, ZIP_STORED

MODULE = Path(__file__).resolve().parents[2] / 'scripts/project-acceptance/stage-register-readback.py'
ops = runpy.run_path(str(MODULE))


def reject(call, reason):
    try:
        call()
    except ValueError as error:
        if reason in str(error):
            return
        raise
    raise AssertionError('Accepted ' + reason)


def check(directory):
    path = directory / 'ten.zip'
    receipt = json.loads((directory / 'ten-receipt.json').read_bytes())
    issued = receipt['archiveSHA256']
    result = ops['inspect'](path, issued)
    assert result['primaryIFC'] == 1 and len(result['families']) == 33
    assert {row['status'] for row in result['families']} == {'missing', 'partial', 'reference-only'}
    check_rows = list(result['files'].values())
    summary = receipt['drawingRegister']
    assert result['registeredDXF'] == sum(summary[k+'DrawingCount'] for k in
                                         ('task', 'reference', 'coordination', 'modelspace'))
    assert all(row['readback']['editedReadback'] and row['readback']['sourceUnchanged'] for row in check_rows)
    assert sum(row['role'] == 'task' and row['use'] == 'independent'
               for row in check_rows) == summary['independentDrawingCount'] > 0
    assert len({r['discipline'] for r in check_rows if r['role'] == 'task'}) == 10
    assert not result['readyForConstruction'] and not result['engineeringApproved']
    with ZipFile(path) as z:
        index = json.loads(z.read('delivery-index.json'))
        sheets = json.loads(z.read('drawing-index.json'))
    # Probe the independent checks even if a modified package would already
    # have failed earlier at normal platform receipt.
    reject(lambda: ops['inspect'](path, '0'*64), 'Issued digest')
    broken = deepcopy(index)
    discipline = next(d for d in broken['drawingRegister']['disciplines']
                      if any(t['use'] == 'independent' for t in d['tasks']))
    task = next(t for t in discipline['tasks'] if t['use'] == 'independent')
    discipline['deliverables'][0].update(taskIds=[task['id']], status='partial')
    reject(lambda: ops['plan'](broken, sheets, receipt), 'Non-current')
    broken = deepcopy(index)
    broken['drawingRegister']['coordination']['sourceIFC'] = next(
        m['name'] for m in index['models']
        if m['role'] == 'task-generated-separate-model' and m['name'].endswith('.ifc'))
    reject(lambda: ops['plan'](broken, sheets, receipt), 'Primary IFC')
    broken = deepcopy(index)
    views = broken['drawingRegister']['coordination']['sheets']
    views[1]['dxf'] = views[0]['dxf']
    reject(lambda: ops['plan'](broken, sheets, receipt), 'repeated registered')
    reject(lambda: ops['plan'](index, sheets + sheets[:1], receipt), 'Duplicate')
    reject(lambda: ops['plan'](index, [dict(sheets[0], sourceInputSHA256='f'*64)] + sheets[1:], receipt),
           'Sheet and task')
    with tempfile.TemporaryDirectory() as work:
        # A completely reissued archive with a damaged drawing needs rebinding checks.
        data = io.BytesIO()
        with ZipFile(path) as source, ZipFile(data, 'w', ZIP_STORED) as target:
            for name in source.namelist():
                raw = source.read(name)
                target.writestr(name, raw + (b' ' if name == sheets[0]['dxf'] else b''))
        bad = Path(work) / 'broken.zip'
        bad.write_bytes(data.getvalue())
        reject(lambda: ops['inspect'](bad, sha256(data.getvalue()).hexdigest()), 'Platform stage replay')
    assert sha256(path.read_bytes()).hexdigest() == issued
    print(json.dumps(dict(dxf=result['registeredDXF'], primaryIFC=1, rejections=7,
                          approved=result['engineeringApproved'])))


if __name__ == '__main__':
    check(Path(sys.argv[1]))

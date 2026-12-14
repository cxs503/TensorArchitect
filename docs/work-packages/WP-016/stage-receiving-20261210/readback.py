"""Independently open the issued files, downloaded technical receipts and synthetic room sections."""
import hashlib
import io
import json
import math
import sys
from pathlib import Path
from zipfile import ZipFile

import ezdxf
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def close(a, b):
    assert math.isclose(a, b, abs_tol=1e-7, rel_tol=1e-12), (a, b)


def room_section(archive, execution, sheets):
    settings = ifcopenshell.geom.settings()
    settings.set('use-world-coords', True)
    model = ifcopenshell.file.from_string(archive.read('bim-and-coordination/model-and-coordination/model.ifc').decode())
    room, = [space for space in model.by_type('IfcSpace') if space.Name == 'ROOM1']
    shape = ifcopenshell.geom.create_shape(settings, room)
    vertices = ifcopenshell.util.shape.get_vertices(shape.geometry)
    low, high = vertices.min(axis=0), vertices.max(axis=0)
    width, depth = (high - low)[:2]
    close(width, 6)
    close(depth, 4)
    selection, = execution['input']['horizontalFinish']['selections']
    section, = [s for s in sheets if any(r.get('diagramId') == 'finish-elevations' for r in s['sourceReferences'])]
    ref, = section['sourceReferences']
    dxf = ezdxf.read(io.StringIO(archive.read(section['dxf']).decode('utf-8-sig')))
    assert dxf.header['$INSUNITS'] == 4 and not dxf.audit().errors
    lines = [line for line in dxf.modelspace().query('LINE') if line.dxf.layer == 'TA_GEOMETRY']
    assert len(lines) == 2
    for line in lines:
        close(line.dxf.end.y, line.dxf.start.y)
        close((line.dxf.end.x - line.dxf.start.x)*ref['scale']/1000, width)
    clear = abs(lines[0].dxf.start.y - lines[1].dxf.start.y)*ref['scale']/1000
    floor = selection['floor']['offsetM']
    ceiling = selection['ceiling']['offsetM']
    close(clear, ceiling-floor)
    close(ref['sourceOrigin'][1], low[2]+floor)
    close(ref['dimensions'][0]['lengthMm'], clear*1000)
    results = execution['result']['results']
    actual, = results['rooms']
    close(actual['clearHeightM'], clear)
    close(actual['marginM'], clear-selection['requiredClearHeightM'])
    subtotal = 0
    for face in ('floor','ceiling'):
        surface = selection[face]
        area = width*depth - sum(x['width']*x['depth'] for x in surface['exclusions'])
        subtotal += area*surface['rate']['value']
    close(subtotal, results['selectedScopeTotal'])
    return dict(spaceGUID=room.GlobalId, widthM=float(width), depthM=float(depth), floorOffsetM=floor,
                ceilingOffsetM=ceiling, requiredHeightM=selection['requiredClearHeightM'], clearHeightM=round(clear,6),
                marginM=round(actual['marginM'],6), targetStatus=actual['heightStatus'], selectedSubtotalCNY=round(float(subtotal),2))


def verify(output, historical):
    records = json.loads((output/'issued.json').read_bytes())
    old = json.loads((historical/'sources.json').read_bytes())
    rows = []
    for row in records + old:
        new = row in records
        path = (output if new else historical)/row['file']
        receipt = json.loads((output/(path.stem+'.receipt.json')).read_bytes())
        assert sha(path.read_bytes()) == row['sha256'] == receipt['expectedSHA256'] == receipt['archiveSHA256']
        assert not receipt['professionalReceipt'] and not receipt['engineeringApproved']
        with ZipFile(path) as z:
            assert z.testzip() is None
            def read(name):
                return json.loads(z.read(name))
            def check_file(item):
                raw = z.read(item['name'])
                assert sha(raw) == item['sha256'] and len(raw) == item['bytes']
            manifest, baseline = read('manifest.json'), read('project-baseline.json')
            index, report, sheets = read('delivery-index.json'), read('production-report.json'), read('drawing-index.json')
            assert len(z.infolist()) == receipt['memberCount'] == len(manifest['files'])+1
            assert set(z.namelist()) == {'manifest.json', *(f['name'] for f in manifest['files'])}
            for item in manifest['files']:
                check_file(item)
            assert sha(z.read('project-baseline.json')) == receipt['baselineSHA256'] == index['baselineSHA256']
            assert all(baseline[k] == receipt[k] == index[k] for k in ['project','model','production'])
            assert manifest['workspaceSHA256'] == report['workspaceSHA256'] == baseline['production']['workspaceSHA256']
            assert index['project']['id'] == row['project'] and receipt['reviews'] == report['reviews']
            assert len(sheets) == receipt['drawingCount']
            for item in receipt['models']:
                check_file(item)
            executions = {}
            for task, entry in zip(receipt['tasks'], index['tasks'], strict=True):
                execution = read(entry['execution'])
                executions[task['id']] = execution
                assert execution in report['tasks'] and task['inputSHA256'] == execution['inputSHA256']
                assert task['resultSHA256'] == execution['resultSHA256'] and task['status'] == execution['status']
                if task['calculationBook']:
                    check_file(task['calculationBook'])
                for d in task['drawings']:
                    check_file(d['dxf'])
                    check_file(d['svg'])
            result = dict(file=path.name, archiveSHA256=row['sha256'], members=receipt['memberCount'], drawings=len(sheets),
                          frozenRevision=baseline['production']['revision'], indexedReviews=receipt['indexedReviews'])
            if new:
                task, = executions.values()
                result.update(room=room_section(z,task,sheets),taskStatus=task['status'],sourceModel=baseline['model']['sha256'],
                              resultSHA256=task['resultSHA256'],spaceModelRevision=baseline['model']['revision'])
            rows.append(result)
    a,b=rows[:2]
    assert a['sourceModel'] == b['sourceModel'] and a['room']['spaceGUID'] == b['room']['spaceGUID']
    assert a['resultSHA256'] != b['resultSHA256']
    close(a['room']['marginM'],.05)
    close(b['room']['marginM'],-.01)
    assert len(rows)==14
    return dict(packages=rows, totalMembers=sum(r['members'] for r in rows), totalDrawings=sum(r['drawings'] for r in rows),
                legacyWithoutIndexedReviews=sum(not r['indexedReviews'] for r in rows), professionalReceipt=False)


if __name__=='__main__':
    print(json.dumps(verify(*map(Path,sys.argv[1:3])),indent=2,ensure_ascii=False))

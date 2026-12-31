"""Audit rectangular authored architecture schedules in a production ZIP (not approval)."""
import argparse
import copy
import csv
import hashlib
import io
import json
import math
import zipfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique(rows):
    ids = {row['id']: row for row in rows}
    require(len(ids) == len(rows), 'duplicate object ID')
    return ids


def near(a, b):
    return math.isclose(a, b, rel_tol=1e-10, abs_tol=1e-8)


def audit(project, execution, sheets):
    require(execution['input']['project'] == project, 'stale model input')
    result = execution['result']
    values = result['results']
    require(values['projectId'] == project['id'] and values['projectRevision'] == project['revision'], 'stale result revision')
    require(result['engineeringApproved'] is False and result['readyForConstruction'] is False, 'unexpected approval')
    levels, walls = unique(project['levels']), unique(project['walls'])
    spaces, openings = unique(project['spaces']), unique(project['openings'])
    tables = unique(result['tables'])
    for key, objects in [('rooms', spaces), ('openings', openings)]:
        rows = unique(values[key])
        require(rows.keys() == objects.keys(), 'object coverage mismatch: ' + key)
        require(tables[key]['rows'] == values[key], 'result/table mismatch: ' + key)
        for oid, obj in objects.items():
            row = rows[oid]
            if key == 'rooms':
                require(not any(k in obj for k in ('profile', 'holes', 'polygon')), 'unsupported nonrectangular space')
                level = levels[obj['levelId']]
                require(row['levelId'] == level['id'] and near(row['areaM2'], obj['width'] * obj['depth']) and near(row['modelStructuralClearHeightM'], level['height'] - level['slabThickness']), 'room geometry mismatch: ' + oid)
            else:
                require(row['levelId'] == walls[obj['wallId']]['levelId'] and row['kind'] == obj['kind'] and near(row['widthM'], obj['width']) and near(row['heightM'], obj['height']) and near(row['openingAreaM2'], obj['width'] * obj['height']), 'opening geometry mismatch: ' + oid)
        segments = set()
        for sheet in sheets:
            require(sheet['sourceInputSHA256'] == execution['inputSHA256'], 'wrong drawing source')
            for ref in sheet['sourceReferences']:
                if ref.get('tableId') != key:
                    continue
                i, start, count = ref['rowIndex'], ref['lineStart'], ref['lineCount']
                require(0 <= i < len(rows) and start >= 0 and count > 0, 'invalid row reference')
                for j in range(start, start + count):
                    require((i, j) not in segments, 'duplicate drawing row segment')
                    segments.add((i, j))
        require({i for i, j in segments} == set(range(len(rows))) and all((i, 0) in segments for i in range(len(rows))), 'missing drawing row')
    return {'rooms': len(spaces), 'openings': len(openings), 'sheets': len(sheets)}


def run(path, prefix):
    with zipfile.ZipFile(path) as z:
        prefix = prefix.rstrip('/') + '/' if prefix else ''
        manifest = json.loads(z.read(prefix + 'manifest.json'))
        files = {f['name']: f for f in manifest['files']}
        def read(name):
            data = z.read(prefix + name)
            require(files[name]['sha256'] == hashlib.sha256(data).hexdigest() and files[name]['bytes'] == len(data), 'file digest mismatch: ' + name)
            return data
        def load(name):
            return json.loads(read(name))
        workspace = load('design-production.json')
        project = workspace['project']
        index = load('drawing-index.json')
        report = {'architecture': [], 'finish': [], 'associations': {}}
        for task in workspace['tasks']:
            folder = 'tasks/' + task['id'] + '/'
            if folder + 'execution.json' not in files:
                continue
            e = load(folder + 'execution.json')
            association = e['association']
            report['associations'][association] = report['associations'].get(association, 0) + 1
            if task['toolId'] == 'interiors.finishes':
                rooms = e['input']['rooms']
                ids = unique(project['spaces'])
                report['finish'].append({'task': task['id'], 'inputRooms': len(rooms), 'modelRoomReferences': sum(r.get('spaceId') in ids for r in rooms), 'association': association})
            if task['toolId'] != 'architecture.schedules':
                continue
            require(load(folder + 'resolved-input.json') == e['input'], 'resolved input mismatch')
            sheets = [s for s in index if s['taskId'] == task['id']]
            for s in sheets:
                read(s['dxf']); read(s['svg'])
            counts = audit(project, e, sheets)
            for table in e['result']['tables']:
                if table['id'] not in ('rooms', 'openings'):
                    continue
                rows = list(csv.reader(io.StringIO(read(folder + 'tables/' + table['id'] + '.csv').decode('utf-8-sig'))))
                require(len(rows) == len(table['rows']) + 1 and [r[0] for r in rows[1:]] == [r['id'] for r in table['rows']], 'CSV object order mismatch')
            rejected = 0
            for mode in ('stale', 'duplicate', 'missing', 'drawing-source', 'drawing-row', 'opening-width'):
                a, b, c = copy.deepcopy((project, e, sheets))
                if mode == 'stale': a['revision'] += 1
                elif mode == 'duplicate': b['result']['results']['rooms'].append(b['result']['results']['rooms'][0])
                elif mode == 'missing': b['result']['results']['openings'].pop()
                elif mode == 'drawing-source': c[0]['sourceInputSHA256'] = '0' * 64
                elif mode == 'drawing-row': c[0]['sourceReferences'][0]['rowIndex'] = -1
                else:
                    b['result']['results']['openings'][0]['widthM'] += 0.1
                    next(t for t in b['result']['tables'] if t['id'] == 'openings')['rows'][0]['widthM'] += 0.1
                try:
                    audit(a, b, c)
                except ValueError:
                    rejected += 1
                else:
                    raise ValueError('negative accepted: ' + mode)
            report['architecture'].append({'task': task['id'], **counts, 'negativeRejected': rejected})
        require(report['architecture'], 'no architecture schedules audited')
        return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('zip')
    parser.add_argument('--prefix', default='')
    args = parser.parse_args()
    print(json.dumps(run(args.zip, args.prefix), ensure_ascii=False, indent=2))

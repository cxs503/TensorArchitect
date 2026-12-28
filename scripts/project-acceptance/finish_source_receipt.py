"""Read-only source-index audit for issued selected-room finish archives.
Run in addition to the independent CAD receiver; not a professional approval.
"""
import argparse
import csv
import hashlib
import io
import json
import math
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path
from xml.etree import ElementTree as ET


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def index(items, key):
    out = {}
    for item in items:
        k = key(item)
        require(k not in out, 'duplicate source identity')
        out[k] = item
    return out


def cell(value, text):
    if value is None:
        return text == ''
    if type(value) in (int, float):
        try:
            return math.isfinite(value) and Decimal(text) == Decimal(str(value))
        except InvalidOperation:
            return False
    return isinstance(value, str) and value == text


def read_table(z, name, keys, rows):
    actual = list(csv.reader(io.StringIO(z.read(name).decode('utf-8-sig'), newline='')))
    require(actual and actual[0] == keys and len(actual) == len(rows) + 1,
            'table shape mismatch: ' + name)
    for vals, row in zip(actual[1:], rows):
        require(len(vals) == len(keys) and all(cell(row.get(k), v) for k, v in zip(keys, vals)),
                'table value mismatch: ' + name)


def same_amount(actual, expected):
    return actual is None if expected is None else (type(actual) in (int, float) and
            math.isfinite(actual) and math.isclose(actual, expected, rel_tol=1e-12, abs_tol=1e-7))


def amount_summary(lines):
    amounts = []
    missing = False
    for line in lines:
        rate, area, amount = line['rate'], line['areaM2'], line['amount']
        require(type(area) in (int, float) and math.isfinite(area) and area >= 0, 'invalid area')
        if rate is None:
            require(amount is None, 'missing rate treated as price')
            missing = True
        else:
            value = rate['value']
            require(type(value) in (int, float) and math.isfinite(value) and value >= 0 and
                    same_amount(amount, area * value), 'quantity/rate amount mismatch')
            amounts.append(amount)
    known = math.fsum(amounts)
    return known, None if missing else known


def audit_sources(path, archive_sha, project_sha, input_sha):
    raw = Path(path).read_bytes()
    require(sha(raw) == archive_sha, 'archive digest mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        m = json.loads(z.read('manifest.json'))
        a = m['association']
        require(a['projectSHA256'] == project_sha and a['inputSHA256'] == input_sha,
                'source or input mismatch')
        files = index(m['files'], lambda f: f['name'])
        require(len(z.namelist()) == len(set(z.namelist())) and
                set(z.namelist()) == set(files) | {'manifest.json'} and 'manifest.json' not in files,
                'member mismatch')
        for name, f in files.items():
            require(sha(z.read(name)) == f['sha256'], 'member digest mismatch')
        p = json.loads(z.read('production-result.json'))
        identity = ('projectId', 'projectRevision', 'projectSHA256', 'currency')
        require(all(a[k] == p[k] for k in identity) and m['levels'] == p['levels'] and
                m['knownSubtotal'] == p['knownSubtotal'] and m['selectedTotal'] == p['total'],
                'production association mismatch')
        for record in (m, p):
            require(record['engineeringApproved'] is False and record['readyForConstruction'] is False
                    and record['wholeProjectBudget'] is None, 'not selected draft')
        rooms = index(p['rooms'], lambda r: r['spaceId'])
        budgets = index(p['budgets'], lambda b: b['spaceId'])
        require(set(rooms) == set(budgets), 'budget room mismatch')
        sheets = index(m['sheets'], lambda s: s['sheetId'])
        levels = index(p['levels'], lambda l: (l['buildingId'], l['levelId']))
        selected = index([{'spaceId': s, 'level': k} for k, l in levels.items()
                          for s in l['selectedRoomIds']], lambda r: r['spaceId'])
        require(set(selected) == set(rooms), 'selected room mismatch')
        require({s['spaceId'] for s in sheets.values()} == set(rooms), 'sheet room coverage mismatch')
        counts = {'rooms': len(rooms), 'sheets': len(sheets), 'tables': 0, 'diagrams': 0, 'sourceCells': 0}
        for sid, room in rooms.items():
            result = room['result']
            r = result['results']
            require(result['toolId'] == 'interiors.finishes' and all(a[k] == r[k] for k in identity),
                    'room result version mismatch')
            model_room = r['rooms']
            require(len(model_room) == 1 and model_room[0]['spaceId'] == sid, 'room result identity mismatch')
            b, l = selected[sid]['level']
            require((model_room[0]['buildingId'], model_room[0]['levelId']) == (b, l), 'room level mismatch')
            require(r['combinedFinishBudget'] == {k: v for k, v in budgets[sid].items() if k != 'spaceId'},
                    'room budget mismatch')
            h = amount_summary(r['lines'])
            w = amount_summary(r['wallFinish']['quantities'])
            budget = budgets[sid]
            total = None if h[1] is None or w[1] is None else h[1] + w[1]
            require(all(same_amount(budget[k], v) for k, v in
                        [('knownSubtotal', h[0] + w[0]), ('total', total), ('horizontalTotal', h[1]), ('wallTotal', w[1])]),
                    'room quantity budget mismatch')
            task = 'finish-' + sha(json.dumps([b, l, sid], ensure_ascii=False, separators=(',', ':')).encode())
            tables = index(result['tables'], lambda t: t['id'])
            diagrams = index(result['diagrams'], lambda d: d['id'])
            expected = set()
            for tid, table in tables.items():
                keys = [c['key'] for c in table['columns']]
                require(len(keys) == len(set(keys)), 'duplicate column')
                read_table(z, 'tables/' + task + '-' + tid + '.csv', keys, table['rows'])
                expected.update((tid, i, k) for i in range(len(table['rows'])) for k in keys)
            seen, seen_diagrams = set(), set()
            for sheet in (s for s in sheets.values() if s['spaceId'] == sid):
                require((sheet['buildingId'], sheet['levelId']) == (b, l) and
                        sheet['sheetId'].startswith(task + '-'), 'sheet room association mismatch')
                meta = json.loads(ET.fromstring(z.read(sheet['svg'])).findtext('{http://www.w3.org/2000/svg}metadata'))
                require(meta['id'] == sheet['sheetId'] and meta['taskId'] == task and
                        meta['sourceInputSHA256'] == input_sha and meta['sourceReferences'] == sheet['sourceReferences'],
                        'sheet source metadata mismatch')
                require(sheet['sourceReferences'], 'empty sheet source references')
                for ref in sheet['sourceReferences']:
                    if 'tableId' in ref:
                        tid, i, keys = ref['tableId'], ref['rowIndex'], ref['columnKeys']
                        require(type(i) is int and keys and len(keys) == len(set(keys)) and
                                all((tid, i, k) in expected for k in keys), 'unresolved table reference')
                        seen.update((tid, i, k) for k in keys)
                    else:
                        did = ref['diagramId']
                        require(did in diagrams and did not in seen_diagrams, 'unresolved or duplicate diagram')
                        d = diagrams[did]
                        require(ref['sourceUnit'] == d['units'] and ref['sourceLineCount'] == len(d.get('lines', [])) and
                                ref['sourceCircleCount'] == len(d.get('circles', [])) and ref['notes'] == d.get('notes', []),
                                'diagram source mismatch')
                        seen_diagrams.add(did)
            require(seen == expected and seen_diagrams == set(diagrams), 'incomplete sheet source coverage')
            counts['tables'] += len(tables)
            counts['diagrams'] += len(diagrams)
            counts['sourceCells'] += len(seen)
        read_table(z, 'room-budget.csv', ['buildingId', 'levelId', 'spaceId', 'knownSubtotal', 'total', 'currency'],
                   [dict(budget, buildingId=selected[sid]['level'][0], levelId=selected[sid]['level'][1])
                    for sid, budget in budgets.items()])
        for row in p['levels']:
            require(set(row['selectedRoomIds']).isdisjoint(row['unselectedRoomIds']), 'room coverage conflict')
            items = [budgets[s] for s in row['selectedRoomIds']]
            known = math.fsum(b['knownSubtotal'] for b in items)
            total = math.fsum(b['total'] for b in items) if items and all(b['total'] is not None for b in items) else None
            require(same_amount(row['knownSubtotal'], known) and same_amount(row['selectedTotal'], total), 'level budget mismatch')
        total = math.fsum(b['total'] for b in budgets.values()) if budgets and all(b['total'] is not None for b in budgets.values()) else None
        require(same_amount(p['knownSubtotal'], math.fsum(b['knownSubtotal'] for b in budgets.values())) and
                same_amount(p['total'], total), 'selected budget mismatch')
        read_table(z, 'level-budget.csv', ['buildingId', 'levelId', 'selectedRoomIds', 'unselectedRoomIds',
                   'knownSubtotal', 'selectedTotal', 'currency'],
                   [dict(row, currency=a['currency'], **{k: json.dumps(row[k], ensure_ascii=False, separators=(',', ':'))
                    for k in ('selectedRoomIds', 'unselectedRoomIds')}) for row in p['levels']])
    require(sha(Path(path).read_bytes()) == archive_sha, 'original changed')
    return dict(counts, association=a, archiveSHA256=archive_sha, engineeringApproved=False,
                readyForConstruction=False, wholeProjectBudget=None, scope='internal source index only')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    for arg in ('archive-sha', 'project-sha', 'input-sha'):
        parser.add_argument('--' + arg, required=True)
    args = parser.parse_args()
    print(json.dumps(audit_sources(args.archive, args.archive_sha, args.project_sha, args.input_sha), indent=2))

#!/usr/bin/env python3
"""Independent stdlib reader of the actual annual production archive and tables."""
import argparse
import csv
import hashlib
from html.parser import HTMLParser
import io
import json
from pathlib import Path, PurePosixPath
import posixpath
import zipfile


class BookParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = []
        self.table_rows = []
        self.current_table = None

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            self.links.extend(value for key, value in attrs if key == 'href')
        if tag == 'table':
            self.current_table = 0
        if tag == 'tr' and self.current_table is not None:
            self.current_table += 1

    def handle_endtag(self, tag):
        if tag == 'table' and self.current_table is not None:
            self.table_rows.append(self.current_table)
            self.current_table = None


def main():
    p = argparse.ArgumentParser(); p.add_argument('--directory', required=True, type=Path); p.add_argument('--zip', required=True); p.add_argument('--output', required=True, type=Path); args = p.parse_args()
    archive = args.directory / args.zip
    checks = []

    def check(name, passed, **evidence):
        checks.append({'name': name, 'passed': bool(passed), **evidence})

    with zipfile.ZipFile(archive) as z:
        infos = z.infolist(); names = [i.filename for i in infos]; members = set(names)
        manifest = json.loads(z.read('manifest.json'))
        expected = {f['name'] for f in manifest['files']} | {'manifest.json'}
        check('ZIP members exactly match manifest and contain no duplicate or unsafe paths', len(names) == len(members) and members == expected and all(not PurePosixPath(name).is_absolute() and '..' not in PurePosixPath(name).parts for name in names), member_count=len(names), manifest_file_count=len(manifest['files']))
        crc_bad = z.testzip()
        check('independent Python ZIP CRC verifies every member', crc_bad is None, failing_member=crc_bad, checked_member_count=len(infos))
        hash_errors = []
        for f in manifest['files']:
            data = z.read(f['name'])
            if len(data) != f['bytes'] or hashlib.sha256(data).hexdigest() != f['sha256']:
                hash_errors.append(f['name'])
            disk = args.directory / 'files' / f['name']
            if not disk.is_file() or disk.read_bytes() != data:
                hash_errors.append(f['name'] + ': extracted bytes')
        check('all archived member SHA256, lengths and extracted bytes independently match', not hash_errors, errors=hash_errors, verified_manifest_files=len(manifest['files']))
        workspace = json.loads(z.read('design-production.json')); original = json.loads((args.directory / 'original-input-workspace.json').read_text())
        check('full input workspace preserved in archive', workspace == original, task_count=len(workspace['tasks']))
        execution_name = next(name for name in names if name.endswith('/execution.json'))
        stem = posixpath.dirname(execution_name); execution = json.loads(z.read(execution_name)); resolved = json.loads(z.read(stem + '/resolved-input.json'))
        check('complete original thermal and accounting inputs preserved in execution and separate input', execution['input'] == original['tasks'][0]['input'] == resolved and len(resolved['thermal']['steps']) == 8760 and len(resolved['accounting']['steps']) == 8760, interval_count=len(resolved['thermal']['steps']))
        output = execution['result']['results']; steps = output['thermal']['results']['steps']; energy_steps = output['energy']['results']['steps']
        expected_ids = ['h' + str(i) for i in range(8760)]
        check('all hourly outputs remain present, ordered and paired with energy', [s['id'] for s in steps] == expected_ids and [s['id'] for s in energy_steps] == expected_ids and all(s['hours'] == 1 for s in steps), thermal_steps=len(steps), energy_steps=len(energy_steps))
        index = json.loads(z.read(stem + '/tables-index.json')); actual_tables = execution['result']['tables']; csv_evidence = []; csv_errors = []; checked_cells = 0
        for table in index:
            actual = next(t for t in actual_tables if t['id'] == table['id']); filename = posixpath.join(stem, table['file'])
            parsed = list(csv.reader(io.StringIO(z.read(filename).decode('utf-8-sig'))))
            column_keys = [c['key'] for c in actual['columns']]
            csv_evidence.append({'id': table['id'], 'rows': len(parsed) - 1, 'columns': len(parsed[0]), 'file': filename})
            if len(parsed) != table['rowCount'] + 1 or len(parsed[0]) != len(column_keys):
                csv_errors.append(table['id'] + ': row/column count')
            for row_index, row in enumerate(parsed[1:]):
                for column_index, key in enumerate(column_keys):
                    value = actual['rows'][row_index].get(key); cell = row[column_index]; checked_cells += 1
                    if value is None:
                        matches = cell == ''
                    elif isinstance(value, bool):
                        matches = cell == str(value).lower()
                    elif isinstance(value, (int, float)):
                        matches = float(cell) == value
                    elif isinstance(value, (list, dict)):
                        matches = json.loads(cell) == value
                    else:
                        matches = cell == str(value)
                    if not matches:
                        csv_errors.append(table['id'] + ':' + str(row_index) + ':' + key)
            if table['id'] == 'thermal-period-series':
                id_col = column_keys.index('id'); heat_col = column_keys.index('deliveredHeatingKWh'); cool_col = column_keys.index('deliveredCoolingKWh')
                if [row[id_col] for row in parsed[1:]] != expected_ids:
                    csv_errors.append(table['id'] + ': ids')
                if any(float(row[heat_col]) != actual['rows'][i]['deliveredHeatingKWh'] or float(row[cool_col]) != actual['rows'][i]['deliveredCoolingKWh'] for i, row in enumerate(parsed[1:])):
                    csv_errors.append(table['id'] + ': numeric values')
        check('every CSV has all its table rows and columns; every cell matches the actual output', not csv_errors, errors=csv_errors, checked_cells=checked_cells, tables=csv_evidence)
        parser = BookParser(); book = z.read(stem + '/calculation-book.html').decode('utf-8'); parser.feed(book)
        check('HTML calculation book includes every table row including all 8760 hours', parser.table_rows == [len(t['rows']) + 1 for t in actual_tables], observed_table_rows=parser.table_rows, expected_table_rows=[len(t['rows']) + 1 for t in actual_tables])
        expected_links = {'resolved-input.json', 'execution.json', 'tables-index.json'}
        link_targets = [posixpath.normpath(posixpath.join(stem, link)) for link in parser.links if link in expected_links]
        check('HTML relative complete-data links resolve to real archived files', expected_links.issubset(set(parser.links)) and all(target in members for target in link_targets), links=parser.links, resolved_targets=link_targets)
        drawings = json.loads(z.read('drawing-index.json')); refs = [r for d in drawings for r in d.get('sourceReferences', [])]
        check('CAD includes summaries and no raw hourly paper expansion', 0 < len(drawings) < 40 and not any(r.get('tableId') == 'thermal-period-series' for r in refs) and any(r.get('tableId') == 'thermal-balance-summary' for r in refs), drawing_count=len(drawings))
        cad_errors = []
        for d in drawings:
            if d['dxf'] not in members or d['svg'] not in members:
                cad_errors.append(d['id'] + ': missing file'); continue
            dxf = z.read(d['dxf']).decode('utf-8')
            if not dxf.endswith('0\nEOF\n') or '$INSUNITS\n70\n4\n' not in dxf:
                cad_errors.append(d['id'] + ': DXF completion or millimetre unit')
        check('every indexed CAD drawing has complete millimetre DXF and SVG members', not cad_errors, errors=cad_errors, checked_drawings=len(drawings))
        check('engineering approval remains false on this data-capacity fixture', manifest['engineeringApproved'] is False and manifest['readyForConstruction'] is False and execution['result']['regulatoryComplianceChecked'] is False)
    report = {'format': 'tensorarchitect-independent-annual-delivery-artifact-validation', 'schemaVersion': 1, 'scope': 'synthetic one-room annual data-capacity archive; not actual weather/building annual verification', 'archive': {'name': archive.name, 'bytes': archive.stat().st_size, 'sha256': hashlib.sha256(archive.read_bytes()).hexdigest()}, 'checks': checks, 'passed': all(c['passed'] for c in checks), 'checkCount': len(checks), 'failureCount': sum(not c['passed'] for c in checks)}
    args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf-8'); print(json.dumps(report, indent=2, ensure_ascii=False)); return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())

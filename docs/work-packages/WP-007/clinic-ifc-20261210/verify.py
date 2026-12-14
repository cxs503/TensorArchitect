"""Check the source IFC, exported project, two COBie workbooks and the open BCF topic."""
import argparse
import hashlib
import json
import re
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape
import numpy as np
import openpyxl


def read_sheet(book, name):
    rows = iter(book[name].values)
    header = next(rows)
    return [dict(zip(header, row)) for row in rows if row[0]]


def compare_workbooks(paths, source):
    reports, unmatched = {}, []
    stages = [openpyxl.load_workbook(path, read_only=True, data_only=True) for path in paths]
    try:
        for sheet in ('Floor', 'Space', 'Component'):
            matches, missing_ids = [], []
            for stage in stages:
                rows = read_sheet(stage, sheet)
                ids = [r['ExtIdentifier'] for r in rows if re.fullmatch(r'[0-3][0-9A-Za-z_$]{21}', str(r['ExtIdentifier']))]
                assert len(ids) == len(set(ids)), f'Duplicate GUID in {sheet}'
                mapped = {r['ExtIdentifier']: r for r in rows if r['ExtIdentifier'] in source}
                assert all(source[g]['ifcClass'] == str(r['ExtObject']).upper().strip() for g, r in mapped.items())
                matches.append(mapped)
                missing_ids.append(len(rows) - len(ids))
                if sheet == 'Space':
                    unmatched.append({g for g, e in source.items() if e['ifcClass'] == 'IFCSPACE'} - mapped.keys())
            common = matches[0].keys() & matches[1].keys()
            changes = Counter(k for g in common for k, v in matches[0][g].items() if v != matches[1][g].get(k))
            reports[sheet] = {'matchedBoth': len(common), 'missingIdentifiers': missing_ids, 'changedFields': dict(changes)}
    finally:
        for stage in stages:
            stage.close()
    assert unmatched[0] == unmatched[1] and len(unmatched[0]) == 2
    assert [reports[k]['matchedBoth'] for k in ('Floor', 'Space', 'Component')] == [4, 267, 526]
    assert reports['Component']['changedFields'] == dict.fromkeys(('InstallationDate', 'SerialNumber', 'WarrantyStartDate'), 526)
    return reports, unmatched[0]


def compare_geometry(model, records):
    products = model.by_type('IfcProduct')
    assert {(p.id(), p.GlobalId, p.is_a().upper()) for p in products} == {
        (v['expressId'], v['guid'], v['ifcClass']) for v in records.values()}
    with_geometry = [p for p in products if p.Representation]
    assert {p.GlobalId for p in with_geometry} == {g for g, r in records.items() if r['mesh']}
    settings = ifcopenshell.geom.settings()
    settings.set(settings.USE_WORLD_COORDS, True)
    reader = ifcopenshell.geom.iterator(settings, model, 2, include=with_geometry)
    assert reader.initialize()
    errors = {}
    while True:
        shape = reader.get()
        actual = np.asarray(records[shape.guid]['mesh']['positions']).reshape(-1, 3)
        independent = ifcopenshell.util.shape.get_vertices(shape.geometry)
        errors[shape.guid] = max(np.abs(actual.min(axis=0) - independent.min(axis=0)).max(),
                                 np.abs(actual.max(axis=0) - independent.max(axis=0)).max())
        if not reader.next():
            break
    assert set(errors) == {p.GlobalId for p in with_geometry}
    assert max(errors.values()) <= 0.001
    return {'products': len(products), 'boundsCompared': len(errors), 'maxBboxAbsErrorM': float(max(errors.values()))}


def check_bcf(path, guids):
    with ZipFile(path) as archive:
        assert archive.testzip() is None
        markup, = [n for n in archive.namelist() if n.endswith('/markup.bcf')]
        root = ET.fromstring(archive.read(markup))
        assert root.find('Topic').get('TopicStatus') == 'open'
        target = root.find('Viewpoints')
        view = ET.fromstring(archive.read(markup.rsplit('/', 1)[0] + '/' + target.findtext('Viewpoint')))
        assert view.get('Guid') == target.get('Guid')
        assert view.find('Components/ViewSetupHints').get('SpacesVisible') == 'true'
        selected = [c.get('IfcGuid') for c in view.findall('Components/Selection/Component')]
        assert len(selected) == len(guids) and set(selected) == guids


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    folder = parser.parse_args().directory
    original = folder / 'architectural.ifc'
    digest = hashlib.sha256(original.read_bytes()).hexdigest()
    assert digest == '2ac970ce065ecac4e0c9e5f453a257169e90d0067f419b7e33533a64ef837880'
    project = json.loads((folder / 'browser-project.json').read_text(encoding='utf-8'))
    model, = [m for m in project['bim']['federation']['models'] if m['sourceSHA256'] == digest]
    records = {e['guid']: e for e in model['elements']}
    assert len(records) == len(model['elements']) == 3298
    geometry = compare_geometry(ifcopenshell.open(str(original)), records)
    sheets, guids = compare_workbooks([folder / 'design.xlsx', folder / 'handover.xlsx'], records)
    check_bcf(folder / 'clinic-space-review.bcfzip', guids)
    print(json.dumps({'geometry': geometry, 'sheets': sheets, 'openBcfSelection': sorted(guids)}, indent=2))


if __name__ == '__main__':
    main()

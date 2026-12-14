"""Read the supplied clinic reproducer with IfcOpenShell, OpenCASCADE, openpyxl and lxml."""
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape as shape
import numpy as np
import openpyxl
from lxml import etree

root = Path(sys.argv[1])
schema_dir = Path(sys.argv[2]) if len(sys.argv) > 2 else root / 'schemas'


def read(name):
    return json.loads((root / name).read_bytes())


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_model(archive, source, temp, guid):
    raw = archive.read(source['path'])
    assert digest(raw) == source['sha256'] and len(raw) == source['bytes']
    temp.write_bytes(raw)
    model = ifcopenshell.open(str(temp))
    products = {p.GlobalId: (p.id(), p.is_a()) for p in model.by_type('IfcProduct')}
    assert len(products) == len(model.by_type('IfcProduct'))
    if guid not in products:
        return products, None
    item = model.by_guid(guid)
    opts = ifcopenshell.geom.settings()
    opts.set('use-world-coords', True)
    solid = ifcopenshell.geom.create_shape(opts, item)
    return products, (shape.get_vertices(solid.geometry).copy(), shape.get_faces(solid.geometry).copy(),
                      sorted(obj.id() for obj in model.get_inverse(item)), item.Representation.id(), item.ObjectPlacement.id())


def sheet_rows(data):
    book = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=True)
    try:
        sheet = book['Component']
        sheet.reset_dimensions()
        rows = iter(sheet.values)
        names = next(rows)
        indices = [names.index(k) for k in ('Name', 'ExtIdentifier', 'ExtObject')]
        return [(num, *(row[i] for i in indices)) for num, row in enumerate(rows, 2) if any(v is not None for v in row)]
    finally:
        book.close()


def expected_status(guid, declared, hits, occurrences):
    if not isinstance(guid, str) or not re.fullmatch(r'[0-3][A-Za-z0-9_$]{21}', guid):
        return 'missing-valid-identifier'
    if occurrences[guid] > 1:
        return 'duplicate-sheet-identifier'
    if not hits:
        return 'absent-from-selected-ifc-products'
    if len(hits) > 1:
        return 'ambiguous-model-identifier'
    return 'unique-class-match' if declared == hits[0][2].upper() else 'class-conflict'


delta = read('model-delta.json')
guid = delta['guid']
reports = [read('review-A.json'), read('review-B.json')]
browser = read('browser.json')
assert reports[0]['projectId'] == reports[1]['projectId'] == browser['dossier']
assert [r['sourceRevision'] for r in reports] == [8, 9]
assert all(r['engineeringApproved'] is False for r in reports)
names = ['electrical-class.bcfzip', 'review-B.bcfzip', 'earlier-peer.bcfzip', 'same-time-conflict.bcfzip', 'received.bcfzip']
stages, meshes, class_conflicts = {}, {}, {}
with ZipFile(root / 'revised-intake.zip') as archive, TemporaryDirectory() as tmp:
    assert archive.testzip() is None
    with (root / 'revised-intake.zip').open('rb') as handle:
        assert hashlib.file_digest(handle, 'sha256').hexdigest() == reports[1]['sourceArchiveSHA256']
    inventory = {s['documentId']: s for s in json.loads(archive.read('source-files.json'))}
    manifest = json.loads(archive.read('manifest.json'))
    assert manifest['projectId'] == browser['dossier'] and manifest['sourceRevision'] == 9 and len(inventory) == 8
    assert set(inventory) == {s['documentId'] for r in reports for s in r['sources']}
    collections = {}
    for key, s in inventory.items():
        if s['originalName'].endswith('.ifc'):
            products, mesh = check_model(archive, s, Path(tmp) / 'current.ifc', guid)
            collections[key] = products
            if mesh:
                meshes[s['sha256']] = (products, mesh)
    for idx, report in enumerate(reports):
        assert all(inventory[s['documentId']]['sha256'] == s['sha256'] for s in report['sources'])
        lookup = defaultdict(list)
        for key, count in report['ifcProductCounts'].items():
            products = collections[key]
            assert count == len(products)
            for identifier, (step, ifc_class) in products.items():
                lookup[identifier].append((key, step, ifc_class))
        assert sum(report['ifcProductCounts'].values()) == 37800
        for label, stage in report['stages'].items():
            source = inventory[stage['documentId']]
            data = archive.read(source['path'])
            assert digest(data) == source['sha256']
            rows = sheet_rows(data)
            assert len(rows) == len(stage['rows']) == 5071
            occurrences = Counter(row[2] for row in rows)
            conflicts, totals = set(), Counter()
            for (number, name, identifier, declared), actual in zip(rows, stage['rows'], strict=True):
                declared = str(declared or '').strip().upper()
                assert (number, name, identifier, declared) == (actual['row'], actual['name'], actual['identifier'], actual['declaredClass'])
                hits = lookup[identifier]
                assert sorted(hits) == sorted((r['documentId'], r['expressId'], r['ifcClass']) for r in actual['modelMatches'])
                status = expected_status(identifier, declared, hits, occurrences)
                assert status == actual['status']
                totals[status] += 1
                if status == 'class-conflict':
                    conflicts.add(identifier)
            assert totals == stage['counts']
            stages[f"{'AB'[idx]}-{label}"] = dict(totals)
            class_conflicts[idx, label] = conflicts

old_products, old = meshes[delta['originalSHA256']]
new_products, new = meshes[delta['revisedSHA256']]
assert set(old_products) == set(new_products) and {k for k in old_products if old_products[k] != new_products[k]} == {guid}
assert old_products[guid] == (delta['oldExpressId'], delta['oldClass'])
assert new_products[guid] == (delta['newExpressId'], delta['newClass'])
assert np.array_equal(old[0], new[0]) and np.array_equal(old[1], new[1]) and old[2:] == new[2:]
assert old[2:] == (delta['sameIncomingRelationIds'], delta['representation'], delta['placement'])
for stage in ('design', 'handover'):
    a, b = [class_conflicts[i, stage] for i in (0, 1)]
    assert len(a) == 25 and len(b) == 24 and b == a - {guid}
    assert [row['identifier'] for row, new_row in zip(reports[0]['stages'][stage]['rows'], reports[1]['stages'][stage]['rows'], strict=True)
            if row['status'] != new_row['status']] == [guid]

schema_hashes = {'markup':'15e9af22065870d93ad45431147748adc5b32ef830d6dfe7b4eb10cf5e6c4441',
                 'visinfo':'ab11687511d9595fc136bcec57b4f640f0e8364d913f9b54c8dc267a13c6f247',
                 'version':'bb1d108e349423fef4a69ecc1648797e7e73a18ee994bcdf98f978a6a3adf899',
                 'project':'a1b45e394cadf076209f22ec9f2225039932f580a50cd898c14c4cb9b1c9d5d2'}
schemas = {}
for name, h in schema_hashes.items():
    data = (schema_dir / (name + '.xsd')).read_bytes()
    assert digest(data) == h
    schemas[name] = etree.XMLSchema(etree.fromstring(data))
packets, topic_id = {}, '195b2aa9-3162-5f6d-8024-7bc4c36d0abc'
for name, variant in zip(names, (0, 1, 0, 1, 1), strict=True):
    with ZipFile(root / name) as package:
        assert package.testzip() is None
        def validate(member, schema):
            node = etree.fromstring(package.read(member))
            schemas[schema].assertValid(node)
            return node
        validate('bcf.version', 'version')
        validate('project.bcfp', 'project')
        markup = validate(topic_id + '/markup.bcf', 'markup')
        topic = markup.find('Topic')
        assert topic.get('Guid') == topic_id
        if name == 'review-B.bcfzip':
            assert not topic.findall('Labels')
        (view,) = markup.findall('Viewpoints')
        model_view = validate(topic_id + '/' + view.findtext('Viewpoint'), 'visinfo')
        assert view.get('Guid') == model_view.get('Guid')
        refs = [c.get('IfcGuid') for c in model_view.findall('Components/Selection/Component')]
        assert len(refs) == len(set(refs)) and set(refs) == class_conflicts[variant, 'design'] == class_conflicts[variant, 'handover']
        assert set(refs) <= new_products.keys()
        comments = {c.get('Guid'): (c.findtext('Author'), c.findtext('Date'), c.findtext('Comment')) for c in markup.findall('Comment')}
        assert len(comments) == len(markup.findall('Comment'))
        packets[name] = (topic.get('TopicStatus'), comments, refs)

status, final_comments, refs = packets['received.bcfzip']
assert status == 'in-progress' and len(final_comments) == 3 and packets['same-time-conflict.bcfzip'][0] == 'accepted'
for parent in ('review-B.bcfzip', 'earlier-peer.bcfzip'):
    assert packets[parent][1].items() <= final_comments.items()
assert not (packets['same-time-conflict.bcfzip'][1].items() & final_comments.items())
project = read('revised-received.json')
issue, = [issue for issue in project['bim']['issues'] if issue['id'] == 'CLINIC-ELECTRICAL-CLASS']
model, = project['bim']['federation']['models']
assert model['sourceSHA256'] == delta['revisedSHA256'] and issue['status'] == status
lookup = {'IFCREF:' + model['id'] + ':' + str(e['expressId']): e['guid'] for e in model['elements']}
assert [lookup[key] for key in issue['elementIds']] == refs
assert {(c['author'], c['createdAt'], c['text']) for c in issue['comments']} == set(final_comments.values())
assert any(text.startswith('软件复核留样') for _, _, text in final_comments.values())

receipts = [read(f.name) for f in sorted(root.glob('receipt-*.json'))]
actions = ['added', 'updated', 'older-retained', 'unchanged', 'older-retained', 'conflict-retained']
codes = [[], [], ['stale-topic'], [], ['stale-topic'], ['concurrent-topic', 'conflicting-comment']]
assert len({r['documentId'] for r in receipts}) == 1
for i, (r, action, expected_codes) in enumerate(zip(receipts, actions, codes, strict=True)):
    assert r['platformProjectId'] == browser['platformProject'] and r['projectId'] == project['id']
    assert r['inputFile'] == names[[0, 1, 0, 1, 2, 3][i]]
    raw = (root / r['inputFile']).read_bytes()
    assert digest(raw) == r['inputSHA256'] and len(raw) == r['inputBytes'] and not r['engineeringApproved']
    outcome, = r['topics']
    assert outcome['topicGuid'] == topic_id and outcome['topicAction'] == action
    assert [d['code'] for d in r['diagnostics']] == expected_codes
    assert len(outcome['addedCommentIds']) == [0, 1, 0, 0, 1, 0][i]
    assert r['afterRevision'] - r['beforeRevision'] == [1, 1, 0, 0, 1, 0][i]
    assert isinstance(r['savedDocumentRevision'], int)
assert len({r['afterRevision'] for r in receipts[1:4]}) == len({r['savedDocumentRevision'] for r in receipts[1:4]}) == 1
assert project['revision'] == receipts[-1]['afterRevision'] == browser['finalRevision']
print(json.dumps({'purpose':'software revision receiving on published clinic inputs','topicGuid':topic_id,'checkedArchives':len(packets),
                  'schemaValidatedXml':len(packets)*4,'verifiedReceipts':len(receipts),'sourceRowsPerStage':5071,'stages':stages,
                  'worldVertices':len(old[0]),'worldTriangles':len(old[1]),'maxVertexDifferenceMetres':float(np.max(np.abs(old[0]-new[0]))),
                  'identicalIncomingIFCReferences':len(old[2]),'finalObjects':len(refs),'finalComments':len(final_comments),
                  'finalStatus':status,'engineeringApproved':False}, indent=2))

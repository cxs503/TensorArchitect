"""Match two COBie Component sheets to IfcProduct objects from a saved project intake archive."""
import argparse
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import date
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import tempfile
from zipfile import ZipFile

import ifcopenshell
import openpyxl

MIB = 1024 * 1024
GUID = re.compile(r'[0-3][0-9A-Za-z_$]{21}')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def file_hash(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def bounded_members(archive, count_limit, member_limit, total_limit):
    members = archive.infolist()
    require(len(members) <= count_limit and sum(x.file_size for x in members) <= total_limit,
            'Archive size or member count is outside scope')
    names = {x.filename for x in members}
    require(len(names) == len(members) and all(x.file_size <= member_limit for x in members),
            'Oversize or duplicate archive members')
    return names


def read_documents(archive):
    bounded_members(archive, 1000, 64*MIB, 192*MIB)
    def metadata(name):
        require(archive.getinfo(name).file_size <= 2*MIB, 'Oversize project metadata')
        return json.loads(archive.read(name))
    manifest, dossier, sources = map(metadata, ('manifest.json', 'project-dossier.json', 'source-files.json'))
    require(manifest['format'] == 'tensorarchitect-project-intake-archive' and manifest['version'] == 1 and
            manifest['engineeringApproved'] is False and manifest['projectId'] == dossier['id'] and
            manifest['sourceRevision'] == dossier['sourceRevision'], 'Invalid project identity or revision')
    member = {r['name']: r for r in manifest['files']}
    require(len(member) == len(manifest['files']) and set(member) == set(archive.namelist()) - {'manifest.json'},
            'Invalid project file inventory')
    require(len(sources) == len(dossier['documents']) <= 300, 'Source inventory mismatch')
    by_id = {r['documentId']: r for r in sources}
    require(len(by_id) == len(sources), 'Duplicate source document ID')
    seen = set()
    for n, doc in enumerate(dossier['documents'], 1):
        source = by_id[doc['id']]
        require(source['documentId'] not in seen, 'Duplicate dossier document ID')
        seen.add(source['documentId'])
        ext = re.search(r'(\.[a-zA-Z0-9]{1,12})$', doc['originalName'])
        expected = 'sources/%03d-%s%s' % (n, doc['sha256'][:16], ext[0].lower() if ext else '.bin')
        require(source['path'] == expected and source['originalName'] == doc['originalName'] and
                source['sha256'] == member[expected]['sha256'] == doc['sha256'] and
                source['bytes'] == member[expected]['bytes'] == doc['bytes'] == archive.getinfo(expected).file_size,
                'Invalid original source binding')
    for filename in ('source-files.json','project-dossier.json'):
        raw = archive.read(filename)
        require(len(raw) == member[filename]['bytes'] and hashlib.sha256(raw).hexdigest() == member[filename]['sha256'],
                'Project metadata digest mismatch')
    return dossier, sources


def choose(documents, selector, suffix):
    matches = [row for row in documents if row['documentId'] == selector]
    if not matches:
        matches = [row for row in documents if row['originalName'] == selector]
    require(len(matches) == 1 and matches[0]['originalName'].lower().endswith(suffix),
            'Missing or ambiguous source. Use its project document ID: ' + selector)
    return matches[0]


def verified_bytes(archive, document):
    raw = archive.read(document['path'])
    require(hashlib.sha256(raw).hexdigest() == document['sha256'], 'Original bytes differ from project digest')
    return raw


def components(raw):
    with ZipFile(BytesIO(raw)) as workbook_zip:
        bounded_members(workbook_zip, 2000, 64*MIB, 192*MIB)
    book = openpyxl.load_workbook(BytesIO(raw), read_only=True, data_only=False, keep_links=False)
    try:
        sheet = book['Component']
        # Read actual XML rows even if the producer saved an incorrect worksheet dimension.
        sheet.reset_dimensions()
        values = iter(sheet.values)
        header = next(values)
        named = [h for h in header if h is not None]
        require(len(header) <= 256 and len(set(named)) == len(named) and
                {'Name','ExtIdentifier','ExtObject'} <= set(named), 'Missing or duplicate COBie Component headers')
        result = []
        for number, row in enumerate(values, 2):
            require(number <= 100001 and len(row) <= 256, 'Component sheet exceeds supported size')
            if all(v is None for v in row):
                continue
            fields = {k: (v.isoformat() if isinstance(v, date) else v) for k,v in zip(header,row) if k is not None}
            result.append((number, fields))
        require(result, 'Empty Component sheet')
        return result
    finally:
        book.close()


def classify(rows, model_index):
    duplicates = Counter(fields.get('ExtIdentifier') for _, fields in rows)
    records, unique_rows = [], {}
    for number, fields in rows:
        guid = fields.get('ExtIdentifier')
        expected = str(fields.get('ExtObject') or '').strip().upper()
        hits = model_index.get(guid, [])
        if not isinstance(guid, str) or not GUID.fullmatch(guid):
            status = 'missing-valid-identifier'
        elif duplicates[guid] > 1:
            status = 'duplicate-sheet-identifier'
        elif not hits:
            status = 'absent-from-selected-ifc-products'
        elif len(hits) > 1:
            status = 'ambiguous-model-identifier'
        elif hits[0]['ifcClass'].upper() != expected:
            status = 'class-conflict'
        else:
            status = 'unique-class-match'
            unique_rows[guid] = (number,fields)
        records.append({'row':number,'name':fields.get('Name'),'identifier':guid,'declaredClass':expected,
                        'status':status,'modelMatches':hits})
    return records, unique_rows


@contextmanager
def project_snapshot(path):
    digest = hashlib.sha256()
    size = 0
    with path.open('rb') as source, tempfile.TemporaryFile() as frozen:
        while chunk := source.read(MIB):
            size += len(chunk)
            require(size <= 196*MIB, 'Project archive exceeds 196 MiB')
            digest.update(chunk)
            frozen.write(chunk)
        frozen.seek(0)
        with ZipFile(frozen) as archive:
            yield archive, digest.hexdigest()


def occurrence_marks(model, document_id, wanted_names, wanted_guids):
    """Read Identity Data.Mark only from properties assigned to an occurrence."""
    result = {}
    for relation in model.by_type('IfcRelDefinesByProperties'):
        definition = relation.RelatingPropertyDefinition
        definitions = definition if isinstance(definition, tuple) else (definition,)
        for pset in definitions:
            if not pset or not pset.is_a('IfcPropertySet') or pset.Name != 'Identity Data':
                continue
            marks = {prop.NominalValue.wrappedValue for prop in pset.HasProperties
                     if prop.is_a('IfcPropertySingleValue') and prop.Name == 'Mark' and prop.NominalValue
                     and isinstance(prop.NominalValue.wrappedValue, str) and prop.NominalValue.wrappedValue.strip()}
            if not marks:
                continue
            for obj in relation.RelatedObjects:
                if not obj.is_a('IfcProduct'):
                    continue
                record = result.setdefault(obj.id(), {'documentId':document_id, 'expressId':obj.id(),
                                           'ifcClass':obj.is_a(), 'identifier':obj.GlobalId, 'properties':set()})
                record['properties'].update((pset.id(), v) for v in marks)
    for record in result.values():
        if record['identifier'] in wanted_guids or any(mark in wanted_names for _,mark in record['properties']):
            yield {**record, 'properties':[{'propertySetId':pid, 'value':mark}
                                          for pid,mark in sorted(record['properties'])]}


def review_marks(records, requested, marks):
    by_id = {(m['documentId'],m['expressId']):m for m in marks}
    by_name = defaultdict(list)
    for obj in marks:
        for mark in {p['value'] for p in obj['properties']} & requested:
            by_name[mark].append(obj)
    checked = []
    for row in records:
        name = row['name']
        if name not in requested:
            continue
        sources = [by_id.get((m['documentId'],m['expressId'])) for m in row['modelMatches']]
        properties = [p for obj in sources if obj for p in obj['properties']]
        values = {p['value'] for p in properties}
        if row['status'] != 'unique-class-match':
            status = 'unresolved-identifier-or-class'
        elif not values:
            status = 'no-text-occurrence-mark'
        elif len(values) > 1:
            status = 'multiple-occurrence-marks'
        elif name not in values:
            status = 'conflicting-mark'
        elif len(by_name[name]) > 1:
            status = 'matching-mark-not-unique'
        else:
            status = 'matching-mark'
        checked.append({**row, 'occurrenceMarkStatus':status,
                        'identifierLinkedOccurrences':[m for m in sources if m],
                        'sameNameCandidates':by_name.get(name,[])})
    return {'rows':checked, 'missingNames':sorted(requested-{r['name'] for r in checked})}


def inspect(archive_path, design, handover, models, occurrence_names=()):
    requested = set(occurrence_names)
    require(len(requested) <= 100 and all(isinstance(n,str) and n.strip() and len(n)<=500 for n in requested),
            'Select up to 100 nonempty exact component names for occurrence mark checks')
    with project_snapshot(archive_path) as (archive, archive_digest), tempfile.TemporaryDirectory() as tmp:
        dossier, documents = read_documents(archive)
        stages = [choose(documents, selector, '.xlsx') for selector in (design, handover)]
        model_docs = [choose(documents, selector, '.ifc') for selector in models]
        require(model_docs and len({d['documentId'] for d in stages+model_docs}) == len(stages+model_docs),
                'Choose two distinct workbook documents and each IFC document once')
        require(len({d['sha256'] for d in model_docs}) == len(model_docs), 'Repeated identical IFC source bytes')
        stage_rows = [components(verified_bytes(archive, doc)) for doc in stages] if requested else []
        wanted_guids = {fields.get('ExtIdentifier') for rows in stage_rows for _,fields in rows
                        if fields.get('Name') in requested}
        index, product_counts, marks = defaultdict(list), {}, []
        for doc in model_docs:
            frozen = Path(tmp)/'source.ifc'
            frozen.write_bytes(verified_bytes(archive, doc))
            model = ifcopenshell.open(str(frozen))
            products = model.by_type('IfcProduct')
            product_counts[doc['documentId']] = len(products)
            for obj in products:
                if obj.GlobalId:
                    index[obj.GlobalId].append({'documentId':doc['documentId'],'expressId':obj.id(),'ifcClass':obj.is_a()})
            if requested:
                marks.extend(occurrence_marks(model, doc['documentId'], requested, wanted_guids))
            del products, model
        stages_out, matched = {}, []
        for i, (label, doc) in enumerate(zip(('design','handover'), stages)):
            rows = stage_rows[i] if requested else components(verified_bytes(archive, doc))
            records, unique = classify(rows,index)
            stages_out[label] = {'documentId':doc['documentId'],'rows':records,
                                 'counts':dict(Counter(row['status'] for row in records))}
            if requested:
                stages_out[label]['occurrenceMarkReview'] = review_marks(records, requested, marks)
            matched.append(unique)
    differences = []
    common = sorted(matched[0].keys() & matched[1].keys())
    for guid in common:
        (a, first), (b, last) = (stage[guid] for stage in matched)
        changes = {k:[first.get(k),last.get(k)] for k in sorted(first.keys()|last.keys()) if first.get(k) != last.get(k)}
        if changes:
            differences.append({'identifier':guid,'designRow':a,'handoverRow':b,'fields':changes})
    return {'format':'tensorarchitect-cobie-component-review','schemaVersion':1,'projectId':dossier['id'],
            'sourceRevision':dossier['sourceRevision'],'sourceArchiveSHA256':archive_digest,
            'readerSHA256':file_hash(Path(__file__)),'readers':{'IfcOpenShell':ifcopenshell.version,'openpyxl':openpyxl.__version__},
            'sources':stages+model_docs,'ifcProductCounts':product_counts,'stages':stages_out,
            'matchedInBoth':len(common),'changesToMatchedRows':differences,'engineeringApproved':False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--design', required=True, help='Design XLSX document ID or unique original filename')
    parser.add_argument('--handover', required=True, help='Handover XLSX document ID or unique original filename')
    parser.add_argument('--ifc', action='append', required=True, help='IFC document ID or filename; repeat per model')
    parser.add_argument('--occurrence-mark', action='append', default=[], metavar='NAME',
                        help='Check exact COBie Component.Name against occurrence Identity Data.Mark; repeat per name. '
                             'Same-name candidates are for review and do not replace GUIDs.')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    require(args.output.resolve() != args.archive.resolve(), 'Output would replace project input')
    result = inspect(args.archive, args.design, args.handover, args.ifc, args.occurrence_mark)
    with tempfile.NamedTemporaryFile(mode='w',encoding='utf-8',dir=args.output.parent,delete=False) as stream:
        temp = Path(stream.name)
        try:
            json.dump(result,stream,ensure_ascii=False,separators=(',',':'),allow_nan=False)
            stream.write('\n')
            stream.close()
            os.replace(temp,args.output)
        finally:
            temp.unlink(missing_ok=True)
    print(json.dumps({stage:r['counts'] for stage,r in result['stages'].items()}))


if __name__ == '__main__':
    main()

"""Check COBie Document rows against original files in a separately supplied O&M ZIP."""
import argparse
from collections import Counter, defaultdict
from contextlib import contextmanager
import hashlib
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import re
import stat
import tempfile
from zipfile import ZipFile

import openpyxl

spec = importlib.util.spec_from_file_location('intake_cobie', Path(__file__).with_name('cobie-component-readback.py'))
intake = importlib.util.module_from_spec(spec)
spec.loader.exec_module(intake)
MIB = intake.MIB
require = intake.require
FIELDS = ('Name', 'Category', 'ApprovalBy', 'Stage', 'SheetName', 'RowName', 'Directory', 'File')


def relative_path(value):
    if not isinstance(value, str) or not value or any(ord(c) < 32 for c in value):
        return None
    parts = value.replace('\\', '/').split('/')
    if any(not p or p in ('.', '..') or ':' in p for p in parts):
        return None
    return '/'.join(parts)


@contextmanager
def frozen_manual(path, expected):
    require(re.fullmatch(r'[0-9a-fA-F]{64}', expected), 'Expected SHA-256 of the issued O&M file is required')
    size, digest = 0, hashlib.sha256()
    with path.open('rb') as src, tempfile.TemporaryFile() as frozen:
        while block := src.read(MIB):
            size += len(block)
            require(size <= 512*MIB, 'O&M ZIP exceeds 512 MiB')
            digest.update(block)
            frozen.write(block)
        require(digest.hexdigest() == expected.lower(), 'O&M ZIP differs from the expected SHA-256')
        frozen.seek(0)
        with ZipFile(frozen) as archive:
            yield archive, {'file':path.name, 'bytes':size, 'sha256':digest.hexdigest()}


def inventory(archive):
    intake.bounded_members(archive, 5000, 128*MIB, 1024*MIB)
    result = {}
    for member in archive.infolist():
        name = member.filename.removesuffix('/') if member.is_dir() else member.filename
        require(name == relative_path(name) and not stat.S_ISLNK(member.external_attr >> 16), 'Invalid O&M archive member path or link')
        if member.is_dir():
            continue
        require(not member.flag_bits & 1, 'Encrypted O&M files are outside the supported scope')
        with archive.open(member) as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        result[name] = {'path':name, 'bytes':member.file_size, 'sha256':digest}
    return result


def table(sheet, required):
    require(sheet.max_row is not None and sheet.max_row <= 100001 and
            sheet.max_column is not None and sheet.max_column <= 128, 'Worksheet extent is outside supported scope')
    rows = iter(sheet.values)
    header = next(rows, ())
    require(all(header.count(field) == 1 for field in required), 'Missing or duplicate required columns in '+sheet.title)
    return rows, {k:header.index(k) for k in required}


def read_stage(raw, members, folded):
    with ZipFile(BytesIO(raw)) as package:
        intake.bounded_members(package, 2000, 64*MIB, 192*MIB)
    book = openpyxl.load_workbook(BytesIO(raw), read_only=True, data_only=False, keep_links=False)
    try:
        records = []
        requested = defaultdict(set)
        rows, columns = table(book['Document'], FIELDS)
        for i, cells in enumerate(rows, 2):
            if all(v is None or v == '' for v in cells):
                continue
            fields = {k:cells[j] if isinstance(cells[j],str) or cells[j] is None else str(cells[j]) for k,j in columns.items()}
            filename, directory = fields['File'], fields['Directory']
            ref = relative_path((directory + '/' if directory else '') + filename) if isinstance(filename,str) else None
            if not ref:
                status, candidates = 'invalid-reference', []
            elif ref in members:
                status, candidates = 'exact', [ref]
            else:
                candidates = folded.get(ref.casefold(), [])
                status = 'case-only' if len(candidates)==1 else 'ambiguous-case' if candidates else 'missing'
            target_sheet = (fields['SheetName'] or '').strip()
            target_key = fields['RowName']
            requested[target_sheet].add(target_key)
            records.append({'row':i,'declared':fields,'relativePath':ref,'fileStatus':status,'candidates':candidates,
                            'memberPath':candidates[0] if status in ('exact','case-only') else None,'targetSheet':target_sheet})
        targets = {}
        for sheet_name, keys in requested.items():
            if sheet_name not in book.sheetnames:
                continue
            key = 'Email' if sheet_name == 'Contact' else 'Name'
            ws = book[sheet_name]
            header = next(iter(ws.values), ())
            if header.count(key) != 1:
                continue
            targets[sheet_name] = defaultdict(list)
            data, col = table(ws, [key])
            for i, cells in enumerate(data, 2):
                value = cells[col[key]]
                if value is not None and str(value) in keys:
                    targets[sheet_name][str(value)].append(i)
        for row in records:
            key = row['declared']['RowName']
            index = targets.get(row['targetSheet'])
            matches = index.get(key, []) if index is not None else []
            row['targetRows'] = matches
            row['targetStatus'] = ('unresolved-sheet-or-key' if index is None else 'unique' if len(matches)==1
                                   else 'multiple-rows' if matches else 'missing-row')
        return {'rows':records,'fileCounts':dict(Counter(r['fileStatus'] for r in records)),
                'targetCounts':dict(Counter(r['targetStatus'] for r in records))}
    finally:
        book.close()


def inspect(project_path, design, handover, manual_path, expected):
    with frozen_manual(manual_path, expected) as (manual, source):
        members = inventory(manual)
    folded = defaultdict(list)
    for name in sorted(members):
        folded[name.casefold()].append(name)
    with intake.project_snapshot(project_path) as (archive, digest):
        dossier, docs = intake.read_documents(archive)
        sources = [intake.choose(docs, s, '.xlsx') for s in (design, handover)]
        require(sources[0]['documentId'] != sources[1]['documentId'], 'Select distinct design and handover documents')
        stages = {}
        for label, doc in zip(('design','handover'), sources, strict=True):
            stages[label] = {'documentId':doc['documentId'], **read_stage(intake.verified_bytes(archive,doc), members, folded)}
    referenced = {r['memberPath'] for stage in stages.values() for r in stage['rows'] if r['memberPath']}
    return {'format':'tensorarchitect-cobie-document-readback','schemaVersion':1,'projectId':dossier['id'],
            'sourceRevision':dossier['sourceRevision'],'sourceArchiveSHA256':digest,'workbookSources':sources,
            'manualSource':source,'members':[members[n] for n in sorted(members)],'stages':stages,
            'unreferencedMembers':sorted(members.keys()-referenced),'readerSHA256':intake.file_hash(Path(__file__)),
            'professionalReceipt':False,'engineeringApproved':False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project',type=Path)
    parser.add_argument('--design',required=True)
    parser.add_argument('--handover',required=True)
    parser.add_argument('--om-zip',required=True,type=Path)
    parser.add_argument('--om-sha256',required=True)
    parser.add_argument('--output',required=True,type=Path)
    args = parser.parse_args()
    result = inspect(args.project,args.design,args.handover,args.om_zip,args.om_sha256)
    content = json.dumps(result,ensure_ascii=False,indent=2)+'\n'
    with args.output.open('x',encoding='utf-8') as stream:
        stream.write(content)


if __name__ == '__main__':
    main()

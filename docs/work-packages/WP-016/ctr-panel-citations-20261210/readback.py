"""Verify the three issued door schedules and the citations in a received CTR project ZIP."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZipFile

import fitz


def sha256(value):
    return hashlib.sha256(value).hexdigest()


def check(archive):
    with ZipFile(archive) as z:
        manifest = json.loads(z.read('manifest.json'))
        for entry in manifest['files']:
            assert sha256(z.read(entry['name'])) == entry['sha256']
        dossier = json.loads(z.read('project-dossier.json'))
        entries = {entry['id']: entry for entry in dossier['documents']}
        index = json.loads(z.read('source-files.json'))
        files = {entries[row['documentId']]['originalName']: z.read(row['path']) for row in index}
        assert all(sha256(files[e['originalName']]) == e['sha256'] for e in entries.values())
    schedules = {}
    for name in ['A700-20190821.pdf', 'A700-20200127.pdf', 'A700.pdf']:
        document = files[name]
        result = subprocess.run(['pdftotext', '-layout', '-', '-'], input=document,
                                capture_output=True, check=True)
        lines = [' '.join(line.split()) for line in result.stdout.decode().splitlines()]
        relevant = [line for line in lines if re.match(r'^\d+ U\d{2} ', line)
                    and ('MAGIC PAK' in line or 'U27' in line)]
        schedules[name] = relevant
        if name == 'A700-20190821.pdf':
            assert [s.split()[:2] for s in relevant] == [['40', 'U09'], ['41', 'U10']]
            assert all('U27' not in s for s in lines)
        else:
            assert relevant == ['19 U27 ACCESS PANEL - 2-6 X 6-0 2\' - 6" 6\' - 0"']
    checks = []
    for review in dossier['reviews']:
        c = review.get('pdfCitation')
        if not c:
            continue
        doc = entries[c['documentId']]
        assert doc['id'] in review['documentIds'] and c['sha256'] == doc['sha256']
        assert review['sourceRevision'] == dossier['sourceRevision'] and review['outcome'] == 'needs-information'
        with fitz.open(stream=files[doc['originalName']], filetype='pdf') as pdf:
            page = pdf[c['page'] - 1]
            body = ' '.join(page.get_text().split())
            count = body.count(' '.join(c['quote'].split()))
            assert count > 0, (doc['originalName'], c)
            checks.append(dict(file=doc['originalName'], page=c['page'], pages=len(pdf),
                               quote=c['quote'], matches=count, sha256=doc['sha256']))
    tags = {}
    for name in ['A478.pdf', 'A479.pdf']:
        with fitz.open(stream=files[name], filetype='pdf') as pdf:
            tags[name] = sum(w[4] == 'U27' for w in pdf[0].get_text('words'))
    assert tags == {'A478.pdf': 1, 'A479.pdf': 2}
    assert len(checks) == 7 and len(files) == 29
    return dict(originals=len(files), sourceRevision=dossier['sourceRevision'], reviews=len(dossier['reviews']),
                schedules=schedules, unitTypePlanTagOccurrences=tags, citations=checks,
                archiveSHA256=sha256(Path(archive).read_bytes()), professionalReceipt=False)


if __name__ == '__main__':
    print(json.dumps(check(sys.argv[1]), indent=2, ensure_ascii=False))

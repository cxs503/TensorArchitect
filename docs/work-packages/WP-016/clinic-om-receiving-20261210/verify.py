"""Independent comparison from worksheet XML, the source bundle and both project exports."""
from collections import Counter, defaultdict
from hashlib import sha256
from io import BytesIO
import json
import posixpath
from pathlib import Path
import re
import sys
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import fitz

initial, manual, out = map(Path,sys.argv[1:4])
report=json.loads((out/'document-review.json').read_text())
published='b11d6fe844bc7120968ff7831f420819ad6d9bdbfd0e2f345e7f30c7f6a72cb1'
assert report['manualSource']['sha256']==published and not report['engineeringApproved'] and not report['professionalReceipt']
ns={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
def digest(path):
    import hashlib
    with path.open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()

def sheets(raw, selection):
    result={}
    with ZipFile(BytesIO(raw)) as book:
        tree=ET.fromstring(book.read('xl/workbook.xml'))
        rels={r.attrib['Id']:r.attrib['Target'] for r in ET.fromstring(book.read('xl/_rels/workbook.xml.rels'))}
        strings=[''.join(t.text or '' for t in s.findall('.//m:t',ns)) for s in ET.fromstring(book.read('xl/sharedStrings.xml'))]
        for sheet in tree.findall('m:sheets/m:sheet',ns):
            name=sheet.attrib['name']
            if name not in selection:continue
            target=rels[sheet.attrib['{'+ns['r']+'}id']]
            full=target.lstrip('/') if target.startswith('/') else posixpath.normpath('xl/'+target)
            rows=ET.fromstring(book.read(full)).findall('m:sheetData/m:row',ns)
            headers={}; data=[]
            for row in rows:
                rawvals={}
                for cell in row.findall('m:c',ns):
                    col=re.match('[A-Z]+',cell.attrib['r'])[0]; value=cell.findtext('m:v',default=None,namespaces=ns)
                    if value is None:continue
                    rawvals[col]=strings[int(value)] if cell.get('t')=='s' else value
                if row.get('r')=='1':
                    headers=rawvals
                elif rawvals:
                    data.append((int(row.get('r')),{headers[c]:v for c,v in rawvals.items() if c in headers}))
            result[name]=data
    return result

assert digest(manual)==published and initial.is_file() and digest(initial)==report['sourceArchiveSHA256']
with ZipFile(manual) as z:
    assert z.testzip() is None
    names=z.namelist(); assert len(set(names))==len(names)==497
    inv={m['path']:m for m in report['members']}
    assert set(inv)==set(names)
    pdf_count=page_count=word_count=signature_indications=0
    folded=defaultdict(list)
    for name in names:
        data=z.read(name);folded[name.casefold()].append(name)
        assert (len(data),sha256(data).hexdigest())==(inv[name]['bytes'],inv[name]['sha256'])
        if name.lower().endswith('.pdf'):
            with fitz.open(stream=data,filetype='pdf') as doc:
                assert not doc.needs_pass and not doc.is_repaired
                pdf_count+=1;page_count+=len(doc)
                signature_indications+=int(doc.get_sigflags()>0 or re.search(rb'/ByteRange\s*\[',data) is not None)
        elif name.lower().endswith('.doc'):
            assert data.startswith(bytes.fromhex('d0cf11e0a1b11ae1'));word_count+=1
    assert (pdf_count,page_count,word_count,signature_indications)==(493,4108,4,0)
stage_tables={}
selection={'Document','Issue','Facility','Floor','Type','System','Space','Component','Spare'}
with ZipFile(initial) as base, ZipFile(out/'received-project.zip') as end:
    base_files=json.loads(base.read('source-files.json')); end_files=json.loads(end.read('source-files.json'))
    d0=json.loads(base.read('project-dossier.json')); d1=json.loads(end.read('project-dossier.json'))
    assert d0['id']==d1['id']==report['projectId'] and report['sourceRevision']==d0['sourceRevision']
    assert len(base_files)==7 and len(end_files)==10
    bindings={r['documentId']:r for r in end_files}
    for old in base_files:
        new=bindings[old['documentId']]
        assert old['originalName']==new['originalName'] and old['sha256']==new['sha256']
        assert sha256(base.read(old['path'])).hexdigest()==sha256(end.read(new['path'])).hexdigest()==old['sha256']
    for doc in report['workbookSources']:
        stage='design' if 'Design' in doc['originalName'] else 'handover'
        data=base.read(doc['path']);assert sha256(data).hexdigest()==doc['sha256']
        stage_tables[stage]=sheets(data,selection)
    for item in end_files:
        if item['documentId'] in {r['documentId'] for r in base_files}:continue
        filename=item['originalName'];data=end.read(item['path'])
        assert data==(out/filename).read_bytes() and sha256(data).hexdigest()==item['sha256']
        if filename.endswith('.pdf'):
            assert sha256(data).hexdigest()==inv['doc/'+filename]['sha256']
            with fitz.open(stream=data,filetype='pdf') as d:assert len(d)==1
used=set(); expected_fields=['Name','Category','ApprovalBy','Stage','SheetName','RowName','Directory','File']
for stage,tables in stage_tables.items():
    expected=report['stages'][stage]
    for (number,values),row in zip(tables['Document'],expected['rows'],strict=True):
        assert row['row']==number and row['declared']=={key:values.get(key) for key in expected_fields}
        path=values['Directory']+'/'+values['File']; candidates=folded.get(path.casefold(),[])
        status='exact' if path in inv else 'case-only' if len(candidates)==1 else 'missing' if not candidates else 'ambiguous-case'
        assert row['fileStatus']==status
        if status in ('exact','case-only'):
            chosen=path if status=='exact' else candidates[0]
            assert row['memberPath']==chosen;used.add(chosen)
        sheet=values['SheetName'].strip();target=values['RowName']
        hits=[i for i,record in tables[sheet] if record.get('Name')==target]
        assert hits==row['targetRows'] and row['targetStatus']==('unique' if len(hits)==1 else 'multiple-rows' if hits else 'missing-row')
    assert len(tables['Issue'])==0
assert set(names)-used==set(report['unreferencedMembers'])
rows=report['stages']['handover']['rows']; assert {r['declared']['Stage'] for r in rows}=={'As Built'}
assert {r['declared']['ApprovalBy'] for r in rows}=={'Contractor Certified'}
comparisons={}
for sheet, fields in [('Space',['FloorName','UsableHeight','GrossArea','NetArea']),
                      ('Type',['ExtIdentifier','Manufacturer','ModelNumber','ReplacementCost']),
                      ('Component',['TypeName','Space','SerialNumber','InstallationDate','WarrantyStartDate'])]:
    a,b=({r['Name']:r for n,r in stage_tables[s][sheet] if r.get('Name')} for s in ['design','handover'])
    assert a.keys()==b.keys() and len(a)==len(stage_tables['design'][sheet])==len(stage_tables['handover'][sheet])
    comparisons[sheet]={'pairedUniqueNames':len(a),'changedByField':{f:sum(a[k].get(f)!=b[k].get(f) for k in a) for f in fields}}
summary={'sourceProjectId':report['projectId'],'designDocumentRows':len(report['stages']['design']['rows']),
         'handoverDocumentRows':len(rows),'fileMatches':dict(Counter(r['fileStatus'] for r in rows)),
         'targetMatches':dict(Counter(r['targetStatus'] for r in rows)),'distinctMissingPaths':len({r['relativePath'] for r in rows if r['fileStatus']=='missing'}),
         'uniqueReferencedMembers':len(used),'unreferencedMembers':len(set(names)-used),'archiveMembers':len(names),
         'readablePDFs':pdf_count,'PDFPages':page_count,'legacyWordFiles':word_count,'PDFSignatureIndicators':signature_indications,
         'digitalSignatureTest':'PDF SigFlags or literal ByteRange only','stageFieldsByUniqueWorkbookName':comparisons,'explicitIssueRows':[0,0],
         'sourceProjectSHA256':digest(initial),'receivedProjectSHA256':digest(out/'received-project.zip'),'professionalReceipt':False}
(out/'independent.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False)+'\n')
print('Independent source XML, 497 archive members, 4,108 PDF pages and ten project originals verified.')

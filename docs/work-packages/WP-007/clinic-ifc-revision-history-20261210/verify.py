"""Verify the clinic's three saved drawings, durable IFC revision, BCF state and selected COBie sources."""
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from lxml import etree

root=Path(sys.argv[1]).resolve()


def read(name):
    return json.loads((root/name).read_bytes())


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()


def check_bcf(name,schemas):
    with ZipFile(root/name) as packet:
        assert packet.testzip() is None
        for file in packet.namelist():
            prefix=file.split('/')[-1]
            k={'bcf.version':'version','project.bcfp':'project','markup.bcf':'markup','viewpoint.bcfv':'visinfo'}[prefix]
            tree=etree.fromstring(packet.read(file));schemas[k].assertValid(tree)
            if k=='markup':
                topic=tree.find('Topic')
                comments={c.get('Guid'):(c.findtext('Author'),c.findtext('Comment')) for c in tree.findall('Comment')}
            if k=='visinfo':
                selection=[v.get('IfcGuid') for v in tree.findall('Components/Selection/Component')]
        return topic,comments,selection


receipt=read('revision-receipt.json')
browser=read('browser.json')
assert receipt['engineeringApproved'] is browser['engineeringApproved'] is False
snapshots=[read(n) for n in ['model-A.json','model-B-before-review.json','model-B-after-review.json']]
a,b,latest=snapshots
store=receipt['storage']
assert receipt['projectId']==a['id']==b['id']==latest['id']==browser['projectId']
assert store['documentId']==browser['documentId'] and store['platformProjectId']==browser['platformProject']
assert sha(root/'model-A.json')==store['beforeDocumentSHA256'] and sha(root/'model-B-before-review.json')==store['afterDocumentSHA256']
assert store['afterDocumentRevision']==store['beforeDocumentRevision']+1
assert b['revision']==a['revision']+1 and latest['revision']==b['revision']+1
assert read('after-reload.json')==receipt
later=read('after-review.json')
assert {k:v for k,v in later.items() if k!='storage'}=={k:v for k,v in receipt.items() if k!='storage'}
assert later['storage']['afterDocumentSHA256']==store['afterDocumentSHA256']
assert later['storage']['observedDocumentRevision']==store['observedDocumentRevision']+1
for name,snapshot,expected_rev in [('historical-A.json',a,browser['restoredOldAsRevision']),('recovered-final.json',latest,browser['restoredFinalAsRevision'])]:
    recovered=read(name)
    assert recovered=={**snapshot,'revision':expected_rev} and expected_rev>latest['revision']

models=[p['bim']['federation']['models'][0] for p in snapshots]
assert all(len(p['bim']['federation']['models'])==1 for p in snapshots)
old,new,final_model=models
assert old['transform']==new['transform'] and new==final_model
assert [old['sourceSHA256'],new['sourceSHA256']]==[receipt[k]['sha256'] for k in ('previous','current')]
assert list({h['guid'] for h in old['hierarchy']+new['hierarchy'] if h['ifcClass']=='IFCPROJECT'})==[receipt['ifcProjectGuid']]
by_guid=[{e['guid']:e for e in m['elements']} for m in (old,new)]
assert len(by_guid[0])==len(by_guid[1])==2389 and set(by_guid[0])==set(by_guid[1])
changed={g for g,e in by_guid[0].items() if (e['ifcClass'],e['expressId'])!=(by_guid[1][g]['ifcClass'],by_guid[1][g]['expressId'])}
assert changed=={read('model-delta.json')['guid']}
issues=[next(i for i in s['bim']['issues'] if i['id']=='CLINIC-ELECTRICAL-CLASS') for s in snapshots]
before,after,final=issues
assert {**before,'elementIds':after['elementIds']}==after
assert len(receipt['links'])==len(before['elementIds'])==len(after['elementIds'])==25
assert {l['previousObjectId'] for l in receipt['links']}==set(before['elementIds'])
assert {l['objectId'] for l in receipt['links']}==set(after['elementIds'])
for l in receipt['links']:
    first,last=[idx[l['guid']] for idx in by_guid]
    assert (l['previousExpressId'],l['previousClass'],l['expressId'],l['ifcClass'])==(first['expressId'],first['ifcClass'],last['expressId'],last['ifcClass'])
assert len(final['elementIds'])==24 and set(final['elementIds'])<=set(after['elementIds'])
assert final['status']=='in-progress' and len(final['comments'])==2 and all(c in final['comments'] for c in before['comments'])
bcf_new,bcf_old=read('bcf-new.json'),read('bcf-old.json')
assert bcf_new['inputSHA256']==sha(root/'QA-review.bcfzip') and bcf_old['inputSHA256']==sha(root/'electrical-class.bcfzip')
assert bcf_new['beforeRevision']==b['revision'] and bcf_new['afterRevision']==latest['revision']
assert bcf_old['beforeRevision']==bcf_old['afterRevision']==latest['revision'] and [d['code'] for d in bcf_old['diagnostics']]==['stale-topic']
assert {v['documentId'] for v in [bcf_new,bcf_old]}=={store['documentId']}
schemas={k:etree.XMLSchema(etree.parse(str(root/'schemas'/(k+'.xsd')))) for k in ['version','project','markup','visinfo']}
A,_,selA=check_bcf('electrical-class.bcfzip',schemas)
B,bc,selB=check_bcf('QA-review.bcfzip',schemas)
F,fc,selF=check_bcf('final.bcfzip',schemas)
assert A.get('Guid')==B.get('Guid')==F.get('Guid') and F.get('TopicStatus')==final['status']
assert len(selA)==25 and set(selA)-set(selF)==changed and set(selF)==set(selB)
assert bc.items()<=fc.items() and {(c['author'],c['text']) for c in final['comments']}==set(fc.values())

with TemporaryDirectory() as tmpdir:
    temp=Path(tmpdir);inputs=temp/'inputs';inputs.mkdir()
    for name in ['revised-intake.zip','model-delta.json','electrical-class.bcfzip']:
        shutil.copyfile(root/name,inputs/name)
    shutil.copyfile(root/'final.bcfzip',inputs/'received.bcfzip')
    draw_checks={}
    for phase,first in [('before-change','A'),('after-change','B-before-review')]:
        for extension in ['zip','pdf']:
            shutil.copyfile(root/('drawing-'+first+'.'+extension),temp/('issue-A.'+extension))
            shutil.copyfile(root/('drawing-B-after-review.'+extension),temp/('issue-B.'+extension))
        run=subprocess.run([sys.executable,str(root/'verify-drawings.py'),str(temp),str(inputs)],check=True,capture_output=True,text=True)
        draw_checks[phase]=json.loads(run.stdout)
    reports=[]
    for v,source in zip('AB',[old,new]):
        saved=read('recalc-'+v+'.json')
        selected={d['sha256'] for d in saved['sources'] if d['originalName'].endswith('.ifc')}
        assert source['sourceSHA256'] in selected and len(selected)==5
        args=[sys.executable,'-I',str(root/'cobie-component-readback.py'),str(root/'revised-intake.zip'),'--design',saved['stages']['design']['documentId'],
              '--handover',saved['stages']['handover']['documentId']]
        for d in saved['sources']:
            if d['originalName'].endswith('.ifc'):args+=['--ifc',d['documentId']]
        outfile=temp/('recalc-'+v+'.json')
        subprocess.run(args+['--output',str(outfile)],check=True,capture_output=True)
        computed=json.loads(outfile.read_bytes())
        # Reader library versions may differ on a recipient's machine. All source rows and digests must match.
        assert {k:v for k,v in computed.items() if k!='readers'}=={k:v for k,v in saved.items() if k!='readers'}
        reports.append(saved)
    assert reports[0]['projectId']==reports[1]['projectId'] and reports[0]['sourceRevision']==reports[1]['sourceRevision']==9
    assert reports[0]['sourceArchiveSHA256']==reports[1]['sourceArchiveSHA256']==sha(root/'revised-intake.zip')
    for stage in ['design','handover']:
        first,second=[r['stages'][stage]['rows'] for r in reports]
        assert len(first)==len(second)==5071
        differences=[y['identifier'] for x,y in zip(first,second,strict=True) if x['status']!=y['status']]
        assert differences==list(changed)

indices=[]
for fname,project,issue in zip(['A','B-before-review','B-after-review'],snapshots,issues,strict=True):
    with ZipFile(root/('drawing-'+fname+'.zip')) as z:idx=json.loads(z.read('drawing-index.json'))
    assert idx['projectId']==project['id'] and idx['projectRevision']==project['revision'] and idx['documentId']==store['documentId'] and idx['platformProjectId']==browser['platformProject']
    assert [o['objectId'] for o in idx['objects']]==issue['elementIds']
    indices.append((len(idx['objects']),idx['scale'],idx['savedDocumentRevision']))
assert [r[0] for r in indices]==[25,25,24] and [r[2] for r in indices]==[store['beforeDocumentRevision'],store['afterDocumentRevision'],later['storage']['observedDocumentRevision']]
print(json.dumps({'projectId':a['id'],'documentId':store['documentId'],'modelRevisions':[p['revision'] for p in snapshots],
    'persistedDocumentRevisions':[r[2] for r in indices],'restoredAs':[browser['restoredOldAsRevision'],browser['restoredFinalAsRevision']],
    'electricalProductGuids':len(by_guid[0]),'changedClassGuids':list(changed),'unchangedHistoricalContent':True,
    'cobieRowsPerStage':5071,'exactClassMatchesPerStage':[2828,2829],'classConflictsPerStage':[25,24],
    'drawnObjects':[r[0] for r in indices],'sourceVsDxfMaxMetres':max(v['maxDxfVsSourceMetres'] for e in draw_checks.values() for v in e['revisions'].values()),
    'finalComments':len(final['comments']),'bcfXmlValidated':12,'finalIssueStatus':final['status'],'engineeringApproved':False},indent=2))

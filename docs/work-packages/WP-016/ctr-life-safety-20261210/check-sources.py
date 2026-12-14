"""Read the source editions from the fixed CTR project and compare original PDF bytes and page citations."""
import hashlib,json,re,sys
from pathlib import Path
import pymupdf

folder,letter,rfi,manifest,out=map(Path,sys.argv[1:])
sources=json.loads(manifest.read_bytes());by_file={item['file']:item for item in sources}
assert len(sources)==6
def digest(data):return hashlib.sha256(data).hexdigest()
def content(doc,page):return ' '.join(doc[page-1].get_text().split())
for item in sources:
    data=(folder/item['file']).read_bytes()
    assert len(data)==item['bytes'] and digest(data)==item['sha256']
    assert hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()==item['gitBlob']
    with pymupdf.open(stream=data,filetype='pdf') as doc:
        assert len(doc)==1 and 'LIFE SAFETY' in content(doc,1)
for sheet in ['A020','A021']:
    keys=[by_file[day+'-'+sheet+'.pdf']['sha256'] for day in ['jun18','jul15','aug04']]
    assert keys[0]!=keys[1] and keys[1]==keys[2]
rows=[
 ('architecture.drawings','jun18-A020.pdf',1,'LIFE SAFETY LEGEND','六月送审生命安全图登记作早期版本；需随后续设计版本复核。'),
 ('architecture.details','jul15-A020.pdf',1,'LIFE SAFETY LEGEND','核对七月生命安全图及图例，A020 与 A021 在八月致总包目录中沿用同一文件。从图纸送审转到本项目专业会签仍需责任人。'),
 ('site.design',letter.name,3,'fire lanes and fire protection','审查函将消防车道及消防供水列为另向当地消防部门核对的事项。该函无法证明现场消防供水能力。'),
 ('hvac.systems',letter.name,1,'HVAC ICC','审查函列有 HVAC ICC。烟控适用性、具体通风工况及调试证据待暖通专业核实。'),
 ('plumbing.systems',letter.name,2,'properly signed and sealed fire suppression plans','审查函说明在所列条件下需要专项送审。待核对本次消防给水计算与所对应的专项核定。'),
 ('fire.systems',letter.name,1,'NFPA-13 Sprinkler','原函登记总体喷淋设计类型。消防专业计算、系统专项核定和本次成果签发待取得。'),
 ('electrical.systems',letter.name,2,'Emergency Egress (IBC)','函件区分应急疏散照明送审和规范责任；相关签章图、计算及现场记录待责任专业对照。'),
 ('intelligent.systems',letter.name,4,'Fire Protection/Fire Alarm','原函这一处为提交流程类别，项目的报警联动逻辑、设备及调试结果仍需专项资料。'),
 ('structure.members',rfi.name,1,'Holes can be cut at the following locations....','既有消防 RFI 的原工程答复已回读。两孔局部几何和计量可复核，整梁承载力与当前平台成果专业签认待取得。')]
proof=[]
for task,name,page,quote,meaning in rows:
    src=letter if name==letter.name else rfi if name==rfi.name else folder/name
    with pymupdf.open(src) as doc:
        if src==rfi:
            matches=[a for a in doc[page-1].annots() if a.info.get('content','').strip()==quote]
            assert len(matches)==1 and matches[0].xref==261
        else:assert quote in content(doc,page),(name,page,quote)
    proof.append(dict(task=task,file=name,page=page,quote=quote,sha256=digest(src.read_bytes()),meaning=meaning,**({'annotationId':'261R'} if src==rfi else {})))
out.write_text(json.dumps({'projectCommit':'8bd6f2a27715c863ff729457a2dc433de75b5005','scenarioId':'CTR-FIRE-01','sources':sources,'sourceCitations':proof,
 'distinctEditionsPerSheet':2,'julyMatchesAugustForBothSheets':True,'professionalApprovalForNewDeliverables':False,'fieldTestPerformed':False},ensure_ascii=False,indent=2)+'\n')

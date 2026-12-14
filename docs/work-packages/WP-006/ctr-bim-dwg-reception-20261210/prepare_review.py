"""Prepare seven review attachments, preserving the CAD print coordinates and source identifiers."""
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

import ezdxf
import fitz

batch, native, output, reader = (Path(p).resolve() for p in sys.argv[1:5])
output.mkdir(parents=True, exist_ok=True)
index = json.loads((batch / 'browser.json').read_bytes())
drawings = json.loads((native / 'receipt.json').read_bytes())
freecad = json.loads((native / 'freecad/receipt.json').read_bytes())
assert 'error' not in freecad and len(drawings) == len(freecad['editions']) == 4
attachments = []
with fitz.open() as book:
    for stage, drawing, session in zip(index['editions'], drawings, freecad['editions']):
        edition = stage['edition']
        assert edition == session['edition'] == drawing['edition']
        issued = native / edition / 'issued.dwg'
        assert hashlib.sha256(issued.read_bytes()).hexdigest() == drawing['nativeDWG'] == session['sourceDWG']
        name = issued.with_name(stage['name']).with_suffix('.dwg').name
        shutil.copyfile(issued, output / name)
        attachments.append([name, f"CTR {edition.upper()} 版原生 DWG，模型 r{stage['modelRevision']}。"])
        with fitz.open(native / edition / 'review-A3.pdf') as sheet:
            book.insert_pdf(sheet)
        returned = native / 'freecad' / edition
        dxf = returned / 'actual-return.dxf'
        with (returned / 'decode-return.log').open('w') as logfile:
            subprocess.run([reader, '-y', '-o', dxf, returned / 'freecad-edited.dwg'],check=True,stdout=logfile,stderr=subprocess.STDOUT)
        doc = ezdxf.readfile(dxf)
        model = list(doc.modelspace())
        session['returnedDXF'] = {
            'insertionUnits':doc.units,'measurement':doc.header['$MEASUREMENT'],
            'texts':sum(e.dxftype() in ('TEXT','MTEXT') for e in model),
            'retainedTA_BIM':sum(e.has_xdata('TA_BIM') for e in model)
        }
    book.set_toc([[1, f"CTR {s['edition'].upper()} / W4 {s['widthsMM'][0]:g} mm / W5 203.2 mm", i] for i,s in enumerate(drawings,1)])
    pdf = output / 'CTR-wall-sections-A3.pdf'
    book.save(pdf)
with fitz.open(pdf) as book:
    assert len(book) == 4
    for sheet, data in zip(book, drawings):
        with fitz.open(native / data['edition'] / 'review-A3.pdf') as original:
            assert sheet.rect == original[0].rect and sheet.get_pixmap().samples == original[0].get_pixmap().samples
report = {'projectId':index['editions'][0]['projectId'],'native':drawings,'freecad':freecad,'professionalSignoff':False}
(output / 'CTR-cad-reception.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
shutil.copyfile(batch / 'CTR-native-DWG.zip',output / 'CTR-native-DWG.zip')
attachments.extend([['CTR-wall-sections-A3.pdf','接收软件从回存 DWG 的解码结果打印的四张 A3 剖面。'],
                    ['CTR-cad-reception.json','逐版图元、范围、工程单位、复测和 FreeCAD 回存实测。'],
                    ['CTR-native-DWG.zip','平台原生 DWG 浏览器批次，含源 DXF、准备稿、DWG 和回读结果。']])
names = {'nov02-schedule.pdf','nov07-S202.dwg','aug04-S202.pdf'}
references = [r for r in index['editions'][-1]['sourceDocuments'] if r['name'] in names]
assert len(references)==3 and len(attachments)==7
(output / 'attachments.json').write_text(json.dumps(dict(projectId=report['projectId'],attachments=attachments,references=references),ensure_ascii=False,indent=2))

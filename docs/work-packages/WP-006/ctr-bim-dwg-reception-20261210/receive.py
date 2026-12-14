"""Decode native DWGs, remeasure the source revision, then edit, save and digitally print a copy."""
import hashlib
import json
import math
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import ezdxf
import fitz

dist, stages, batch, dest, tools, librecad, font_file = map(lambda f:Path(f).resolve(), sys.argv[1:8])
dest.mkdir(parents=True,exist_ok=True)
def digest(b):
    return hashlib.sha256(b).hexdigest()
def execute(args, log):
    with log.open('w') as out:
        subprocess.run(list(map(str,args)),stdout=out,stderr=subprocess.STDOUT,check=True)
def entities(doc):
    result=[]
    for e in doc.modelspace():
        tags=tuple(t.value for t in e.get_xdata('TA_BIM'))
        if e.dxftype()=='LINE':
            data=(tuple(e.dxf.start),tuple(e.dxf.end))
        elif e.dxftype()=='TEXT':
            data=(tuple(e.dxf.insert),e.dxf.height,e.dxf.text,e.dxf.get('rotation',0))
        else:
            raise ValueError(e.dxftype())
        result.append((e.dxftype(),e.dxf.layer,tags,data))
    return result
def bounds_x(records,obj):
    xs=[pt[0] for typ,_,tags,data in records if typ=='LINE' and 'objectId='+obj in tags and 'role=cut' in tags for pt in data]
    return min(xs),max(xs)
def vector_lengths(page):
    for group in page.get_drawings():
        for item in group['items']:
            if item[0]=='l':yield abs(item[2]-item[1])*25.4/72
            if item[0]=='re':yield item[1].width*25.4/72;yield item[1].height*25.4/72
# Substitute the receiving application's CJK plotting font only in the print copy.
font_codes={int(code,16) for code in re.findall(rb'^\[#([0-9a-fA-F]+)\]',font_file.read_bytes(),re.M)}
font_digest=digest(font_file.read_bytes())
def configure_print(drawing, font_file):
    font=font_file.stem
    drawing.styles.new(font,dxfattribs={'font':font})
    for text in drawing.modelspace().query('TEXT'):
        assert all(ord(c) in font_codes for c in text.dxf.text if '\u3400'<=c<='\u9fff')
        text.dxf.style=font
        text.dxf.lineweight=18
    return {'font':font,'fontSHA256':font_digest,'textLineweightMM':0.18}
summaries=[]
index=json.loads((batch/'browser.json').read_bytes())
package=batch/'CTR-native-DWG.zip'
assert digest(package.read_bytes())==index['archiveSHA256']
with ZipFile(package) as arc:
    assert arc.testzip() is None
    for n,ed in enumerate(index['editions'],1):
        stage=ed['edition'];prefix=f"{n:03d}-"+ed['name'][:-4];p=dest/stage;p.mkdir(exist_ok=True)
        report=json.loads(arc.read('reports/'+prefix+'.json'))
        assert report['wasmSHA256']==digest((dist/'vendor/native-dwg/native-dwg-engine.wasm').read_bytes())
        assert report['conversionError']==report['readbackError']==0
        assert all(c['passed'] for c in report['viewChecks']+report['preparedViewChecks']+report['comparison']['checks'])
        blob=arc.read('dwg/'+prefix+'.dwg');drawing=p/'issued.dwg';drawing.write_bytes(blob)
        assert blob.startswith(b'AC1032') and digest(blob)==report['output']['sha256']
        source=stages/stage/'section.dxf'
        assert source.read_bytes()==arc.read('source/'+prefix+'.dxf') and digest(source.read_bytes())==ed['sourceSHA256']
        path=p/'issued.dxf'
        execute([tools/'dwg2dxf','-y','-o',path,drawing],p/'decode.log')
        doc=ezdxf.readfile(path);original=ezdxf.readfile(source)
        audit=doc.audit();assert not audit.errors and not audit.fixes
        def active_view(drawing):
            view=drawing.viewports.get('*Active')[0].dxf
            return [list(view.center),view.height,view.aspect_ratio]
        records=entities(doc); expected=entities(original);assert Counter(records)==Counter(expected)
        assert doc.units==original.units==4 and doc.header['$LUNITS']==2 and doc.header['$LUPREC']==3
        low,high=doc.header['$EXTMIN'],doc.header['$EXTMAX']
        measured=[bounds_x(records,k) for k in ('W4','W5')]
        widths=[round(b-a,5) for a,b in measured]
        assert widths==([254.0,203.2] if stage=='a' else [304.8,203.2])
        assert all(low[0]<=a<b<=high[0] for a,b in measured)
        assert low[1]<0 and high[1]>1000
        a,b=measured[0]
        doc.layers.new('TA_REVIEW',dxfattribs={'color':1})
        line=doc.modelspace().add_line((a,550),(b,550),dxfattribs={'layer':'TA_REVIEW'})
        label=doc.modelspace().add_text(f"CTR {stage.upper()}  W4 {widths[0]:g} mm",dxfattribs={'height':21,'insert':(a+10,565),'layer':'TA_REVIEW'})
        for ent in (line,label):ent.set_xdata('TA_BIM',[(1000,'objectId=W4'),(1000,'role=receiving-width'),(1000,'projectId='+ed['projectId']),(1000,'modelRevision='+str(ed['modelRevision']))])
        edited=p/'width-review.dxf';doc.saveas(edited)
        marked=p/'width-review.dwg'
        execute([tools/'dxf2dwg','--as','r2018','-y','-o',marked,edited],p/'save-native.log')
        reopened=p/'reopened.dxf'
        execute([tools/'dwg2dxf','-y','-o',reopened,marked],p/'reopen.log')
        final=ezdxf.readfile(reopened);assert final.units==4
        audit=final.audit();assert not audit.errors and not audit.fixes
        assert final.header['$EXTMIN']==low and final.header['$EXTMAX']==high and active_view(final)==active_view(doc)
        native_warnings=[s for s in (p/'save-native.log').read_text().splitlines() if s.startswith('Warning:')]
        final_records=entities(final)
        assert Counter(row for row in final_records if row[1]!='TA_REVIEW')==Counter(records)
        added=[row for row in final_records if row[1]=='TA_REVIEW']
        assert len(added)==2 and all('objectId=W4' in row[2] for row in added)
        new_line=next(row for row in added if row[0]=='LINE')
        assert abs(math.dist(*new_line[3])-widths[0])<1e-7
        print_input=p/'plot-copy.dxf'
        style=configure_print(final,font_file)
        final.saveas(print_input)
        assert Counter(entities(ezdxf.readfile(print_input)))==Counter(final_records)
        pdf=p/'review-A3.pdf'
        execute([librecad,'dxf2pdf','-c','-p','420x297','-s','0.1','-o',pdf,print_input],p/'print.log')
        with fitz.open(pdf) as printed:
            assert len(printed)==1
            page=printed[0];size=[round(v*25.4/72,2) for v in (page.rect.width,page.rect.height)]
            assert all(abs(a-b)<0.5 for a,b in zip(size,[420,297]))
            lengths=list(vector_lengths(page))
            assert lengths and all(any(abs(length-width/10)<0.15 for length in lengths) for width in widths)
        summaries.append({'edition':stage,'modelRevision':ed['modelRevision'],'sourceRevision':ed['sourceRevision'],'sourceSHA256':ed['sourceSHA256'],
                          'nativeDWG':digest(blob),'retainedEntities':len(records),'retainedTA_BIM':len(records),'widthsMM':widths,
                          'headerMin':list(low),'headerMax':list(high),'viewChecks':report['viewChecks'],'nativeReviewDWG':digest(marked.read_bytes()),
                          'nativeWriterWarnings':native_warnings,'issuedAndReturnedAuditErrors':0,'issuedAndReturnedAuditFixes':0,'preservedActiveView':active_view(final),'reviewMarkerEntities':2,'paperMM':size,'printScale':'1:10','printStyle':style,'vectorSegments':len(lengths),'printedSHA256':digest(pdf.read_bytes())})
(dest/'receipt.json').write_text(json.dumps(summaries,indent=2)+'\n')

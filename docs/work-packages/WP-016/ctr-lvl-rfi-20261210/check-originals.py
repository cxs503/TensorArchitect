"""Read the RFI responses and referenced framing set with PyMuPDF, without interpreting a graphic as text."""
from pathlib import Path
from hashlib import sha256
from math import pi
import json, sys, re
import fitz
root=Path(sys.argv[1])
sources=json.loads((root/'provenance.json').read_bytes())+json.loads((root/'sheets.json').read_bytes())
for f in sources:
    assert sha256((root/f['file']).read_bytes()).hexdigest()==f['sha256']
doc=fitz.open(root/'rfi-response.pdf')
p=doc[0]
assert len(doc)==2 and 'two penetrations through B4' in p.get_text()
annotations=[]
for a in p.annots():
    annotations.append(dict(number=str(a.xref)+'R',type=a.type[1],contents=a.info.get('content',''),
                            modified=a.info.get('modDate',''),page=1,rect=list(a.rect)))
notes=[a for a in annotations if a['type']=='FreeText']
assert {a['contents'] for a in notes}=={'Ryan Schultz and Luis C. Pérez Tato','4/24/2020','Holes can be cut at the following locations....'}
assert len([a for a in annotations if a['type']=='Stamp'])==1
stamp=next(a for a in annotations if a['type']=='Stamp')
detail=fitz.Rect(stamp['rect'])
with_marks=p.get_pixmap(matrix=fitz.Matrix(2,2),clip=detail,annots=True)
without_marks=p.get_pixmap(matrix=fitz.Matrix(2,2),clip=detail,annots=False)
assert with_marks.samples!=without_marks.samples
with_marks.save(root/'rfi-detail.png')
beam=[]
for name in ['S211-before.pdf','S211-after.pdf']:
    with fitz.open(root/name) as drawing:
        words=' '.join(drawing[0].get_text().split())
        match=re.search(r'B4\s*-\s*LVL\s*5\.25"\s*X\s*18"',words,re.I)
        assert match,name
        beam.append(dict(source=name,page=1,quote=match.group()))
sprinkler=fitz.open(root/'sprinkler.pdf')
assert len(sprinkler)==1 and not sprinkler[0].get_text().strip() and sprinkler[0].get_images()
diameter=.0762
receipt=dict(sources=sources,requestDate='2020-04-23',responseDate='2020-04-24',annotations=annotations,beamSources=beam,
             sheetFP02={'pages':1,'imageObjects':len(sprinkler[0].get_images()),'selectableBodyCharacters':0},
             originalScope='First floor at the elevator, B4 laminated veneer lumber; Viking fire sprinkler RFI 1.',
             estimate={'basis':'Two circular through-hole reservations in the indicated B4 width only.',
                       'holeCount':2,'diameterM':diameter,'hostWidthM':5.25*.0254,'hostDepthM':18*.0254,
                       'projectedAreaM2':2*pi*(diameter/2)**2,'cutoutVolumeM3':2*pi*(diameter/2)**2*(5.25*.0254)},
             engineeringApproved=False,fieldInstallationVerified=False,contractCostDelta=None)
(root/'original-check.json').write_text(json.dumps(receipt,indent=2,ensure_ascii=False)+'\n')

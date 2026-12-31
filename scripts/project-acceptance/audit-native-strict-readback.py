"""WP-016 strict receiver for native replay LINE/TEXT scope, no CAD client approval."""
import argparse
from collections import Counter
import hashlib
import io
import json
import runpy
import shutil
import tempfile
from pathlib import Path
import ezdxf


def sha(data):
    return hashlib.sha256(data).hexdigest()


def strict(raw):
    # Match readfile's universal-newline text stream. Never remove DXF tags.
    doc = ezdxf.read(io.StringIO(raw.decode('utf-8-sig'), newline=None))
    audit = doc.audit()
    if audit.errors or audit.fixes:
        raise ValueError('DXF audit requires repair')
    return doc


def signature(doc):
    def number(v):
        return round(float(v), 6)
    def vector(v):
        return tuple(map(number, v))
    def entity(e):
        a=e.dxf
        common=(e.dxftype(),a.layer,a.color,a.linetype,a.lineweight,vector(a.extrusion))
        if e.dxftype()=='LINE':
            return common+(vector(a.start),vector(a.end),number(a.thickness))
        if e.dxftype()=='TEXT':
            return common+(a.text,a.style,vector(a.insert),vector(a.align_point or a.insert),number(a.height),number(a.rotation),number(a.width),number(a.oblique),a.halign,a.valign,a.text_generation_flag,number(a.thickness))
        raise ValueError('unsupported entity: '+e.dxftype())
    return (doc.units, Counter(entity(e) for e in doc.modelspace()),
            {s.dxf.name:(s.dxf.font,s.dxf.bigfont) for s in doc.styles},
            {l.dxf.name:(l.dxf.color,l.dxf.linetype.casefold(),l.dxf.lineweight) for l in doc.layers})


def receive(directory, expected):
    p=Path(directory)
    receipt=json.loads((p/'receipt.json').read_text())
    report=receipt['report']
    if receipt['ok'] is not True or report['comparison']['passed'] is not True or receipt['sourceSHA256']!=expected:
        raise ValueError('stale source or missing conversion evidence')
    raw={name:(p/name).read_bytes() for name in ('source.dxf','prepared.dxf','output.dwg','readback.dxf')}
    for name,key in [('source.dxf','source'),('prepared.dxf','prepared'),('output.dwg','output'),('readback.dxf','readback')]:
        if sha(raw[name])!=report[key]['sha256'] or len(raw[name])!=report[key]['bytes']:
            raise ValueError('file digest or byte count mismatch: '+name)
    if sha(raw['source.dxf'])!=expected or raw['output.dwg'][:6]!=b'AC1032':
        raise ValueError('source mismatch or non-R2018 DWG')
    source,back=map(strict,(raw['source.dxf'],raw['readback.dxf']))
    if source.units!=4 or signature(source)!=signature(back):
        raise ValueError('independent LINE/TEXT semantic mismatch')
    if signature(ezdxf.readfile(p/'readback.dxf'))!=signature(back):
        raise ValueError('file and stream parser disagree')
    if any((p/n).read_bytes()!=data for n,data in raw.items()):
        raise ValueError('input changed during audit')
    return dict(sourceSHA256=expected,readbackSHA256=sha(raw['readback.dxf']),dwgSHA256=sha(raw['output.dwg']),rawStrictPassed=True,rawAuditErrors=0,rawAuditFixes=0,readbackDXFVersion=back.dxfversion,modelspaceEntities=len(back.modelspace()),units=back.units,geometryToleranceMM=1e-6,rawUnchanged=True,targetClientVerified=False,engineeringApproved=False,ezdxfVersion=ezdxf.__version__)


def verify_negatives(p, old_sha):
    p=Path(p)
    raw=(p/'readback.dxf').read_bytes()
    def refused(fn, errors):
        try:
            fn()
        except errors:
            return
        raise AssertionError('unexpected acceptance')
    refused(lambda: receive(p,old_sha),ValueError)
    repair=runpy.run_path(str(Path(__file__).with_name('strict-dxf-preview-receipt.py')))
    try:
        repair['derive'](raw,sha(raw))
    except ValueError as exc:
        if 'repair unnecessary' not in str(exc):
            raise
    else:
        raise AssertionError('unnecessary repair accepted')
    with tempfile.TemporaryDirectory() as td:
        target=Path(td)
        for n in ('receipt.json','source.dxf','prepared.dxf','output.dwg','readback.dxf'):
            shutil.copyfile(p/n,target/n)
        (target/'readback.dxf').write_bytes(raw+b'\n')
        refused(lambda: receive(target,sha((p/'source.dxf').read_bytes())),ValueError)
    lines=raw.splitlines(keepends=True)
    i=next(i for i in range(0,len(lines)-1,2) if lines[i].strip()==b'310' and not lines[i+1].strip())
    lines[i+1]=b' \r\n'
    refused(lambda: strict(b''.join(lines)),ezdxf.DXFStructureError)
    return 4


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('directory',type=Path)
    p.add_argument('expected_source_sha256')
    p.add_argument('--negative-old-sha')
    args=p.parse_args()
    result=receive(args.directory,args.expected_source_sha256)
    if args.negative_old_sha:
        result['negativeChecksPassed']=verify_negatives(args.directory,args.negative_old_sha)
    print(json.dumps(result,ensure_ascii=False))

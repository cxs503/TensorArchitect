"""WP-016: isolated programmatic DXF edit/save/reopen, not BIM adoption or DWG client acceptance."""
import argparse
import io
import json
import math
import runpy
from pathlib import Path

import ezdxf

receiver = runpy.run_path(str(Path(__file__).with_name('audit-native-strict-readback.py')))
sha, strict, signature, receive = (receiver[k] for k in ('sha', 'strict', 'signature', 'receive'))


def snapshot(doc):
    entities = {}
    for e in doc.modelspace():
        # Reuse the existing supported-entity signature, including text/style and line attributes.
        # The handle map additionally detects reassignment that a multiset alone cannot see.
        attrs = e.dxf
        fields = ('start', 'end', 'thickness') if e.dxftype() == 'LINE' else (
            'text', 'style', 'insert', 'align_point', 'height', 'rotation', 'width',
            'oblique', 'halign', 'valign', 'text_generation_flag', 'thickness')
        def norm(value):
            if isinstance(value, float):
                return round(value, 6)
            if hasattr(value, 'xyz'):
                return tuple(round(v, 6) for v in value)
            return value
        entities[attrs.handle] = (e.dxftype(), *(norm(getattr(attrs, k)) for k in (
            'layer', 'color', 'linetype', 'lineweight', 'extrusion', *fields)))
    return entities


def edit(directory, expected_source, expected_readback, request, output):
    p, out = Path(directory), Path(output)
    if out.exists() or out.suffix.lower() != '.dxf':
        raise ValueError('require a new DXF output path')
    files = {n: sha((p/n).read_bytes()) for n in ('source.dxf', 'prepared.dxf', 'output.dwg', 'readback.dxf', 'receipt.json')}
    raw = (p/'readback.dxf').read_bytes()
    if files['source.dxf'] != expected_source or sha(raw) != expected_readback:
        raise ValueError('stale readback selection')
    doc = strict(raw)
    before = snapshot(doc)
    t, l = request['text'], request['line']
    handles = {t['handle'], l['handle']}
    if len(handles) != 2 or not handles <= before.keys():
        raise ValueError('missing or duplicate modelspace handle')
    te, le = (doc.entitydb[h] for h in (t['handle'], l['handle']))
    if te.dxftype() != 'TEXT' or le.dxftype() != 'LINE':
        raise ValueError('wrong entity type')
    if te.dxf.text != t['old'] or tuple(le.dxf.end) != tuple(l['oldEndMM']):
        raise ValueError('stale object value')
    end = l['newEndMM']
    if (not isinstance(end, list) or len(end) != 3 or any(type(v) not in (int, float) or not math.isfinite(v) for v in end)
            or tuple(end) in (tuple(le.dxf.start), tuple(le.dxf.end))):
        raise ValueError('invalid line endpoint in mm')
    if not isinstance(t['new'], str) or not t['new'].strip() or t['new'] == t['old'] or any(ord(c) < 32 for c in t['new']):
        raise ValueError('invalid new text')
    receipt = receive(p, expected_source)
    if receipt['readbackSHA256'] != expected_readback:
        raise ValueError('stale readback receipt')
    te.dxf.text, le.dxf.end = t['new'], end
    intended = snapshot(doc)
    if {h for h in before if before[h] != intended[h]} != handles:
        raise ValueError('edit not representable at supported precision')
    stream = io.StringIO()
    doc.write(stream)
    data = stream.getvalue().encode(doc.output_encoding)
    # Verify serialized bytes before publishing the candidate and reopen the actual saved file.
    candidate = strict(data)
    if signature(candidate) != signature(doc) or snapshot(candidate) != intended:
        raise ValueError('serialization changed unexpected content')
    with out.open('xb') as f:
        f.write(data)
    reopened = ezdxf.readfile(out)
    audit = reopened.audit()
    if audit.errors or audit.fixes or signature(reopened) != signature(doc) or snapshot(reopened) != intended:
        raise ValueError('saved-file reopen mismatch')
    if reopened.units != 4 or reopened.entitydb[t['handle']].dxf.text != t['new'] or tuple(reopened.entitydb[l['handle']].dxf.end) != tuple(end):
        raise ValueError('edited value or unit mismatch')
    if any(sha((p/n).read_bytes()) != digest for n, digest in files.items()):
        raise ValueError('original conversion evidence changed')
    return dict(sourceSHA256=expected_source, readbackSHA256=expected_readback,
                editedSHA256=sha(out.read_bytes()), units='mm', request=request,
                modelspaceEntities=len(before), changedHandles=sorted(handles), unchangedEntities=len(before)-2,
                strictReopenPassed=True, originalUnchanged=True, targetClientVerified=False,
                nativeDwgEdited=False, bimAdopted=False, printVerified=False, engineeringApproved=False)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    for name in ('directory', 'expected_source', 'expected_readback', 'request_json', 'new_dxf'):
        p.add_argument(name)
    a = p.parse_args()
    print(json.dumps(edit(a.directory, a.expected_source, a.expected_readback,
                          json.loads(Path(a.request_json).read_text()), a.new_dxf), ensure_ascii=False))

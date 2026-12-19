"""Additive, read-only audit for native CAD DXF readback (string XDATA subset)."""
import argparse
from collections import Counter
import importlib.util
import json
from pathlib import Path
import ezdxf
from ezdxf.lldxf.encoding import decode_dxf_unicode

_spec = importlib.util.spec_from_file_location('cad_semantics', Path(__file__).resolve().parents[1] / 'cad-libredwg.py')
_cad = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_cad)


def snapshot(path):
    doc = ezdxf.readfile(path)
    # Inspect the declared references before the potentially repairing audit.
    active = str(doc.header.get('$DIMSTYLE', '') or '').upper()
    styles = sorted(s.dxf.name.upper() for s in doc.dimstyles)
    paired = Counter()
    linked = 0
    for e in doc.modelspace():
        data = {}
        for name, tags in (e.xdata.data.items() if e.xdata else []):
            key = name.upper()
            if key in data or name not in doc.appids:
                raise ValueError('Duplicate or unregistered XDATA application')
            if not tags or tags[0].code != 1001 or str(tags[0].value).upper() != key:
                raise ValueError('Invalid XDATA application header')
            if any(t.code != 1000 or not isinstance(t.value, str) for t in tags[1:]):
                raise ValueError('Unsupported XDATA: only ordered string tags are audited')
            data[key] = [decode_dxf_unicode(t.value) for t in tags[1:]]
        linked += bool(data)
        record = [_cad.entity_record(e), data]
        paired[json.dumps(record, sort_keys=True, ensure_ascii=False, separators=(',', ':'))] += 1
    inspection = _cad.inspect_document(doc)
    return paired, inspection, {'active': active, 'table': styles,
        'referenceValid': not active or active in styles, 'linkedEntities': linked}


def audit(source, readback):
    source, readback = Path(source), Path(readback)
    before, after = _cad.digest(source), _cad.digest(readback)
    report = {'schemaVersion': 1, 'scope': 'modelspace supported entities; ordered string XDATA; DIMSTYLE names and active reference only',
              'sourceSha256': before, 'readbackSha256': after,
              'engineeringApproved': False, 'customerCadAccepted': False}
    try:
        s, si, sm = snapshot(source)
        r, ri, rm = snapshot(readback)
        checks = _cad.compare(si, ri)
        checks += [
            {'name': 'sourceAuditClean', 'passed': not si['auditErrors'] and not si['auditFixes']},
            {'name': 'entityAssociatedStringXdata', 'passed': s == r},
            {'name': 'sourceDimstyleReferenceValid', 'passed': sm['referenceValid']},
            {'name': 'readbackDimstyleReferenceValid', 'passed': rm['referenceValid']},
            {'name': 'sourceDimstyleNamesPreserved', 'passed': set(sm['table']) <= set(rm['table'])},
            {'name': 'activeDimstylePreserved', 'passed': sm['active'] == rm['active']},
        ]
        report.update(source=sm, readback=rm, entityCount=sum(s.values()),
                      missingPairedRecords=sum((s-r).values()), extraPairedRecords=sum((r-s).values()), checks=checks)
        report['dimstyleFinding'] = ('source-reference-unresolved' if not sm['referenceValid'] else
            'readback-reference-unresolved' if not rm['referenceValid'] else
            'readback-style-difference' if not all(c['passed'] for c in checks[-2:]) else 'no-name-or-active-reference-difference')
        report['passed'] = all(c['passed'] for c in checks)
    except (ValueError, ezdxf.DXFError) as exc:
        report.update(passed=False, error=str(exc))
    report['inputsUnchanged'] = before == _cad.digest(source) and after == _cad.digest(readback)
    report['passed'] = report['passed'] and report['inputsUnchanged']
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--source', type=Path, required=True)
    p.add_argument('--readback', type=Path, required=True)
    p.add_argument('--report', type=Path)
    a = p.parse_args()
    result = audit(a.source, a.readback)
    output = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if a.report:
        with a.report.open('x', encoding='utf-8') as f:
            f.write(output)
    else:
        print(output, end='')
    return 0 if result['passed'] else 2


if __name__ == '__main__':
    raise SystemExit(main())

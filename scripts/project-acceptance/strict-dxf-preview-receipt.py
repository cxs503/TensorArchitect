"""WP-016: explicit derived DXF diagnostic, never native DWG/client approval."""
import argparse
import hashlib
import io
import json
from pathlib import Path

import ezdxf


def sha(data):
    return hashlib.sha256(data).hexdigest()


def strict(data):
    return ezdxf.read(io.StringIO(data.decode('utf-8-sig'), newline=None))


def derive(raw, expected):
    if sha(raw) != expected:
        raise ValueError('stale raw DXF SHA256')
    if len(raw) > 128 * 1024 * 1024:
        raise ValueError('DXF exceeds 128 MiB')
    lines = raw.splitlines(keepends=True)
    if len(lines) % 2:
        raise ValueError('incomplete DXF tag pair')
    pairs = list(zip(lines[::2], lines[1::2]))
    section = table = record = subclass = ''
    extended = False
    kept, removed = [], []
    for i, (code, value) in enumerate(pairs):
        tag = int(code.strip().removeprefix(b'\xef\xbb\xbf'))
        val = value.strip()
        if tag == 0:
            record = val
            subclass = ''
            extended = False
            if val in (b'SECTION', b'ENDSEC'):
                section = table = ''
            if val in (b'TABLE', b'ENDTAB'):
                table = ''
        elif tag == 2 and record == b'SECTION':
            section = val
        elif tag == 2 and record == b'TABLE':
            table = val
        elif tag == 100:
            subclass = val
        elif tag == 102 or tag >= 1000:
            extended = True
        if (tag == 310 and not val and section == b'TABLES'
                and table == b'BLOCK_RECORD' and record == b'BLOCK_RECORD'
                and subclass == b'AcDbBlockTableRecord' and not extended):
            removed.append(2 * i + 1)
        else:
            kept.append(code + value)
    if not removed:
        raise ValueError('no eligible empty preview tags')
    try:
        strict(raw)
    except ezdxf.DXFStructureError as exc:
        raw_error = str(exc)
    else:
        raise ValueError('raw DXF already strictly readable; repair unnecessary')
    derived = b''.join(kept)
    doc = strict(derived)
    if doc.dxfversion != 'AC1032':
        raise ValueError('only R2018 is verified by this receiver')
    audit = doc.audit()
    if audit.errors or audit.fixes:
        raise ValueError('derived DXF audit requires additional repair')
    return derived, dict(rawSHA256=expected, derivedSHA256=sha(derived),
                         removedCodeLines=removed, rawStrictPassed=False,
                         rawStrictError=raw_error, derivedStrictPassed=True,
                         derivedAuditErrors=0, derivedAuditFixes=0,
                         modelspaceEntities=len(doc.modelspace()), units=doc.units,
                         nativeDwgVerified=False, targetClientVerified=False,
                         engineeringApproved=False, ezdxfVersion=ezdxf.__version__)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('raw', type=Path)
    p.add_argument('expected_sha256')
    p.add_argument('derived', type=Path)
    args = p.parse_args()
    raw = args.raw.read_bytes()
    derived, receipt = derive(raw, args.expected_sha256)
    if args.raw.read_bytes() != raw:
        raise ValueError('raw changed during diagnostic')
    with args.derived.open('xb') as out:
        out.write(derived)
    print(json.dumps(receipt, ensure_ascii=False))


if __name__ == '__main__':
    main()

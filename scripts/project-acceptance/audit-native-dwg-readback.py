"""Independent receiving gate for convert-production-native-dwg-batch.mjs output.

Pins both original source and conversion ZIP digests. Checks actual raw
readback DXFs, not repaired copies or the converter's own comparison alone.
This is not a native CAD application, printing or professional acceptance.
"""
import argparse
import hashlib
import io
import json
import pathlib
import tempfile
import zipfile

import ezdxf


def digest(data):
    return hashlib.sha256(data).hexdigest()


def need(ok, message):
    if not ok:
        raise ValueError(message)


def audit(path, expected_archive, expected_source):
    path = pathlib.Path(path)
    need(path.stat().st_size <= 64 * 1024**2, 'archive exceeds 64 MiB')
    raw = path.read_bytes()
    need(digest(raw) == expected_archive, 'conversion archive SHA256 mismatch')
    results = []
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        entries = z.infolist()
        need(len(entries) <= 1000 and sum(e.file_size for e in entries) <= 128 * 1024**2,
             'archive inventory exceeds receiving bounds')
        names = [e.filename for e in entries]
        need(len(set(n.lower() for n in names)) == len(names), 'duplicate archive member')
        manifest = json.loads(z.read('manifest.json'))
        need(manifest['format'] == 'tensorarchitect-browser-native-dwg-delivery' and
             manifest['engineeringApproved'] is False, 'unexpected manifest state')
        source = manifest['sourceArchive']
        need(source['sha256'] == expected_source, 'source archive SHA256 mismatch')
        members = manifest['files']
        declared = [f['name'] for f in members]
        need(len(set(declared)) == len(declared) and set(names) == set(declared) | {'manifest.json'}
             and 'manifest.json' not in declared, 'manifest coverage mismatch')
        for f in members:
            data = z.read(f['name'])
            need(len(data) == f['bytes'] and digest(data) == f['sha256'], 'member digest mismatch')
        selection = source['conversionSlice']
        pins = {d['name']: d['sha256'] for d in selection['drawings']}
        reports = [n for n in declared if n.startswith('reports/') and n.endswith('.json')]
        need(len(pins) == selection['count'] and len(reports) == manifest['converted'], 'selection coverage mismatch')
        seen = set()
        for name in sorted(reports):
            stem = name[len('reports/'):-len('.json')]
            r = json.loads(z.read(name))
            original = r['source']['name']
            need(original in pins and original not in seen and pins[original] == r['source']['sha256'], 'source drawing pin mismatch')
            seen.add(original)
            blobs = {k: z.read(f'{folder}/{stem}.{suffix}') for k, folder, suffix in
                     [('source','source','dxf'), ('prepared','prepared','dxf'),
                      ('output','dwg','dwg'), ('readback','readback','dxf')]}
            for k, data in blobs.items():
                need(digest(data) == r[k]['sha256'] and len(data) == r[k]['bytes'], 'report member mismatch')
            need(blobs['output'].startswith(b'AC1032') and r['comparison']['passed'] is True,
                 'native conversion comparison failed')
            row = {'drawing': original, 'internalComparisonPassed': True,
                   'sourceParsePassed': False, 'readbackParsePassed': False,
                   'readbackEditReopenPassed': False}
            for kind in ('source', 'readback'):
                try:
                    # Use actual file receiving: readfile handles DXF encoding
                    # and newline semantics; the raw stream parser is not equivalent.
                    with tempfile.TemporaryDirectory() as tmp:
                        incoming = pathlib.Path(tmp) / 'incoming.dxf'
                        incoming.write_bytes(blobs[kind])
                        doc = ezdxf.readfile(incoming)
                        need(doc.units == 4 and not doc.audit().errors, 'invalid mm DXF or audit errors')
                        row[kind + 'ParsePassed'] = True
                        if kind == 'readback':
                            # Edit a separate copy, with deterministic 1 mm displacement.
                            line = next(iter(doc.modelspace().query('LINE')))
                            old = line.dxf.end
                            line.dxf.end = (old.x + 1, old.y, old.z)
                            output = pathlib.Path(tmp) / 'edited.dxf'
                            doc.saveas(output)
                            reopened = ezdxf.readfile(output)
                            need(not reopened.audit().errors and reopened.units == 4, 'reopened audit failed')
                            end = next(iter(reopened.modelspace().query('LINE'))).dxf.end
                            need(abs(end.x-old.x-1) < 1e-6 and abs(end.y-old.y) < 1e-6 and
                                 abs(end.z-old.z) < 1e-6, 'edit persistence mismatch')
                            row['readbackEditReopenPassed'] = True
                        need(digest(incoming.read_bytes()) == digest(blobs[kind]), 'incoming DXF changed during audit')
                except Exception as exc:
                    row[kind + 'Error'] = type(exc).__name__ + ': ' + str(exc)
            results.append(row)
        passed = (not manifest['failed'] and not manifest['cancelled'] and bool(results) and
                  seen == set(pins) and all(r['sourceParsePassed'] and r['readbackEditReopenPassed'] and
                      'sourceError' not in r and 'readbackError' not in r for r in results))
    need(digest(path.read_bytes()) == expected_archive, 'conversion archive changed during audit')
    return {'archiveSHA256': expected_archive, 'sourceArchiveSHA256': expected_source,
            'selectedDrawings': selection['count'], 'totalSourceDrawings': selection['total'],
            'partial': selection['partial'], 'independentReceivingPassed': passed,
            'targetCADClientVerified': False, 'physicalPrintVerified': False,
            'engineeringApproved': False, 'results': results}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    parser.add_argument('expected_archive_sha256')
    parser.add_argument('expected_source_sha256')
    args = parser.parse_args()
    report = audit(args.archive, args.expected_archive_sha256, args.expected_source_sha256)
    print(json.dumps(report, indent=2, sort_keys=True))
    raise SystemExit(0 if report['independentReceivingPassed'] else 1)

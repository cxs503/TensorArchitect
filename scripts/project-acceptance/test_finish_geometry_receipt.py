"""Run against retained real synthetic production archives, not fabricated CAD."""
import io
import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

import ezdxf
from finish_geometry_receipt import audit_geometry, sha


def rewritten(path, target, mutation):
    with zipfile.ZipFile(path) as z:
        contents = {n: z.read(n) for n in z.namelist()}
    manifest = json.loads(contents['manifest.json'])
    sheet = next(s for s in manifest['sheets'] if 'diagramId' in s['sourceReferences'][0])
    mutation(contents, sheet)
    for f in manifest['files']:
        f['sha256'] = sha(contents[f['name']])
    contents['manifest.json'] = json.dumps(manifest).encode()
    with zipfile.ZipFile(target, 'w') as z:
        for n, data in contents.items():
            z.writestr(n, data)


def shifted(contents, sheet):
    doc = ezdxf.read(io.StringIO(contents[sheet['dxf']].decode()))
    entity = next(e for e in doc.modelspace() if e.dxf.layer == 'TA_GEOMETRY')
    entity.dxf.start += (1, 0, 0)
    entity.dxf.end += (1, 0, 0)
    stream = io.StringIO()
    doc.write(stream)
    contents[sheet['dxf']] = stream.getvalue().encode()
    root = ET.fromstring(contents[sheet['svg']])
    line = next(n for n in root.iter('{http://www.w3.org/2000/svg}line') if n.get('stroke-width') == '.18')
    for k in ('x1', 'x2'):
        line.set(k, str(float(line.get(k)) + 1))
    contents[sheet['svg']] = ET.tostring(root, encoding='utf-8')


def omitted(contents, sheet):
    doc = ezdxf.read(io.StringIO(contents[sheet['dxf']].decode()))
    doc.modelspace().delete_entity(next(e for e in doc.modelspace() if e.dxf.layer == 'TA_GEOMETRY'))
    stream = io.StringIO()
    doc.write(stream)
    contents[sheet['dxf']] = stream.getvalue().encode()


def bad_scale(contents, sheet):
    sheet['sourceReferences'][0]['scale'] *= 2


class GeometryReceipt(unittest.TestCase):
    def test_real_archives(self):
        archives = os.environ['TA_GEOMETRY_ARCHIVES'].split(os.pathsep)
        self.assertGreaterEqual(len(archives), 2)
        for name in archives:
            path = Path(name)
            before = sha(path.read_bytes())
            with zipfile.ZipFile(path) as z:
                a = json.loads(z.read('manifest.json'))['association']
            args = (a['projectSHA256'], a['inputSHA256'])
            with self.subTest(path=name):
                receipt = audit_geometry(path, before, *args)
                self.assertGreater(receipt['sourceLines'], 0)
                self.assertFalse(receipt['engineeringApproved'])
                print(path.name, receipt['diagrams'], receipt['sourceLines'])
                with tempfile.TemporaryDirectory() as td:
                    dest = Path(td) / 'altered.zip'
                    for mutation, reason in [(shifted, 'source geometry mismatch'),
                                             (omitted, 'unsupported or missing geometry'),
                                             (bad_scale, 'invalid scale')]:
                        rewritten(path, dest, mutation)
                        with self.assertRaisesRegex(ValueError, reason):
                            audit_geometry(dest, sha(dest.read_bytes()), *args)
                with self.assertRaisesRegex(ValueError, 'source or input mismatch'):
                    audit_geometry(path, before, args[0], '0' * 64)
                self.assertEqual(before, sha(path.read_bytes()))


if __name__ == '__main__':
    unittest.main()

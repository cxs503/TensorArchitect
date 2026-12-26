"""Independent read/edit/reopen of the fixed public browser trial in millimetres.
Run with a captured four-storey ZIP and receipt, Python 3 and ezdxf. This tests
the local DXF reference subset only. No professional or native CAD acceptance.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import json
import math
import sys
import zipfile
import ezdxf


def check(valid, label):
    if not valid:
        raise ValueError(label)


def inspect(archive, receipt):
    check(hashlib.sha256(archive.read_bytes()).hexdigest() == receipt['archiveSHA256'], 'archive')
    check(receipt['verification'] == 'matched-issued-archive' and receipt['readyForConstruction'] is False, 'receipt')
    root = 'whole-building/cages/'
    circles = hoops = lines = count = 0
    with TemporaryDirectory() as tmp, zipfile.ZipFile(archive) as z:
        check(z.testzip() is None, 'ZIP CRC')
        report = json.loads(z.read(root + 'coverage.json'))
        check(report['quantityRelease'] is False and report['engineeringApproved'] is False, 'issue flag')
        hosts = report['coverage']
        check(len(hosts) == len({h['objectId'] for h in hosts}) == 32, 'host coverage')
        for i, host in enumerate(hosts, 1):
            for kind in ('section', 'elevation'):
                name = f'members/member-{i:04d}/{kind}.dxf'
                check(name in host['fileNames'], name)
                src, dest = Path(tmp)/'in.dxf', Path(tmp)/'out.dxf'
                src.write_bytes(z.read(root + name))
                doc = ezdxf.readfile(src)
                model = doc.modelspace()
                check(doc.units == 4, 'millimetres')
                texts = {t.dxf.text for t in model.query('TEXT')}
                check('BINDING SHA256 ' + host['bindingSHA256'] in texts, 'binding')
                check('REFERENCE ONLY - NOT FOR CONSTRUCTION' in texts, 'scope')
                segments = model.query('LINE')
                if kind == 'section':
                    bars = model.query('CIRCLE')
                    check(len(bars) == 4 and all(abs(c.dxf.radius - 12/math.sqrt(math.pi)) < 1e-6 for c in bars), 'bars')
                    check({(round(c.dxf.center.x, 6), round(c.dxf.center.y, 6)) for c in bars} ==
                          {(-150, -80), (-150, 80), (150, -80), (150, 80)}, 'centres')
                    circles += len(bars)
                else:
                    stations = sorted(v.dxf.start.x for v in segments if v.dxf.start.x == v.dxf.end.x
                                      and abs(v.dxf.end.y - v.dxf.start.y) == 202)
                    check(len(stations) == host['hoopCount'] and stations[0] == 30, 'ring count or start')
                    check(stations[-1] == (1970 if host['objectId'].startswith('OB') else 2970), 'ring end')
                    check(all(0 < b-a <= 200 for a, b in zip(stations, stations[1:])), 'spacing')
                    hoops += len(stations)
                lines += len(segments)
                model.add_text('independent receiving edit', dxfattribs={'height': 4, 'insert': (0, -280)})
                doc.saveas(dest)
                reopened = ezdxf.readfile(dest)
                check(reopened.units == 4 and len(reopened.modelspace().query('LINE')) == len(segments), 'reopen')
                check(any(t.dxf.text == 'independent receiving edit' for t in reopened.modelspace().query('TEXT')), 'edit')
                count += 1
        check(count == 64 and circles == 128 and hoops == 432, 'coverage')
        # Equal numbers of 2 and 3 m members, two 20 mm end covers, 144 mm² per bar.
        mass = (128*144*(2500-40) + 432*math.pi*4**2*(2*(352+202-4*16)+2*math.pi*16))*7850/1e9
        check(abs(report['nominalMassKg'] - mass) < 1e-8, 'mass')
        return dict(ezdxf=ezdxf.__version__, dxfEditedAndReopened=count, lines=lines, bars=circles, rings=hoops,
                    nominalMassKg=mass, quantityRelease=False, readyForConstruction=False)


if __name__ == '__main__':
    print(json.dumps(inspect(Path(sys.argv[1]), json.loads(Path(sys.argv[2]).read_text(encoding='utf-8')))))

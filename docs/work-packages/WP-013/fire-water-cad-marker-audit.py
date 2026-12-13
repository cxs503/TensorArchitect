"""Check standalone schedule identities and row coverage, not CAD cell values."""
import csv, json, pathlib, re, sys
from collections import defaultdict
import ezdxf

def validate(sheets, expected, digest):
    coverage = defaultdict(list)
    for texts in sheets:
        ids = [t for t in texts if t.startswith('TABLE-ID ')]
        if not ids:
            assert not any(t.startswith(('ROW ', 'INPUT SHA256 ')) for t in texts)
            continue
        assert len(ids) == 1 and ids[0].startswith('TABLE-ID 1/1 ')
        name = ids[0].split(' ', 2)[2]
        assert name in expected
        assert [t for t in texts if t.startswith('INPUT SHA256 ')] == ['INPUT SHA256 '+digest]
        for t in texts:
            if not t.startswith('ROW '): continue
            m = re.fullmatch(r'ROW (\d+) \| LINES (\d+)-(\d+)/(\d+) \| GROUP 1/1', t)
            assert m, t
            row, first, last, total = map(int, m.groups())
            assert 1 <= row <= expected[name] and first == 1 and last == total >= 1
            coverage[name].append(row)
    assert set(coverage) == set(expected)
    for name, count in expected.items():
        assert sorted(coverage[name]) == list(range(1, count+1)), name
    return sum(map(len, coverage.values()))

if __name__ == '__main__':
    p = pathlib.Path(sys.argv[1]); receipt = json.loads((p/'receipt.json').read_text())
    calc = json.loads((p/'calculation.json').read_text())
    expected = {name: len(list(csv.DictReader((p/(name+'.csv')).open(encoding='utf-8-sig')))) for name in ('scenarios','outlets','pipe-duty','pipe-quantities')}
    for scenario in calc['results']:
        prefix = 'hydraulic-network-'+scenario['scenario']['id']
        expected[prefix+'-nodes'] = len(scenario['hydraulic']['results']['nodes'])
        expected[prefix+'-connections'] = len(scenario['hydraulic']['results']['links'])
    sheets = [[e.dxf.text for e in ezdxf.readfile(p/f['name']).modelspace().query('TEXT')] for f in receipt['files'] if f['name'].endswith('.dxf')]
    digest = receipt['inputSHA256']; rows = validate(sheets, expected, digest)
    for altered in [sheets[1:], [[t for t in page if not t.startswith('ROW 1 ')] for page in sheets], [[t.replace(digest,'0'*64) for t in page] for page in sheets]]:
        try: validate(altered, expected, digest)
        except AssertionError: pass
        else: raise AssertionError('corrupted drawing set accepted')
    print(json.dumps({'nativeDXF':len(sheets),'scheduleTables':len(expected),'rowMarkers':rows,'negativeRejected':3,'cellValuesChecked':False}))

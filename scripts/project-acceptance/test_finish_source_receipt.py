"""Run against actual issued public synthetic ZIPs and separate CAD receipts."""
import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from finish_source_receipt import audit_sources, sha


class SourceReceiptTests(unittest.TestCase):
    def test_archive_and_rehashed_negatives(self):
        for name in ('office', 'storage'):
            with self.subTest(sample=name):
                original = Path(os.environ['TA_FINISH_ARCHIVES']) / (name + '.zip')
                receipt = json.loads((Path(os.environ['TA_FINISH_RECEIPTS']) / (name + '.json')).read_text())
                association = receipt['association']
                pins = (association['projectSHA256'], association['inputSHA256'])
                result = audit_sources(original, receipt['archiveSHA256'], *pins)
                self.assertGreater(result['sourceCells'], 0)
                self.assertFalse(result['engineeringApproved'])
                with self.assertRaisesRegex(ValueError, 'source or input mismatch'):
                    audit_sources(original, receipt['archiveSHA256'], '0' * 64, pins[1])
                with zipfile.ZipFile(original) as z:
                    base = {n: z.read(n) for n in z.namelist()}
                for mutation in ('row', 'column', 'missing', 'diagram', 'csv', 'rate', 'budget', 'level'):
                    with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as tmp:
                        data = dict(base)
                        m = json.loads(data['manifest.json'])
                        p = json.loads(data['production-result.json'])
                        if mutation in ('row', 'column', 'missing', 'diagram'):
                            sheet = m['sheets'][0] if mutation != 'diagram' else next(s for s in m['sheets'] if 'diagramId' in s['sourceReferences'][0])
                            ref = sheet['sourceReferences'][0]
                            if mutation == 'row':
                                ref['rowIndex'] = 999999
                            elif mutation == 'column':
                                ref['columnKeys'].append('unknown')
                            elif mutation == 'missing':
                                sheet['sourceReferences'].pop(0)
                            else:
                                ref['sourceLineCount'] += 1
                            svg = ET.fromstring(data[sheet['svg']])
                            meta = svg.find('{http://www.w3.org/2000/svg}metadata')
                            obj = json.loads(meta.text)
                            obj['sourceReferences'] = sheet['sourceReferences']
                            meta.text = json.dumps(obj)
                            data[sheet['svg']] = ET.tostring(svg)
                        elif mutation == 'csv':
                            key = next(n for n in data if n.endswith('-horizontal-finish-quantities.csv'))
                            data[key] = data[key].replace(b'"80"', b'"81"', 1)
                            self.assertNotEqual(data[key], base[key])
                        elif mutation == 'rate':
                            p['rooms'][0]['result']['results']['lines'][0]['rate'] = None
                        elif mutation == 'budget':
                            p['budgets'][0]['knownSubtotal'] += 1
                            p['rooms'][0]['result']['results']['combinedFinishBudget']['knownSubtotal'] += 1
                        else:
                            p['levels'][0]['knownSubtotal'] += 1
                            m['levels'] = p['levels']
                        data['production-result.json'] = json.dumps(p).encode()
                        for f in m['files']:
                            f['sha256'] = sha(data[f['name']])
                        data['manifest.json'] = json.dumps(m).encode()
                        edited = Path(tmp) / 'edited.zip'
                        with zipfile.ZipFile(edited, 'w') as z:
                            for k, v in data.items():
                                z.writestr(k, v)
                        with self.assertRaises(ValueError):
                            audit_sources(edited, sha(edited.read_bytes()), *pins)
                self.assertEqual(sha(original.read_bytes()), receipt['archiveSHA256'])


if __name__ == '__main__':
    unittest.main()

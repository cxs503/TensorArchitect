"""Run against an independently retained synthetic finish archive and receipt."""
import argparse
import io
import json
import tempfile
import zipfile
from pathlib import Path

import ezdxf
import fitz

from finish_dxf_plot import proof, sha, MM


def verify(archive, receipt, font, index):
    r = json.loads(Path(receipt).read_text())
    a = r['association']
    s, p, i = r['archiveSHA256'], a['projectSHA256'], a['inputSHA256']
    with tempfile.TemporaryDirectory() as temp:
        temp = Path(temp)
        output = temp / 'proof.pdf'
        result = proof(archive, s, p, i, font, index, output)
        assert result['pdfSHA256'] == sha(output.read_bytes())
        assert result['fontSubstitution'] and not result['targetFontPrintVerified']
        assert len(result['sheets']) == len(r['sheets'])
        for actual, expected in zip(result['sheets'], r['sheets']):
            assert actual['sheet'] == expected['sheet']
            assert actual['lines'] == expected['lines'] and actual['texts'] == expected['texts']
            assert not actual['frameWarnings']
        with fitz.open(output) as pdf:
            assert len(pdf) == len(r['sheets'])
            for page in pdf:
                assert abs(page.rect.width / MM - 420) < .01
                assert abs(page.rect.height / MM - 297) < .01
                assert i in page.get_text()
        with zipfile.ZipFile(archive) as z:
            members = {name: z.read(name) for name in z.namelist()}
        m = json.loads(members['manifest.json'])
        name = m['sheets'][0]['dxf']
        drawing = ezdxf.read(io.StringIO(members[name].decode('utf-8')))
        drawing.modelspace().query('TEXT')[0].dxf.rotation = 15
        buffer = io.StringIO()
        drawing.write(buffer)
        members[name] = buffer.getvalue().encode('utf-8')
        for f in m['files']:
            if f['name'] == name:
                f['sha256'] = sha(members[name])
        members['manifest.json'] = json.dumps(m, ensure_ascii=False).encode('utf-8')
        changed = temp / 'changed.zip'
        with zipfile.ZipFile(changed, 'w') as z:
            for name, data in members.items():
                z.writestr(name, data)
        cases = [(archive, '0'*64, p, i, 'archive digest mismatch'),
                 (archive, s, '0'*64, i, 'source or input mismatch'),
                 (archive, s, p, '0'*64, 'source or input mismatch'),
                 (changed, sha(changed.read_bytes()), p, i, 'unsupported text transform')]
        for src, s2, p2, i2, message in cases:
            out = temp / 'rejected.pdf'
            try:
                proof(src, s2, p2, i2, font, index, out)
            except ValueError as exc:
                assert str(exc) == message, str(exc)
                assert not out.exists()
            else:
                raise AssertionError('expected rejection: ' + message)
        assert sha(Path(archive).read_bytes()) == s
        print(json.dumps({'sheets': len(result['sheets']), 'negativeCases': len(cases), 'originalUnchanged': True}))


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('archive')
    cli.add_argument('receipt')
    cli.add_argument('--font', required=True)
    cli.add_argument('--font-index', type=int, required=True)
    args = cli.parse_args()
    verify(args.archive, args.receipt, args.font, args.font_index)

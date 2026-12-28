"""Independent read/edit/reopen check for selected-room draft DXF archives."""
import argparse
import hashlib
import io
import json
import zipfile
from pathlib import Path

import ezdxf


def digest(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def receive(path, archive_sha, project_sha, input_sha):
    raw = Path(path).read_bytes()
    require(digest(raw) == archive_sha, 'archive digest mismatch')
    receipts = []
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        names = z.namelist()
        require(len(names) == len(set(names)), 'duplicate members')
        m = json.loads(z.read('manifest.json'))
        a = m['association']
        require(a['projectSHA256'] == project_sha and a['inputSHA256'] == input_sha,
                'source or input mismatch')
        require(m['engineeringApproved'] is False and m['readyForConstruction'] is False
                and m['wholeProjectBudget'] is None, 'not a selected draft')
        listed = [f['name'] for f in m['files']]
        require(len(listed) == len(set(listed)) and 'manifest.json' not in listed
                and set(names) == set(listed) | {'manifest.json'}, 'member mismatch')
        for f in m['files']:
            require(digest(z.read(f['name'])) == f['sha256'], 'member digest mismatch')
        drawings = [s['dxf'] for s in m['sheets']]
        require(drawings and len(drawings) == len(set(drawings)) and
                set(drawings) == {n for n in listed if n.endswith('.dxf')}, 'sheet mismatch')
        for name in drawings:
            d = ezdxf.read(io.StringIO(z.read(name).decode('utf-8')))
            audit = d.audit()
            require(not audit.errors and not audit.fixes and d.units == 4, 'DXF audit or units')
            space = d.modelspace()
            texts, lines = list(space.query('TEXT')), list(space.query('LINE'))
            require(texts and lines and any(t.dxf.text == 'INPUT SHA256 ' + input_sha for t in texts),
                    'missing editable geometry or input marker')
            original_text = texts[0].dxf.text
            original_start = lines[0].dxf.start
            texts[0].dxf.text = original_text + ' [EDIT CHECK]'
            lines[0].dxf.start = original_start + (1, 0, 0)
            buffer = io.StringIO()
            d.write(buffer)
            reopened = ezdxf.read(io.StringIO(buffer.getvalue()))
            again = reopened.audit()
            require(not again.errors and not again.fixes and reopened.units == 4,
                    'edited DXF audit or units')
            rt, rl = list(reopened.modelspace().query('TEXT')), list(reopened.modelspace().query('LINE'))
            require(len(rt) == len(texts) and len(rl) == len(lines) and
                    rt[0].dxf.text == texts[0].dxf.text and rl[0].dxf.start == lines[0].dxf.start,
                    'edit roundtrip mismatch')
            require(any(t.dxf.text == 'INPUT SHA256 ' + input_sha for t in rt), 'lost input marker')
            receipts.append({'sheet': name, 'lines': len(lines), 'texts': len(texts),
                             'fonts': sorted({s.dxf.font for s in d.styles}), 'editReopen': True})
    require(digest(Path(path).read_bytes()) == archive_sha, 'original changed')
    return {'archiveSHA256': archive_sha, 'association': a, 'parser': ezdxf.__version__,
            'sheets': receipts, 'engineeringApproved': False, 'readyForConstruction': False,
            'nativeDWGVerified': False, 'targetFontPrintVerified': False}


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('archive')
    cli.add_argument('--archive-sha', required=True)
    cli.add_argument('--project-sha', required=True)
    cli.add_argument('--input-sha', required=True)
    args = cli.parse_args()
    print(json.dumps(receive(args.archive, args.archive_sha, args.project_sha, args.input_sha),
                     ensure_ascii=False, indent=2))

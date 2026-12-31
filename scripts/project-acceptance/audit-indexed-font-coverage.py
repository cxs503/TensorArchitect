"""Indexed BIM DXF font preflight; never a CAD client or print receipt."""
import argparse
import hashlib
import io
import json
import pathlib
import zipfile

import ezdxf
from fontTools.ttLib import TTFont


def digest(data):
    return hashlib.sha256(data).hexdigest()


def need(condition, message):
    if not condition:
        raise ValueError(message)


def audit(archive, directory, expected_sha, fonts, candidate=False):
    raw = pathlib.Path(archive).read_bytes()
    need(digest(raw) == expected_sha, 'stale archive digest')
    prefix = directory.rstrip('/') + '/' if directory else ''
    mapping = {}
    for style, path, face in fonts:
        key = style.casefold()
        need(key not in mapping, 'ambiguous font mapping')
        p = pathlib.Path(path)
        data = p.read_bytes()
        n = int(face)
        need(n >= 0 and (data[:4] == b'ttcf' or n == 0), 'invalid font face')
        with TTFont(io.BytesIO(data), fontNumber=n) as font:
            cmap = font.getBestCmap() or {}
            mapping[key] = (p.name, n, digest(data),
                            {cp for cp, glyph in cmap.items() if glyph != '.notdef'})
    result = dict(archive_sha256=expected_sha, candidate_only=candidate,
                  sheets=[], target_client_verified=False, physical_print_verified=False,
                  formal_approval_verified=False)
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        def read(name):
            need(isinstance(name, str) and pathlib.PurePosixPath(name).name == name,
                 'invalid indexed filename')
            need(z.namelist().count(prefix + name) == 1, 'missing or ambiguous indexed file')
            return z.read(prefix + name)
        index = json.loads(read('BIM-drawings-index.json'))
        need(index['units'] == 'mm' and index['worldUnits'] == 'm', 'index units')
        sheets = index['sheets']
        need(bool(sheets), 'empty index')
        for field in ('id', 'dxf'):
            need(len({s[field] for s in sheets}) == len(sheets), 'duplicate sheet')
        for sheet in sheets:
            source = read(sheet['dxf'])
            doc = ezdxf.read(io.StringIO(source.decode('utf-8-sig')))
            msp = doc.modelspace()
            need(doc.units == 4, 'drawing units')
            need(all(e.dxftype() in ('LINE', 'TEXT') for e in msp), 'unsupported DXF entity')
            need(not any(len(layout) for layout in doc.layouts if layout.name != msp.name),
                 'unsupported paperspace')
            groups = {}
            for entity in msp.query('TEXT'):
                style = doc.styles.get(entity.dxf.style)
                key = style.dxf.name.casefold()
                groups.setdefault(key, set()).update(ord(c) for c in entity.dxf.text if not c.isspace())
            row = dict(dxf_sha256=digest(source), text_entities=len(msp.query('TEXT')), styles=[])
            need(bool(groups), 'no indexed text')
            for key, chars in sorted(groups.items()):
                style = doc.styles.get(key)
                item = dict(style=key, declared_font=style.dxf.font, characters=len(chars))
                if key not in mapping:
                    item.update(coverage_passed=False, blockers=['missing_font_mapping'])
                else:
                    name, face, sha, coverage = mapping[key]
                    missing = sorted(chars - coverage)
                    blockers = []
                    if style.dxf.bigfont:
                        blockers.append('unsupported_bigfont')
                    if style.dxf.font.casefold() != name.casefold() and not candidate:
                        blockers.append('declared_font_mismatch')
                    if missing:
                        blockers.append('missing_glyphs')
                    item.update(font=name, face=face, font_sha256=sha,
                                missing_codepoints=[f'U+{cp:04X}' for cp in missing],
                                coverage_passed=not blockers, blockers=blockers)
                row['styles'].append(item)
            result['sheets'].append(row)
    result['coverage_passed'] = all(s['coverage_passed'] for row in result['sheets'] for s in row['styles'])
    need(digest(pathlib.Path(archive).read_bytes()) == expected_sha, 'archive changed during audit')
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    parser.add_argument('directory')
    parser.add_argument('expected_sha256')
    parser.add_argument('--font', nargs=3, action='append', default=[], metavar=('STYLE', 'FILE', 'FACE'))
    parser.add_argument('--candidate', action='store_true', help='evaluate a replacement only; does not alter DXF')
    args = parser.parse_args()
    result = audit(args.archive, args.directory, args.expected_sha256, args.font, args.candidate)
    print(json.dumps(result, indent=2, ensure_ascii=False))
    raise SystemExit(0 if result['coverage_passed'] else 1)

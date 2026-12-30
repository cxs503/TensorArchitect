"""Preflight operator-selected font faces for indexed DXF LINE/TEXT modelspace sheets."""
import argparse
import hashlib
import io
import json
import pathlib
import zipfile

import ezdxf
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def audit(archive, directory, mapping):
    # A proposed mapping is NOT evidence that the receiving CAD client uses it.
    source = pathlib.Path(archive)
    digest = sha(source.read_bytes())
    prefix = directory.rstrip('/') + '/' if directory else ''
    require(isinstance(mapping, dict), 'invalid font mapping')
    result = dict(archive_sha256=digest, sheets=0, text_entities=0,
                  cjk_text_entities=0, unmapped_text_entities=0,
                  unsupported_sheets=0, missing_glyph_occurrences=0,
                  checked_glyph_occurrences=0, distinct_face_glyphs_checked=0,
                  faces=[], candidate_font_coverage_pass=False,
                  target_client_verified=False, font_rendering_verified=False,
                  physical_print_verified=False)
    faces = {}
    try:
        with zipfile.ZipFile(source) as z:
            def read(name):
                require(isinstance(name, str) and pathlib.PurePosixPath(name).name == name,
                        'invalid indexed filename')
                require(z.namelist().count(prefix + name) == 1, 'missing or ambiguous file')
                return z.read(prefix + name)

            index = json.loads(read('BIM-drawings-index.json'))
            require(index['units'] == 'mm' and index['worldUnits'] == 'm', 'index units')
            sheets = index['sheets']
            require(bool(sheets) and len({s['dxf'] for s in sheets}) == len(sheets),
                    'empty or duplicate indexed drawing')
            for sheet in sheets:
                doc = ezdxf.read(io.StringIO(read(sheet['dxf']).decode('utf-8-sig')))
                require(doc.units == 4, 'drawing units')
                result['sheets'] += 1
                msp = doc.modelspace()
                # Do not claim coverage of nested blocks, MTEXT formatting or paperspace.
                if (any(e.dxftype() not in ('LINE', 'TEXT') for e in msp)
                        or any(len(layout) for layout in doc.layouts if layout.name != msp.name)):
                    result['unsupported_sheets'] += 1
                for e in msp.query('TEXT'):
                    value = e.dxf.text
                    result['text_entities'] += 1
                    result['cjk_text_entities'] += int(any('\u3400' <= ch <= '\u9fff' for ch in value))
                    if '%%' in value or '\\' in value or any(ord(ch) < 32 for ch in value):
                        raise ValueError('unsupported CAD text escape or control')
                    style = doc.styles.get(e.dxf.style)
                    spec = mapping.get(style.dxf.name)
                    if spec is None:
                        result['unmapped_text_entities'] += 1
                        continue
                    require(isinstance(spec, dict) and set(spec) == {'path', 'face'}
                            and type(spec['face']) is int and spec['face'] >= 0,
                            'invalid explicit font face')
                    key = (spec['path'], spec['face'])
                    if key not in faces:
                        data = pathlib.Path(key[0]).read_bytes()
                        require(data[:4] == b'ttcf' or key[1] == 0, 'invalid standalone font face')
                        font = TTFont(io.BytesIO(data), fontNumber=key[1])
                        faces[key] = (font, font.getBestCmap() or {}, font.getGlyphSet(), {})
                        result['faces'].append(dict(sha256=sha(data), face=key[1]))
                    _, cmap, glyphs, cache = faces[key]
                    for ch in value:
                        if ch.isspace():
                            continue
                        cp = ord(ch)
                        if cp not in cache:
                            name = cmap.get(cp)
                            bounds = None
                            if name and name != '.notdef':
                                pen = BoundsPen(glyphs)
                                glyphs[name].draw(pen)
                                bounds = pen.bounds
                            cache[cp] = bounds is not None and bounds[2] > bounds[0] and bounds[3] > bounds[1]
                            result['distinct_face_glyphs_checked'] += 1
                        result['checked_glyph_occurrences'] += 1
                        result['missing_glyph_occurrences'] += int(not cache[cp])
    finally:
        for font, _, _, _ in faces.values():
            font.close()
    require(sha(source.read_bytes()) == digest, 'source archive changed')
    result['candidate_font_coverage_pass'] = bool(result['checked_glyph_occurrences']) and not any(
        result[k] for k in ('unmapped_text_entities', 'unsupported_sheets', 'missing_glyph_occurrences'))
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    parser.add_argument('directory')
    parser.add_argument('mapping', help='JSON file: style name -> {path, face index}; operator supplied')
    args = parser.parse_args()
    report = audit(args.archive, args.directory, json.loads(pathlib.Path(args.mapping).read_text()))
    print(json.dumps(report, indent=2, sort_keys=True))
    raise SystemExit(0 if report['candidate_font_coverage_pass'] else 2)

"""Check ordered model-space LINE/TEXT against the indexed A3 SVG projection.

For the current exporter only: paper viewport centers are (206,136.5) mm
for orthographic sheets and (132,149) mm for room plans with a register.
Not a CAD client, printer, object geometry reconstruction or approval receipt.
"""
import argparse
import hashlib
import io
import json
import math
import pathlib
import re
import tempfile
import xml.etree.ElementTree as ET
import zipfile

import ezdxf

NS = '{http://www.w3.org/2000/svg}'
TOL_MM = 0.001


def need(condition, message):
    if not condition:
        raise ValueError(message)


def finite(*values):
    need(all(math.isfinite(v) for v in values), 'nonfinite geometry')
    return values


def audit(archive, directory):
    source = pathlib.Path(archive)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    prefix = directory.rstrip('/') + '/' if directory else ''
    result = dict(archive_sha256=digest, sheets=0, lines=0, texts=0,
                  associated_dimension_texts=0, overall_dimension_values=0,
                  max_position_error_mm=0.0, unpaired_paper_annotations=0,
                  unpaired_dxf_annotations=0, unpaired_overall_dimension_lines=0,
                  target_client_verified=False, physical_print_verified=False,
                  formal_approval_verified=False)
    with zipfile.ZipFile(source) as z:
        def read(name):
            need(isinstance(name, str) and pathlib.PurePosixPath(name).name == name,
                 'invalid indexed filename')
            need(z.namelist().count(prefix + name) == 1, 'missing or ambiguous file')
            return z.read(prefix + name)

        index = json.loads(read('BIM-drawings-index.json'))
        need(index['units'] == 'mm' and index['worldUnits'] == 'm', 'index units')
        sheets = index['sheets']
        need(bool(sheets), 'empty index')
        for field in ('id', 'dxf', 'svg'):
            need(len({s[field] for s in sheets}) == len(sheets), 'duplicate sheet')
        for s in sheets:
            root = ET.fromstring(read(s['svg']))
            doc = ezdxf.read(io.StringIO(read(s['dxf']).decode('utf-8-sig')))
            kind = s['view']['kind']
            need(kind in ('plan', 'section', 'elevation', 'room-plan'), 'unsupported view')
            room = kind == 'room-plan'
            scale = s['scale']
            need(type(scale) in (int, float) and math.isfinite(scale) and scale > 0,
                 'invalid scale')
            need(doc.units == 4 and s['paper'] == 'A3' and root.get('width') == '420mm'
                 and root.get('height') == '297mm' and root.get('viewBox') == '0 0 420 297'
                 and root.get('data-units') == 'mm' and float(root.get('data-scale')) == scale,
                 'units, paper or scale mismatch')
            b = s['bounds']
            lo, hi = finite(*b['min']), finite(*b['max'])
            need(len(lo) == len(hi) == 2 and all(a <= c for a, c in zip(lo, hi)), 'invalid bounds')
            cx, cy = ((a+c)*500 for a, c in zip(lo, hi))
            px = 132 if room else 206

            def world(e, x, y):
                return finite(cx+(float(e.get(x))-px)*scale,
                              cy-(float(e.get(y))-(149 if room else 136.5))*scale, 0.0)

            def position(actual, expected):
                error = max(abs(a-b) for a,b in zip(finite(*actual), expected))
                need(error <= TOL_MM, 'model position mismatch')
                result['max_position_error_mm'] = max(result['max_position_error_mm'], error)

            need(not any(e.get('transform') for e in root.iter() if e.tag != NS+'text'),
                 'unsupported SVG transform')
            msp = doc.modelspace()
            need(all(e.dxftype() in ('LINE', 'TEXT') for e in msp), 'unsupported DXF entity')
            need(not any(len(layout) for layout in doc.layouts if layout.name != msp.name),
                 'unsupported paperspace')
            dl, dt = list(msp.query('LINE')), list(msp.query('TEXT'))
            sl = [e for e in root.iter(NS+'line') if e.get('data-layer')]
            st = [e for e in root.iter(NS+'text') if e.get('data-layer')]
            need(bool(sl) and len(dl) == len(sl)+(0 if room else 6), 'line count mismatch')
            need(len(dt) == len(st)+(3 if room else 5), 'text count mismatch')
            # Direct exporter order is intentional. Edited/reordered streams require a different audit.
            for e,f in zip(dl,sl):
                need(e.dxf.layer == f.get('data-layer'), 'line layer mismatch')
                position(e.dxf.start, world(f,'x1','y1'))
                position(e.dxf.end, world(f,'x2','y2'))
                result['lines'] += 1
            for e,f in zip(dt,st):
                need(e.dxf.layer == f.get('data-layer') and e.dxf.text == (f.text or ''),
                     'text layer or value mismatch')
                expected = world(f,'x','y')
                position(e.dxf.insert, expected)
                position(e.dxf.align_point, expected)
                anchor = f.get('text-anchor', 'start')
                need(anchor in ('start','middle','end') and e.dxf.halign ==
                     ('start','middle','end').index(anchor) and e.dxf.valign == 0,
                     'text alignment mismatch')
                need(abs(e.dxf.height-float(f.get('font-size'))*scale) <= TOL_MM,
                     'text height mismatch')
                rotation = 0.0
                if f.get('transform'):
                    match = re.fullmatch(r'rotate\(([-+.0-9eE]+) ([-+.0-9eE]+) ([-+.0-9eE]+)\)', f.get('transform'))
                    need(match is not None, 'unsupported text transform')
                    angle, x, y = finite(*map(float, match.groups()))
                    need(abs(x-float(f.get('x'))) <= 1e-7 and abs(y-float(f.get('y'))) <= 1e-7,
                         'text rotation center mismatch')
                    rotation = -angle
                need(abs((e.dxf.rotation-rotation+180)%360-180) <= 1e-6, 'text rotation mismatch')
                result['texts'] += 1
                result['associated_dimension_texts'] += int(e.dxf.layer == 'TA_DIM')
            if not room:
                need(all(e.dxf.layer == 'TA_DIM' for e in dl[len(sl):]), 'unexpected overall lines')
                result['unpaired_overall_dimension_lines'] += 6
                for e, role in zip(dt[len(st):len(st)+2], ('horizontal-dimension','vertical-dimension')):
                    matching = [f for f in root.iter(NS+'text') if f.get('data-role') == role]
                    need(len(matching) == 1 and e.dxf.layer == 'TA_DIM' and e.dxf.text == matching[0].text,
                         'overall dimension value mismatch')
                    result['overall_dimension_values'] += 1
            need(all(e.dxf.layer == 'TA_TEXT' for e in dt[-3:]), 'unexpected DXF title annotations')
            result['unpaired_dxf_annotations'] += 3
            result['unpaired_paper_annotations'] += sum(not e.get('data-layer') for e in root.iter(NS+'text'))-(0 if room else 2)
            result['sheets'] += 1
    need(hashlib.sha256(source.read_bytes()).hexdigest() == digest, 'source archive changed')
    return result


def negative_replay(archive, directory):
    # Mutate independent copies of a real exported sheet, never the source.
    prefix = directory.rstrip('/') + '/'
    with zipfile.ZipFile(archive) as original, tempfile.TemporaryDirectory() as tmp:
        index = json.loads(original.read(prefix+'BIM-drawings-index.json'))
        sheet = next(s for s in index['sheets'] if s['view']['kind'] == 'plan')
        name = prefix+sheet['dxf']
        original_dxf = original.read(name).decode('utf-8-sig')
        result = {}
        for mode in ('translated_line', 'changed_text', 'shifted_text_alignment', 'rotated_text'):
            doc = ezdxf.read(io.StringIO(original_dxf))
            msp = doc.modelspace()
            line = next(e for e in msp.query('LINE') if e.dxf.layer != 'TA_DIM')
            text = next(iter(msp.query('TEXT')))
            if mode == 'translated_line':
                delta = ezdxf.math.Vec3(25,0,0)
                line.dxf.start += delta
                line.dxf.end += delta
            elif mode == 'changed_text':
                text.dxf.text += '!'
            elif mode == 'shifted_text_alignment':
                text.dxf.align_point += ezdxf.math.Vec3(25,0,0)
            else:
                text.dxf.rotation += 15
            out = io.StringIO()
            doc.write(out)
            candidate = pathlib.Path(tmp)/'mutation.zip'
            with zipfile.ZipFile(candidate,'w',zipfile.ZIP_DEFLATED) as target:
                for entry in original.infolist():
                    if entry.filename.startswith(prefix):
                        target.writestr(entry.filename, out.getvalue().encode('utf-8')
                                        if entry.filename == name else original.read(entry))
            try:
                audit(candidate, directory)
            except ValueError as exc:
                result[mode] = str(exc)
            else:
                raise AssertionError('unexpectedly accepted: '+mode)
        return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    parser.add_argument('directory')
    parser.add_argument('--negative-replay', action='store_true')
    args = parser.parse_args()
    result = audit(args.archive,args.directory)
    if args.negative_replay:
        result['negative_replay'] = negative_replay(args.archive,args.directory)
    print(json.dumps(result, indent=2, sort_keys=True))

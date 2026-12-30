"""Independent indexed drawing audit; no project IDs, text or geometry in output."""
import argparse
import collections
import io
import json
import math
import pathlib
import re
import xml.etree.ElementTree as ET
import zipfile

import ezdxf


def need(condition, message):
    if not condition:
        raise ValueError(message)


def audit(archive, directory):
    prefix = directory.rstrip('/') + '/' if directory else ''
    with zipfile.ZipFile(archive) as z:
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
        result = dict(sheets=len(sheets), geometry_lines=0, max_length_error_mm=0.0,
                      cjk_text_entities=0, sheets_with_cjk_legacy_font=0,
                      scale_counts={}, physical_client_verified=False,
                      font_rendering_verified=False, physical_print_verified=False)
        scales = collections.Counter()
        for s in sheets:
            scale = s['scale']
            need(type(scale) in (int, float) and math.isfinite(scale) and scale > 0,
                 'invalid scale')
            doc = ezdxf.read(io.StringIO(read(s['dxf']).decode('utf-8-sig')))
            root = ET.fromstring(read(s['svg']))
            need(doc.units == 4 and root.get('data-units') == 'mm', 'drawing units')
            need(s['paper'] == 'A3' and root.get('width') == '420mm' and
                 root.get('height') == '297mm' and root.get('viewBox') == '0 0 420 297',
                 'unsupported or mismatched paper geometry')
            need(float(root.get('data-scale')) == scale, 'declared scale mismatch')
            a, b = collections.defaultdict(list), collections.defaultdict(list)
            for e in doc.modelspace().query('LINE'):
                if e.dxf.layer != 'TA_DIM':
                    a[e.dxf.layer].append((e.dxf.end - e.dxf.start).magnitude)
            for e in root.iter('{http://www.w3.org/2000/svg}line'):
                layer = e.get('data-layer')
                if layer and layer != 'TA_DIM':
                    b[layer].append(scale * math.hypot(float(e.get('x2')) - float(e.get('x1')),
                                                       float(e.get('y2')) - float(e.get('y1'))))
            need(bool(a) and a.keys() == b.keys(), 'geometry layer coverage mismatch')
            for layer in a:
                need(len(a[layer]) == len(b[layer]), 'geometry line count mismatch')
                for x, y in zip(sorted(a[layer]), sorted(b[layer])):
                    error = abs(x - y)
                    need(math.isfinite(error) and error <= 0.001, 'geometry scale mismatch')
                    result['max_length_error_mm'] = max(result['max_length_error_mm'], error)
                    result['geometry_lines'] += 1
            legacy = False
            for e in doc.modelspace().query('TEXT'):
                if re.search(r'[\u3400-\u9fff]', e.dxf.text):
                    result['cjk_text_entities'] += 1
                    style = doc.styles.get(e.dxf.style)
                    if style.dxf.font.lower() in ('txt', 'txt.shx') and not style.dxf.bigfont:
                        legacy = True
            result['sheets_with_cjk_legacy_font'] += int(legacy)
            scales[str(scale)] += 1
        result['scale_counts'] = dict(scales)
        return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    parser.add_argument('directory')
    args = parser.parse_args()
    print(json.dumps(audit(args.archive, args.directory), indent=2, sort_keys=True))

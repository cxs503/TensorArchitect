"""Measure marked spans in one orthographic survey view, bound to its received original."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
import math
import os
from tempfile import NamedTemporaryFile
from pathlib import Path
from PIL import Image


def unique(pairs):
    obj = {}
    for name, value in pairs:
        if name in obj:
            raise ValueError(f'Duplicate JSON key: {name}')
        obj[name] = value
    return obj


def read_limited(path, limit):
    with Path(path).open('rb') as stream:
        value = stream.read(limit + 1)
    if len(value) > limit:
        raise ValueError('Input exceeds the size limit')
    return value


def read_json(path, limit):
    data = read_limited(path, limit)
    return json.loads(data, object_pairs_hook=unique), sha256(data).hexdigest()


def fields(obj, names):
    if not isinstance(obj, dict) or set(obj) != set(names.split()):
        raise ValueError('Missing or unexpected fields; expected ' + names)


def number(v):
    if type(v) not in (float, int) or not math.isfinite(v):
        raise ValueError('Expected a finite number')
    return v


def positive_mm(v):
    if not 0 < number(v) <= 10_000_000:
        raise ValueError('Labelled length must be in millimetres')
    return v


def label(value):
    if (not isinstance(value, str) or not value.strip() or len(value) > 500
            or any(ord(ch) < 32 or ord(ch) == 127 for ch in value)):
        raise ValueError('A short nonempty source label is required')
    return value.strip()


def point(value, bounds):
    if not isinstance(value, list) or len(value) != 2:
        raise ValueError('Expected a pixel coordinate pair')
    x, y = map(number, value)
    left, top, right, bottom = bounds
    if not left <= x <= right or not top <= y <= bottom:
        raise ValueError('Pixel outside the declared view')
    return (x, y)


def span(item, bounds, labelled=False):
    fields(item, 'name start end lengthMM' if labelled else 'name start end')
    name = label(item['name'])
    start, end = (point(item[k], bounds) for k in ('start', 'end'))
    if math.dist(start, end) < 1:
        raise ValueError('A span needs two distinct pixel locations')
    result = {'name': name, 'start': start, 'end': end}
    if labelled:
        result['lengthMM'] = positive_mm(item['lengthMM'])
    return result


def vector(item):
    return tuple(b-a for a, b in zip(item['start'], item['end']))


def cross(u, v):
    return u[0]*v[1] - u[1]*v[0]


def measure(request, image_size):
    width, height = image_size
    box = request['viewPixels']
    if not isinstance(box, list) or len(box) != 4:
        raise ValueError('Expected a view rectangle in source pixels')
    left, top = point(box[:2], (0, 0, width-1, height-1))
    right, bottom = point(box[2:], (0, 0, width-1, height-1))
    if not (left < right and top < bottom):
        raise ValueError('Invalid view rectangle')
    if request['viewType'] != 'orthographic-survey-drawing':
        raise ValueError('This method requires one orthographic drawing view')
    view = label(request['viewName'])
    x, y, check = [span(request[k], box, labelled=True) for k in ('xReference', 'yReference', 'independentCheck')]
    u, v = vector(x), vector(y)
    det = cross(u, v)
    if abs(det) < 0.98 * math.hypot(*u) * math.hypot(*v):
        raise ValueError('Use the two perpendicular drawing axes from the same view')
    if any(set(ref[k] for k in ('start', 'end')) == {check['start'], check['end']} for ref in (x, y)):
        raise ValueError('The independent check must use a separate span')
    tolerance = positive_mm(request['toleranceMM'])
    selections = request['spans']
    if not isinstance(selections, list) or not 1 <= len(selections) <= 1000:
        raise ValueError('Select 1 to 1000 spans')
    spans = [span(s, box) for s in selections]
    names = [s['name'] for s in [x, y, check, *spans]]
    if len(set(names)) != len(names):
        raise ValueError('Use distinct span labels')

    def local_mm(p):
        w = (p[0]-x['start'][0], p[1]-x['start'][1])
        return (cross(w, v)/det*x['lengthMM'], cross(u, w)/det*y['lengthMM'])

    def project(item):
        start, end = local_mm(item['start']), local_mm(item['end'])
        return {**item, 'startMM': start, 'endMM': end, 'readbackMM': math.dist(start,end)}

    projected_check = project(check)
    difference = projected_check['readbackMM']-check['lengthMM']
    return {'viewName': view, 'viewPixels': box, 'imageSizePixels': image_size,
            'xReference': project(x), 'yReference': project(y), 'toleranceMM': tolerance,
            'independentCheck': {**projected_check, 'differenceMM': difference},
            'scaleCheck': 'within-tolerance' if abs(difference) <= tolerance else 'outside-tolerance',
            'spans': [project(s) for s in spans],
            'method': 'Two labelled perpendicular drawing axes within a single orthographic view; pixel origin at top left. Readbacks are from the scan.',
            'physicalSiteMeasurementEstablished': False, 'engineeringApproved': False}


def inspect(image_path, dossier_path, request_path):
    dossier, dossier_hash = read_json(dossier_path, 2*1024*1024)
    req, request_hash = read_json(request_path, 512*1024)
    fields(req, 'projectId sourceRevision documentId sha256 viewType viewName viewPixels xReference yReference independentCheck toleranceMM spans')
    if (not isinstance(dossier, dict) or not isinstance(req['projectId'], str) or not req['projectId'].strip()
            or req['projectId'] != dossier.get('id') or type(req['sourceRevision']) is not int
            or type(dossier.get('sourceRevision')) is not int or req['sourceRevision'] < 0
            or req['sourceRevision'] != dossier['sourceRevision']):
        raise ValueError('Selection belongs to another project or source revision')
    doc_id = label(req['documentId'])
    originals = [d for d in dossier['documents'] if d.get('id') == doc_id]
    if len(originals) != 1 or req['sha256'] != originals[0].get('sha256'):
        raise ValueError('Original ID or digest mismatch')
    doc = originals[0]
    raw = read_limited(image_path, 64*1024*1024)
    if doc.get('bytes') != len(raw) or sha256(raw).hexdigest() != req['sha256']:
        raise ValueError('Original bytes differ from the dossier')
    with Image.open(BytesIO(raw), formats=('PNG','JPEG','TIFF')) as im:
        if getattr(im, 'n_frames', 1) != 1 or im.getexif().get(274, 1) != 1:
            raise ValueError('Select a single, normally oriented original image')
        result = measure(req, im.size)
    return {**result, 'projectId': req['projectId'], 'sourceRevision': req['sourceRevision'],
            'document': {k: doc[k] for k in ('id','originalName','sha256','bytes')},
            'dossierSHA256': dossier_hash, 'requestSHA256': request_hash}


def write_dxf(result, output):
    import ezdxf

    doc = ezdxf.new('R2010')
    doc.header['$INSUNITS'] = 4
    doc.appids.new('TA_SURVEY')
    space = doc.modelspace()
    layers = [('REFERENCE', 8, [result['xReference'], result['yReference']]),
              ('CHECK', 3 if result['scaleCheck'] == 'within-tolerance' else 1, [result['independentCheck']]),
              ('READBACK', 5, result['spans'])]
    metadata = [result['document']['sha256'], result['requestSHA256'], result['scaleCheck']]
    text_height = min(result['xReference']['lengthMM'],result['yReference']['lengthMM'])/80
    for layer, color, items in layers:
        doc.layers.new(layer, dxfattribs={'color': color})
        for item in items:
            a, b = item['startMM'], item['endMM']
            line = space.add_line(a, b, dxfattribs={'layer': layer})
            line.set_xdata('TA_SURVEY', [(1000, value) for value in metadata])
            midpoint = tuple((u+v)/2 for u,v in zip(a,b))
            caption = item['name'] + ' / ' + format(item['readbackMM'],'.2f') + ' mm'
            space.add_text(caption, dxfattribs={'height':text_height,'layer':layer,'insert':midpoint})
    target = Path(output)
    with NamedTemporaryFile(dir=target.parent,suffix='.dxf',delete=False) as tmp:
        temp_path = Path(tmp.name)
    try:
        doc.saveas(temp_path)
        os.replace(temp_path,target)
    finally:
        temp_path.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ['image', 'dossier', 'selection']:
        parser.add_argument(name)
    parser.add_argument('--dxf', help='Optional millimetre DXF of the selected spans in the local reference axes')
    args = parser.parse_args()
    result = inspect(args.image, args.dossier, args.selection)
    if args.dxf:
        if Path(args.dxf).resolve() in {Path(p).resolve() for p in (args.image, args.dossier, args.selection)}:
            parser.error('DXF output must be separate from the originals')
        write_dxf(result, args.dxf)
    print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))

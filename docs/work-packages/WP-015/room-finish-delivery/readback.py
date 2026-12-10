"""Read the three synthetic stage ZIPs. Requires ezdxf, Shapely and IfcOpenShell."""
import csv
import hashlib
import io
import json
import math
import sys
from pathlib import Path
from zipfile import ZipFile

import ezdxf
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape
from shapely.geometry import LineString, box
from shapely.ops import polygonize


def close(actual, expected):
    if not math.isclose(actual, expected, abs_tol=1e-7, rel_tol=1e-12):
        raise ValueError(f'{actual} differs from {expected}')


def inspect(filename, width):
    with ZipFile(filename) as archive:
        def read(name):
            return json.loads(archive.read(name))
        manifest = read('manifest.json')
        index = read('delivery-index.json')
        task, = read('production-report.json')['tasks']
        assert task['status'] == 'calculated'
        assert task['association'] == 'current-reference'
        assert not index['engineeringApproved'] and not index['readyForConstruction']
        for entry in manifest['files'] + index['files']:
            assert hashlib.sha256(archive.read(entry['name'])).hexdigest() == entry['sha256']
        ifc_path, = [name for name in archive.namelist() if name.endswith('.ifc')]
        model = ifcopenshell.file.from_string(archive.read(ifc_path).decode())
        space, = [s for s in model.by_type('IfcSpace') if s.Name == 'ROOM1']
        settings = ifcopenshell.geom.settings()
        settings.set(settings.USE_WORLD_COORDS, True)
        shape = ifcopenshell.geom.create_shape(settings, space)
        vertices = ifcopenshell.util.shape.get_vertices(shape.geometry)
        xmin, ymin, zmin = vertices.min(axis=0).tolist()
        xmax, ymax, _ = vertices.max(axis=0).tolist()
        close(xmax-xmin, width)
        close(ymax-ymin, 4)
        measured = {}
        for sheet in read('drawing-index.json'):
            if sheet['kind'] != 'measured-geometry':
                continue
            assert sheet['sourceInputSHA256'] == task['inputSHA256']
            reference, = sheet['sourceReferences']
            drawing = ezdxf.read(io.StringIO(archive.read(sheet['dxf']).decode('utf-8-sig')))
            assert drawing.header['$INSUNITS'] == 4
            geometry = [line for line in drawing.modelspace().query('LINE') if line.dxf.layer == 'TA_GEOMETRY']
            factor = reference['scale']/1000
            segments = [(tuple(line.dxf.start)[:2], tuple(line.dxf.end)[:2]) for line in geometry]
            if reference['diagramId'] == 'finish-elevations':
                assert len(segments) == 2
                for start, end in segments:
                    close((end[0]-start[0])*factor, width)
                    close(end[1], start[1])
                close(abs(segments[0][0][1]-segments[1][0][1])*factor, 2.75)
                close(reference['sourceOrigin'][1], zmin+0.05)
                close(reference['dimensions'][0]['lengthMm'], 2750)
                measured['clearHeightM'] = 2.75
                continue
            close(reference['sourceOrigin'][0], xmin)
            close(reference['sourceOrigin'][1], ymin)
            left = min(pt[0] for seg in segments for pt in seg)
            bottom = min(pt[1] for seg in segments for pt in seg)
            lines = [LineString([((x-left)*factor,(y-bottom)*factor) for x,y in seg]) for seg in segments]
            polygons = list(polygonize(lines))
            assert len(polygons) == 2
            occupied, = [polygon for polygon in polygons if len(polygon.interiors) == 1]
            name = reference['diagramId']
            hole = {'finish-floor':box(1,1,3,2),'finish-ceiling':box(2,2,3,3)}[name]
            close(occupied.symmetric_difference(box(0,0,width,4).difference(hole)).area, 0)
            measured[name] = occupied.area
        price_csv = 'tasks/'+task['id']+'/tables/horizontal-finish-quantities.csv'
        prices = list(csv.DictReader(io.StringIO(archive.read(price_csv).decode('utf-8-sig'))))
        total = 0
        for row, side, rate in zip(prices, ['finish-floor','finish-ceiling'], [80,100], strict=True):
            close(float(row['净面积 / m²']), measured[side])
            amount = measured[side]*rate
            close(float(row['金额 / CNY']), amount)
            total += amount
        close(total, task['result']['results']['selectedScopeTotal'])
        return {'projectId':index['project']['id'],'documentId':index['model']['documentId'],
                'documentRevision':index['model']['revision'],'spaceGUID':space.GlobalId,'widthM':width,
                'floorM2':measured['finish-floor'],'ceilingM2':measured['finish-ceiling'],
                'heightM':measured['clearHeightM'],'selectedCNY':total,'inputSHA256':task['inputSHA256'],
                'resultSHA256':task['resultSHA256'],'manifestFileCount':len(manifest['files'])}


if __name__ == '__main__':
    rows = [inspect(Path(name), width) for name,width in zip(sys.argv[1:], [6,7,7], strict=True)]
    for key in ('projectId','documentId','spaceGUID'):
        assert len({row[key] for row in rows}) == 1
    assert [r['documentRevision'] for r in rows] == [1,2,2]
    for key in ('inputSHA256','resultSHA256'):
        assert rows[0][key] != rows[1][key] == rows[2][key]
    print(json.dumps(rows, ensure_ascii=False, indent=2))

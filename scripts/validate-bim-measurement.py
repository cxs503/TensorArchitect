#!/usr/bin/env python3
"""Independent quantity-deduction acceptance.

Reconstructs IFC swept solids from the project data contract, then executes
native OpenCASCADE IfcBooleanResult DIFFERENCE trees. Separately integrates
Shapely polygon differences over all vertical Z intervals where applicable.
Neither oracle reads TA meshes, convex parts or clipping implementation.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape
import shapely
from shapely.geometry import Polygon
from shapely.affinity import rotate, translate
from shapely.ops import unary_union


def unit(v):
    n = math.sqrt(sum(x*x for x in v))
    return tuple(x/n for x in v)


def cross(a, b):
    return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])


def origin(project, element):
    level = next(l for l in project['levels'] if l['id'] == element['levelId'])
    building = next(b for b in project['buildings'] if b['id'] == level['buildingId'])
    return (building['x'], building['y'], level['elevation'])


def rectangle(width, height):
    return [(-width/2, -height/2), (width/2, -height/2), (width/2, height/2), (-width/2, height/2)]


def ifc_solid(model, project, element):
    g = element['geometry']
    base = origin(project, element)
    axis, x_axis = (0., 0., 1.), (1., 0., 0.)
    if g['kind'] == 'box':
        w, d = g['width'], g['depth']
        outer, holes, height = [(0., 0.), (w, 0.), (w, d), (0., d)], [], g['height']
        location = [base[i]+g[['x', 'y', 'z'][i]] for i in range(3)]
        angle = math.radians(g['rotation'])
        x_axis = (math.cos(angle), math.sin(angle), 0.)
    elif g['kind'] == 'extrusion':
        outer, holes, height = g['profile'], g['holes'], g['height']
        location = (base[0], base[1], base[2]+g['z'])
    elif g['kind'] == 'segment' and g['section'] == 'rectangle':
        direction = tuple(g['end'][i]-g['start'][i] for i in range(3))
        height = math.sqrt(sum(v*v for v in direction))
        axis = unit(direction)
        reference = (0., 1., 0.) if abs(axis[2]) > .99 else (0., 0., 1.)
        x_axis = unit(cross(reference, axis))
        location = tuple(base[i]+g['start'][i] for i in range(3))
        outer = rectangle(g['width'], g['height'])
        t = g['wallThickness']
        holes = [list(reversed(rectangle(g['width']-2*t, g['height']-2*t)))] if t else []
    else:
        raise AssertionError('Independent fixture unsupported: '+str(g))
    def point(values):
        return model.create_entity('IfcCartesianPoint', Coordinates=tuple(float(x) for x in values))
    def direction(values):
        return model.create_entity('IfcDirection', DirectionRatios=tuple(float(x) for x in values))
    def polyline(ring):
        return model.create_entity('IfcPolyline', Points=[point(p) for p in [*ring, ring[0]]])
    if holes:
        profile = model.create_entity('IfcArbitraryProfileDefWithVoids', ProfileType='AREA', OuterCurve=polyline(outer), InnerCurves=[polyline(ring) for ring in holes])
    else:
        profile = model.create_entity('IfcArbitraryClosedProfileDef', ProfileType='AREA', OuterCurve=polyline(outer))
    placement = model.create_entity('IfcAxis2Placement3D', Location=point(location), Axis=direction(axis), RefDirection=direction(x_axis))
    return model.create_entity('IfcExtrudedAreaSolid', SweptArea=profile, Position=placement, ExtrudedDirection=direction((0., 0., 1.)), Depth=float(height))


def vertical_shape(project, element):
    g = element['geometry']
    x, y, z = origin(project, element)
    if g['kind'] == 'box':
        poly = Polygon([(0, 0), (g['width'], 0), (g['width'], g['depth']), (0, g['depth'])])
        poly = translate(rotate(poly, g['rotation'], origin=(0, 0)), x+g['x'], y+g['y'])
        return poly, z+g['z'], z+g['z']+g['height']
    if g['kind'] == 'extrusion':
        return translate(Polygon(g['profile'], g['holes']), x, y), z+g['z'], z+g['z']+g['height']
    return None


def integrated_volume(shape, cutters):
    polygon, start, end = shape
    levels = sorted({start, end, *[v for _, a, b in cutters for v in (a, b) if start < v < end]})
    volume = 0.
    for lower, upper in zip(levels, levels[1:]):
        middle = (lower+upper)/2
        active = [poly for poly, a, b in cutters if a < middle < b]
        net = polygon.difference(unary_union(active)) if active else polygon
        volume += net.area*(upper-lower)
    return volume


def verify(directory):
    directory = Path(directory)
    raw = (directory/'cases.json').read_bytes()
    cases = json.loads(raw)
    settings = ifcopenshell.geom.settings()
    report = {'status': 'passed', 'method': 'Independent native OpenCASCADE IFC Boolean DIFFERENCE and Shapely Z-interval integration', 'versions': {'ifcopenshell': ifcopenshell.version, 'shapely': shapely.__version__}, 'tolerance': {'absoluteVolume': 2e-7, 'relativeVolume': 2e-7}, 'fixtureSHA256': hashlib.sha256(raw).hexdigest(), 'cases': []}
    def close(actual, expected, label):
        assert abs(actual-expected) <= max(2e-7, abs(expected)*2e-7), (label, actual, expected)
    for case in cases:
        project, measurement = case['project'], case['measurement']
        assert measurement['totals']['complete'], case['name']
        elements = {e['id']: e for e in project['bim']['elements']}
        model = ifcopenshell.file(schema='IFC4')
        solids = {key: ifc_solid(model, project, value) for key, value in elements.items()}
        shapes = {key: vertical_shape(project, value) for key, value in elements.items()}
        use_shapely = all(v is not None for v in shapes.values())
        checks, higher, deductions = [], [], []
        for row in sorted(measurement['rows'], key=lambda r: r['priorityIndex']):
            key = row['id']
            assert key in elements, ('unexpected native object', key)
            raw_geom = ifcopenshell.geom.create_shape(settings, solids[key], geometry_library='opencascade')
            raw_volume = ifcopenshell.util.shape.get_volume(raw_geom)
            close(row['rawVolume'], raw_volume, (case['name'], key, 'raw OCC'))
            remainder = solids[key]
            for previous in higher:
                remainder = model.create_entity('IfcBooleanResult', Operator='DIFFERENCE', FirstOperand=remainder, SecondOperand=solids[previous])
            geometry = ifcopenshell.geom.create_shape(settings, remainder, geometry_library='opencascade')
            volume = ifcopenshell.util.shape.get_volume(geometry)
            close(row['measuredNetVolume'], volume, (case['name'], key, 'net OCC'))
            close(row['deductedVolume'], raw_volume-volume, (case['name'], key, 'deducted OCC'))
            item = {'objectId': key, 'rawVolume': raw_volume, 'occNetVolume': volume, 'jsNetVolume': row['measuredNetVolume'], 'absoluteError': abs(row['measuredNetVolume']-volume)}
            if use_shapely:
                reference = integrated_volume(shapes[key], [shapes[x] for x in higher])
                close(row['measuredNetVolume'], reference, (case['name'], key, 'Shapely'))
                item['shapelyNetVolume'] = reference
                # Reconstruct each marginal deduction independently, verifying
                # owner attribution as well as the union total at triple joints.
                previous_volume = integrated_volume(shapes[key], [])
                for i, previous in enumerate(higher):
                    current_volume = integrated_volume(shapes[key], [shapes[x] for x in higher[:i+1]])
                    amount = previous_volume-current_volume
                    matching = [d for d in measurement['deductions'] if d['fromId'] == key and d['retainedById'] == previous]
                    close(sum(d['volume'] for d in matching), amount, (case['name'], key, previous, 'deduction evidence'))
                    if amount > 1e-10:
                        deductions.append({'fromId': key, 'retainedById': previous, 'shapelyDeductedVolume': amount})
                    previous_volume = current_volume
            checks.append(item)
            higher.append(key)
        close(measurement['totals']['measuredNetVolume'], sum(x['occNetVolume'] for x in checks), (case['name'], 'total'))
        report['cases'].append({'name': case['name'], 'checks': checks, 'deductions': deductions, 'occChecks': len(checks), 'shapelyChecks': len(checks) if use_shapely else 0, 'netVolume': measurement['totals']['measuredNetVolume']})
    report['objectChecks'] = sum(len(c['checks']) for c in report['cases'])
    report['occChecks'] = sum(c['occChecks'] for c in report['cases'])
    report['shapelyChecks'] = sum(c['shapelyChecks'] for c in report['cases'])
    report['maxAbsoluteError'] = max(r['absoluteError'] for c in report['cases'] for r in c['checks'])
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory')
    parser.add_argument('--output')
    args = parser.parse_args()
    report = verify(args.directory)
    if args.output:
        Path(args.output).write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps({'status': report['status'], 'cases': len(report['cases']), 'objectChecks': report['objectChecks'], 'occChecks': report['occChecks'], 'shapelyChecks': report['shapelyChecks'], 'maxAbsoluteError': report['maxAbsoluteError']}))

"""Reopen exported IFC and DXF separately from the authoring engine and compare world coordinates."""
import csv
import json
import sys
from pathlib import Path
import ezdxf
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element
import ifcopenshell.util.shape
from shapely import affinity
from shapely.geometry import Polygon, LineString
from shapely.ops import unary_union

folder = Path(sys.argv[1])
source = json.loads((folder / 'source.json').read_text())
receipt = json.loads((folder / 'model-receipt.json').read_text())
dx, dy, dz = receipt['sourceToNativeTranslation']
rooms = {r['number']: r for r in source['rooms']}
settings = ifcopenshell.geom.settings()
settings.set(settings.USE_WORLD_COORDS, True)
result = []
identities = []
for stage in receipt['stages']:
    base = folder / stage['stage']
    dxf = ezdxf.readfile(base / 'plan.dxf')
    assert dxf.units == 4
    drawing = {}
    for e in dxf.modelspace().query('LINE[layer=="TA_SPACE"]'):
        tags = dict(t.value.split('=', 1) for t in e.get_xdata('TA_BIM'))
        assert tags['role'] == 'space-boundary' and tags['projectId'] == receipt['projectId']
        pts = [(p.x / 1000, p.y / 1000) for p in (e.dxf.start, e.dxf.end)]
        drawing.setdefault(tags['objectId'], []).append(LineString(pts))
    rows = {r['number']: r for r in csv.DictReader((base / 'areas.csv').open())}
    doc = ifcopenshell.open(str(base / 'model.ifc'))
    spaces = doc.by_type('IfcSpace')
    assert len(spaces) == len(rows) == len(drawing) == 7
    checks = []
    for s in spaces:
        number = s.Name.split()[0]
        r = rooms[number]
        csvrow = rows[number]
        assert csvrow['ModelKey'] == stage['key'] and int(csvrow['ModelRevision']) == stage['revision']
        pset = ifcopenshell.util.element.get_psets(s)['ClinicSource']
        assert pset['SourceIFCGUID'] == r['guid'] == csvrow['guid']
        assert pset['ArchitecturalIFCSHA256'] == source['sources']['Clinic_Architectural.ifc']
        assert pset['HandoverCOBieNetArea'] == r['handover']['NetArea']
        poly = Polygon(r['profile'])
        target = affinity.translate(poly if stage['stage'] == 'survey' else poly.envelope, dx, dy)
        shape = ifcopenshell.geom.create_shape(settings, s)
        v = ifcopenshell.util.shape.get_vertices(shape.geometry)
        faces = [Polygon(v[f, :2]) for f in ifcopenshell.util.shape.get_faces(shape.geometry)]
        actual = unary_union([p for p in faces if p.area > 1e-9])
        boundary = unary_union(drawing[csvrow['objectId']])
        ifc_error = actual.symmetric_difference(target).area
        dxf_error = target.boundary.hausdorff_distance(boundary)
        assert ifc_error < 1e-6 and dxf_error < 1e-6
        assert abs(boundary.length - target.length) < 1e-6
        assert abs(actual.area - float(csvrow['nativeAreaM2'])) < 1e-6
        assert max(abs(v[:, 2].min() - (r['zRangeM'][0] + dz)),
                   abs(v[:, 2].max() - (r['zRangeM'][1] + dz))) < 1e-6
        checks.append(dict(number=number,nativeIfcGuid=s.GlobalId,sourceGuid=r['guid'],ifcAreaM2=actual.area,
                           ifcSymmetricDifferenceM2=ifc_error,dxfBoundaryDeviationM=dxf_error))
    identities.append({c['number']: c['nativeIfcGuid'] for c in checks})
    result.append(dict(stage=stage['stage'],revision=stage['revision'],modelKey=stage['key'],spaces=checks))
assert identities[0] == identities[1]
(folder / 'exchange-check.json').write_text(json.dumps(dict(stages=result,stableGuids=7),indent=2)+'\n')

"""Read the architectural IFC and both COBie Space sheets, retaining their distinct measurements."""
import hashlib
import json
import re
import sys
from pathlib import Path
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape
from openpyxl import load_workbook
from shapely.geometry import Polygon
from shapely.ops import unary_union

folder, output = map(Path, sys.argv[1:])
source = folder / 'Clinic_Architectural.ifc'
settings = ifcopenshell.geom.settings()
settings.set(settings.USE_WORLD_COORDS, True)
model = ifcopenshell.open(str(source))
sheets = {}
hashes = {source.name: hashlib.sha256(source.read_bytes()).hexdigest()}
for stage, filename in [('design', '2013-10-09-Clinic-Design-v14-WORKING-01.xlsx'),
                        ('handover', '2013-10-09-Clinic-Handover-v14.xlsx')]:
    book = load_workbook(folder / filename, data_only=True, read_only=True)
    rows = iter(book['Space'].values)
    headers = next(rows)
    records = [dict(zip(headers, row)) for row in rows]
    sheets[stage] = {r['ExtIdentifier']: r for r in records if r['ExtIdentifier']}
    book.close()
    hashes[filename] = hashlib.sha256((folder / filename).read_bytes()).hexdigest()

rooms = []
for space in model.by_type('IfcSpace'):
    if not re.fullmatch(r'GEN\. DENT\. DTR #\d+', str(space.LongName)):
        continue
    shape = ifcopenshell.geom.create_shape(settings, space)
    vertices = ifcopenshell.util.shape.get_vertices(shape.geometry)
    faces = ifcopenshell.util.shape.get_faces(shape.geometry)
    polygons = [Polygon(vertices[face, :2]) for face in faces]
    footprint = unary_union([p for p in polygons if p.area > 1e-9])
    profile = footprint.simplify(1e-6, preserve_topology=True)
    assert profile.geom_type == 'Polygon' and not profile.interiors
    assert abs(profile.area - footprint.area) < 1e-6
    # Keep the source in world metres. Translation is applied only in the native file.
    row = dict(number=space.Name, description=space.LongName, guid=space.GlobalId,
               profile=list(profile.exterior.coords)[:-1], areaM2=footprint.area,
               zRangeM=[float(min(vertices[:, 2])), float(max(vertices[:, 2]))])
    for stage, records in sheets.items():
        r = records[space.GlobalId]
        assert (r['Name'], r['Description'], r['FloorName']) == (space.Name, space.LongName, 'Second Floor')
        row[stage] = {k: r[k] for k in ('Name','FloorName','NetArea','GrossArea','UsableHeight')}
    rooms.append(row)
assert len(rooms) == 7 and len({r['guid'] for r in rooms}) == 7
output.write_text(json.dumps(dict(sources=hashes, products=len(model.by_type('IfcProduct')),
                                  rooms=sorted(rooms, key=lambda r: r['number'])), indent=2) + '\n')

"""Create two QA DXFs from the floor outline of a single published IfcSpace."""
import hashlib
import json
import sys
from pathlib import Path

import ezdxf
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape
import numpy as np
from shapely import union_all
from shapely.geometry import Polygon

source, output = map(Path, sys.argv[1:])
digest = hashlib.sha256(source.read_bytes()).hexdigest()
assert digest == '2ac970ce065ecac4e0c9e5f453a257169e90d0067f419b7e33533a64ef837880'
model = ifcopenshell.open(str(source))
space = model.by_guid('0ztdC3L1HAzhbhMHypqc04')
settings = ifcopenshell.geom.settings()
settings.set(settings.USE_WORLD_COORDS, True)
shape = ifcopenshell.geom.create_shape(settings, space)
points = ifcopenshell.util.shape.get_vertices(shape.geometry)
faces = ifcopenshell.util.shape.get_faces(shape.geometry)
bottom = points[:, 2].min()
foot = union_all([Polygon(points[face, :2]) for face in faces
                  if np.max(np.abs(points[face, 2] - bottom)) < 1e-7])
assert isinstance(foot, Polygon) and foot.is_valid and not foot.is_empty
x0, y0, x1, y1 = foot.bounds
doc = ezdxf.new('R2013', units=4)
msp = doc.modelspace()
doc.layers.new('A-ROOM', dxfattribs={'color':7, 'lineweight':50})
doc.layers.new('A-DIM', dxfattribs={'color':7, 'lineweight':35})
for ring in [foot.exterior, *foot.interiors]:
    msp.add_lwpolyline([(1000*x, 1000*y) for x,y in list(ring.coords)[:-1]], close=True, dxfattribs={'layer':'A-ROOM'})
style = {'dimtxt': 180, 'dimasz': 140, 'dimgap': 45, 'dimdec': 0, 'dimlfac': 1, 'dimtad': 1}
for key, value in style.items():
    doc.header['$' + key.upper()] = value
    doc.dimstyles.get('Standard').dxf.set(key, value)
width = msp.add_linear_dim(base=(1000*x0, 1000*y0-450), p1=(1000*x0,1000*y0), p2=(1000*x1,1000*y0), angle=0, dimstyle='Standard', dxfattribs={'layer':'A-DIM'})
depth = msp.add_linear_dim(base=(1000*x0-450, 1000*y0), p1=(1000*x0,1000*y0), p2=(1000*x0,1000*y1), angle=90, dimstyle='Standard', dxfattribs={'layer':'A-DIM'})
for dim in (width, depth):
    dim.render()
output.mkdir(parents=True, exist_ok=True)
first, second = output/'room-A.dxf', output/'room-B.dxf'
doc.saveas(first)
# A deliberate text-only QA edit. The source space and its geometry are unchanged.
width.dimension.dxf.text = '9999'
width.render()
doc.saveas(second)
sources = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (first,second)}
receipt = {'ifcSHA256':digest,'ifcGUID':space.GlobalId,'space':space.Name,'longName':space.LongName,
           'sourceFloorElevationM':float(bottom),'floorBoundsXYMetres':foot.bounds,
           'envelopeWidthM':x1-x0,'envelopeDepthM':y1-y0,'widthHandle':width.dimension.dxf.handle,
           'depthHandle':depth.dimension.dxf.handle, 'files':sources,
           'drawingBasis':'Source-world XY floor outline projected to z=0; modelspace dimensions measure its axis-aligned extent.'}
(output/'clinic-source.json').write_text(json.dumps(receipt,indent=2)+'\n')
print(json.dumps(receipt))

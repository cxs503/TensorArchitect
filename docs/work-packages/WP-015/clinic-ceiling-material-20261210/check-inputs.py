"""Read the unmodified clinic IFC and handover workbook independently of the production calculator."""
import hashlib
import json
import math
import sys
from pathlib import Path
from collections import Counter

import numpy as np

import ifcopenshell
import ifcopenshell.geom
from ifcopenshell.util.element import get_material,get_psets
from ifcopenshell.util.shape import get_volume
from openpyxl import load_workbook
from shapely.geometry import Polygon
from shapely.ops import unary_union

architecture,handover,out=map(Path,sys.argv[1:])
f=ifcopenshell.open(architecture)
room=f.by_guid('0ClPCUC7jCQRnj1dhupHsj')
ceiling=f.by_guid('2Xm8mTFlXE_vTXaS55sT6f')
assert room.is_a('IfcSpace') and ceiling.is_a('IfcCovering')
settings=ifcopenshell.geom.settings()
settings.set(settings.USE_WORLD_COORDS,True)
def geometry(entity):
    shape=ifcopenshell.geom.create_shape(settings,entity)
    g=shape.geometry
    vertices=list(zip(*(iter(g.verts),)*3))
    projected=[Polygon([vertices[i][:2] for i in indices]) for indices in zip(*(iter(g.faces),)*3)]
    footprint=unary_union([p for p in projected if p.area>1e-9])
    return footprint,[min(v[2] for v in vertices),max(v[2] for v in vertices)],abs(get_volume(g))
r,rz,_=geometry(room)
c,cz,geometry_volume=geometry(ceiling)
assert r.symmetric_difference(c).area<1e-8 and r.symmetric_difference(Polygon.from_bounds(*r.bounds)).area<1e-8
# Only this verified six-sided rectangular shell is compared with an independently
# oriented tetrahedron sum. Preserve the original winding and its failed readback.
shape=ifcopenshell.geom.create_shape(settings,ceiling)
verts=np.array(shape.geometry.verts).reshape(-1,3)
triangles=np.array(shape.geometry.faces).reshape(-1,3)
welded=np.unique(verts.round(8),axis=0)
assert len(welded)==8 and len(triangles)==12 and all(len(set(welded[:,i]))==2 for i in range(3))
center=welded.mean(axis=0)
directions=Counter()
tetraVolume=0
for indices in triangles:
    face=verts[indices];a,b,d=face-center
    for v1,v2 in zip(face,np.roll(face,-1,axis=0)):directions[tuple(v1.round(8)),tuple(v2.round(8))]+=1
    tetraVolume+=abs(float(np.dot(a,np.cross(b,d))))/6
edges={tuple(sorted(edge)) for edge in directions}
assert all(directions[a,b]+directions[b,a]==2 for a,b in edges)
inconsistent=sum(directions[a,b]!=directions[b,a] for a,b in edges)
assert inconsistent==6 and math.isclose(tetraVolume,c.area*(cz[1]-cz[0]),abs_tol=1e-8)
properties=get_psets(ceiling)
q=properties['PSet_Revit_Dimensions']
mesh_signed_volume=geometry_volume
geometry_volume=c.area*(cz[1]-cz[0])
assert abs(c.area-q['Area'])<1e-8 and abs(geometry_volume-q['Volume'])<1e-8
usage=get_material(ceiling)
assert usage.LayerSetDirection=='AXIS3' and usage.DirectionSense=='NEGATIVE'
layers=[dict(material=l.Material.Name,thicknessM=l.LayerThickness,netVolumeM3=c.area*l.LayerThickness) for l in reversed(usage.ForLayerSet.MaterialLayers)]
assert [x['material'] for x in layers]==['Ceiling Tile 600 x 600','Default']
assert math.isclose(sum(l['thicknessM'] for l in layers),cz[1]-cz[0],abs_tol=1e-8)
assert math.isclose(sum(l['netVolumeM3'] for l in layers),geometry_volume,abs_tol=1e-8)
w=load_workbook(handover,read_only=True,data_only=True)
def rows(sheet):
    it=iter(w[sheet].values);header=next(it)
    return [dict(zip(header,v)) for v in it]
s=next(row for row in rows('Space') if row['Name']=='2C06')
asset=next(row for row in rows('Component') if row['Name']=='Fan- RAF-1')
attrs={row['Name']:dict(value=row['Value'],unit=row['Unit']) for row in rows('Attribute') if row['RowName']==asset['Name'] and row['SheetName']=='Component'}
assert attrs['Total Air']==dict(value=9130,unit='L/s') and attrs['Ext. S.P.']==dict(value=620,unit='Pa')
assert attrs['Design Motor']==dict(value=15000,unit='Watts') and attrs['Max Speed']==dict(value=1050,unit='RPM')
def digest(p):
    with p.open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()
result=dict(sources={p.name:digest(p) for p in (architecture,handover)},spaceGuid=room.GlobalId,ceilingGuid=ceiling.GlobalId,
    roomNumber='2C06',nativeRoomId='CLINIC-2C06',boundsM=list(r.bounds),floorBaseM=rz[0],ceilingZRangeM=cz,
    geometryAreaM2=c.area,ifcScheduleAreaM2=q['Area'],geometryVolumeM3=geometry_volume,ifcScheduleVolumeM3=q['Volume'],surfaceMeshTetrahedraVolumeM3=mesh_signed_volume,consistentlyOrientedBoxVolumeM3=tetraVolume,
    inconsistentMeshEdgeDirections=inconsistent,meshTriangles=len(triangles),
    handoverSpaceAreaM2=s['NetArea'],handoverUsableHeightMM=s['UsableHeight'],layersFromLowerFace=layers,
    fan=dict(name=asset['Name'],type=asset['TypeName'],attributes=attrs,annualElectricKWh=None,
        missing=['fan total-pressure and efficiency curve','matching system resistance','drive efficiency','hourly operating modes and demand','off-mode electric power']),
    purchaseWaste=None,unitRate=None,floorBuildUp=None)
out.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')

"""Independent OpenCascade BRep, IFC relationship and millimetre DXF readback of the two local editions."""
import csv
import json
import math
import sys
from pathlib import Path
import ezdxf
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.ifcopenshell_wrapper as wrapper
import ifcopenshell.util.element
import ifcopenshell.util.placement
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union

root=Path(sys.argv[1])
source=Path(sys.argv[2])
original=json.loads(source.read_bytes())
m=json.loads((root/'model-receipt.json').read_bytes())
assert m['graphicAnnotation']=='243R' and m['rfiSHA256']==next(s['sha256'] for s in original['sources'] if s['file']=='rfi-response.pdf')
inch=.0254
length,width,height,radius=45*inch,5.25*inch,18*inch,1.5*inch
stations=[(22+1.5)*inch,(22+3+14+1.5)*inch]
settings=ifcopenshell.geom.settings()
settings.set('iterator-output',wrapper.NATIVE)
settings.set('use-world-coords',True)
def solid_metrics(entity):
    shape=ifcopenshell.geom.create_shape(settings,entity)
    solid=shape.geometry.as_compound()
    return solid.volume().to_double(),solid.area().to_double()

checks=[]
for stage in m['rows']:
    name=stage['phase'];after=name=='response';folder=root/name
    model=json.loads((folder/'model.json').read_bytes())
    doc=ifcopenshell.open(str(folder/'model.ifc'));beams=doc.by_type('IfcBeam')
    assert len(beams)==1
    beam=beams[0];level=model['levels'][0];building=model['buildings'][0]
    x,y,z=building['x'],building['y'],level['elevation']
    voids=sorted((rel.RelatedOpeningElement for rel in beam.HasOpenings),key=lambda e:e.Name)
    assert len(voids)==(2 if after else 0)
    measured,area=solid_metrics(beam)
    q=ifcopenshell.util.element.get_psets(beam)['Qto_BeamBaseQuantities']
    gross=length*width*height
    expected=gross-len(voids)*math.pi*radius**2*width
    expected_surface=2*(length*width+length*height+width*height)+len(voids)*(2*math.pi*radius*width-2*math.pi*radius**2)
    assert abs(measured-expected)<1e-9 and abs(area-expected_surface)<1e-8
    assert abs(q['NetVolume']-expected)<1e-8 and abs(q['GrossVolume']-gross)<1e-8
    openings=[]
    for station,opening in zip(stations,voids):
        volume,_=solid_metrics(opening)
        geom=opening.Representation.Representations[0].Items[0]
        matrix=ifcopenshell.util.placement.get_local_placement(opening.ObjectPlacement)
        assert geom.SweptArea.is_a('IfcCircleProfileDef')
        assert abs(geom.SweptArea.Radius-radius)<1e-9 and abs(geom.Depth-width)<1e-9
        assert max(abs(a-b) for a,b in zip(matrix[:3,3],[x+station,y-width/2,z+height/2]))<1e-9
        assert max(abs(a-b) for a,b in zip(matrix[:3,2],[0,1,0]))<1e-9
        assert abs(volume-math.pi*radius**2*width)<1e-9
        openings.append(dict(name=opening.Name,guid=opening.GlobalId,stationM=station,volumeM3=volume))
    cad=ezdxf.readfile(folder/'section.dxf');assert cad.units==4
    cuts=[];hatches=[]
    for e in cad.modelspace().query('LINE'):
        if not e.has_xdata('TA_BIM'):continue
        tags=dict(t.value.split('=',1) for t in e.get_xdata('TA_BIM'))
        if tags.get('objectId')!=stage['objectId']:continue
        assert tags['projectId']==m['projectId']
        line=LineString([(p.x/1000,p.y/1000) for p in (e.dxf.start,e.dxf.end)])
        if tags['role']=='cut':cuts.append(line)
        if tags['role']=='hatch':hatches.append(line)
    regions=list(polygonize(unary_union(cuts)))
    solid=max(regions,key=lambda p:p.area)
    assert max(abs(a-b) for a,b in zip(solid.bounds,[x,z,x+length,z+height]))<1e-8
    assert len(solid.interiors)==len(voids)
    deviations=[]
    for ring,station in zip(sorted(solid.interiors,key=lambda ring:ring.bounds[0]),stations):
        poly=Polygon(ring);cx,cz=x+station,z+height/2
        assert poly.centroid.distance(Point(cx,cz))<1e-8
        assert len(ring.coords)-1==32
        assert all(abs(math.hypot(px-cx,pz-cz)-radius)<1e-8 for px,pz in ring.coords)
        deviation=ring.hausdorff_distance(Point(cx,cz).buffer(radius,quad_segs=512).boundary)
        assert deviation<=.00019
        assert all(line.intersection(poly.buffer(-1e-7)).is_empty for line in hatches)
        deviations.append(deviation)
    assert hatches and len(cuts)==(68 if after else 4)
    assert abs(stage['netM3']-measured)<1e-9
    checks.append(dict(stage=name,modelKey=stage['key'],modelRevision=stage['revision'],beamGUID=beam.GlobalId,volumeM3=measured,
                       surfaceM2=area,drawingCutLines=len(cuts),drawingHatchLines=len(hatches),drawingMaxArcDeviationM=max(deviations,default=0),openings=openings))
assert checks[0]['beamGUID']==checks[1]['beamGUID']
assert abs(checks[0]['volumeM3']-checks[1]['volumeM3']-original['estimate']['cutoutVolumeM3'])<1e-9
(root/'independent.json').write_text(json.dumps({'checks':checks,'passed':True,'engine':'IfcOpenShell / OpenCascade native BRep and ezdxf'},indent=2)+'\n')

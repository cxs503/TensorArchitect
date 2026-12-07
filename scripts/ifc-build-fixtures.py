#!/usr/bin/env python3
"""Independent source IFCs and OCC references; never use TensorArchitect's IFC writer."""
from pathlib import Path
import hashlib, json, math, uuid
import numpy as np
import ifcopenshell
import ifcopenshell.api
import ifcopenshell.geom
import ifcopenshell.util.shape

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'tests/fixtures/ifc-external'
OUT.mkdir(parents=True,exist_ok=True)

def guid(label): return ifcopenshell.guid.compress(uuid.uuid5(uuid.NAMESPACE_URL,'https://tensorarchitect.test/ifc-fixtures/'+label).hex)
def run(operation,*a,**k): return ifcopenshell.api.run(operation,*a,**k)
def fixture(name,schema,prefix,rotation,offset):
    f=run('project.create_file',version=schema)
    project=run('root.create_entity',f,ifc_class='IfcProject',name=name)
    project.GlobalId=guid(name+'/project')
    length=run('unit.add_si_unit',f,unit_type='LENGTHUNIT',prefix=prefix)
    area=run('unit.add_si_unit',f,unit_type='AREAUNIT')
    volume=run('unit.add_si_unit',f,unit_type='VOLUMEUNIT')
    run('unit.assign_unit',f,units=[length,area,volume])
    context=run('context.add_context',f,context_type='Model')
    body=run('context.add_context',f,context_type='Model',context_identifier='Body',target_view='MODEL_VIEW',parent=context)
    site=run('root.create_entity',f,ifc_class='IfcSite',name='Independent site')
    building=run('root.create_entity',f,ifc_class='IfcBuilding',name='Source building')
    storey=run('root.create_entity',f,ifc_class='IfcBuildingStorey',name='Source level 01')
    for i,e in enumerate([site,building,storey]):e.GlobalId=guid(name+'/spatial/'+str(i))
    run('aggregate.assign_object',f,products=[site],relating_object=project)
    run('aggregate.assign_object',f,products=[building],relating_object=site)
    run('aggregate.assign_object',f,products=[storey],relating_object=building)
    a=math.radians(rotation);transform=np.array([[math.cos(a),-math.sin(a),0,offset[0]],[math.sin(a),math.cos(a),0,offset[1]],[0,0,1,offset[2]],[0,0,0,1]],dtype=float)
    run('geometry.edit_object_placement',f,product=storey,matrix=transform,is_si=True)
    storey.Elevation=offset[2]*(1000 if prefix=='MILLI' else 1)
    records=[]
    for i,(cls,label,size,pos) in enumerate([
        ('IfcWall','Wall with opening',(5,.25,3),(0,0,0)),
        ('IfcColumn','Rectangular column',(.4,.5,3),(6,0,0)),
        ('IfcSlab','Floor slab',(8,6,.25),(0,-1,-.25)),
        ('IfcBeam','Beam above',(5,.3,.5),(0,3,2.5)),
    ]):
        e=run('root.create_entity',f,ifc_class=cls,name=label);e.GlobalId=guid(name+'/'+label);e.Description='Created independently with IfcOpenShell API';e.Tag='EXT-'+str(i+1)
        run('spatial.assign_container',f,products=[e],relating_structure=storey)
        rep=run('geometry.add_wall_representation',f,context=body,length=size[0],thickness=size[1],height=size[2]);run('geometry.assign_representation',f,product=e,representation=rep)
        local=np.eye(4);local[:3,3]=pos;run('geometry.edit_object_placement',f,product=e,matrix=transform@local,is_si=True)
        p=run('pset.add_pset',f,product=e,name='Pset_ExternalAcceptance');run('pset.edit_pset',f,pset=p,properties={'Reference':'source-'+str(i),'FireRating':'2 h','LoadBearing':True,'NominalArea':12.5})
        mat=run('material.add_material',f,name='Concrete C30 independent',category='concrete')
        run('material.assign_material',f,products=[e],type='IfcMaterial',material=mat)
        if cls=='IfcColumn':
            t=run('root.create_entity',f,ifc_class='IfcColumnType',name='C-400x500');t.GlobalId=guid(name+'/column-type');run('type.assign_type',f,related_objects=[e],relating_type=t)
            p=run('pset.add_pset',f,product=t,name='Pset_ExternalType');run('pset.edit_pset',f,pset=p,properties={'StrengthMPa':30.0})
        if cls=='IfcWall':
            opening=run('root.create_entity',f,ifc_class='IfcOpeningElement',name='External door void');opening.GlobalId=guid(name+'/void')
            rep=run('geometry.add_wall_representation',f,context=body,length=1,height=2,thickness=.5);run('geometry.assign_representation',f,product=opening,representation=rep)
            local=np.eye(4);local[:3,3]=[1,-.1,0];run('geometry.edit_object_placement',f,product=opening,matrix=transform@local,is_si=True)
            run('feature.add_feature',f,feature=opening,element=e)
        records.append(e)
    pipe=run('root.create_entity',f,ifc_class='IfcPipeSegment',name='Hollow inclined supply pipe');pipe.GlobalId=guid(name+'/pipe');run('spatial.assign_container',f,products=[pipe],relating_structure=storey)
    factor=1000 if prefix=='MILLI' else 1
    profile=f.create_entity('IfcCircleHollowProfileDef',ProfileType='AREA',ProfileName='80/8 mm pipe',Radius=.08*factor,WallThickness=.008*factor)
    representation=run('geometry.add_profile_representation',f,context=body,profile=profile,depth=3)
    run('geometry.assign_representation',f,product=pipe,representation=representation)
    a=math.radians(60);local=np.array([[math.cos(a),0,math.sin(a),2],[0,1,0,4],[-math.sin(a),0,math.cos(a),.8],[0,0,0,1]],dtype=float)
    run('geometry.edit_object_placement',f,product=pipe,matrix=transform@local,is_si=True)
    p=run('pset.add_pset',f,product=pipe,name='Pset_PipeSegmentCommon');run('pset.edit_pset',f,pset=p,properties={'Reference':'W-01','PressureRating':100000.0})
    unmeshed=run('root.create_entity',f,ifc_class='IfcBuildingElementProxy',name='Metadata-only equipment');unmeshed.GlobalId=guid(name+'/metadata-only');run('spatial.assign_container',f,products=[unmeshed],relating_structure=storey)
    for entity in f.by_type('IfcRoot'):entity.GlobalId=guid(name+'/'+entity.is_a()+'/'+str(entity.id()))
    f.header.file_name.name=name+'.ifc';f.header.file_name.time_stamp='2026-12-06T00:00:00';f.header.file_name.preprocessor_version='IfcOpenShell independent fixture';f.header.file_name.originating_system='IfcOpenShell '+ifcopenshell.version
    file=OUT/(name+'.ifc');f.write(file)
    settings=ifcopenshell.geom.settings();settings.set(settings.USE_WORLD_COORDS,True)
    expected=[]
    for e in f.by_type('IfcProduct'):
        entry={'expressId':e.id(),'guid':e.GlobalId,'ifcClass':e.is_a().upper(),'name':e.Name,'hasRepresentation':bool(e.Representation)}
        if e.Representation:
            shape=ifcopenshell.geom.create_shape(settings,e);v=np.array(shape.geometry.verts).reshape(-1,3)
            entry.update(bounds={'min':v.min(axis=0).tolist(),'max':v.max(axis=0).tolist()},volume=ifcopenshell.util.shape.get_volume(shape.geometry),surfaceArea=ifcopenshell.util.shape.get_area(shape.geometry))
        expected.append(entry)
    return {'name':name,'filename':file.name,'sourceSHA256':hashlib.sha256(file.read_bytes()).hexdigest(),'schema':f.schema,'lengthUnit':'MILLIMETRE' if prefix else 'METRE','offsetMetres':offset,'rotationDegrees':rotation,'products':expected}

if __name__=='__main__':
    fixtures=[fixture('ifc4-millimetre-rotated','IFC4','MILLI',31,[1234.5,-345.2,6]),fixture('ifc4-metre-axis','IFC4',None,0,[0,0,0]),fixture('ifc4x3-metre-offset','IFC4X3',None,-17,[-23,48,9])]
    report={'generator':'IfcOpenShell API; no TensorArchitect IFC writer','reference':'IfcOpenShell OpenCascade world-coordinate geometry','ifcopenshellVersion':ifcopenshell.version,'fixtures':fixtures}
    (OUT/'reference.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'fixtures':len(fixtures),'products':sum(len(f['products'])for f in fixtures),'geometry':sum(sum(p['hasRepresentation']for p in f['products'])for f in fixtures)}))

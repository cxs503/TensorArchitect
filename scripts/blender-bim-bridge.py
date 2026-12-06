#!/usr/bin/env python3
"""Import BIM scene JSON, preserve identity, save/render, and export checked transforms.
blender -b --python-exit-code 1 --python scripts/blender-bim-bridge.py -- --input scene.json --output scene.blend --return-file return.json
Use --existing scene.blend instead of --input to export edits from a saved scene.
"""
import argparse, hashlib, json, math, struct, sys
from pathlib import Path
import bpy
from mathutils import Vector, Matrix

def mesh_fingerprint(mesh):
    h=hashlib.sha256()
    for v in mesh.vertices:
        h.update(struct.pack('<fff',*v.co))
    h.update(struct.pack('<I',len(mesh.polygons)))
    for p in mesh.polygons:
        h.update(struct.pack('<I',len(p.vertices)))
        for i in p.vertices:h.update(struct.pack('<I',i))
    return h.hexdigest()

def rgb(hex):return tuple(int(hex[i:i+2],16)/255 for i in [1,3,5])
def color_hex(rgba):return '#'+''.join(f'{max(0,min(255,round(float(v)*255))):02x}' for v in rgba[:3])
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--input',type=Path);parser.add_argument('--existing',type=Path);parser.add_argument('--output',type=Path);parser.add_argument('--return-file',type=Path,required=True);parser.add_argument('--render',type=Path);parser.add_argument('--move-object');parser.add_argument('--translate',type=float,nargs=3,default=[0,0,0]);parser.add_argument('--rotate-z',type=float,default=0)
    args=parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--'in sys.argv else [])
    if bool(args.input)==bool(args.existing):raise ValueError('Specify exactly one of --input or --existing')
    if args.existing:bpy.ops.wm.open_mainfile(filepath=str(args.existing.resolve()))
    else:
        source=json.loads(args.input.read_text());assert source['format']=='tensorarchitect-blender-scene' and source['schemaVersion']==1
        bpy.ops.wm.read_factory_settings(use_empty=True);scene=bpy.context.scene;scene.unit_settings.system='METRIC';scene.unit_settings.scale_length=1
        scene['ta_project_id']=source['projectId'];scene['ta_project_key']=source['projectKey'];scene['ta_source_sha256']=source['sourceSHA256'];scene['ta_revision']=source['revision']
        material_by_color={};native_materials={}
        for data in source['materials']:
            material=bpy.data.materials.new(data['name']);material.diffuse_color=(*rgb(data['color']),1);material['ta_material_id']=data['id'];native_materials[data['id']]=material
        all_points=[]
        for data in source['objects']:
            mesh=bpy.data.meshes.new(data['id'][:50]);mesh.from_pydata(data['vertices'],[],data['faces']);mesh.update();obj=bpy.data.objects.new(data['name'][:50],mesh);scene.collection.objects.link(obj)
            obj['ta_object_id']=data['id'];obj['ta_ifc_guid']=data['ifcGuid'] or '';obj['ta_source']=data['source'];obj['ta_mesh_fingerprint']=data['meshFingerprint'];obj['ta_properties']=json.dumps(data['properties'],ensure_ascii=False)
            if mesh_fingerprint(mesh)!=data['meshFingerprint']:raise ValueError('Blender import changed mesh topology or float32 coordinates: '+data['id'])
            if data['materialId'] in native_materials:mesh.materials.append(native_materials[data['materialId']])
            else:
                colors=[]
                for color in data['faceColors']:
                    if color not in material_by_color:
                        material=bpy.data.materials.new('IFC '+color);material.diffuse_color=(*rgb(color),1);material_by_color[color]=material
                    if color not in colors:colors.append(color);mesh.materials.append(material_by_color[color])
                for polygon,color in zip(mesh.polygons,data['faceColors']):polygon.material_index=colors.index(color)
            all_points.extend(Vector(p) for p in data['vertices'])
        if all_points:
            lo=Vector([min(p[i]for p in all_points)for i in range(3)]);hi=Vector([max(p[i]for p in all_points)for i in range(3)]);target=(lo+hi)*.5;span=max((hi-lo).length,1)
            camera_data=bpy.data.cameras.new('BIM review camera');camera=bpy.data.objects.new('BIM review camera',camera_data);scene.collection.objects.link(camera);camera.location=target+Vector([span*.85,-span,span*.75]);camera.rotation_euler=(target-camera.location).to_track_quat('-Z','Y').to_euler();camera_data.type='ORTHO';camera_data.ortho_scale=span*1.15;scene.camera=camera
            light_data=bpy.data.lights.new('BIM sun','SUN');light_data.energy=2.5;light=bpy.data.objects.new('BIM sun',light_data);scene.collection.objects.link(light);light.rotation_euler=(math.radians(25),math.radians(-20),math.radians(-30))
        scene.world=bpy.data.worlds.new('BIM World');scene.world.color=(.3,.3,.3)
    scene=bpy.context.scene
    if args.move_object:
        obj=next((o for o in scene.objects if o.get('ta_object_id')==args.move_object),None)
        if obj is None:raise ValueError('Move target not found')
        obj.matrix_world=Matrix.Translation(Vector(args.translate))@Matrix.Rotation(math.radians(args.rotate_z),4,'Z')@obj.matrix_world
    bpy.context.view_layer.update()
    if args.output:args.output.parent.mkdir(parents=True,exist_ok=True);bpy.ops.wm.save_as_mainfile(filepath=str(args.output.resolve()))
    if args.render:
        args.render.parent.mkdir(parents=True,exist_ok=True);scene.render.engine='CYCLES';scene.cycles.samples=8;scene.cycles.use_denoising=False;scene.render.resolution_x=960;scene.render.resolution_y=640;scene.render.resolution_percentage=100;scene.render.image_settings.file_format='PNG';scene.render.filepath=str(args.render.resolve());bpy.ops.render.render(write_still=True)
    objects=[]
    for obj in scene.objects:
        if not obj.get('ta_object_id'):continue
        if obj.type!='MESH':raise ValueError('BIM object changed type')
        deps=bpy.context.evaluated_depsgraph_get();evaluated=obj.evaluated_get(deps);mesh=evaluated.to_mesh()
        try:fingerprint=mesh_fingerprint(mesh)
        finally:evaluated.to_mesh_clear()
        objects.append({'id':obj['ta_object_id'],'ifcGuid':obj.get('ta_ifc_guid')or None,'meshFingerprint':fingerprint,'matrix':[list(row)for row in obj.matrix_world]})
    material_records=[{'id':m['ta_material_id'],'color':color_hex(m.diffuse_color)}for m in bpy.data.materials if m.get('ta_material_id')]
    camera={'matrix':[list(r)for r in scene.camera.matrix_world],'projection':scene.camera.data.type,'scale':scene.camera.data.ortho_scale}if scene.camera else None
    result={'format':'tensorarchitect-blender-return','schemaVersion':1,'projectId':scene['ta_project_id'],'projectKey':scene['ta_project_key'],'sourceSHA256':scene['ta_source_sha256'],'objects':objects,'materials':material_records,'camera':camera,'blenderVersion':bpy.app.version_string}
    args.return_file.parent.mkdir(parents=True,exist_ok=True);args.return_file.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n');print('BIM_BRIDGE '+json.dumps({'objects':len(objects),'materials':len(material_records),'blender':bpy.app.version_string}))
if __name__=='__main__':main()

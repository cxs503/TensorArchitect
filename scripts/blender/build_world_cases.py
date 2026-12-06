"""Build actual, case-specific editable Blender scenes and reproducible renders.

blender -b -t 3 --python-exit-code 1 --python scripts/blender/build_world_cases.py -- \
  --case villa-savoye --output artifacts/world-buildings --width 1280 --samples 64
"""
import argparse
from array import array
import gzip
import hashlib
import importlib
import json
import math
from pathlib import Path
import struct
import sys
import time

import bpy
import numpy as np
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))
from world_common import WorldContext


def digest(file): return hashlib.sha256(Path(file).read_bytes()).hexdigest()
def file_record(file):
    file = Path(file)
    return {'filename': file.name, 'bytes': file.stat().st_size, 'sha256': digest(file)}


def arguments():
    p = argparse.ArgumentParser()
    p.add_argument('--case', required=True)
    p.add_argument('--output', default='artifacts/world-buildings')
    p.add_argument('--width', type=int, default=1280)
    p.add_argument('--samples', type=int, default=64)
    p.add_argument('--threads', type=int, default=3)
    p.add_argument('--build-only', action='store_true')
    p.add_argument('--reuse', action='store_true')
    p.add_argument('--views', default='exterior,opposite')
    return p.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = 'METRIC'
    bpy.context.scene.unit_settings.length_unit = 'METERS'
    bpy.context.scene.unit_settings.scale_length = 1
    bpy.context.preferences.filepaths.save_version = 0


def bounds(objects):
    points = [obj.matrix_world @ Vector(p) for obj in objects
              if obj.type in ('MESH','CURVE') and not obj.get('world_stage') for p in obj.bound_box]
    if not points: raise ValueError('Empty architectural scene')
    lo = [min(p[i] for p in points) for i in range(3)]
    hi = [max(p[i] for p in points) for i in range(3)]
    if not all(math.isfinite(v) for v in lo+hi): raise ValueError('Nonfinite scene geometry')
    return {'min': lo, 'max': hi, 'size': [hi[i]-lo[i] for i in range(3)]}


def make_camera(name, location, target, box, aspect):
    data = bpy.data.cameras.new(name); data.type='PERSP'; data.lens=46
    data.clip_start=.05; data.clip_end=max(box['size'])*50+1000
    obj = bpy.data.objects.new(name,data); bpy.context.scene.collection.objects.link(obj)
    target = Vector(target); loc=Vector(location)
    obj.rotation_euler=(target-loc).to_track_quat('-Z','Y').to_euler(); obj.location=loc
    # Fit the declared model bounds, not just one elevation, while retaining the view direction.
    corners=[Vector((x,y,z)) for x in (box['min'][0],box['max'][0])
             for y in (box['min'][1],box['max'][1]) for z in (box['min'][2],box['max'][2])]
    scene=bpy.context.scene
    for _ in range(20):
        bpy.context.view_layer.update()
        visible=[world_to_camera_view(scene,obj,p) for p in corners]
        if all(.055 <= p.x <= .945 and .07 <= p.y <= .93 and p.z>0 for p in visible):break
        obj.location=target+(obj.location-target)*1.08
    return obj


def stage(context, info, box, width):
    scene=bpy.context.scene
    scene.render.resolution_x=width; scene.render.resolution_y=round(width*.7)
    scene.render.resolution_percentage=100
    centre=Vector([(box['min'][i]+box['max'][i])/2 for i in range(3)])
    span=max(box['size']); bottom=box['min'][2]
    context.collection('Presentation / ground and lights')
    ground_z=float(info.get('presentationGroundZ',bottom-.2))
    if not math.isfinite(ground_z):raise ValueError('Invalid presentation ground elevation')
    ground=context.box('Neutral presentation ground',(centre.x,centre.y,ground_z),
                       (max(150,span*12),max(150,span*12),.3),'paving')
    ground['world_stage']=True
    world=bpy.data.worlds.new('Clear studio daylight');world.use_nodes=True;scene.world=world
    world.node_tree.nodes.get('Background').inputs['Color'].default_value=(.72,.81,.9,1)
    world.node_tree.nodes.get('Background').inputs['Strength'].default_value=.55
    sun=bpy.data.lights.new('Architectural sunlight','SUN');sun.energy=2.5;sun.angle=.11
    sunobj=bpy.data.objects.new('Architectural sunlight',sun);scene.collection.objects.link(sunobj)
    sunobj.rotation_euler=(math.radians(25),math.radians(-22),math.radians(-32))
    area=bpy.data.lights.new('Soft sky fill','AREA');area.energy=max(600,span*span*7);area.shape='DISK';area.size=span*1.8
    ao=bpy.data.objects.new('Soft sky fill',area);scene.collection.objects.link(ao)
    ao.location=(centre.x-span,centre.y-span*.7,bottom+span*2)
    ao.rotation_euler=(centre-ao.location).to_track_quat('-Z','Y').to_euler()
    cam=info.get('camera') or {}
    target=cam.get('target',tuple(centre))
    location=cam.get('location',(centre.x-span*1.5,centre.y-span*1.7,bottom+span*1.05))
    main=make_camera('CAM / exterior',location,target,box,width/round(width*.7))
    opposite=Vector(target)-(Vector(location)-Vector(target))
    opposite.z=bottom+max(span*.9,box['size'][2]*1.2)
    make_camera('CAM / opposite',opposite,target,box,width/round(width*.7))
    scene.camera=main
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    scene.view_settings.exposure=.3


def export_web_scene(filename, case_id, box):
    """Export evaluated triangles from this scene, with no substitute massing geometry.

Positions/normals/RGBA are float32 little endian. Gzip only reduces transfer size;
the browser's clipping slider affects display, never the saved model geometry.
"""
    depsgraph=bpy.context.evaluated_depsgraph_get()
    opaque=[]; translucent=[]; total_triangles=0; exported_objects=0
    for obj in bpy.context.scene.objects:
        if obj.type not in ('MESH','CURVE') or obj.get('world_stage') or obj.hide_render:continue
        evaluated=obj.evaluated_get(depsgraph)
        me=evaluated.to_mesh()
        try:
            if not me or not me.vertices or not me.polygons:continue
            me.calc_loop_triangles()
            v=np.empty(len(me.vertices)*3,dtype=np.float32);me.vertices.foreach_get('co',v);v=v.reshape(-1,3)
            indices=np.empty(len(me.loop_triangles)*3,dtype=np.int32);me.loop_triangles.foreach_get('vertices',indices);indices=indices.reshape(-1,3)
            matrix=np.array(obj.matrix_world,dtype=np.float32)
            world=v@matrix[:3,:3].T+matrix[:3,3]
            tri=world[indices]
            normal=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]); length=np.linalg.norm(normal,axis=1)
            valid=length>1e-10;tri=tri[valid];normal=normal[valid]/length[valid,None]
            mat_indices=np.empty(len(me.loop_triangles),dtype=np.int32);me.loop_triangles.foreach_get('material_index',mat_indices);mat_indices=mat_indices[valid]
            for mi in set(mat_indices.tolist()):
                selected=mat_indices==mi;n=int(selected.sum())
                material=me.materials[mi] if mi<len(me.materials) else None
                color=tuple(material.diffuse_color) if material else (.55,.55,.52,1)
                glass=material is not None and 'glass' in material.name.lower()
                if glass:color=(.2,.42,.52,.30)
                else:color=(*color[:3],1)
                data=np.empty((n,3,10),dtype=np.float32)
                data[:,:,:3]=tri[selected]
                data[:,:,3:6]=normal[selected,None,:]
                data[:,:,6:10]=color
                (translucent if glass else opaque).append(data.reshape(-1,10))
                total_triangles+=n
            exported_objects+=1
        finally:evaluated.to_mesh_clear()
    if not opaque:raise ValueError('No opaque architectural geometry')
    o=np.concatenate(opaque);t=np.concatenate(translucent) if translucent else np.empty((0,10),dtype=np.float32)
    data=np.concatenate((o,t)).astype('<f4',copy=False)
    if not np.isfinite(data).all():raise ValueError('Invalid exported vertices')
    header={'format':'tensorarchitect-world-mesh','schemaVersion':1,'caseId':case_id,
            'strideFloats':10,'vertices':len(data),'opaqueVertices':len(o),'triangles':total_triangles,
            'bounds':box,'objects':exported_objects,'geometry':'evaluated-blender-scene-triangles',
            'simplified':False,'engineeringApproved':False}
    encoded=json.dumps(header,separators=(',',':')).encode();encoded+=b' '*((-len(encoded))%4)
    raw=b'TAWMESH1'+struct.pack('<I',len(encoded))+encoded+data.tobytes()
    with open(filename,'wb') as f:f.write(gzip.compress(raw,compresslevel=9,mtime=0))
    return {**file_record(filename),**header,'uncompressedBytes':len(raw)}


def main():
    args=arguments();started=time.time()
    if args.width<320 or args.width>4096 or args.samples<1 or args.samples>1024:raise ValueError('Unsupported render budget')
    if set(args.views.split(','))-{'exterior','opposite'}:raise ValueError('Unknown view')
    module=None;builder=None
    for group in ('a','b','c'):
        file=HERE/f'world_cases_{group}.py'
        if file.exists():
            candidate=importlib.import_module(f'world_cases_{group}')
            if args.case in candidate.BUILDERS:module=candidate;builder=candidate.BUILDERS[args.case];break
    if builder is None:raise ValueError('No dedicated builder for '+args.case)
    source_file=ROOT/f'docs/world-case-sources-{group}.json'
    definition_files=[HERE/'world_common.py',Path(__file__),Path(module.__file__),source_file]
    definition=hashlib.sha256(b''.join(p.read_bytes() for p in definition_files)).hexdigest()
    out=Path(args.output).resolve()/args.case;out.mkdir(parents=True,exist_ok=True)
    blend=out/(args.case+'.blend');record=out/'manifest.json'
    if args.reuse:
        old=json.loads(record.read_text())
        if old['sceneDefinitionSHA256']!=definition:raise ValueError('Source changed: rebuild before rendering')
        bpy.ops.wm.open_mainfile(filepath=str(blend));info=old['model'];box=old['bounds'];web=old['webMesh']
        manifest=old
    else:
        reset();context=WorldContext(args.case);info=builder(context)
        if not isinstance(info,dict) or not info.get('features'):raise ValueError('Case builder must describe modeled features')
        bpy.context.view_layer.update();box=bounds(bpy.context.scene.objects)
        stage(context,info,box,args.width)
        scene=bpy.context.scene
        scene['case_id']=args.case;scene['scene_definition_sha256']=definition
        scene['reconstruction_scope']='Public-source architectural research reconstruction; not as-built BIM'
        scene['engineering_approved']=False;scene['model_info_json']=json.dumps(info,ensure_ascii=False)
        for file in definition_files:
            text=bpy.data.texts.new(file.name);text.write(file.read_text())
        bpy.data.texts.new('READ_ME.txt').write('Editable architectural research reconstruction.\n'
          'Published dimensions and inferred proportions are distinguished in the embedded source record.\n'
          'No measured interior/MEP/structural certification is implied. Units: metres.\n'+json.dumps(info,ensure_ascii=False,indent=2))
        web=export_web_scene(out/'model.mesh.gz',args.case,box)
        manifest={'format':'tensorarchitect-world-building','schemaVersion':1,'caseId':args.case,
                  'status':'modeled','blenderVersion':bpy.app.version_string,'model':info,'bounds':box,
                  'objects':len(scene.objects),'meshObjects':sum(o.type=='MESH' for o in scene.objects),
                  'materials':len(bpy.data.materials),'collections':len(bpy.data.collections),
                  'features':dict(__import__('collections').Counter(str(o.get('feature')) for o in scene.objects if o.get('feature'))),
                  'sceneDefinitionSHA256':definition,'sourceFiles':{str(p.relative_to(ROOT)):digest(p) for p in definition_files},
                  'webMesh':web,'renders':[],'engineeringApproved':False,
                  'fidelity':'documented-features-with-explicit-estimates','asBuilt':False}
    scene=bpy.context.scene
    scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.use_denoising=False
    scene.cycles.samples=args.samples;scene.cycles.use_adaptive_sampling=True;scene.cycles.adaptive_threshold=.025
    scene.cycles.max_bounces=7;scene.cycles.diffuse_bounces=3;scene.cycles.glossy_bounces=3;scene.cycles.transmission_bounces=6
    scene.cycles.transparent_max_bounces=8
    scene.render.threads_mode='FIXED';scene.render.threads=args.threads
    scene.render.resolution_x=args.width;scene.render.resolution_y=round(args.width*.7);scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGB'
    for obj in scene.objects:obj.select_set(False)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=='VIEW_3D':
                view=area.spaces.active;view.clip_end=max(box['size'])*20+100
                view.shading.type='SOLID';view.shading.color_type='MATERIAL';view.shading.show_cavity=True
                view.overlay.show_floor=False;view.region_3d.view_perspective='CAMERA'
    scene.camera=bpy.data.objects['CAM / exterior']
    bpy.ops.wm.save_as_mainfile(filepath=str(blend),compress=True)
    manifest['blend']=file_record(blend)
    manifest['renderSettings']={'engine':'CYCLES','device':'CPU','samples':args.samples,'adaptiveThreshold':.025,
                                'denoising':False,'glassShadows':'transparent-shadow-ray-approximation'}
    record.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    if not args.build_only:
        for view in args.views.split(','):
            t=time.time();scene.camera=bpy.data.objects['CAM / '+view]
            png=out/(view+'.png');jpg=out/(view+'.jpg')
            scene.render.image_settings.file_format='PNG';scene.render.filepath=str(png)
            bpy.ops.render.render(write_still=True)
            scene.render.image_settings.file_format='JPEG';scene.render.image_settings.quality=90
            bpy.data.images['Render Result'].save_render(str(jpg),scene=scene)
            manifest['renders']=[r for r in manifest['renders'] if r['view']!=view]
            manifest['renders'].append({'view':view,'width':args.width,'height':round(args.width*.7),
                                       'samples':args.samples,'seconds':round(time.time()-t,3),'png':file_record(png),'jpeg':file_record(jpg)})
            record.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
        scene.camera=bpy.data.objects['CAM / exterior'];scene.render.image_settings.file_format='PNG'
        bpy.ops.wm.save_as_mainfile(filepath=str(blend),compress=True)
        manifest['blend']=file_record(blend);manifest['status']='rendered'
    manifest['elapsedSeconds']=round(time.time()-started,3)
    record.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'caseId':args.case,'status':manifest['status'],'objects':manifest['objects'],
                      'triangles':web['triangles'],'blend':manifest['blend'],'renders':len(manifest['renders'])}))


if __name__=='__main__':main()

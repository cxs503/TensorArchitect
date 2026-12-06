"""Prepare a rendered scene's opening view without altering its geometry or images.

blender -b --python-exit-code 1 --python scripts/blender/prepare_scene_delivery.py -- artifacts/blender-render
"""
import hashlib
import json
from pathlib import Path
import sys
import bpy

args=sys.argv[sys.argv.index('--')+1:]
if len(args)!=1:raise ValueError('Provide the render output directory')
folder=Path(args[0]).resolve()
manifest_path=folder/'blender-render-manifest.json'
manifest=json.loads(manifest_path.read_text())
model=folder/manifest['blend']['filename']
bpy.ops.wm.open_mainfile(filepath=str(model))
scene=bpy.context.scene
scene.camera=bpy.data.objects['CAM / exterior']
for obj in scene.objects:
    obj.hide_render=False
    obj.select_set(False)
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type!='VIEW_3D':continue
        view=area.spaces.active
        view.clip_end=20000
        view.shading.type='SOLID'
        view.shading.color_type='MATERIAL'
        view.shading.show_shadows=True
        view.shading.show_cavity=True
        view.overlay.show_floor=False
        view.region_3d.view_perspective='CAMERA'
        view.region_3d.view_camera_zoom=0
scene['delivery_opening_view']='Exterior camera; full editable geometry visible'
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(model),compress=True)
manifest['blend']['bytes']=model.stat().st_size
manifest['blend']['sha256']=hashlib.sha256(model.read_bytes()).hexdigest()
manifest['deliveryPreparation']={'scope':'Opening viewport and selection only; geometry and rendered pixels unchanged',
 'script':'scripts/blender/prepare_scene_delivery.py',
 'scriptSHA256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
 'openingCamera':scene.camera.name,'fullModelVisible':True}
manifest_path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({'status':'delivery-prepared','blend':manifest['blend'],'scope':manifest['deliveryPreparation']['scope']}))

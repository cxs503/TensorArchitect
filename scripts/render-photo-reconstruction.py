"""Actual Blender execution for a same-source photo stair model (millimetres).

Run: blender -b -t 4 --python scripts/render-photo-reconstruction.py -- MODEL_JSON OUT
The render is a parameterized reconstruction hypothesis, not a surveyed reality.
"""
import sys
import json
import math
import hashlib
from pathlib import Path
import bpy
from mathutils import Vector


def main():
    args = sys.argv[sys.argv.index('--') + 1:]
    if len(args) != 2:
        raise ValueError('Expected MODEL_JSON OUTPUT_DIRECTORY')
    source, out = Path(args[0]).resolve(), Path(args[1]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    raw = source.read_bytes()
    model = json.loads(raw)
    if model.get('units') != 'mm' or not isinstance(model.get('objects'), list):
        raise ValueError('Expected validated millimetre model from export-photo-reconstruction.mjs')
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0
    scene['source_sha256'] = hashlib.sha256(raw).hexdigest()
    scene['status'] = 'PHOTO RECONSTRUCTION HYPOTHESIS - NOT FOR CONSTRUCTION'
    materials = {}

    def material(color, kind):
        key = str(color) + ':' + kind
        if key in materials:
            return materials[key]
        if isinstance(color, str):
            c = color.lstrip('#')
            rgb = [int(c[i:i+2], 16) / 255 for i in (0, 2, 4)]
        else:
            rgb = list(color[:3])
            if max(rgb) > 1:
                rgb = [x / 255 for x in rgb]
        # Source display colors are sRGB; shader sockets use scene-linear color.
        rgb = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in rgb]
        m = bpy.data.materials.new(kind + '-' + str(len(materials)))
        m.diffuse_color = (*rgb, 1)
        m.use_nodes = True
        nodes = m.node_tree.nodes
        p = nodes.get('Principled BSDF')
        p.inputs['Base Color'].default_value = (*rgb, 1)
        p.inputs['Roughness'].default_value = 0.7 if any(k in kind for k in ('wall','flight','stone','landing')) else 0.36
        if any(k in kind for k in ('rail','handrail','bar','guard')):
            # The photos show painted metal, not exposed reflective steel.
            p.inputs['Metallic'].default_value = 0.05
            p.inputs['Roughness'].default_value = 0.55
        elif any(k in kind for k in ('wall','flight','stone','landing')):
            noise = nodes.new('ShaderNodeTexNoise')
            noise.inputs['Scale'].default_value = 130
            noise.inputs['Detail'].default_value = 2
            bump = nodes.new('ShaderNodeBump')
            bump.inputs['Strength'].default_value = 0.12
            bump.inputs['Distance'].default_value = 0.006
            m.node_tree.links.new(noise.outputs['Fac'], bump.inputs['Height'])
            m.node_tree.links.new(bump.outputs['Normal'], p.inputs['Normal'])
        materials[key] = m
        return m

    modeled = []
    for item in model['objects']:
        verts = [tuple(float(v) / 1000 for v in point) for point in item['vertices']]
        mesh = bpy.data.meshes.new(item['id'])
        mesh.from_pydata(verts, [], item['faces'])
        mesh.update()
        obj = bpy.data.objects.new(item['id'], mesh)
        scene.collection.objects.link(obj)
        obj.data.materials.append(material(item.get('color', '#b2b2a6'), item['kind']))
        if item.get('faceColors'):
            indices={item.get('color','#b2b2a6'):0}
            for polygon,color in zip(mesh.polygons,item['faceColors']):
                if color not in indices:
                    indices[color]=len(obj.data.materials)
                    obj.data.materials.append(material(color,'stone-riser'))
                polygon.material_index=indices[color]
        obj['semantic_id'] = item['id']
        obj['semantic_kind'] = item['kind']
        obj['label'] = item.get('name', item['id'])
        obj['evidence_status'] = 'parameterized; see stair-project.json'
        modeled.append(obj)

    # Geometry remains unmodified. A presentation ground is explicitly separate.
    all_points = [Vector(tuple(v / 1000 for v in p)) for item in model['objects'] for p in item['vertices']]
    lower = Vector(tuple(min(p[i] for p in all_points) for i in range(3)))
    upper = Vector(tuple(max(p[i] for p in all_points) for i in range(3)))
    center = (lower + upper) / 2
    bpy.ops.mesh.primitive_plane_add(size=200, location=(center.x, center.y, lower.z - 0.035))
    ground = bpy.context.object
    ground.name = 'PRESENTATION_GROUND_NOT_SURVEYED'
    ground.data.materials.append(material('#d3d2ca', 'presentation'))

    world = scene.world or bpy.data.worlds.new('Studio')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.78, 0.81, 0.85, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = 0.5
    for name, offset, energy, size in [
        ('Key', (4,-4,9), 1800, 6), ('Fill',(-4,2,7),1200,5), ('Rim',(2,8,9),2200,5)]:
        data = bpy.data.lights.new(name, 'AREA')
        data.energy, data.size = energy, size
        light = bpy.data.objects.new(name, data)
        scene.collection.objects.link(light)
        light.location = center + Vector(offset)
        light.rotation_euler = (center - light.location).to_track_quat('-Z', 'Y').to_euler()
    camera_data = bpy.data.cameras.new('Review Camera')
    camera = bpy.data.objects.new('Review Camera', camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera_data.type = 'ORTHO'
    camera_data.ortho_scale = max(upper.y-lower.y, upper.z-lower.z, upper.x-lower.x) * 1.65
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 64
    scene.cycles.use_denoising = bool(getattr(bpy.app.build_options, 'openimagedenoise', False))
    scene.render.resolution_x, scene.render.resolution_y = 1600, 1200
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.film_transparent = False
    try:
        scene.view_settings.view_transform = 'AgX'
    except Exception:
        pass

    def render(name, direction, hide_wall=False):
        for obj in modeled:
            obj.hide_render = hide_wall and ('central-wall' in obj.name or obj.get('semantic_kind') == 'central-wall')
        camera.location = center + Vector(direction)
        target = center
        camera.rotation_euler = (target-camera.location).to_track_quat('-Z','Y').to_euler()
        # Orthographic scale spans the image width in this landscape framing.
        # Fit the actual visible vertices in camera coordinates, with a margin.
        rotation = camera.rotation_euler.to_quaternion()
        points = [rotation.inverted() @ (obj.matrix_world @ vertex.co - camera.location)
                  for obj in modeled if not obj.hide_render for vertex in obj.data.vertices]
        xmin,xmax = min(p.x for p in points),max(p.x for p in points)
        ymin,ymax = min(p.y for p in points),max(p.y for p in points)
        camera.location += rotation @ Vector(((xmin+xmax)/2,(ymin+ymax)/2,0))
        aspect = scene.render.resolution_x / scene.render.resolution_y
        camera_data.ortho_scale = max(xmax-xmin,(ymax-ymin)*aspect) * 1.15
        scene.render.filepath = str(out / name)
        bpy.ops.render.render(write_still=True)

    render('stair-overview.png', (-9, 11, 7))
    overview_camera = (camera.location.copy(), camera.rotation_euler.copy(), camera_data.ortho_scale)
    render('stair-cutaway.png', (-9, -11, 8), hide_wall=True)
    for obj in modeled:
        obj.hide_render = False
    camera.location, camera.rotation_euler, camera_data.ortho_scale = overview_camera
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out / 'stair-editable.blend'))
    bpy.ops.object.select_all(action='DESELECT')
    for obj in modeled:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(out / 'stair-model.glb'), export_format='GLB', use_selection=True)
    record = {'format':'tensorarchitect-photo-stair-render','executed':True,'engine':'Blender Cycles',
              'blenderVersion':bpy.app.version_string,'sourceSHA256':hashlib.sha256(raw).hexdigest(),
              'modelObjects':len(modeled),'unitsInSource':'mm','blenderWorldUnits':'m',
              'constructionReady':False,'nativeRhinoOrSketchUpReviewed':False,
              'views':['stair-overview.png','stair-cutaway.png'],
              'note':'Actual model render; geometric parameters are assumptions until measured. Cutaway hides central wall only.'}
    (out / 'stair-render.json').write_text(json.dumps(record,indent=2)+'\n')


main()

"""Render the actual canonical mission mesh. Run inside Blender, never as an image substitute."""
import argparse
import datetime
import hashlib
import json
import math
from pathlib import Path
import sys
import time
import bpy
from mathutils import Vector

parser = argparse.ArgumentParser()
parser.add_argument('--input', required=True)
parser.add_argument('--output', required=True)
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
spec = json.loads(Path(args.input).read_text())
output = Path(args.output)
sha = lambda data: hashlib.sha256(data).hexdigest()
project_bytes = Path(spec['projectPath']).read_bytes()
mesh_bytes = Path(spec['meshPath']).read_bytes()
if sha(project_bytes) != spec['sourceHash'] or sha(mesh_bytes) != spec['meshHash']:
    raise ValueError('Source identity changed before rendering')
project = json.loads(project_bytes)
mesh = json.loads(mesh_bytes)
if project['revision'] != spec['sourceRevision'] or mesh['units'] != 'm':
    raise ValueError('Source revision or mesh units are incompatible')
started = datetime.datetime.now(datetime.timezone.utc).isoformat()
clock = time.monotonic()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1

def material(name, color, roughness=.65, glass=False):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = roughness
    if glass:
        shader.inputs['Transmission Weight'].default_value = .82
        shader.inputs['IOR'].default_value = 1.45
    return mat

materials = {
    'wall': material('Presentation / warm mineral wall', (.71, .69, .62)),
    'floor': material('Presentation / concrete floor', (.55, .57, .54)),
    'roof': material('Presentation / zinc roof', (.18, .25, .24), .48),
    'window': material('Presentation / glazing', (.35, .53, .56), .08, True),
    'door': material('Presentation / timber door', (.32, .20, .115), .5),
    'stair-flight': material('Presentation / stair concrete', (.59, .61, .57)),
    'stair-landing': material('Presentation / stair landing', (.59, .61, .57)),
}
groups = {}
for face in mesh['faces']:
    groups.setdefault((face['objectId'], face['kind']), []).append(face['indices'])
vertices = mesh['vertices']
for (object_id, kind), faces in groups.items():
    used = sorted(set(index for face in faces for index in face))
    mapping = {original: i for i, original in enumerate(used)}
    data = bpy.data.meshes.new(object_id)
    data.from_pydata([vertices[index] for index in used], [], [[mapping[index] for index in face] for face in faces])
    data.update()
    obj = bpy.data.objects.new(object_id, data)
    scene.collection.objects.link(obj)
    obj['sourceObjectId'] = object_id
    obj['sourceKind'] = kind
    obj['sourceHash'] = spec['sourceHash']
    obj.data.materials.append(materials.get(kind, materials['wall']))
    # Small shading bevel only, not a modification of the canonical source mesh.
    bevel = obj.modifiers.new('Presentation edge highlight', 'BEVEL')
    bevel.width = .025
    bevel.segments = 2
    bevel.limit_method = 'ANGLE'

xs = [v[0] for v in vertices]
ys = [v[1] for v in vertices]
zs = [v[2] for v in vertices]
cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
span = max(max(xs) - min(xs), max(ys) - min(ys), 15)
ground = material('Presentation / neutral site', (.31, .36, .29), .95)
bpy.ops.mesh.primitive_plane_add(size=span * 200, location=(cx, cy, -.08))
bpy.context.object.name = 'Presentation / ground plane'
bpy.context.object.data.materials.append(ground)
bpy.context.object['assumption'] = 'Neutral display ground, not surveyed landscaping'

cam_data = bpy.data.cameras.new('Mission / same-scale camera')
cam = bpy.data.objects.new('Mission / same-scale camera', cam_data)
scene.collection.objects.link(cam)
cam.location = (cx + span * .78, cy - span * 1.05, max(zs) + span * .66)
direction = Vector((cx, cy, max(zs) * .35)) - cam.location
cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
cam_data.type = 'ORTHO'
cam_data.ortho_scale = span * 1.38
cam_data.lens = 45
scene.camera = cam
sun_data = bpy.data.lights.new('Presentation / afternoon sun', 'SUN')
sun = bpy.data.objects.new('Presentation / afternoon sun', sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = (math.radians(27), math.radians(-30), math.radians(-35))
sun_data.energy = 2.6
sun_data.angle = math.radians(8)
world = bpy.data.worlds.new('Presentation / soft sky')
scene.world = world
world.use_nodes = True
world.node_tree.nodes.get('Background').inputs[0].default_value = (.72, .83, .95, 1)
world.node_tree.nodes.get('Background').inputs[1].default_value = .35
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = spec['samples']
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = .025
try:
    import _cycles
    scene.cycles.use_denoising = bool(_cycles.with_openimagedenoise)
except (ImportError, AttributeError):
    scene.cycles.use_denoising = False
scene.render.threads_mode = 'FIXED'
scene.render.threads = spec['threads']
scene.render.resolution_x = spec['width']
scene.render.resolution_y = spec['height']
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.quality = 92
scene.render.filepath = str(output / 'render.jpg')
scene.view_settings.view_transform = 'AgX'
scene.view_settings.exposure = .15
scene['sourceHash'] = spec['sourceHash']
scene['sourceRevision'] = spec['sourceRevision']
scene['engineeringApproved'] = False
bpy.ops.wm.save_as_mainfile(filepath=str(output / 'model.blend'), compress=True)
bpy.ops.render.render(write_still=True)
evidence = {
    'format': 'tensorarchitect-mission-blender-evidence', 'schemaVersion': 1,
    'engine': 'Blender', 'renderer': 'Cycles', 'device': 'CPU',
    'version': bpy.app.version_string, 'jobId': spec['jobId'],
    'sourceHash': spec['sourceHash'], 'sourceRevision': spec['sourceRevision'],
    'meshHash': spec['meshHash'], 'scriptSha256': sha(Path(__file__).read_bytes()),
    'startedAt': started, 'completedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'elapsedSeconds': round(time.monotonic() - clock, 3),
    'render': {'width': spec['width'], 'height': spec['height'], 'samples': spec['samples'],
               'denoising': scene.cycles.use_denoising, 'camera': {'projection': 'orthographic', 'scale': cam_data.ortho_scale, 'position': list(cam.location)}},
    'geometry': {'objects': len(groups), 'vertices': len(vertices), 'faces': len(mesh['faces'])},
    'image': {'filename': 'render.jpg', 'sha256': sha((output / 'render.jpg').read_bytes())},
    'blend': {'filename': 'model.blend', 'sha256': sha((output / 'model.blend').read_bytes())},
    'engineeringApproved': False,
    'assumptions': ['Display materials, soft sky and neutral ground are presentation assumptions.',
                    'Walls, slabs, openings and stairs use the canonical version-bound mesh.',
                    'This presentation is not a quantitative daylight calculation or engineering approval.'],
}
(output / 'render-evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + '\n')
print('MISSION_RENDER_COMPLETE ' + json.dumps({'sourceHash': spec['sourceHash'], 'elapsedSeconds': evidence['elapsedSeconds']}), flush=True)

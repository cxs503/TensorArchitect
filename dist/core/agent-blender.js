/** Export a standalone, source-bound Blender script from the actual scene mesh.
 * Scene text is data in a base64 JSON payload; it is never Python source.
 * Exporting this script does not claim that Blender has run for the task.
 */
import {normalizeAgentScene,agentSceneMesh} from './agent-scene.js';

const stable=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(stable).join(',')+']':'{'+Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}';
function base64(text) {
  const bytes=new TextEncoder().encode(text);let binary='';
  for(let offset=0;offset<bytes.length;offset+=16384)binary+=String.fromCharCode(...bytes.subarray(offset,offset+16384));
  return btoa(binary);
}

/** sourceHash, when supplied, is SHA-256 of the normalized scene's stable JSON,
 * identical to server hashAgentValue(scene). Blender verifies it before writing.
 */
export function exportAgentSceneBlender(input,{sourceHash}={}) {
  if(sourceHash!==undefined&&(typeof sourceHash!=='string'||!/^[a-f0-9]{64}$/i.test(sourceHash)))throw new TypeError('Blender 来源哈希必须为 64 位 SHA-256');
  const scene=normalizeAgentScene(input),mesh=agentSceneMesh(scene);
  const payload=base64(JSON.stringify({format:'tensorarchitect-agent-blender-payload',version:1,sceneJSON:stable(scene),meshJSON:JSON.stringify(mesh),expectedSceneHash:sourceHash?.toLowerCase()??null}));
  return `# TensorArchitect source-bound Blender scene export.
# Run: blender --background --factory-startup --python scene.py -- --output ./agent-render
# Optional: --width 1024 --height 768 --samples 32 --engine cycles --threads 4
# This file contains geometry, not a claim that its render already exists.
import argparse
import base64
import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import time
import bpy
from mathutils import Vector

DATA_B64 = "${payload}"
payload = json.loads(base64.b64decode(DATA_B64, validate=True).decode('utf-8'))
if payload.get('format') != 'tensorarchitect-agent-blender-payload' or payload.get('version') != 1:
    raise ValueError('Unsupported embedded scene payload')
sha = lambda data: hashlib.sha256(data).hexdigest()
scene_bytes = payload['sceneJSON'].encode('utf-8')
mesh_bytes = payload['meshJSON'].encode('utf-8')
source_hash = sha(scene_bytes)
if payload.get('expectedSceneHash') and payload['expectedSceneHash'] != source_hash:
    raise ValueError('Embedded scene does not match the requested source SHA-256')
source = json.loads(scene_bytes)
mesh = json.loads(mesh_bytes)
if source.get('units') != 'm' or mesh.get('units') != 'm':
    raise ValueError('Metre scene and mesh required')

parser = argparse.ArgumentParser(description='Render the embedded actual TensorArchitect scene')
parser.add_argument('--output', default=os.environ.get('TENSORARCHITECT_BLENDER_OUTPUT', './tensorarchitect-agent-output'))
parser.add_argument('--width', type=int, default=int(os.environ.get('TENSORARCHITECT_RENDER_WIDTH', '1024')))
parser.add_argument('--height', type=int, default=int(os.environ.get('TENSORARCHITECT_RENDER_HEIGHT', '768')))
parser.add_argument('--samples', type=int, default=32)
parser.add_argument('--engine', choices=['cycles', 'eevee'], default='cycles')
parser.add_argument('--threads', type=int, default=4)
arguments = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
args = parser.parse_args(arguments)
if not 64 <= args.width <= 4096 or not 64 <= args.height <= 4096 or not 1 <= args.samples <= 512 or not 1 <= args.threads <= 64:
    raise ValueError('Render dimensions, samples or CPU thread count are outside the supported bounds')
output = Path(args.output).expanduser().resolve()
output.mkdir(parents=True, exist_ok=True)
started = datetime.datetime.now(datetime.timezone.utc).isoformat()
timer = time.monotonic()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = source['name']
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0
scene['sourceSceneSHA256'] = source_hash
scene['sourceMeshSHA256'] = sha(mesh_bytes)
scene['engineeringApproved'] = False
scene['geometryScope'] = mesh.get('scope', 'Separate primitive surfaces')
scene['renderScope'] = 'Presentation of the embedded source geometry, not quantitative daylight or engineering approval'

def linear_component(value):
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4

materials = {}
def material(color):
    if color in materials:
        return materials[color]
    rgb = tuple(linear_component(int(color[i:i+2], 16) / 255.0) for i in (1, 3, 5))
    mat = bpy.data.materials.new('Source material ' + color)
    mat.diffuse_color = (*rgb, 1.0)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*rgb, 1.0)
    shader.inputs['Roughness'].default_value = 0.72
    materials[color] = mat
    return mat

geometry_ids = []
for item in mesh['objects']:
    start = item['firstVertex']
    coordinates = mesh['vertices'][start:start + item['vertexCount']]
    source_faces = mesh['faces'][item['firstFace']:item['firstFace'] + item['faceCount']]
    if any(face['objectId'] != item['id'] for face in source_faces):
        raise ValueError('Mesh object lineage is inconsistent')
    polygons = [[index - start for index in face['indices']] for face in source_faces]
    if any(index < 0 or index >= len(coordinates) for face in polygons for index in face):
        raise ValueError('Mesh face references vertices from another object')
    data = bpy.data.meshes.new(item['id'])
    data.from_pydata(coordinates, [], polygons)
    data.update()
    obj = bpy.data.objects.new(item['name'], data)
    scene.collection.objects.link(obj)
    obj['sourceObjectId'] = item['id']
    obj['sourceKind'] = item['kind']
    obj['sourceSceneSHA256'] = source_hash
    obj['sourceVertexCount'] = item['vertexCount']
    obj['sourceFaceCount'] = item['faceCount']
    colors = list(dict.fromkeys(face['color'] for face in source_faces))
    for color in colors:
        data.materials.append(material(color))
    indexes = {color: index for index, color in enumerate(colors)}
    for polygon, source_face in zip(data.polygons, source_faces):
        polygon.material_index = indexes[source_face['color']]
    geometry_ids.append(item['id'])

minimum, maximum = mesh['bounds']['min'], mesh['bounds']['max']
center = Vector(tuple((minimum[i] + maximum[i]) / 2.0 for i in range(3)))
span = max(maximum[i] - minimum[i] for i in range(3))
span = max(span, 1.0)
camera_data = bpy.data.cameras.new('Presentation camera')
camera = bpy.data.objects.new('Presentation camera', camera_data)
scene.collection.objects.link(camera)
camera.location = center + Vector((span * 0.82, -span * 1.04, span * 0.86))
camera.rotation_euler = (center - camera.location).to_track_quat('-Z', 'Y').to_euler()
camera_data.type = 'ORTHO'
camera_data.clip_start = max(0.001, span * 0.0001)
camera_data.clip_end = span * 20.0
rotation = camera.rotation_euler.to_matrix().transposed()
projected = [rotation @ (Vector(point) - center) for point in mesh['vertices']]
view_width = max(point.x for point in projected) - min(point.x for point in projected)
view_height = max(point.y for point in projected) - min(point.y for point in projected)
aspect = args.width / args.height
# Blender's horizontal sensor fit uses ortho_scale as horizontal frame width.
camera_data.sensor_fit = 'HORIZONTAL'
camera_data.ortho_scale = max(view_width, view_height * aspect, 1.0) * 1.16
scene.camera = camera
sun_data = bpy.data.lights.new('Presentation sunlight', 'SUN')
sun = bpy.data.objects.new('Presentation sunlight', sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = (math.radians(24), math.radians(-28), math.radians(-35))
sun_data.energy = 3.2
sun_data.angle = math.radians(7)
fill_data = bpy.data.lights.new('Presentation soft fill', 'AREA')
fill = bpy.data.objects.new('Presentation soft fill', fill_data)
scene.collection.objects.link(fill)
fill.location = center + Vector((-span * 0.4, span * 0.1, span))
fill.rotation_euler = (center - fill.location).to_track_quat('-Z', 'Y').to_euler()
fill_data.energy = span * span * 2.0
fill_data.shape = 'DISK'
fill_data.size = span * 0.8
world = bpy.data.worlds.new('Presentation neutral sky')
world.use_nodes = True
world.node_tree.nodes.get('Background').inputs[0].default_value = (0.72, 0.82, 0.95, 1)
world.node_tree.nodes.get('Background').inputs[1].default_value = 0.35
scene.world = world
scene.render.engine = 'CYCLES' if args.engine == 'cycles' else 'BLENDER_EEVEE_NEXT'
if args.engine == 'cycles':
    scene.cycles.device = 'CPU'
    scene.cycles.samples = args.samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.025
    try:
        import _cycles
        scene.cycles.use_denoising = bool(_cycles.with_openimagedenoise)
    except (ImportError, AttributeError):
        scene.cycles.use_denoising = False
scene.render.threads_mode = 'FIXED'
scene.render.threads = args.threads
scene.render.resolution_x = args.width
scene.render.resolution_y = args.height
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.film_transparent = False
scene.render.filepath = str(output / 'render.png')
scene.view_settings.view_transform = 'AgX'
scene.view_settings.exposure = 0.15
(output / 'scene.json').write_bytes(scene_bytes)
(output / 'mesh.json').write_bytes(mesh_bytes)
bpy.ops.wm.save_as_mainfile(filepath=str(output / 'scene.blend'), compress=True)
bpy.ops.render.render(write_still=True)
if not (output / 'render.png').is_file() or not (output / 'scene.blend').is_file():
    raise RuntimeError('Blender did not produce the expected render and editable scene')
evidence = {
    'format': 'tensorarchitect-agent-blender-evidence', 'version': 1,
    'executed': True, 'engine': 'Blender', 'blenderVersion': bpy.app.version_string,
    'renderer': scene.render.engine, 'device': 'CPU' if args.engine == 'cycles' else 'Blender Eevee device',
    'sourceSceneSHA256': source_hash, 'sourceMeshSHA256': sha(mesh_bytes),
    'scriptSHA256': sha(Path(__file__).read_bytes()),
    'startedAt': started, 'completedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'elapsedSeconds': round(time.monotonic() - timer, 3),
    'geometry': {'designObjectCount': len(source['objects']), 'meshObjectCount': len(geometry_ids),
                 'meshObjectIds': geometry_ids, 'vertices': len(mesh['vertices']), 'triangles': len(mesh['faces']), 'units': 'm'},
    'render': {'width': args.width, 'height': args.height, 'samples': args.samples if args.engine == 'cycles' else None,
               'camera': {'projection': 'orthographic', 'scale': camera_data.ortho_scale, 'position': list(camera.location)}},
    'files': {'render.png': {'sha256': sha((output / 'render.png').read_bytes()), 'bytes': (output / 'render.png').stat().st_size},
              'scene.blend': {'sha256': sha((output / 'scene.blend').read_bytes()), 'bytes': (output / 'scene.blend').stat().st_size}},
    'engineeringApproved': False,
    'scope': 'Actual execution of this exported source mesh. Does not establish a persistent cloud renderer, design approval, quantitative daylight or a new model call.',
    'assumptions': source.get('assumptions', []) + ['Materials, camera and lights are presentation settings.', 'Separate source primitives are not Boolean-unioned or converted to semantic BIM.'],
}
(output / 'render-evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + '\\n', encoding='utf-8')
print('AGENT_BLENDER_RENDER_COMPLETE ' + json.dumps({'sourceSceneSHA256': source_hash, 'meshObjectCount': len(geometry_ids), 'elapsedSeconds': evidence['elapsedSeconds']}), flush=True)
`;
}

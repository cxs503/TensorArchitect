"""Actual Cycles render from the existing editable courtyard model; no model save."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import sys
import time

import bpy
import _cycles

arguments = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
parser = argparse.ArgumentParser()
parser.add_argument('--width', type=int, default=1600)
parser.add_argument('--samples', type=int, default=128)
parser.add_argument('--threads', type=int, default=8)
parser.add_argument('--stage', choices=['preview', 'final'], default='final')
args = parser.parse_args(arguments)
out = Path(__file__).resolve().parent
root = out.parent.parent
source = root / 'examples/blender/courtyard-learning-centre.blend'
image_path = out / 'courtyard-hero.jpg'
report_path = out / 'courtyard-hero.provenance.json'
digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
before = digest(source)
started = time.monotonic()
bpy.ops.wm.open_mainfile(filepath=str(source))
scene = bpy.context.scene
for obj in scene.objects:
    obj.hide_render = False
scene.camera = bpy.data.objects['CAM / courtyard']
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = args.samples
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = .015
scene.cycles.use_denoising = bool(_cycles.with_openimagedenoise)
if scene.cycles.use_denoising:
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
scene.render.threads_mode = 'FIXED'
scene.render.threads = args.threads
scene.render.resolution_x = args.width
scene.render.resolution_y = round(args.width * .625)
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.image_settings.quality = 95
scene.render.filepath = str(image_path)
scene.render.film_transparent = False
scene.render.use_file_extension = True
scene.render.use_persistent_data = False
scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value = .22
scene.view_settings.exposure = .2
render_started = time.monotonic()
print('HERO_RENDER_START ' + json.dumps({'width': args.width, 'height': scene.render.resolution_y,
    'samples': args.samples, 'threads': args.threads, 'denoising': scene.cycles.use_denoising,
    'worldStrength': .22, 'exposure': .2, 'stage': args.stage}), flush=True)
bpy.ops.render.render(write_still=True)
render_seconds = time.monotonic() - render_started
after = digest(source)
if before != after:
    raise RuntimeError('Source blend changed unexpectedly')
camera = scene.camera
report = {
    'format': 'tensorarchitect-home-blender-render', 'schemaVersion': 1,
    'stage': args.stage, 'status': 'rendered',
    'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'blenderVersion': bpy.app.version_string,
    'source': {'path': str(source.relative_to(root)), 'sha256': before, 'unchangedAfterRender': True,
               'modelScope': scene.get('model_scope'), 'engineeringApproved': False},
    'script': {'path': str(Path(__file__).relative_to(root)), 'sha256': digest(Path(__file__))},
    'render': {'engine': scene.render.engine, 'device': scene.cycles.device,
               'samples': scene.cycles.samples, 'adaptiveThreshold': scene.cycles.adaptive_threshold,
               'denoising': scene.cycles.use_denoising, 'openImageDenoiseCompiled': bool(_cycles.with_openimagedenoise),
               'threads': scene.render.threads, 'width': scene.render.resolution_x, 'height': scene.render.resolution_y,
               'seconds': round(render_seconds, 3), 'worldStrength': .22, 'exposure': .2,
               'viewTransform': scene.view_settings.view_transform, 'look': scene.view_settings.look},
    'camera': {'name': camera.name, 'location': list(camera.location), 'rotationEuler': list(camera.rotation_euler),
               'lensMm': camera.data.lens, 'type': camera.data.type},
    'image': {'filename': image_path.name, 'bytes': image_path.stat().st_size,
               'sha256': digest(image_path), 'format': 'JPEG', 'quality': scene.render.image_settings.quality},
    'sceneObjects': len(scene.objects), 'elapsedSeconds': round(time.monotonic() - started, 3),
    'notes': ['Actually rendered by Blender Cycles from the named existing model and camera.',
               'Original synthetic architectural presentation, not a surveyed building or as-built BIM.',
               'No source blend save, AI image generation or external image compositing.'],
}
report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('HERO_RENDER_FINISHED ' + json.dumps(report, ensure_ascii=False), flush=True)

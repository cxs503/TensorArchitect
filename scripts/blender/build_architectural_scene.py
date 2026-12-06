"""Create and render an editable architectural presentation from TensorArchitect geometry.

Run with Blender, not the host Python:
  blender -b -t 4 --python-exit-code 1 --python scripts/blender/build_architectural_scene.py -- \
    --input artifacts/blender-source/courtyard-learning-centre.presentation.tensorarchitect-building.json \
    --output artifacts/blender-render --views exterior,courtyard,cutaway --width 1600 --samples 96

All architectural openings are actual holes in the source mesh. Added materials,
furniture, landscaping, railings and roof details are presentation design assumptions.
"""
import argparse
import collections
import hashlib
import json
import math
from pathlib import Path
import random
import sys
import time

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from scene_assets import create_tree, create_bench, furnish_room


def arguments():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument('--input', required=True)
    p.add_argument('--output', required=True)
    p.add_argument('--views', default='exterior,courtyard,cutaway,interior')
    p.add_argument('--width', type=int, default=1600)
    p.add_argument('--samples', type=int, default=96)
    p.add_argument('--threads', type=int, default=4)
    p.add_argument('--build-only', action='store_true')
    p.add_argument('--reuse', action='store_true')
    return p.parse_args(args)


ARGS = arguments()
INPUT = Path(ARGS.input).resolve()
OUT = Path(ARGS.output).resolve()
OUT.mkdir(parents=True, exist_ok=True)
BLEND = OUT / 'TensorArchitect_Courtyard_Learning_Centre.blend'
project = json.loads(INPUT.read_text())
prefix = str(INPUT).replace('.tensorarchitect-building.json', '')
source_mesh = json.loads(Path(prefix + '.mesh.json').read_text())
stairs = json.loads(Path(prefix + '.stairs.json').read_text())
buildings = {v['id']: v for v in project['buildings']}
levels = {v['id']: v for v in project['levels']}
walls = {v['id']: v for v in project['walls']}
X0 = (min(b['x'] for b in buildings.values()) + max(b['x']+b['width'] for b in buildings.values())) / 2
Y0 = (min(b['y'] for b in buildings.values()) + max(b['y']+b['depth'] for b in buildings.values())) / 2
COUNTERS = collections.Counter()
BOXES = {}
MATS = {}
GROUPS = {}


def collection(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    return c


def rgb(hexcode):
    raw = [int(hexcode[i:i+2], 16)/255 for i in (1, 3, 5)]
    return tuple(c/12.92 if c <= .04045 else ((c+.055)/1.055)**2.4 for c in raw) + (1,)


def material(name, color, roughness=.65, metallic=0, texture=None):
    m = bpy.data.materials.new(name)
    m.diffuse_color = rgb(color)
    m.use_nodes = True
    tree = m.node_tree
    bs = tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = rgb(color)
    bs.inputs['Roughness'].default_value = roughness
    bs.inputs['Metallic'].default_value = metallic
    if texture:
        coords = tree.nodes.new('ShaderNodeTexCoord')
        noise = tree.nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 36 if texture == 'mineral' else 5
        noise.inputs['Detail'].default_value = 3
        mapping = tree.nodes.new('ShaderNodeVectorMath')
        mapping.operation = 'MULTIPLY'
        mapping.inputs[1].default_value = (2, 38, 3) if texture == 'wood' else (1, 1, 1)
        tree.links.new(coords.outputs['Generated'], mapping.inputs[0])
        tree.links.new(mapping.outputs[0], noise.inputs['Vector'])
        ramp = tree.nodes.new('ShaderNodeValToRGB')
        base = rgb(color)
        ramp.color_ramp.elements[0].position = .12
        ramp.color_ramp.elements[0].color = tuple(c*.78 for c in base[:3])+(1,)
        ramp.color_ramp.elements[1].position = .85
        ramp.color_ramp.elements[1].color = tuple(min(c*1.12, 1) for c in base[:3])+(1,)
        tree.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
        tree.links.new(ramp.outputs['Color'], bs.inputs['Base Color'])
        bump = tree.nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .16
        bump.inputs['Distance'].default_value = .018 if texture == 'mineral' else .009
        tree.links.new(noise.outputs['Fac'], bump.inputs['Height'])
        tree.links.new(bump.outputs['Normal'], bs.inputs['Normal'])
    return m


def materials():
    specs = {
        'plaster': ('Warm mineral plaster', '#d9d4c4', .84, 0, 'mineral'),
        'white': ('Interior warm white', '#e7e3d9', .78, 0, None),
        'stone': ('Honed limestone', '#c7bdab', .73, 0, 'mineral'),
        'paving': ('Courtyard stone paving', '#bbb3a4', .8, 0, 'mineral'),
        'roof': ('Warm grey roof membrane', '#a39f8e', .83, 0, 'mineral'),
        'wood': ('Oiled oak and cedar', '#986e44', .47, 0, 'wood'),
        'metal': ('Dark bronze frames', '#3d3b33', .32, .66, None),
        'terracotta': ('Muted terracotta', '#a56f52', .75, 0, 'mineral'),
        'floor': ('Pale terrazzo floor', '#d2c9b5', .53, 0, 'mineral'),
        'fabric': ('Sage upholstery', '#687c67', .9, 0, None),
        'leaf': ('Deep living green', '#3c5634', .87, 0, None),
        'leaf_light': ('Sunlit leaves', '#6e8050', .82, 0, None),
        'bark': ('Tree bark', '#675443', .94, 0, 'wood'),
        'soil': ('Dark planting soil', '#5b5141', .96, 0, 'mineral'),
        'grass': ('Meadow ground', '#788061', .95, 0, 'mineral'),
        'book': ('Library book cloth', '#ad7f57', .8, 0, None),
        'screen': ('Display glass', '#263c3f', .22, .12, None),
        'background': ('Neutral ground', '#c6c8bd', .95, 0, None),
        'solar': ('Photovoltaic module', '#273b41', .23, .3, None),
    }
    for k, spec in specs.items():
        MATS[k] = material(*spec)
    m = bpy.data.materials.new('Clear low-iron glass')
    m.diffuse_color = (.25, .4, .4, .2)
    m.use_nodes = True
    bs = m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = (.88, .97, .95, 1)
    bs.inputs['Roughness'].default_value = .045
    bs.inputs['IOR'].default_value = 1.45
    bs.inputs['Transmission Weight'].default_value = 1
    # Thin architectural glazing uses transparent shadow rays to avoid noisy
    # refractive caustics. Camera/reflection rays retain actual glass refraction.
    # This is a presentation approximation, never a daylight simulation basis.
    tree=m.node_tree
    path_node=tree.nodes.new('ShaderNodeLightPath')
    transparent=tree.nodes.new('ShaderNodeBsdfTransparent')
    transparent.inputs[0].default_value=(.9,.95,.93,1)
    mix=tree.nodes.new('ShaderNodeMixShader')
    tree.links.new(path_node.outputs['Is Shadow Ray'],mix.inputs[0])
    tree.links.new(bs.outputs[0],mix.inputs[1])
    tree.links.new(transparent.outputs[0],mix.inputs[2])
    tree.links.new(mix.outputs[0],tree.nodes.get('Material Output').inputs['Surface'])
    MATS['glass'] = m
    m = material('Warm light diffuser', '#fff4d6', .42)
    bs = m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Emission Color'].default_value = rgb('#fff0c6')
    bs.inputs['Emission Strength'].default_value = 3
    MATS['light'] = m


def tag(obj, source_id=None, building_id=None, level_id=None, kind=None, assumption=False):
    if source_id: obj['source_id'] = source_id
    if building_id: obj['building_id'] = building_id
    if level_id: obj['level_id'] = level_id
    if kind: obj['component_kind'] = kind
    obj['presentation_assumption'] = assumption
    obj['engineering_approved'] = False
    return obj


def box(name, center, dimensions, mat, group, angle=0, bevel=0):
    dims = tuple(max(.001, float(v)) for v in dimensions)
    key = tuple(round(v, 5) for v in dims) + (mat.name,)
    if key not in BOXES:
        x, y, z = (v/2 for v in dims)
        mesh = bpy.data.meshes.new('Box '+str(len(BOXES)))
        mesh.from_pydata([(-x,-y,-z),(x,-y,-z),(x,y,-z),(-x,y,-z),(-x,-y,z),(x,-y,z),(x,y,z),(-x,y,z)], [],
                         [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
        mesh.materials.append(mat)
        BOXES[key] = mesh
    o = bpy.data.objects.new(name, BOXES[key])
    group.objects.link(o)
    o.location = center
    o.rotation_euler.z = angle
    if bevel:
        mod = o.modifiers.new('Edge softness', 'BEVEL')
        mod.width = bevel
        mod.segments = 2
    return o


def tube(name, start, end, radius, mat, group, sides=8):
    a, b = Vector(start), Vector(end)
    direction = b-a
    length = direction.length
    if length < .001: return None
    verts=[]
    for z in (-length/2, length/2):
        for i in range(sides):
            angle=2*math.pi*i/sides
            verts.append((radius*math.cos(angle),radius*math.sin(angle),z))
    faces=[tuple(range(sides-1,-1,-1)),tuple(range(sides,2*sides))]
    faces.extend((i,(i+1)%sides,(i+1)%sides+sides,i+sides) for i in range(sides))
    mesh=bpy.data.meshes.new(name);mesh.from_pydata(verts,[],faces);mesh.materials.append(mat)
    o=bpy.data.objects.new(name,mesh);group.objects.link(o);o.location=(a+b)/2
    o.rotation_euler=direction.to_track_quat('Z','Y').to_euler()
    return o


def level_groups():
    for bid, b in buildings.items():
        parent=collection(bid+' / '+b['name'])
        GROUPS[bid]={'root':parent,'roof':collection(bid+' / Roof details',parent)}
        for level in (l for l in levels.values() if l['buildingId']==bid):
            floor=collection(level['id']+' / '+level['name'],parent)
            GROUPS[level['id']]={k:collection(level['id']+' / '+k,floor) for k in ('Structure','Facade','Interior','Stairs and railings')}
    GROUPS['landscape']=collection('SITE / Landscape and outdoor furniture')
    GROUPS['lighting']=collection('LIGHTING / Physical daylight')
    GROUPS['cameras']=collection('CAMERAS / Four architectural views')


def identity(source_id):
    if source_id in walls:
        lid=walls[source_id]['levelId'];return levels[lid]['buildingId'],lid
    for lid in sorted(levels,key=len,reverse=True):
        if lid in source_id:return levels[lid]['buildingId'],lid
    return None,None


def import_structure():
    grouped=collections.defaultdict(list)
    for obj in source_mesh['objects']:
        if obj['kind'] not in ('door','window'):
            grouped[(obj['id'],obj['kind'])].append(obj)
    for (oid,kind),parts in grouped.items():
        bid,lid=identity(oid)
        if not bid: raise ValueError('Missing building metadata '+oid)
        verts=[];faces=[]
        for part in parts:
            offset=len(verts); start=part['vertexStart']
            verts.extend((v[0]-X0,v[1]-Y0,v[2]) for v in source_mesh['vertices'][start:start+part['vertexCount']])
            faces.extend([i-start+offset for i in f['indices']] for f in source_mesh['faces'][part['faceStart']:part['faceStart']+part['faceCount']])
        mesh=bpy.data.meshes.new(oid);mesh.from_pydata(verts,[],faces);mesh.update()
        external=oid in walls and walls[oid]['kind']=='external'
        key='plaster' if external else ('white' if kind=='wall' else ('roof' if kind=='roof' else ('wood' if kind.startswith('stair') else 'stone')))
        mesh.materials.append(MATS[key])
        o=bpy.data.objects.new(oid,mesh)
        subgroup='Stairs and railings' if kind.startswith('stair') else 'Structure'
        GROUPS[lid][subgroup].objects.link(o)
        tag(o,oid,bid,lid,kind)
        o['is_roof']=kind=='roof'
        if oid in walls:o['wall_id']=oid
        COUNTERS[kind]+=1
    for bid,b in buildings.items():
        lowest=min((l for l in levels.values() if l['buildingId']==bid),key=lambda l:l['elevation'])
        o=box(bid+' / Ground-bearing floor slab',(b['x']-X0+b['width']/2,b['y']-Y0+b['depth']/2,lowest['elevation']-.12),
              (b['width'],b['depth'],.24),MATS['stone'],GROUPS[lowest['id']]['Structure'])
        tag(o,bid,bid,lowest['id'],'ground-floor',True)


def frame(w):
    lid=w['levelId'];b=buildings[levels[lid]['buildingId']]
    dx=w['x2']-w['x1'];dy=w['y2']-w['y1'];length=math.hypot(dx,dy)
    u=Vector((dx/length,dy/length,0));n=Vector((-u.y,u.x,0))
    origin=Vector((b['x']+w['x1']-X0,b['y']+w['y1']-Y0,levels[lid]['elevation']))
    mid=Vector(((w['x1']+w['x2'])/2-b['width']/2,(w['y1']+w['y2'])/2-b['depth']/2,0))
    if n.dot(mid)<0:n=-n
    return origin,u,n,math.atan2(dy,dx),b,lid


def detailed_openings():
    for op in project['openings']:
        w=walls[op['wallId']];origin,u,n,angle,b,lid=frame(w)
        external=w['kind']=='external';group=GROUPS[lid]['Facade'] if external else GROUPS[lid]['Interior']
        width,height=op['width'],op['height'];z=op['sill'];center=origin+u*(op['offset']+width/2)+Vector((0,0,z+height/2))
        frame_width=.07 if external else .055
        items=[]
        is_glazed=op['kind']=='window' or external
        for side in (-1,1):
            items.append(box(op['id']+' / Jamb',center+u*side*(width-frame_width)/2,(frame_width,.16 if external else .12,height),MATS['metal'] if is_glazed else MATS['wood'],group,angle))
        for side in (-1,1):
            items.append(box(op['id']+' / Rail',center+Vector((0,0,side*(height-frame_width)/2)),(width,.16 if external else .12,frame_width),MATS['metal'] if is_glazed else MATS['wood'],group,angle))
        if is_glazed:
            # Physically separate glazing from the wall, with mullions and inset reveals.
            panes=3 if width>2 else 2
            pane_width=(width-2*frame_width-(panes-1)*.045)/panes
            for i in range(panes):
                offset=-width/2+frame_width+pane_width/2+i*(pane_width+.045)
                items.append(box(op['id']+' / Glass %d'%i,center+u*offset,(pane_width,.018,height-2*frame_width),MATS['glass'],group,angle))
            for i in range(1,panes):
                offset=-width/2+frame_width+i*pane_width+(i-.5)*.045
                items.append(box(op['id']+' / Mullion',center+u*offset,(.045,.13,height-.06),MATS['metal'],group,angle))
            if op['kind']=='window':
                items.append(box(op['id']+' / Stone sill',center+n*(w['thickness']/2+.06)+Vector((0,0,-height/2-.035)),(width+.16,.38,.07),MATS['stone'],group,angle))
                # The overhang and fins are explicit presentation additions.
                items.append(box(op['id']+' / Shade',center+n*.38+Vector((0,0,height/2+.12)),(width+.24,.95,.085),MATS['wood'],group,angle))
                for side in (-1,1):
                    items.append(box(op['id']+' / Side fin',center+u*side*(width/2+.13)+n*.25,(.085,.58,height+.22),MATS['wood'],group,angle))
            else:
                for side in (-1,1):
                    handle=center+u*side*.13+n*.14+Vector((0,0,-height/2+1.05))
                    items.append(tube(op['id']+' / Pull',handle-Vector((0,0,.22)),handle+Vector((0,0,.22)),.016,MATS['metal'],group))
        else:
            items.append(box(op['id']+' / Oak door leaf',center,(width-.12,.045,height-.10),MATS['wood'],group,angle))
            handle=center+u*(width/2-.18)+n*.06+Vector((0,0,-height/2+1.03))
            items.append(tube(op['id']+' / Lever',handle-u*.12,handle+u*.02,.016,MATS['metal'],group))
        for o in items:
            if o:
                tag(o,op['id'],b['id'],lid,'window-detail' if op['kind']=='window' else 'door-detail',True)
                o['wall_id']=w['id']
        COUNTERS[op['kind']+'-assembly']+=1
        if external and op['kind']=='door' and levels[lid]['elevation']==0:
            # Ground-floor entrances keep the actual existing passage locations.
            canopy=center+n*1.35+Vector((0,0,-height/2+2.9))
            o=box(op['id']+' / Entrance canopy',canopy,(width+2.2,2.8,.20),MATS['plaster'],group,angle)
            tag(o,op['id'],b['id'],lid,'entrance-canopy',True);o['wall_id']=w['id']
            for side in (-1,1):
                base=origin+u*(op['offset']+width/2+side*(width/2+.75))+n*2.5
                o=box(op['id']+' / Canopy post',base+Vector((0,0,1.43)),(.10,.10,2.86),MATS['metal'],group)
                tag(o,op['id'],b['id'],lid,'canopy-post',True);o['wall_id']=w['id']


def roof_and_facade_details():
    for bid,b in buildings.items():
        group=GROUPS[bid]['roof'];x=b['x']-X0;y=b['y']-Y0;w=b['width'];d=b['depth']
        top=max(l['elevation']+l['height'] for l in levels.values() if l['buildingId']==bid)
        for center,size in [((x+w/2,y+.08,top+.24),(w,.16,.48)),((x+w/2,y+d-.08,top+.24),(w,.16,.48)),((x+.08,y+d/2,top+.24),(.16,d,.48)),((x+w-.08,y+d/2,top+.24),(.16,d,.48))]:
            o=box(bid+' / Parapet',center,size,MATS['plaster'],group);tag(o,bid,bid,None,'roof-parapet',True);o['is_roof']=True
            o=box(bid+' / Coping',(center[0],center[1],top+.50),(size[0]+.06,size[1]+.06,.055),MATS['stone'],group);tag(o,bid,bid,None,'roof-coping',True);o['is_roof']=True
        # A modest plant screen and explicitly modeled PV frames; no energy claim.
        sx=x+w*.68;sy=y+d*.55
        for i in range(3):
            o=box(bid+' / Roof services',(sx+i*1.35,sy,top+.4),(1.1,1.7,.65),MATS['roof'],group)
            tag(o,bid,bid,None,'roof-services',True);o['is_roof']=True
        for i in range(14):
            o=box(bid+' / Plant screen',(sx+1.35,sy-1.1+i*.17,top+.57),(4.5,.06,1.05),MATS['wood'],group)
            tag(o,bid,bid,None,'roof-screen',True);o['is_roof']=True
        for i in range(max(2,int(w/4))):
            for j in range(2):
                px=x+2.6+i*3.1;py=y+2.4+j*1.85
                if px>x+w-2:continue
                o=box(bid+' / PV panel',(px,py,top+.3),(2.7,1.55,.055),MATS['solar'],group)
                o.rotation_euler.x=.12;tag(o,bid,bid,None,'pv-presentation',True);o['is_roof']=True
                for k in range(1,6):
                    q=box(bid+' / PV grid',(px-1.35+k*.45,py,top+.335),(.008,1.55,.009),MATS['metal'],group)
                    q.rotation_euler.x=.12;tag(q,bid,bid,None,'pv-grid',True);q['is_roof']=True
    # Small horizontal bands follow exposed source external walls.
    for w in project['walls']:
        if w['kind']!='external':continue
        origin,u,n,angle,b,lid=frame(w);length=math.hypot(w['x2']-w['x1'],w['y2']-w['y1'])
        group=GROUPS[lid]['Facade']
        for z,depth,height in [(levels[lid]['height']-.08,.54,.24),(.13,.36,.26)]:
            o=box(w['id']+' / Continuous stone band',origin+u*length/2+n*.08+Vector((0,0,z)),(length,depth,height),MATS['stone'],group,angle)
            tag(o,w['id'],b['id'],lid,'facade-band',True);o['wall_id']=w['id']


def railing_segment(name, a, b, group, bid, lid):
    a,b=Vector(a),Vector(b)
    for h in (1.0,.50):
        o=tube(name+' / Handrail',a+Vector((0,0,h)),b+Vector((0,0,h)),.024 if h==1 else .012,MATS['metal'],group)
        if o:tag(o,name,bid,lid,'railing-presentation',True)
    length=(b-a).length
    for i in range(max(2,int(length/.19))+1):
        p=a+(b-a)*i/max(2,int(length/.19))
        o=tube(name+' / Baluster',p+Vector((0,0,.04)),p+Vector((0,0,1)),.009,MATS['metal'],group,sides=6)
        if o:tag(o,name,bid,lid,'railing-presentation',True)


def stair_railings():
    for stair in stairs['stairs']:
        b=buildings[stair['buildingId']];offset=Vector((b['x']-X0,b['y']-Y0,0));lid=stair['fromLevelId'];group=GROUPS[lid]['Stairs and railings']
        for flight in stair['flights']:
            a=Vector(flight['start'])+offset;bpoint=Vector(flight['end'])+offset
            direction=(bpoint-a);direction.z=0;direction.normalize();normal=Vector((-direction.y,direction.x,0))
            for side in (-1,1):
                shift=normal*side*(flight['width']/2-.065)
                railing_segment(flight['id'],a+shift,bpoint+shift,group,stair['buildingId'],lid)
        # Three opening edges are guarded; the clear floor landing stays open.
        opening=stair['opening'];upper=levels[stair['toLevelId']]['elevation']
        x=opening['x']+offset.x;y=opening['y']+offset.y;w=opening['width'];d=opening['depth']
        near_north=stair['entrySide']=='north'
        edges=[((x+.06,y,upper),(x+.06,y+d,upper)),((x+w-.06,y,upper),(x+w-.06,y+d,upper))]
        edges.append(((x,y if near_north else y+d,upper),(x+w,y if near_north else y+d,upper)))
        for a,bpoint in edges:railing_segment(stair['id']+' / Upper void guard',a,bpoint,group,stair['buildingId'],stair['toLevelId'])
        COUNTERS['railing-stair-assemblies']+=1


def interiors():
    for index,s in enumerate(project['spaces']):
        lid=s['levelId'];l=levels[lid];b=buildings[l['buildingId']];x=b['x']+s['x']-X0;y=b['y']+s['y']-Y0;z=l['elevation'];w=s['width'];d=s['depth'];group=GROUPS[lid]['Interior']
        if s['kind']=='stair':continue
        o=box(s['id']+' / Floor finish',(x+w/2,y+d/2,z+.012),(w,d,.024),MATS['floor'],group)
        tag(o,s['id'],b['id'],lid,'floor-finish',True)
        if s['kind']=='circulation':continue
        is_reserve=s.get('programId') is None
        kind='library' if is_reserve else ('service' if s['kind']=='service' else ('meeting' if s['kind']=='office' else ('library' if 'specialist' in (s.get('programId') or '') else 'classroom')))
        # Align the asset module's clear entrance strip with the actual room door.
        suffix=s['id'][len(lid)+1:]
        door=next((op for op in project['openings'] if op['id']==lid+'-D-'+suffix),None)
        entry='south'
        if door:
            wall=walls[door['wallId']];dx=wall['x2']-wall['x1'];dy=wall['y2']-wall['y1'];length=math.hypot(dx,dy)
            px=wall['x1']+dx/length*(door['offset']+door['width']/2)
            py=wall['y1']+dy/length*(door['offset']+door['width']/2)
            distances={'south':abs(py-s['y']),'north':abs(py-s['y']-d),'west':abs(px-s['x']),'east':abs(px-s['x']-w)}
            entry=min(distances,key=distances.get)
        orientation=entry
        if kind=='classroom' and w>d*1.2 and entry in ('north','south'):
            # Teach toward a short side wall. The module's side aisle then lies
            # along the actual north/south door, keeping that entrance clear.
            orientation='west' if entry=='north' else 'east'
        cw,cd=(d,w) if orientation in ('west','east') else (w,d)
        angle={'south':0,'north':math.pi,'west':-math.pi/2,'east':math.pi/2}[orientation]
        tx,ty={'south':(x,y),'north':(x+w,y+d),'west':(x,y+d),'east':(x+w,y)}[orientation]
        objects=furnish_room(s['id'],(0,0,z+.025,cw,cd),kind,group,MATS,seed=311+index)
        for obj in objects:
            ox,oy=obj.location.x,obj.location.y
            obj.location.x=tx+math.cos(angle)*ox-math.sin(angle)*oy
            obj.location.y=ty+math.sin(angle)*ox+math.cos(angle)*oy
            obj.rotation_euler.z+=angle
            obj['room_entry_side']=entry
            obj['furniture_orientation']=orientation
        for o in objects:
            tag(o,s['id'],b['id'],lid,'interior-furniture',True)
            if is_reserve:o['new_use_assumption']='Shared reading / learning commons; originally unassigned reserve area'
        COUNTERS['furnished-rooms']+=1
        # Physical strip luminaires and a broad, low-power ceiling source.
        for iy in range(2):
            p=(x+w*.52,y+d*(.33+iy*.34),z+l['height']-.36)
            o=box(s['id']+' / Pendant diffuser',p,(min(w*.55,4),.12,.065),MATS['light'],group)
            tag(o,s['id'],b['id'],lid,'ceiling-light',True)
        light=bpy.data.lights.new(s['id']+' / Interior fill','AREA');light.energy=85 if not is_reserve else 140;light.shape='RECTANGLE';light.size=min(w*.65,8);light.size_y=min(d*.65,6);light.color=(1,.88,.69)
        o=bpy.data.objects.new(light.name,light);group.objects.link(o);o.location=(x+w/2,y+d/2,z+l['height']-.45)
        tag(o,s['id'],b['id'],lid,'interior-light',True)


def text_object(name, body, location, size, material, group, rotation=(math.pi/2,0,0)):
    data=bpy.data.curves.new(name,'FONT');data.body=body;data.size=size;data.extrude=.004;data.space_character=1.15
    data.materials.append(material)
    obj=bpy.data.objects.new(name,data);group.objects.link(obj);obj.location=location;obj.rotation_euler=rotation
    return obj


def landscape():
    group=GROUPS['landscape']
    box('Terrain',(0,0,-.38),(5000,5000,.35),MATS['background'],group)
    box('Site lawn',(0,0,-.17),(84,72,.12),MATS['grass'],group)
    # Exterior apron with generous clear routes to the actual side entrances.
    for x,y,w,d in [(0,-28,68,8),(0,28,68,8),(-34,0,8,48),(34,0,8,48)]:
        box('Stone approach',(x,y,-.09),(w,d,.10),MATS['paving'],group)
    # Courtyard tiles: joints remain modeled, with planted beds at two corners.
    for i in range(24):
        for j in range(19):
            x=-12+i+.5;y=-9.5+j+.5
            if (-9<x<-3 and 2<y<7) or (3<x<9 and -7<y<-2):continue
            box('Courtyard limestone tile',(x,y,-.04),(.985,.985,.06),MATS['paving'],group)
    for x,y in [(-6,4.5),(6,-4.5)]:
        box('Raised planted bed',(x,y,.14),(6,5,.3),MATS['stone'],group)
        box('Planted soil',(x,y,.30),(5.65,4.65,.05),MATS['soil'],group)
        for dx in (-2,2):
            create_tree('Courtyard tree',(x+dx,y,.32),5.3+(dx+2)*.1,group,MATS,seed=int(x+15+dx))
        create_bench('Courtyard cedar bench',(x,y-2.65,.02),5.8,0,group,MATS)
    for i,(x,y,h) in enumerate([(-37,-27,7.0),(-36,16,8),(-35,29,7.6),(-19,33,7.7),(0,33,8.6),(20,33,7.8),(36,26,8),(37,5,6.8),(36,-20,7.4),(24,-33,6.4),(-7,-33,6.5)]):
        create_tree('Site tree %02d'%i,(x,y,-.08),h,group,MATS,seed=100+i)
    for x in (-21,-12,12,21):create_bench('Arrival bench',(x,-29,.02),2.5,0,group,MATS)
    # Sparse physical planting blades, rather than image billboards.
    random.seed(842)
    verts=[];faces=[]
    for bx,by in [(-6,4.5),(6,-4.5)]:
        for i in range(700):
            x=bx+random.uniform(-2.7,2.7);y=by+random.uniform(-2.2,2.2);h=random.uniform(.15,.45);r=random.uniform(.015,.05);base=len(verts)
            verts.extend([(x-r,y,.32),(x+r,y,.32),(x+random.uniform(-.12,.12),y+random.uniform(-.08,.08),.32+h)])
            faces.append((base,base+1,base+2))
    mesh=bpy.data.meshes.new('Planting blades');mesh.from_pydata(verts,[],faces);mesh.materials.append(MATS['leaf_light'])
    o=bpy.data.objects.new('Living courtyard underplanting',mesh);group.objects.link(o)
    # Site information is an architectural sign, not an approval stamp.
    box('Arrival sign wall',(-24,-25.5,.9),(6,.22,1.8),MATS['terracotta'],group)
    text_object('Project title','COURTYARD',(-26.55,-25.63,1.12),.47,MATS['white'],group)
    text_object('Project subtitle','LEARNING COMMONS',(-26.5,-25.63,.66),.19,MATS['white'],group)


def lighting_and_cameras():
    scene=bpy.context.scene
    world=bpy.data.worlds.new('Soft clear afternoon sky');world.use_nodes=True;scene.world=world
    nodes=world.node_tree.nodes;sky=nodes.new('ShaderNodeTexSky');sky.sky_type='NISHITA';sky.sun_disc=False
    sky.sun_elevation=math.radians(29);sky.sun_rotation=math.radians(235);sky.altitude=.15;sky.air_density=1.15;sky.dust_density=1.8
    world.node_tree.links.new(sky.outputs['Color'],nodes.get('Background').inputs['Color']);nodes.get('Background').inputs['Strength'].default_value=.16
    light=bpy.data.lights.new('Afternoon sun','SUN');light.energy=3.4;light.angle=math.radians(1.5)
    obj=bpy.data.objects.new('Afternoon sun',light);GROUPS['lighting'].objects.link(obj)
    obj.rotation_euler=Vector((45,65,-55)).to_track_quat('-Z','Y').to_euler()
    views={
        'exterior':((-73,-66,25),(0,0,3),39,None),
        'courtyard':((-10,-8.0,1.72),(5.2,7.6,2.75),22,None),
        'cutaway':((-52,-31,24),(-21,0,3),45,34),
        'interior':((-25.8,-18.7,1.7),(-18.8,-22.0,1.65),24,None),
    }
    for name,(location,target,lens,ortho) in views.items():
        data=bpy.data.cameras.new(name);data.lens=lens;data.clip_end=1200;data.clip_start=.08
        if ortho:data.type='ORTHO';data.ortho_scale=ortho
        camera=bpy.data.objects.new('CAM / '+name,data);GROUPS['cameras'].objects.link(camera);camera.location=location
        camera.rotation_euler=(Vector(target)-Vector(location)).to_track_quat('-Z','Y').to_euler();camera['view_name']=name
    scene.camera=bpy.data.objects['CAM / exterior']


def settings():
    scene=bpy.context.scene;scene.unit_settings.system='METRIC';scene.unit_settings.length_unit='METERS';scene.unit_settings.scale_length=1
    scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=ARGS.samples;scene.cycles.use_denoising=False
    scene.cycles.use_adaptive_sampling=True;scene.cycles.adaptive_threshold=.018
    scene.cycles.max_bounces=6;scene.cycles.diffuse_bounces=3;scene.cycles.glossy_bounces=3;scene.cycles.transmission_bounces=5
    scene.cycles.transparent_max_bounces=6;scene.cycles.sample_clamp_indirect=3
    scene.cycles.caustics_reflective=False;scene.cycles.caustics_refractive=False
    scene.render.threads_mode='FIXED';scene.render.threads=ARGS.threads
    scene.render.resolution_x=ARGS.width;scene.render.resolution_y=round(ARGS.width*.625);scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGB';scene.render.image_settings.color_depth='8'
    scene.render.film_transparent=False;scene.render.use_file_extension=True
    scene.view_settings.view_transform='AgX';scene.view_settings.look='AgX - Medium High Contrast';scene.view_settings.exposure=0
    scene.render.image_settings.compression=30
    bpy.context.preferences.filepaths.save_version=0


def configure_view(name):
    scene=bpy.context.scene
    for obj in scene.objects:obj.hide_render=False
    scene.camera=bpy.data.objects['CAM / '+name]
    if name=='cutaway':
        for obj in scene.objects:
            bid=obj.get('building_id')
            if bid and bid!='B03':obj.hide_render=True
            if obj.get('is_roof'):obj.hide_render=True
            wallid=obj.get('wall_id','')
            if bid=='B03' and (wallid.endswith('-W-S') or wallid.endswith('-W-W')):obj.hide_render=True
            if not bid and obj.type not in ('CAMERA','LIGHT') and obj.name!='Terrain':obj.hide_render=True
        scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value=.20
    else:
        scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value=.16
    return scene


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials();level_groups();import_structure();detailed_openings();roof_and_facade_details();stair_railings();interiors();landscape();lighting_and_cameras();settings()
    scene=bpy.context.scene
    scene['project_title']='Courtyard Learning Commons / 原创庭院学习中心'
    scene['source_project_sha256']=hashlib.sha256(INPUT.read_bytes()).hexdigest()
    scene['source_coordinate_offset_m']=[X0,Y0,0]
    scene['model_scope']='Detailed editable architectural presentation; professional construction/BIM acceptance remains pending.'
    scene['original_program_preserved']=True
    scene['furnished_reserve_spaces']='New presentation assumption: reading and shared learning. Original programme identifiers remain null.'
    scene['engineering_approved']=False
    scene['component_counts_json']=json.dumps(dict(COUNTERS))
    scene['scene_definition_sha256']=hashlib.sha256(INPUT.read_bytes()+Path(__file__).read_bytes()+(Path(__file__).parent/'scene_assets.py').read_bytes()).hexdigest()
    readme=bpy.data.texts.new('README / Model scope and editing')
    readme.write('''TENSORARCHITECT — COURTYARD LEARNING COMMONS

Original architectural presentation, not a surveyed reconstruction of a famous building.
Source site: synthetic 84 × 72 m. Building envelope: 60 × 48 m, two levels, 3.8 m per level.
Four wings remain separate buildings. No cross-wing interior connection is implied.
Real wall openings, floor slabs, stair treads, landings and slab penetrations originate
from the TensorArchitect presentation project; all source IDs are retained on objects.

Added presentation design: window frames and glazing, door leaves and handles,
sunshades, roof parapets and services, PV appearance, railings, furniture, lighting,
paving, trees and planting. None of these additions establishes statutory compliance.
Originally unassigned reserve rooms are furnished as reading/shared-learning areas;
their original programme status remains unassigned in the source project.
The façade audit identifies rooms without direct exterior windows. No daylight,
ventilation, fire, accessibility, structure, MEP or construction-detail approval is claimed.

Units: metres; Z up. The source coordinate origin is shifted for a centered scene.
Collections: wing / level / structure, façade, interior, stairs, roof, site, lights, cameras.
Every view is rendered from this actual model. CAM / cutaway uses temporary visibility
changes to expose B03; the saved model retains all complete geometry.
All materials and vegetation are procedural and require no external textures.
Glazing uses transparent shadow rays to reduce refractive-caustic sampling noise;
this visual approximation must not be used for quantitative daylight evaluation.
''')
    for filename in [Path(__file__),Path(__file__).parent/'scene_assets.py']:
        text=bpy.data.texts.new('SOURCE / '+filename.name);text.write(filename.read_text())
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND),compress=True)


started=time.time()
if ARGS.reuse:
    bpy.ops.wm.open_mainfile(filepath=str(BLEND));settings()
else:
    build()

old_report_path=OUT/'blender-render-manifest.json'
old_report=json.loads(old_report_path.read_text()) if old_report_path.exists() else {}
scene_hash=bpy.context.scene.get('scene_definition_sha256')
old_renders=old_report.get('renders',[]) if old_report.get('sceneDefinitionSHA256')==scene_hash else []
renders=[]
if not ARGS.build_only:
    for view in ARGS.views.split(','):
        if view not in ('exterior','courtyard','cutaway','interior'):raise ValueError('Unknown view '+view)
        scene=configure_view(view);filename=OUT/('courtyard-'+view+'.png');scene.render.filepath=str(filename)
        then=time.time();bpy.ops.render.render(write_still=True)
        jpeg=OUT/('courtyard-'+view+'.jpg')
        scene.render.image_settings.file_format='JPEG';scene.render.image_settings.quality=93
        bpy.data.images['Render Result'].save_render(filepath=str(jpeg),scene=scene)
        scene.render.image_settings.file_format='PNG'
        renders.append({'view':view,'filename':filename.name,'bytes':filename.stat().st_size,'sha256':hashlib.sha256(filename.read_bytes()).hexdigest(),'jpeg':{'filename':jpeg.name,'bytes':jpeg.stat().st_size,'sha256':hashlib.sha256(jpeg.read_bytes()).hexdigest()},'seconds':round(time.time()-then,3),'width':scene.render.resolution_x,'height':scene.render.resolution_y,'samples':scene.cycles.samples})

configure_view('exterior')
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND),compress=True)
report={'status':'rendered' if renders else 'model-built','blenderVersion':bpy.app.version_string,'engine':'CYCLES','device':'CPU','denoising':False,
        'source':INPUT.name,'sourceSHA256':hashlib.sha256(INPUT.read_bytes()).hexdigest(),'coordinateOffsetM':[X0,Y0,0],
        'blend':{'filename':BLEND.name,'bytes':BLEND.stat().st_size,'sha256':hashlib.sha256(BLEND.read_bytes()).hexdigest()},
        'objects':len(bpy.context.scene.objects),'meshes':len(bpy.data.meshes),'meshPolygons':sum(len(m.polygons) for m in bpy.data.meshes),
        'collections':len(bpy.data.collections),'materials':len(bpy.data.materials),'components':json.loads(bpy.context.scene.get('component_counts_json','{}')),
        'sceneDefinitionSHA256':scene_hash,
        'renders':list({r['view']:r for r in old_renders+renders}.values()),'elapsedSeconds':round(time.time()-started,3),'engineeringApproved':False,
        'limitations':['Original synthetic design, not a surveyed building or complete construction BIM.','Furniture in original reserve spaces is a new use assumption.','Exterior façade audit and all professional checks remain applicable.','Roof, railing, shading, landscape, light and material details are presentation assumptions.']}
(OUT/'blender-render-manifest.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
print('TENSORARCHITECT_RENDER_RESULT '+json.dumps(report,ensure_ascii=False))

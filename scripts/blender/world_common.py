"""Shared editable geometry primitives for the world architecture reconstructions.

Coordinates are metres. Box locations are centres; dimensions are full extents.
Primitives are helpers, not a building generator: every case defines its own form.
"""
import math
from numbers import Integral
import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon


def linear_color(value):
    if isinstance(value, str):
        value = tuple(int(value.lstrip('#')[i:i+2], 16)/255 for i in (0, 2, 4))
    return tuple(c/12.92 if c <= .04045 else ((c+.055)/1.055)**2.4 for c in value[:3]) + (1,)


class WorldContext:
    def __init__(self, case_id):
        self.case_id = case_id
        self.collections = {}
        self.materials = {}
        self._box_meshes = {}
        self._cyl_meshes = {}
        self.current = self.collection('Architecture')
        palette = {
            'concrete': ('#aaa89d', .82, 0), 'white': ('#eeeee7', .65, 0),
            'stone': ('#b8a98d', .82, 0), 'metal': ('#697780', .3, .72),
            'wood': ('#987048', .6, 0), 'roof': ('#9eaaa9', .65, .1),
            'water': ('#438a98', .12, .25), 'grass': ('#81956c', .96, 0),
            'terracotta': ('#b77750', .85, 0), 'red': ('#b2453c', .58, .1),
            'blue': ('#3c788e', .55, .12), 'yellow': ('#e1b75e', .65, 0),
            'black': ('#242e32', .55, .2), 'paving': ('#bfc4bc', .87, 0),
            'sand': ('#cdb98c', .9, 0), 'leaf': ('#42744b', .94, 0),
            'steel': ('#b8c4c8', .25, .7), 'light': ('#fff2cc', .4, 0),
        }
        for key, (hexcode, rough, metallic) in palette.items():
            m = bpy.data.materials.new(key)
            m.diffuse_color = linear_color(hexcode)
            m.use_nodes = True
            bs = m.node_tree.nodes.get('Principled BSDF')
            bs.inputs['Base Color'].default_value = m.diffuse_color
            bs.inputs['Roughness'].default_value = rough
            bs.inputs['Metallic'].default_value = metallic
            if key == 'light':
                bs.inputs['Emission Color'].default_value = linear_color(hexcode)
                bs.inputs['Emission Strength'].default_value = 1.5
            self.materials[key] = m
        m = bpy.data.materials.new('glass')
        m.diffuse_color = (.19, .33, .4, .4)
        m.use_nodes = True
        bs = m.node_tree.nodes.get('Principled BSDF')
        bs.inputs['Base Color'].default_value = (.78, .91, .96, 1)
        bs.inputs['Transmission Weight'].default_value = 1
        bs.inputs['Roughness'].default_value = .08
        bs.inputs['IOR'].default_value = 1.45
        # Transparent shadow rays are a rendering approximation, not daylight analysis.
        nt = m.node_tree
        rays = nt.nodes.new('ShaderNodeLightPath')
        transparent = nt.nodes.new('ShaderNodeBsdfTransparent')
        transparent.inputs[0].default_value = (.9, .94, .96, 1)
        mix = nt.nodes.new('ShaderNodeMixShader')
        nt.links.new(rays.outputs['Is Shadow Ray'], mix.inputs[0])
        nt.links.new(bs.outputs[0], mix.inputs[1])
        nt.links.new(transparent.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], nt.nodes.get('Material Output').inputs['Surface'])
        self.materials['glass'] = m
        self.mats = self.materials

    def collection(self, name):
        if name not in self.collections:
            col = bpy.data.collections.new(name)
            bpy.context.scene.collection.children.link(col)
            self.collections[name] = col
        self.current = self.collections[name]
        return self.current

    def mat(self, value):
        if not isinstance(value, str):
            return value
        if value not in self.materials:
            raise KeyError('Unknown world material: ' + value)
        return self.materials[value]

    def _object(self, name, data):
        obj = bpy.data.objects.new(name, data)
        self.current.objects.link(obj)
        obj['case_id'] = self.case_id
        obj['representation'] = 'documented-feature-reconstruction'
        obj['engineering_approved'] = False
        return obj

    def mesh(self, name, verts, faces, mat='concrete'):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        mesh.materials.append(self.mat(mat))
        return self._object(name, mesh)

    def box(self, name, loc, size, mat='concrete'):
        if min(size) <= 0:
            raise ValueError(name + ': box dimensions must be positive')
        material = self.mat(mat)
        key = material.name
        if key not in self._box_meshes:
            verts = [(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),
                     (-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)]
            faces = [(0,3,2,1),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)]
            me = bpy.data.meshes.new('shared cube / ' + key)
            me.from_pydata(verts, [], faces); me.materials.append(material); me.update()
            self._box_meshes[key] = me
        obj = self._object(name, self._box_meshes[key]); obj.location = loc; obj.scale = size
        return obj

    def cylinder(self, name, loc, radius, depth, mat='concrete', vertices=24):
        if radius <= 0 or depth <= 0 or vertices < 3:
            raise ValueError(name + ': invalid cylinder dimensions')
        material = self.mat(mat); key = (vertices, material.name)
        if key not in self._cyl_meshes:
            points = [(math.cos(i*math.tau/vertices), math.sin(i*math.tau/vertices), z)
                      for z in (-.5,.5) for i in range(vertices)]
            faces = [tuple(reversed(range(vertices))), tuple(range(vertices,2*vertices))]
            faces += [(i,(i+1)%vertices,(i+1)%vertices+vertices,i+vertices) for i in range(vertices)]
            me = bpy.data.meshes.new('shared cylinder / '+str(key)); me.from_pydata(points,[],faces)
            me.materials.append(material); me.update(); self._cyl_meshes[key] = me
        obj = self._object(name,self._cyl_meshes[key]); obj.location = loc
        obj.scale = (radius,radius,depth)
        return obj

    def beam(self, name, start, end, radius=.1, mat='metal'):
        start, end = Vector(start), Vector(end); vec = end-start
        if vec.length <= 1e-8:
            raise ValueError(name + ': beam endpoints coincide')
        obj = self.cylinder(name,(start+end)/2,radius,vec.length,mat,12)
        obj.rotation_mode = 'QUATERNION'; obj.rotation_quaternion = vec.to_track_quat('Z','Y')
        return obj

    def polyline(self, name, points, radius=.1, mat='metal'):
        if len(points) < 2: raise ValueError('Polyline needs two points')
        cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions='3D'; cu.resolution_u=1
        sp = cu.splines.new('POLY'); sp.points.add(len(points)-1)
        for point, xyz in zip(sp.points, points): point.co=(*xyz,1)
        cu.bevel_depth=radius; cu.bevel_resolution=1; cu.resolution_u=1
        cu.materials.append(self.mat(mat))
        return self._object(name,cu)

    def slab_polygon(self, name, xy, z, thickness, mat='concrete'):
        if thickness <= 0: raise ValueError('Slab thickness must be positive')
        n=len(xy); vertices=[(p[0],p[1],height) for height in (z,z+thickness) for p in xy]
        loop=[Vector((p[0],p[1],0)) for p in xy]
        triangles=tessellate_polygon([loop]); indices={tuple(v):i for i,v in enumerate(loop)}
        top=[tuple((int(v) if isinstance(v,Integral) else indices[tuple(v)])+n for v in tri) for tri in triangles]
        faces=top+[tuple(reversed(tuple(i-n for i in face))) for face in top]
        faces += [(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
        return self.mesh(name,vertices,faces,mat)

    def window(self, name, center, width, height, axis='y', mat='glass'):
        if min(width,height)<=.1 or axis not in ('x','y'): raise ValueError('Invalid window')
        x,y,z=center; thickness=.07; rail=min(.08,width*.04,height*.04)
        width_axis=0 if axis=='y' else 1; normal_axis=1 if axis=='y' else 0
        def part(label, u, v, w, h, material, t):
            loc=[x,y,z];loc[width_axis]+=u;loc[2]+=v
            size=[t,t,h];size[width_axis]=w;size[normal_axis]=t
            return self.box(name+' / '+label,loc,size,material)
        objects=[part('glazing',0,0,width-rail*2,height-rail*2,mat,.025)]
        objects += [part('jamb',u,0,rail,height,'metal',thickness) for u in (-(width-rail)/2,(width-rail)/2)]
        objects += [part('rail',0,v,width,rail,'metal',thickness) for v in (-(height-rail)/2,(height-rail)/2)]
        for obj in objects:obj['feature']='framed_glazing'
        return objects

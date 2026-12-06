"""Small procedural architecture assets for Blender (metres, Z up).

Public helpers create real mesh objects and link them only to ``collection``.
No operators, external assets, textures, or modifiers are required. Repeated
furniture parts share unit meshes; tree leaves and branches are merged per tree.

``create_tree``: location is the trunk's ground point, height is total height.
``create_bench``: location is the ground point below the seat centre; angle is
counterclockwise radians around Z. An unrotated bench faces local +Y.
``furnish_room``: bounds=(x, y, floor_z, clear_width, clear_depth). The entrance
is assumed to be on the -Y side; a 0.95 m entry strip and a left-side passage
are kept open. The teaching/display wall is +Y. Tight rooms receive fewer
pieces; a room smaller than a useful furniture footprint is left unfurnished.
"""

import math
import random

import bpy


_MESH_CACHE = {}
_EPS = 1e-8


def _number(value, label, positive=False):
    value = float(value)
    if not math.isfinite(value) or (positive and value <= 0):
        raise ValueError("%s must be %sfinite" % (label, "positive and " if positive else ""))
    return value


def _point(value, label="location"):
    if len(value) != 3:
        raise ValueError("%s must have three coordinates" % label)
    return tuple(_number(v, label) for v in value)


def _mat(materials, key):
    return materials.get(key) or materials.get("white")


def _add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _mul(a, scale):
    return (a[0] * scale, a[1] * scale, a[2] * scale)


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def _length(a):
    return math.sqrt(sum(v * v for v in a))


def _unit(a):
    length = _length(a)
    return _mul(a, 1.0 / length) if length > _EPS else (0.0, 0.0, 1.0)


def _lerp(a, b, t):
    return _add(a, _mul(_sub(b, a), t))


def _object(name, mesh, collection, location=(0, 0, 0)):
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    obj.location = location
    obj["asset_source"] = "procedural-architecture-assets"
    return obj


def _cached_mesh(key, name, vertices, faces, material, smooth=False):
    key = (key, material.as_pointer() if material else 0)
    cached = _MESH_CACHE.get(key)
    if cached is not None:
        try:
            if cached.name in bpy.data.meshes:
                return cached
        except ReferenceError:
            pass
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    if material:
        mesh.materials.append(material)
    mesh.update()
    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = len(poly.vertices) == 4
    _MESH_CACHE[key] = mesh
    return mesh


def _box(name, centre, size, material, collection, angle=0, tilt=0):
    vertices = [(-.5, -.5, -.5), (.5, -.5, -.5), (.5, .5, -.5), (-.5, .5, -.5),
                (-.5, -.5, .5), (.5, -.5, .5), (.5, .5, .5), (-.5, .5, .5)]
    faces = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4),
             (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    mesh = _cached_mesh("box", "TA.Asset.UnitBox", vertices, faces, material)
    obj = _object(name, mesh, collection, centre)
    obj.scale = size
    obj.rotation_euler = (tilt, 0, angle)
    return obj


def _cylinder_mesh(material, sides=10):
    vertices = []
    for z in (-.5, .5):
        for i in range(sides):
            theta = 2 * math.pi * i / sides
            vertices.append((math.cos(theta), math.sin(theta), z))
    faces = [tuple(reversed(range(sides))), tuple(range(sides, 2 * sides))]
    faces += [(i, (i + 1) % sides, (i + 1) % sides + sides, i + sides)
              for i in range(sides)]
    return _cached_mesh(("cylinder", sides), "TA.Asset.UnitCylinder", vertices, faces,
                        material, smooth=True)


def _rod(name, a, b, radius, material, collection, sides=10):
    delta = _sub(b, a)
    length = _length(delta)
    if length < _EPS:
        raise ValueError("Rod endpoints must be distinct")
    obj = _object(name, _cylinder_mesh(material, sides), collection, _lerp(a, b, .5))
    obj.scale = (radius, radius, length)
    obj.rotation_euler = (0, math.acos(max(-1, min(1, delta[2] / length))),
                          math.atan2(delta[1], delta[0]))
    return obj


def _transform(point, origin, angle):
    c, s = math.cos(angle), math.sin(angle)
    return (origin[0] + point[0] * c - point[1] * s,
            origin[1] + point[0] * s + point[1] * c,
            origin[2] + point[2])


def _tube(vertices, faces, a, b, r0, r1, sides=7):
    direction = _unit(_sub(b, a))
    basis = _unit(_cross(direction, (0, 0, 1) if abs(direction[2]) < .95 else (0, 1, 0)))
    second = _cross(direction, basis)
    offset = len(vertices)
    for point, radius in ((a, r0), (b, r1)):
        for i in range(sides):
            theta = 2 * math.pi * i / sides
            radial = _add(_mul(basis, math.cos(theta)), _mul(second, math.sin(theta)))
            vertices.append(_add(point, _mul(radial, radius)))
    faces.append(tuple(offset + i for i in reversed(range(sides))))
    faces.append(tuple(offset + sides + i for i in range(sides)))
    faces.extend((offset + i, offset + (i + 1) % sides,
                  offset + sides + (i + 1) % sides, offset + sides + i)
                 for i in range(sides))


def _leaf(vertices, faces, base, direction, length, width, roll):
    """A pointed five-vertex leaf with a lifted central fold, not a billboard."""
    forward = _unit(direction)
    side = _unit(_cross(forward, (0, 0, 1) if abs(forward[2]) < .95 else (0, 1, 0)))
    normal = _cross(forward, side)
    side = _add(_mul(side, math.cos(roll)), _mul(normal, math.sin(roll)))
    normal = _cross(forward, side)
    offset = len(vertices)
    middle = _add(base, _mul(forward, length * .48))
    vertices.extend((base, _add(middle, _mul(side, width * .5)),
                     _add(base, _mul(forward, length)),
                     _add(middle, _mul(side, -width * .5)),
                     _add(middle, _mul(normal, length * .065))))
    faces.extend((offset + a, offset + b, offset + 4)
                 for a, b in ((0, 1), (1, 2), (2, 3), (3, 0)))


def create_tree(name, location, height, collection, materials, seed=1):
    """Return [trunk/branches, merged folded leaves, soil], under 15,000 faces.

    Height is any positive finite number in metres (2–12 m is the intended
    architectural range). ``seed`` is passed to random.Random for repeatability.
    A broad deciduous canopy is formed from branching stems and individual
    leaves. The highest leaf is exactly ``location.z + height``.
    """
    location = _point(location)
    height = _number(height, "height", positive=True)
    rng = random.Random(seed)
    wood_v, wood_f, leaf_v, leaf_f, leaf_materials = [], [], [], [], []
    trunk = [(height * .014 * math.sin(i * .7), height * .009 * math.sin(i * .9),
              height * i / 8 * .91) for i in range(9)]
    for i in range(8):
        radius = height * .025 * (1 - i / 10) ** 1.25
        _tube(wood_v, wood_f, trunk[i], trunk[i + 1], radius,
              height * .025 * (1 - (i + 1) / 10) ** 1.25, 10)
    for i in range(6):
        theta = 2 * math.pi * i / 6 + rng.uniform(-.15, .15)
        root_tip = (height * .08 * math.cos(theta), height * .08 * math.sin(theta), .012 * height)
        _tube(wood_v, wood_f, (0, 0, height * .065), root_tip,
              height * .018, height * .004, 7)

    # Ten main branches, thirty secondary stems and 120 leaf-bearing twigs.
    # The fixed construction bounds complexity independently of requested height.
    for branch_index in range(10):
        theta = branch_index * 2.399963229728653 + rng.uniform(-.2, .2)
        level = 3 + branch_index % 5
        origin = trunk[level]
        radial_length = height * (.26 - (level - 3) * .026) * rng.uniform(.87, 1.13)
        rise = height * rng.uniform(.13, .20)
        main = [origin]
        for j in range(1, 5):
            t = j / 4
            main.append(_add(origin, (math.cos(theta) * radial_length * t,
                                      math.sin(theta) * radial_length * t,
                                      rise * (.4 * t + .6 * t * t))))
            _tube(wood_v, wood_f, main[-2], main[-1],
                  height * .011 * (1 - (j - 1) / 5),
                  height * .011 * (1 - j / 5), 8)
        for side_index, node_index in enumerate((2, 3, 4)):
            side_theta = theta + (-1 if side_index % 2 else 1) * rng.uniform(.55, 1.15)
            stem_origin = main[node_index]
            stem_length = height * rng.uniform(.095, .155)
            stem_end = _add(stem_origin, (math.cos(side_theta) * stem_length,
                                          math.sin(side_theta) * stem_length,
                                          height * rng.uniform(.035, .085)))
            middle = _lerp(stem_origin, stem_end, .52)
            _tube(wood_v, wood_f, stem_origin, middle, height * .0048, height * .0033, 7)
            _tube(wood_v, wood_f, middle, stem_end, height * .0033, height * .0016, 7)
            for twig_index in range(4):
                twig_origin = _lerp(middle, stem_end, .1 + twig_index * .28)
                twig_theta = side_theta + (twig_index - 1.5) * .78 + rng.uniform(-.2, .2)
                twig_length = height * rng.uniform(.07, .105)
                twig_end = _add(twig_origin, (math.cos(twig_theta) * twig_length,
                                              math.sin(twig_theta) * twig_length,
                                              height * rng.uniform(.035, .065)))
                _tube(wood_v, wood_f, twig_origin, twig_end, height * .0017, height * .0005, 6)
                for leaf_index in range(16):
                    t = .08 + leaf_index / 16 * .89
                    base = _lerp(twig_origin, twig_end, t)
                    leaf_theta = twig_theta + leaf_index * 2.399963229728653
                    direction = (math.cos(leaf_theta), math.sin(leaf_theta), rng.uniform(-.15, .65))
                    leaf_length = height * rng.uniform(.035, .055)
                    _leaf(leaf_v, leaf_f, base, direction, leaf_length,
                          leaf_length * rng.uniform(.4, .58), rng.uniform(-.9, .9))
                    leaf_materials.extend([1 if rng.random() < .28 else 0] * 4)

    top = max(vertex[2] for vertex in wood_v + leaf_v)
    fit_scale = height / top
    wood_v = [_mul(v, fit_scale) for v in wood_v]
    leaf_v = [_mul(v, fit_scale) for v in leaf_v]
    total_faces = len(wood_f) + len(leaf_f) + 14
    if total_faces >= 15000:
        raise RuntimeError("Procedural tree exceeded its fixed polygon budget")
    bark_mesh = bpy.data.meshes.new(name + ".branches.mesh")
    bark_mesh.from_pydata(wood_v, [], wood_f)
    if _mat(materials, "bark"):
        bark_mesh.materials.append(_mat(materials, "bark"))
    for poly in bark_mesh.polygons:
        poly.use_smooth = len(poly.vertices) == 4
    bark_mesh.update()
    bark = _object(name + ".trunk-and-branches", bark_mesh, collection, location)
    foliage_mesh = bpy.data.meshes.new(name + ".leaves.mesh")
    foliage_mesh.from_pydata(leaf_v, [], leaf_f)
    for key in ("leaf", "leaf_light"):
        if _mat(materials, key):
            foliage_mesh.materials.append(_mat(materials, key))
    for poly, index in zip(foliage_mesh.polygons, leaf_materials):
        poly.material_index = min(index, max(0, len(foliage_mesh.materials) - 1))
    foliage_mesh.update()
    foliage = _object(name + ".folded-leaves", foliage_mesh, collection, location)
    soil = _rod(name + ".soil", _add(location, (0, 0, -height * .006)),
                _add(location, (0, 0, height * .0005)), height * .105,
                _mat(materials, "soil"), collection, 12)
    objects = [bark, foliage, soil]
    for obj in objects:
        obj["asset_kind"] = "tree"
        obj["tree_seed"] = str(seed)
        obj["tree_total_faces"] = total_faces
        obj["tree_height_m"] = height
    return objects


def create_bench(name, location, length, angle, collection, materials):
    """Return a slatted timber/metal bench; length >= 0.8 m, angle in radians."""
    location = _point(location)
    length = _number(length, "length", positive=True)
    angle = _number(angle, "angle")
    if length < .8:
        raise ValueError("Bench length must be at least 0.8 metres")
    objects = []
    wood, metal = _mat(materials, "wood"), _mat(materials, "metal")
    for i in range(5):
        objects.append(_box(name + ".seat-slat", _transform((0, -.2 + i * .1, .45), location, angle),
                            (length, .082, .045), wood, collection, angle))
    for x in (-(length / 2 - .2), length / 2 - .2):
        for y in (-.19, .19):
            objects.append(_box(name + ".leg", _transform((x, y, .215), location, angle),
                                (.045, .045, .43), metal, collection, angle))
        objects.append(_box(name + ".seat-rail", _transform((x, 0, .4), location, angle),
                            (.055, .48, .05), metal, collection, angle))
        objects.append(_rod(name + ".back-upright",
                            _transform((x, -.205, .37), location, angle),
                            _transform((x, -.275, .97), location, angle), .023,
                            metal, collection))
    for i in range(3):
        z = .61 + i * .135
        y = -.205 - (z - .37) * (.07 / .60)
        objects.append(_box(name + ".back-slat", _transform((0, y, z), location, angle),
                            (length, .04, .105), wood, collection, angle, .116))
    for obj in objects:
        obj["asset_kind"] = "bench"
    return objects


def _chair(name, centre, angle, collection, materials, upholstered=False):
    objects = []
    frame = _mat(materials, "metal")
    seat = _mat(materials, "fabric" if upholstered else "wood")
    objects.append(_box(name + ".seat", _transform((0, 0, .46), centre, angle),
                        (.44, .44, .045), seat, collection, angle))
    for x in (-.175, .175):
        for y in (-.175, .175):
            objects.append(_rod(name + ".leg", _transform((x * 1.1, y * 1.1, .025), centre, angle),
                                _transform((x, y, .445), centre, angle), .015, frame, collection, 8))
        objects.append(_rod(name + ".back-post", _transform((x, -.18, .40), centre, angle),
                            _transform((x, -.22, .87), centre, angle), .014, frame, collection, 8))
    objects.append(_box(name + ".back", _transform((0, -.213, .725), centre, angle),
                        (.42, .035, .265), seat, collection, angle, .085))
    return objects


def _table(name, centre, width, depth, collection, materials, height=.74):
    objects = [_box(name + ".top", _add(centre, (0, 0, height)),
                    (width, depth, .045), _mat(materials, "wood"), collection)]
    leg_mat = _mat(materials, "metal")
    for x in (-width / 2 + .085, width / 2 - .085):
        for y in (-depth / 2 + .085, depth / 2 - .085):
            objects.append(_box(name + ".leg", _add(centre, (x, y, height / 2 - .0225)),
                                (.038, .038, height - .045), leg_mat, collection))
    objects.append(_box(name + ".crossbar", _add(centre, (0, 0, .57)),
                        (max(.1, width - .12), .03, .055), leg_mat, collection))
    return objects


def _bookcase(name, origin, width, collection, materials, rng):
    """origin is floor centre, shelves face local -Y."""
    objects = []
    wood = _mat(materials, "wood")
    height, depth = 1.82, .32
    for x in (-width / 2 + .018, width / 2 - .018):
        objects.append(_box(name + ".side", _add(origin, (x, 0, height / 2)),
                            (.036, depth, height), wood, collection))
    objects.append(_box(name + ".back", _add(origin, (0, depth / 2 - .009, height / 2)),
                        (width, .018, height), wood, collection))
    levels = (.1, .44, .78, 1.12, 1.46, 1.8)
    for z in levels:
        objects.append(_box(name + ".shelf", _add(origin, (0, 0, z)),
                            (width, depth, .028), wood, collection))
    book_mats = [_mat(materials, key) for key in ("book", "fabric", "white", "wood")]
    # At most twelve books per shelf; open gaps keep individual spines legible.
    for tier, z in enumerate(levels[:-1]):
        x = -width / 2 + .075
        count = min(12, max(3, int(width / .11)))
        step = (width - .15) / count
        for index in range(count):
            if (index + tier) % 9 == 7:
                continue
            book_width = min(step * rng.uniform(.45, .78), .085)
            book_height = rng.uniform(.19, .29)
            book_depth = rng.uniform(.19, .265)
            centre = _add(origin, (x + step * .5, -.018, z + .014 + book_height / 2))
            objects.append(_box(name + ".book", centre, (book_width, book_depth, book_height),
                                rng.choice(book_mats), collection))
            x += step
    return objects


def _display(name, centre, width, collection, materials):
    return [_box(name + ".frame", centre, (width, .055, .98),
                  _mat(materials, "white"), collection),
            _box(name + ".writing-surface", _add(centre, (0, -.032, 0)),
                  (width - .07, .012, .91), _mat(materials, "screen"), collection),
            _box(name + ".tray", _add(centre, (0, -.075, -.49)),
                  (width - .1, .13, .025), _mat(materials, "metal"), collection)]


def furnish_room(name, bounds, kind, collection, materials, seed=1):
    """Furnish a rectangular clear room and return all created mesh objects.

    Supported kinds: classroom, library, meeting, service. Bounds are finite
    (x, y, z, width, depth) in metres, with positive width and depth. Standard
    rooms receive 6–12 classroom desk/chair groups or the corresponding library,
    meeting, or utility fittings. Furniture is omitted when it cannot fit with
    the entry strip; room geometry is never stretched or silently changed.
    """
    if len(bounds) != 5:
        raise ValueError("bounds must be (x, y, z, width, depth)")
    if kind not in ("classroom", "library", "meeting", "service"):
        raise ValueError("Unsupported room kind: %s" % kind)
    x, y, z = (_number(v, "bounds") for v in bounds[:3])
    width = _number(bounds[3], "room width", positive=True)
    depth = _number(bounds[4], "room depth", positive=True)
    origin = (x, y, z)
    rng = random.Random(seed)
    objects = []
    entry, aisle, margin = .95, .95, .30

    def at(dx, dy, dz=0):
        return _add(origin, (dx, dy, dz))

    if width < 2.2 or depth < 2.5:
        return objects

    usable_width = width - aisle - margin
    cx = aisle + usable_width / 2

    if kind == "classroom":
        board_width = min(2.8, width - .6)
        objects.extend(_display(name + ".teaching-board", at(width / 2, depth - .055, 1.55),
                                board_width, collection, materials))
        front = 1.55
        cols = min(3, max(0, int((usable_width + .35) / 1.25)))
        rows = min(4, max(0, int((depth - entry - front - 1.1) / 1.3) + 1))
        if depth - entry - front < 1.1:
            rows = 0
        if cols and rows:
            pitch_x = min(1.75, (usable_width - .9) / max(1, cols - 1)) if cols > 1 else 0
            block_width = (cols - 1) * pitch_x
            for row in range(rows):
                for col in range(cols):
                    dx = cx - block_width / 2 + col * pitch_x
                    dy = entry + .86 + row * 1.3
                    label = name + ".student-%02d-%02d" % (row + 1, col + 1)
                    objects.extend(_table(label + ".desk", at(dx, dy), .9, .54, collection, materials, .72))
                    objects.extend(_chair(label + ".chair", at(dx, dy - .58), 0, collection, materials))
        if usable_width >= 1.3 and depth >= 3.5:
            objects.extend(_table(name + ".teacher-desk", at(cx, depth - 1.1), 1.25, .62,
                                  collection, materials))
            objects.extend(_chair(name + ".teacher-chair", at(cx, depth - .48), math.pi,
                                  collection, materials))

    elif kind == "library":
        shelf_count = 2 if usable_width >= 3.7 else 1
        shelf_width = min(1.7, (usable_width - (shelf_count - 1) * .18) / shelf_count)
        for i in range(shelf_count):
            dx = cx + (i - (shelf_count - 1) / 2) * (shelf_width + .18)
            objects.extend(_bookcase(name + ".bookcase-%02d" % (i + 1), at(dx, depth - .19),
                                     shelf_width, collection, materials, rng))
        if usable_width >= 1.9 and depth >= 4.15:
            cy = (entry + 1.03 + depth - 1.25) / 2
            table_width = min(2.0, usable_width - .08)
            objects.extend(_table(name + ".reading-table", at(cx, cy), table_width, .86,
                                  collection, materials))
            for side in (-1, 1):
                for dx in (-table_width * .28, table_width * .28):
                    objects.extend(_chair(name + ".reading-chair", at(cx + dx, cy + side * .75),
                                          math.pi if side > 0 else 0, collection, materials))

    elif kind == "meeting":
        objects.extend(_display(name + ".presentation", at(width / 2, depth - .055, 1.55),
                                min(2.2, width - .6), collection, materials))
        if usable_width >= 1.2 and depth >= 3.95:
            table_width = min(3.0, usable_width - .08)
            cy = (entry + 1.15 + depth - 1.15) / 2
            objects.extend(_table(name + ".conference-table", at(cx, cy), table_width, .95,
                                  collection, materials))
            chair_count = min(4, max(1, int(table_width / .75)))
            pitch = table_width / chair_count
            for side in (-1, 1):
                for i in range(chair_count):
                    dx = cx - table_width / 2 + pitch * (i + .5)
                    objects.extend(_chair(name + ".conference-chair", at(dx, cy + side * .80),
                                          math.pi if side > 0 else 0,
                                          collection, materials, upholstered=True))

    else:
        counter_width = min(2.4, usable_width - .04)
        counter_y = depth - .36
        objects.append(_box(name + ".utility-base", at(cx, counter_y, .425),
                            (counter_width, .59, .85), _mat(materials, "white"), collection))
        objects.append(_box(name + ".utility-worktop", at(cx, counter_y, .88),
                            (counter_width + .04, .64, .055), _mat(materials, "wood"), collection))
        for sign in (-1, 1):
            dx = cx + sign * counter_width / 4
            objects.append(_box(name + ".cupboard-door", at(dx, counter_y - .306, .45),
                                (counter_width / 2 - .025, .022, .73), _mat(materials, "white"), collection))
            objects.append(_rod(name + ".door-handle", at(dx, counter_y - .337, .48),
                                at(dx, counter_y - .337, .60), .008,
                                _mat(materials, "metal"), collection, 8))
        # A shallow open basin has an actual bottom and four raised sides.
        basin_width = min(.46, counter_width - .15)
        objects.append(_box(name + ".basin-bottom", at(cx, counter_y, .921),
                            (basin_width, .37, .025), _mat(materials, "white"), collection))
        for sign in (-1, 1):
            objects.append(_box(name + ".basin-side", at(cx + sign * basin_width / 2, counter_y, .965),
                                (.025, .395, .09), _mat(materials, "white"), collection))
            objects.append(_box(name + ".basin-side", at(cx, counter_y + sign * .185, .965),
                                (basin_width, .025, .09), _mat(materials, "white"), collection))
        tap = [at(cx + basin_width * .37, counter_y + .235, .91),
               at(cx + basin_width * .37, counter_y + .235, 1.19),
               at(cx + basin_width * .37, counter_y + .05, 1.19),
               at(cx + basin_width * .37, counter_y + .05, 1.14)]
        for i in range(3):
            objects.append(_rod(name + ".tap", tap[i], tap[i + 1], .013,
                                _mat(materials, "metal"), collection, 10))
        if depth >= 4.0 and usable_width >= 1.8:
            objects.append(_box(name + ".storage-cabinet", at(width - .42, entry + .42, .90),
                                (.60, .55, 1.8), _mat(materials, "white"), collection))
            objects.append(_rod(name + ".cabinet-handle", at(width - .42, entry + .132, .9),
                                at(width - .42, entry + .132, 1.1), .01,
                                _mat(materials, "metal"), collection, 8))

    for obj in objects:
        obj["asset_kind"] = "room-furniture"
        obj["room_name"] = name
        obj["room_kind"] = kind
        obj["entrance_side"] = "-Y"
        obj["entry_clearance_m"] = entry
    return objects

"""Check equal double swings with two fully outlined rectangular leaves.

Only called from the source-bound room reviewer after planar INSERT, visibility,
unit and similarity checks. All calculations below are in project metres.
The hinge is the centre of a short end of the leaf, inset from the jamb.
No inference of clear passage, door specification or wall connectivity.
"""
import math


def check_outlines(insert, mid, xy, tol):
    def require(ok, why):
        if not ok:
            raise ValueError('Outlined swing: ' + why)

    def close(a, b):
        return math.dist(a, b) <= tol

    def shift(origin, direction, amount):
        return tuple(v + d*amount for v, d in zip(origin, direction))

    block = insert.block()
    arcs = list(block.query('ARC'))
    lines = list(block.query('LINE'))
    require(len(lines) == 8 and len(arcs) == 2 and len(block) == 10,
            'expected four sides and one arc per leaf')
    transform = insert.matrix44().transform
    width = math.dist(*mid)
    require(width > 8*tol, 'coincident jambs')
    axis = tuple((v-u)/width for u, v in zip(*mid))
    normal = (-axis[1], axis[0])
    meeting = shift(mid[0], axis, width/2)
    # Transform block-local points, not the OCS centres of virtual ARC entities.
    remaining = [(xy(transform(e.dxf.start)), xy(transform(e.dxf.end))) for e in lines]

    def consume(a, b):
        matches = [i for i, (u, v) in enumerate(remaining)
                   if close(a, u) and close(b, v) or close(a, v) and close(b, u)]
        require(len(matches) == 1, 'missing or duplicate rectangle side')
        remaining.pop(matches[0])

    swings = []
    for arc in arcs:
        require(arc.dxf.radius > 0 and 0 < (arc.dxf.end_angle-arc.dxf.start_angle) % 360 < 90,
                'invalid arc')
        centre = xy(transform(arc.dxf.center))
        ends = [xy(transform(pt)) for pt in (arc.start_point, arc.end_point)]
        require(sum(close(p, meeting) for p in ends) == 1, 'leaves do not meet centrally')
        tip = next(p for p in ends if not close(p, meeting))
        swings.append((centre, tip))

    # Derive thickness and handing geometrically. Both arcs must terminate
    # on the inner long sides, and both outer roots must be the given jambs.
    swings.sort(key=lambda pair: math.dist(pair[0], mid[0]))
    radius = math.dist(swings[0][0], meeting)
    inset = width/2 - radius
    require(2*tol < inset and 2*inset+2*tol < radius, 'invalid leaf proportions')
    rise = math.sqrt(radius*radius - inset*inset)
    signs = set()
    for j, (centre, tip) in enumerate(swings):
        direction = 1 if j == 0 else -1
        root = mid[j]
        require(close(centre, shift(root, axis, direction*inset)), 'hinge not on jamb axis')
        inner = shift(root, axis, 2*direction*inset)
        sides = [s for s in (-1, 1) if close(tip, shift(inner, normal, s*rise))]
        require(len(sides) == 1, 'arc misses leaf')
        signs.add(sides[0])
        outer_tip = shift(root, normal, sides[0]*radius)
        inner_tip = shift(inner, normal, sides[0]*radius)
        for u, v in [(root, inner), (inner, inner_tip), (inner_tip, outer_tip), (outer_tip, root)]:
            consume(u, v)
    require(len(signs) == 1 and not remaining, 'opposing swings or unused geometry')
    return [e.dxf.handle for e in block]

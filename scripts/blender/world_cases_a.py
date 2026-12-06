"""Eight independently constructed, editable world-architecture research models.

These are source-informed visual reconstructions, not surveyed/as-built BIM.
See docs/world-case-sources-a.json for source facts and reconstruction estimates.
No pre-existing massing demo or third-party mesh is used by these builders.
"""
import math
import random
import bpy
from mathutils import Vector

TAU = math.tau


def tag(obj, feature, **data):
    obj['feature'] = feature
    for key, value in data.items():
        obj[key] = value
    return obj


def box(c, name, loc, size, mat='concrete', feature='building_component'):
    return tag(c.box(name, loc, size, mat), feature)


def beam(c, name, a, b, radius=.08, mat='metal', feature='structural_member'):
    return tag(c.beam(name, a, b, radius, mat), feature)


def strip(c, name, points, radius=.05, mat='metal', feature='edge_detail'):
    return tag(c.polyline(name, points, radius, mat), feature)


def mesh(c, name, verts, faces, mat='concrete', feature='building_component'):
    return tag(c.mesh(name, verts, faces, mat), feature)


def rect_shell(c, name, center, width, depth, z, height, mat='white', wall=.25):
    x, y = center
    for side in (-1, 1):
        box(c, name+' long wall', (x,y+side*depth/2,z+height/2), (width,wall,height),mat,'wall')
        box(c, name+' end wall', (x+side*width/2,y,z+height/2), (wall,depth,height),mat,'wall')


def ring_wall(c, name, cx, cy, radius, z, height, thickness, start=0, end=TAU, mat='white', segments=48):
    verts=[]
    for zz in (z,z+height):
        for rr in (radius-thickness/2,radius+thickness/2):
            verts += [(cx+rr*math.cos(start+(end-start)*i/segments),cy+rr*math.sin(start+(end-start)*i/segments),zz) for i in range(segments+1)]
    n=segments+1
    faces=[]
    for i in range(segments):
        j=i+1
        faces.extend([(i,j,n+j,n+i),(2*n+i,3*n+i,3*n+j,2*n+j),
                      (i,2*n+i,2*n+j,j),(n+i,n+j,3*n+j,3*n+i)])
    faces.extend([(0,n,3*n,2*n),(segments,2*n+segments,3*n+segments,n+segments)])
    return mesh(c,name,verts,faces,mat,'curved_wall')


def frame(c, name, center, width, height, axis='y', mat='glass'):
    objects=c.window(name,center,width,height,axis,mat)
    for o in objects: o['feature']='framed_glazing'
    return objects


def rail(c,name,a,b,z,height=1,mat='metal',spacing=1.4):
    length=math.dist(a,b); n=max(1,math.ceil(length/spacing))
    for i in range(n+1):
        t=i/n;x=a[0]+(b[0]-a[0])*t;y=a[1]+(b[1]-a[1])*t
        beam(c,name+' post',(x,y,z),(x,y,z+height),.035,mat,'guardrail')
    for dz in (.35,height):beam(c,name+' rail',(*a,z+dz),(*b,z+dz),.045,mat,'guardrail')


def stairs(c,name,start,width,run,rise,steps=18,direction='y',mat='concrete'):
    x,y,z=start
    for i in range(steps):
        loc=(x,y+(i+.5)*run/steps,z+(i+1)*rise/steps-.075)
        dims=(width,abs(run)/steps,.15)
        if direction=='x':loc=(x+(i+.5)*run/steps,y,loc[2]);dims=(abs(run)/steps,width,.15)
        box(c,name+' tread '+str(i+1),loc,dims,mat,'stair_tread')


def furniture(c,name,x,y,z,kind='table',scale=1):
    if kind=='bed':
        box(c,name+' base',(x,y,z+.2*scale),(1.5*scale,2*scale,.35*scale),'wood','interior_furniture')
        box(c,name+' mattress',(x,y,z+.45*scale),(1.45*scale,1.95*scale,.22*scale),'white','interior_furniture')
    elif kind=='shelf':
        for zz in (.1,.55,1,1.45,1.9):box(c,name+' shelf',(x,y,z+zz*scale),(2*scale,.5*scale,.07*scale),'wood','interior_furniture')
        for dx in (-1,1):box(c,name+' upright',(x+dx*scale,y,z+scale),(.08*scale,.5*scale,2*scale),'wood','interior_furniture')
    else:
        box(c,name+' top',(x,y,z+.75*scale),(1.4*scale,.75*scale,.08*scale),'wood','interior_furniture')
        for dx in (-.58,.58):
            for dy in (-.27,.27):box(c,name+' leg',(x+dx*scale,y+dy*scale,z+.36*scale),(.05*scale,.05*scale,.72*scale),'metal','interior_furniture')


def material(c,key,color,rough=.5,metallic=0):
    m=bpy.data.materials.new(key);m.use_nodes=True;m.diffuse_color=(*color,1)
    bs=m.node_tree.nodes.get('Principled BSDF');bs.inputs['Base Color'].default_value=(*color,1)
    bs.inputs['Roughness'].default_value=rough;bs.inputs['Metallic'].default_value=metallic
    c.materials[key]=m
    return key


def slab_holes(c,name,width,depth,z,thickness,holes,mat='concrete',step=1):
    """Closed cells form one slab; rectangular hole boundaries are exact.

    Used for actual circulation voids rather than dark circles on a solid slab.
    """
    xs=sorted(set([-width/2,width/2]+[v for h in holes for v in (h[0],h[1])]))
    ys=sorted(set([-depth/2,depth/2]+[v for h in holes for v in (h[2],h[3])]))
    verts=[];faces=[]
    for a,b in zip(xs,xs[1:]):
        for d,e in zip(ys,ys[1:]):
            if any(h[0]<=(a+b)/2<=h[1] and h[2]<=(d+e)/2<=h[3] for h in holes):continue
            n=len(verts);verts += [(a,d,z),(b,d,z),(b,e,z),(a,e,z),(a,d,z+thickness),(b,d,z+thickness),(b,e,z+thickness),(a,e,z+thickness)]
            faces += [tuple(n+i for i in f) for f in [(0,3,2,1),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)]]
    return mesh(c,name,verts,faces,mat,'slab_with_opening')


def perforated_cell(c,name,center,width,height,hole_radius,thickness=.45,axis='y',mat='concrete',phase=0,square=False):
    """An enclosed wall cell with an irregular through-hole; 16-sample boundary."""
    cx,cy,cz=center;outer=[];inner=[]
    # Keep every rectangular corner: equal-angle rays alone bevel corners and
    # leave false diamond openings where adjacent facade cells meet.
    angles=sorted(set([TAU*i/16+.0001 for i in range(16)]+
                      [math.atan2(v,u)%TAU for u in (-width/2,width/2) for v in (-height/2,height/2)]))
    n=len(angles)
    for a in angles:
        ca=math.cos(a);sa=math.sin(a)
        d=min(width/2/max(abs(ca),1e-8),height/2/max(abs(sa),1e-8))
        outer.append((ca*d,sa*d))
        r=hole_radius*(1+.12*math.sin(3*a+phase)+.06*math.cos(5*a-phase))
        if square:
            r=hole_radius/max(abs(ca),abs(sa));inner.append((ca*r,sa*r))
        else:inner.append((ca*r,sa*r*.84))
    def xyz(uv,t):return (cx+uv[0],cy+t,cz+uv[1]) if axis=='y' else (cx+t,cy+uv[0],cz+uv[1])
    verts=[xyz(uv,t) for t in (-thickness/2,thickness/2) for loop in (outer,inner) for uv in loop]
    faces=[]
    for i in range(n):
        j=(i+1)%n
        faces += [(i,j,n+j,n+i),(2*n+i,3*n+i,3*n+j,2*n+j),(i,2*n+i,2*n+j,j),(n+i,n+j,3*n+j,3*n+i)]
    obj=mesh(c,name,verts,faces,mat,'square_through_opening' if square else 'irregular_through_opening')
    # Fine red metal mesh is open geometry, never an opaque disk over the hole.
    bars=[];barfaces=[];rad=hole_radius*(.96 if square else .76)
    for vertical in (False,True):
        for k in range(-5,6):
            u=k*rad/5.5
            reach=rad if square else math.sqrt(max(0,rad*rad-u*u))*.8
            pts=[(u-.025,-reach),(u+.025,-reach),(u+.025,reach),(u-.025,reach)]
            if not vertical:pts=[(v,u) for u,v in pts]
            first=len(bars);bars += [xyz(q,0) for q in pts];barfaces.append(tuple(first+j for j in range(4)))
    mesh(c,name+' red open security mesh',bars,barfaces,'red','red_open_window_grille')
    return obj


def villa_savoye(c):
    c.collection('Savoye / Pilotis and ground level')
    for x in (-8,-3,2,7):
        for y in (-7,-2,3,8):tag(c.cylinder('Pilotis',(x,y,1.65),.19,3.3,'white',20),'pilotis')
    box(c,'Ground entrance floor',(0,1,.08),(14,13,.16),'stone','floor_slab')
    # Curved car-turning enclosure, set back from the elevated volume.
    ring_wall(c,'Curved ground enclosure',0,1.7,6.2,.16,2.95,.22,math.pi,TAU,'grass',40)
    box(c,'Garage wall',(0,6.9,1.65),(12.4,.22,3),'grass','wall')
    for x in (-4.8,-1.6,1.6,4.8):frame(c,'Garage glazing',(x,6.78,1.75),3.1,2.5)
    for i in range(18):
        a=math.pi+TAU*.5*i/18;b=math.pi+TAU*.5*(i+1)/18
        p=[(6.19*math.cos(t),1.7+6.19*math.sin(t),z) for z in (.35,2.85) for t in (a,b)]
        mesh(c,'Curved entrance glazing',p,[(0,1,3,2)],'glass','curved_glazing')
        beam(c,'Curved glazing mullion',p[0],p[2],.035,'metal','window_frame')
    c.collection('Savoye / Elevated living floor')
    slab_holes(c,'Living floor with ramp opening',21.5,19,3.2,.25,[(-1.6,1.7,-4.4,4.4)])
    for side in (-1,1):
        y=side*9.5
        box(c,'Ribbon sill wall',(0,y,3.9),(21.5,.23,.9),'white','ribbon_window_wall')
        box(c,'Ribbon head wall',(0,y,6.02),(21.5,.23,.78),'white','ribbon_window_wall')
        for i in range(15):frame(c,'Continuous ribbon glazing',(-10.4+i*1.486,y,4.96),1.45,1.24)
        x=side*10.75
        box(c,'End ribbon sill',(x,0,3.9),(.23,19,.9),'white','ribbon_window_wall')
        box(c,'End ribbon head',(x,0,6.02),(.23,19,.78),'white','ribbon_window_wall')
        for i in range(13):frame(c,'End ribbon glazing',(x,-8.77+i*1.46,4.96),1.42,1.24,'x')
    for x in (-10.63,10.63):
        for y in (-9.38,9.38):box(c,'White corner pier',(x,y,4.93),(.25,.25,3),'white','corner_pier')
    # U-shaped roof leaves an actual open terrace and the roof-access ramp.
    slab_holes(c,'Roof around open terrace',21.5,19,6.3,.22,[(-6,4.2,-6.5,3.5)],'white')
    for y in (-6.6,3.6):
        for i in range(7):frame(c,'Courtyard glazing',(-5.3+i*1.42,y,4.92),1.38,2.8)
    for y in (4.9,7.5):
        box(c,'Bedroom partition',(4.8,y,4.9),(10.5,.13,2.8),'white','interior_partition')
    for x in (1.1,5.2):box(c,'Bedroom side partition',(x,6.5,4.9),(.13,5.3,2.8),'white','interior_partition')
    for x in (3.1,7.6):furniture(c,'Upper room furnishing',x,7,3.46,'bed')
    furniture(c,'Dining table',-7.8,5.8,3.46,scale=1.5)
    c.collection('Savoye / Architectural promenade')
    for n,(x,y0,y1,z0,z1) in enumerate([(-.82,-4.3,4.3,.18,1.77),(.82,4.3,-4.3,1.77,3.46),(-.8,-5.7,3.2,3.46,4.96),(.8,3.2,-5.7,4.96,6.5)]):
        pts=[(x-.7,y0,z0),(x+.7,y0,z0),(x+.7,y1,z1),(x-.7,y1,z1)]
        verts=pts+[(a,b,d-.16) for a,b,d in pts]
        mesh(c,'Ramp flight '+str(n+1),verts,[(0,1,2,3),(7,6,5,4),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)],'white','architectural_ramp')
        for dx in (-.7,.7):beam(c,'Ramp handrail',(x+dx,y0,z0+.94),(x+dx,y1,z1+.94),.035,'metal','ramp_guardrail')
    for i in range(36):
        a=i*TAU/18;r0=.35;r1=1.05;z=.25+i*6.25/36
        xy=[(-3+rr*math.cos(t),1+rr*math.sin(t)) for rr,t in [(r0,a),(r1,a),(r1,a+.32),(r0,a+.32)]]
        tag(c.slab_polygon('Spiral stair tread',xy,z,.12,'white'),'spiral_stair')
    c.collection('Savoye / Solarium and terrace')
    ring_wall(c,'Curved solarium screen',-.5,1.4,5.7,6.52,2.75,.23,-.15,2.7,'white',50)
    box(c,'Solarium screen left',(-6.25,-.7,7.85),(.23,4.1,2.65),'white','solarium_screen')
    # Framed horizon opening in an otherwise continuous screen.
    for loc,size in [((-4.1,-2.8,7.0),(4.3,.23,.95)),((-4.1,-2.8,8.96),(4.3,.23,.38)),((-5.75,-2.8,7.98),(.9,.23,1.02)),((-2.45,-2.8,7.98),(.9,.23,1.02))]:box(c,'Solarium opening surround',loc,size,'white','solarium_opening')
    for x in (-5.2,3.4):box(c,'Terrace planter',(x,-5.4,3.8),(1,.7,.65),'white','terrace_planter')
    return {'features':['Pilotis','Continuous ribbon windows with actual wall gaps','Curved recessed ground enclosure','Interior and roof-access ramps','Spiral stair','Open roof terrace and curved solarium'],
            'dimensions':{'lengthM':21.5,'widthM':19,'modelTopM':9.27,'status':'proportional-reconstruction-estimate'},
            'camera':{'location':[33,-39,23],'target':[0,0,3.8]},
            'notes':['Overall dimensions and room subdivisions are reconstruction estimates, not a measured survey.','The official source verifies pilotis, curved ground level, strip windows, central ramp and roof solarium.']}


def fallingwater(c):
    cream=material(c,'Fallingwater ochre concrete',(.66,.56,.38),.78)
    rust=material(c,'Fallingwater red window steel',(.22,.055,.025),.5,.2)
    sandstone=material(c,'Pottsville stone approximation',(.28,.26,.19),.92)
    c.collection('Fallingwater / Rock, stream and falls')
    for i in range(7):
        box(c,'Sedimentary ledge',(0,-3-i*2.8,-.3-i*.45),(31+i*2,5.3,.65),sandstone,'rock_ledge')
    box(c,'Bear Run lower water',(0,-18,-2.9),(38,23,.12),'water','site_water')
    # Keep this visible water reach in front of the estimated uphill terrain.
    # The old full rectangle penetrated its sloping face once the guesthouse
    # support terrain was added, leaving a blue sheet protruding from rock.
    box(c,'Bear Run upstream',(2,2,.22),(11,12,.1),'water','site_water')
    for i in range(6):
        y=-4-i*2.8;z=-.05-i*.45
        mesh(c,'Cascade sheet',[(x,y+1.2,z) for x in (-7,8)]+[(x,y-1.5,z-.45) for x in (-7,8)],[(0,1,3,2)],'water','waterfall_sheet')
        for j in range(15):beam(c,'Falling water filament',(-7+j,y+.7,z),(-7+j,y-1.4,z-.47),.03,'white','waterfall_detail')
    c.collection('Fallingwater / Estimated uphill terrain below guesthouse')
    # A continuous terrain mass reaches the guesthouse underside.  The uphill
    # building is not a free cantilever: its former omission left it floating.
    top=[(.7,12.3,8.15),(19.4,12.3,8.15),(19.4,24.4,8.15),(.7,24.4,8.15)]
    bottom=[(-3.8,7.8,-2.85),(23.6,7.8,-2.85),(23.6,28.6,-2.85),(-3.8,28.6,-2.85)]
    hillside=mesh(c,'Uphill rock supporting guesthouse',bottom+top,
                 [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],
                 sandstone,'estimated_hillside_terrain')
    hillside['geometry_basis']='estimated-context-no-surveyed-contours'
    c.collection('Fallingwater / Stone-bearing core')
    for x,y,w,d,h in [(-3,3,3.8,8.2,13.2),(4,4,2.4,5.3,11.2),(-8,5,3.1,5.2,7.2)]:
        box(c,'Sandstone core',(x,y,h/2),(w,d,h),sandstone,'stone_core')
        for z in [i*.36 for i in range(1,int(h/.36))]:
            for side in (-1,1):box(c,'Stone bed joint',(x,y+side*(d/2+.01),z),(w,.025,.028),'stone','masonry_joint')
    c.collection('Fallingwater / Cantilever terraces')
    terraces=[(-1,-4,24,15,3.1),(3,1,24,17,6.1),(-3.4,4.7,17,11.5,9.1)]
    for idx,(x,y,w,d,z) in enumerate(terraces):
        box(c,'Cantilever tray '+str(idx+1),(x,y,z),(w,d,.48),cream,'cantilever_terrace')
        box(c,'Terrace stone finish',(x,y,z+.27),(w-.3,d-.3,.05),'stone','terrace_finish')
        for side in (-1,1):
            box(c,'Terrace parapet long',(x,y+side*(d/2-.14),z+.73),(w,.28,1),cream,'terrace_parapet')
            box(c,'Terrace parapet return',(x+side*(w/2-.14),y,z+.73),(.28,d,1),cream,'terrace_parapet')
    # Enclosed rooms sit behind the terraces, leaving cantilevers genuinely open.
    c.collection('Fallingwater / Inhabited rooms and glazing')
    for level,(x,y,w,d,z) in enumerate([(-1,3,16,8,3.34),(2.3,5,13.5,8,6.34),(-2,5.8,10.5,7.6,9.34)]):
        box(c,'Room roof',(x,y,z+2.52),(w+.5,d+.5,.28),cream,'roof_slab')
        box(c,'Rear stone wall',(x,y+d/2,z+1.15),(w,.32,2.3),sandstone,'stone_wall')
        for side in (-1,1):
            xx=x+side*w/2
            for j in range(6):
                yy=y-d/2+(j+.5)*d/6
                obs=frame(c,'Corner plate glass',(xx,yy,z+1.2),d/6-.035,2.3,'x')
                for o in obs[1:]:o.data=o.data.copy();o.data.materials.clear();o.data.materials.append(c.mat(rust))
        for j in range(8):
            obs=frame(c,'Terrace plate glass',(x-w/2+(j+.5)*w/8,y-d/2,z+1.2),w/8-.035,2.3)
            for o in obs[1:]:o.data=o.data.copy();o.data.materials.clear();o.data.materials.append(c.mat(rust))
        box(c,'Interior stone partition',(x+2,y+1,z+1.15),(.28,4,2.3),sandstone,'interior_partition')
        furniture(c,'Living room furniture',x-3,y,z+.02,scale=1.2)
        if level: furniture(c,'Bedroom furniture',x+3,y+1,z+.02,'bed')
    stairs(c,'Stair to stream',(-5.4,-3,3.35),1.2,-6,-3.2,20,'y','stone')
    c.collection('Fallingwater / Guesthouse and covered walk')
    box(c,'Covered uphill walk',(11,10,8.2),(3,12,.18),cream,'covered_walk')
    for y in (5,10,15):box(c,'Walk support',(11,y,5.9),(.25,.25,4.6),sandstone,'walk_support')
    box(c,'Guesthouse floor',(10,18,8.3),(17,10,.3),cream,'guesthouse_floor')
    box(c,'Guesthouse roof',(10,18,11.05),(17.8,10.8,.3),cream,'guesthouse_roof')
    for y in (13,23):
        for i in range(9):frame(c,'Guesthouse glazing',(2.4+i*1.9,y,9.6),1.85,2.3)
    for x in (1.5,18.5):box(c,'Guesthouse side wall',(x,18,9.65),(.3,10,2.4),sandstone,'guesthouse_wall')
    return {'features':['Offset cantilever concrete trays','Local stone vertical core with bed joints','Corner plate glazing','Waterfall and stratified rock setting','Stair down to the stream','Guesthouse and covered connection'],
            'dimensions':{'modelMainEnvelopeM':[28,25,13.2],'status':'proportional-reconstruction-estimate'},
            'camera':{'location':[43,-55,28],'target':[0,2,5]},
            'notes':['Terrace extents, internal subdivision, guesthouse position and terrain are approximate.','Water is static modeled geometry; it is not a hydrodynamic result.']}


def unite_marseille(c):
    c.collection('Unite / Pilotis and transfer structure')
    for x in [-59+i*10.7 for i in range(12)]:
        for y in (-5,5):
            verts=[(x+a,y+b,z) for z,wx,wy in [(0,1.1,.9),(6.3,2.25,1.4)] for a,b in [(-wx,-wy),(wx,-wy),(wx,wy),(-wx,wy)]]
            mesh(c,'Sculptural tapered pilotis',verts,[(0,3,2,1),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)],'concrete','pilotis')
    box(c,'Transfer floor',(0,0,6.5),(135,24,1),'concrete','transfer_structure')
    box(c,'Entrance lobby',(-25,0,2),(16,10,4),'glass','entrance_lobby')
    c.collection('Unite / Floor plates and recessed loggias')
    level_h=2.7;nlevels=17;zbase=7
    for level in range(nlevels+1):
        z=zbase+level*level_h
        box(c,'Floor plate '+str(level),(0,0,z),(135,24,.22),'concrete','floor_slab')
    # Recessed glazing, partitions and balcony rails are separate editable objects.
    cell=135/37
    for side in (-1,1):
        y=side*12
        for bay in range(38):box(c,'Brise soleil vertical fin',(-67.5+bay*cell,y,30),( .16,2.05,46),'concrete','loggia_fin')
        for level in range(nlevels):
            z=zbase+level*level_h
            for bay in range(37):
                x=-67.5+(bay+.5)*cell
                palette=['red','yellow','blue','white','concrete']
                panel=palette[(bay*7+level*11)%len(palette)]
                # Solid colored flank and transparent recessed inner façade.
                box(c,'Loggia colored reveal',(x-cell*.39,y-side*.9,z+1.36),(.18,1.8,2.5),panel,'loggia_colour')
                box(c,'Recessed apartment glazing',(x,y-side*1.85,z+1.4),(cell-.28,.035,2.35),'glass','recessed_glazing')
                box(c,'Loggia balustrade',(x,y+.03*side,z+.68),(cell-.14,.13,1.1),'concrete','loggia_balustrade')
                if bay%4==0:box(c,'Glazing mullion',(x,y-side*1.88,z+1.4),(.055,.07,2.38),'metal','window_frame')
        # The retail street is expressed as its own two-level band.
        for z in (23.8,26.5):
            box(c,'Commercial street ribbon',(0,side*10.02,z),(133,.035,1.55),'glass','commercial_street_glazing')
    for x in (-67.5,67.5):
        box(c,'End wall',(x,0,30),(.35,24,46),'concrete','end_wall')
        for z in (13,22,31,40,49):frame(c,'End stair glazing',(x,0,z),3.5,2,'x')
    c.collection('Unite / Interior streets and sample apartments')
    for level in (1,4,7,10,13,16):
        z=zbase+level*level_h
        for y in (-1.5,1.5):box(c,'Interior street partition',(0,y,z+1.25),(132,.12,2.5),'white','interior_street')
        for x in (-50,-10,30):
            furniture(c,'Representative apartment',x,6,z+.14,scale=1.1)
            furniture(c,'Representative bed',x+3,-6,z+.14,'bed')
    c.collection('Unite / Habitable roof')
    top=52.9
    for side in (-1,1):box(c,'Roof parapet',(0,side*11.8,top+.6),(135,.3,1.2),'concrete','roof_parapet')
    for x in (-67.3,67.3):box(c,'Roof end parapet',(x,0,top+.6),(.3,24,1.2),'concrete','roof_parapet')
    # The two landmark sculptural ventilation stacks.
    for x in (-39,36):
        rings=[];n=24
        for zz,rx,ry,shift in [(top,2.8,1.6,0),(top+2.1,2.2,1.3,.4),(56,3.6,1.7,1.1)]:
            rings.extend([(x+shift+rx*math.cos(i*TAU/n),2.2+ry*math.sin(i*TAU/n),zz) for i in range(n)])
        faces=[tuple(reversed(range(n)))]
        for k in range(2):faces += [(k*n+i,k*n+(i+1)%n,(k+1)*n+(i+1)%n,(k+1)*n+i) for i in range(n)]
        faces.append(tuple(range(2*n,3*n)))
        mesh(c,'Sculptural roof ventilation stack',rings,faces,'concrete','roof_ventilation_stack')
    # Low barrel-vault gym, raised kindergarten and wading pool.
    verts=[];faces=[];seg=24
    for x in (-18,15):verts.extend([(x,4.1*math.cos(i*math.pi/seg)-1,top+2.6*math.sin(i*math.pi/seg)) for i in range(seg+1)])
    for i in range(seg):faces.append((i,i+1,seg+2+i,seg+1+i))
    mesh(c,'Roof gym vault',verts,faces,'concrete','roof_gymnasium')
    box(c,'Kindergarten block',(51,0,54),(17,14,2.2),'white','roof_kindergarten')
    box(c,'Wading pool floor',(23,-5,top+.12),(10,7,.2),'blue','roof_pool')
    for j in range(4):box(c,'Open-air theatre tier',(-56+j*.7,0,top+.2+j*.25),(1.2,15,.28),'concrete','roof_theatre')
    return {'features':['Ground pilotis and transfer structure','Recessed coloured loggia grid','Independent floor plates','Interior streets and representative apartment furnishings','Two-level commercial ribbon','Roof gym, ventilation stacks, kindergarten, pool and theatre'],
            'dimensions':{'lengthM':135,'widthM':24,'heightM':56,'status':'official-overall-dimensions-local-geometry-estimated'},
            'camera':{'location':[177,-142,100],'target':[0,0,27]},
            'notes':['The official foundation publishes 135 × 24 × 56 m; balcony bays, roof furniture and sample apartment layouts are reconstructed estimates.','This does not reproduce all 23 original apartment types or every duplex connection.']}


def sesc_pompeia(c):
    c.collection('SESC / Sports tower with true perforations')
    # Distinct tall sports hall and narrow service tower; bridges span between them.
    towers=[(17,8,29,34,43.5),(52,7,13,27,48)]
    for ti,(x,y,w,d,h) in enumerate(towers):
        elevations=[0,9,18,27,36,h] if ti==0 else [0,4.5,9,13.5,18,22.5,27,31.5,36,40.5,45,h]
        for z in elevations:box(c,'Tower floor',(x,y,z),(w,d,.35),'concrete','sports_floor' if ti==0 else 'service_floor')
        cols=4 if ti==0 else 3;rows=5 if ti==0 else 8
        for side in (-1,1):
            for ix in range(cols):
                for iz in range(rows):
                    cw=w/cols;ch=h/rows
                    perforated_cell(c,'Sports organic opening' if ti==0 else 'Service tower opening',(x-w/2+(ix+.5)*cw,y+side*d/2,(iz+.5)*ch),cw,ch,min(cw,ch)*(.19 if ti==0 else .18),axis='y',phase=ix*.7+iz,square=ti==1)
            nend=4
            for iy in range(nend):
                for iz in range(rows):
                    cw=d/nend;ch=h/rows
                    perforated_cell(c,'Tower end perforation',(x+side*w/2,y-d/2+(iy+.5)*cw,(iz+.5)*ch),cw,ch,min(cw,ch)*(.18 if ti==0 else .15),axis='x',phase=iy+iz*.7,square=ti==1)
        for side in (-1,1):box(c,'Roof guard',(x,y+side*d/2,h+.5),(w,.3,1),'concrete','roof_parapet')
    c.collection('SESC / Four levels of paired bridges')
    for j,z in enumerate((9,18,27,36)):
        for k in ((-1,1) if j<3 else (1,)):
            a=(31.5,8+k*9,z);b=(45.5,7-k*5,z+.15)
            midpoint=[(aa+bb)/2 for aa,bb in zip(a,b)];length=math.dist(a,b)
            deck=box(c,'Concrete bridge deck',midpoint,(length,2.1,.4),'concrete','pedestrian_bridge');deck.rotation_euler[2]=math.atan2(b[1]-a[1],b[0]-a[0])
            normal=Vector((-(b[1]-a[1]),b[0]-a[0],0)).normalized()*1.1
            for side in (-1,1):
                aa=Vector(a)+normal*side;bb=Vector(b)+normal*side
                guard=box(c,'Solid concrete bridge parapet',((aa.x+bb.x)/2,(aa.y+bb.y)/2,z+.85),(length,.2,1.3),'concrete','bridge_parapet');guard.rotation_euler[2]=deck.rotation_euler[2]
    c.collection('SESC / Water tower and solarium deck')
    tag(c.cylinder('Cylindrical water tower',(64,20,31),3.6,62,'concrete',40),'water_tower')
    for z in range(2,62,2):ring_wall(c,'Water tower formwork ring',64,20,3.62,z,.06,.04,mat='stone',segments=32)
    box(c,'Timber solarium deck',(36,-2,.12),(45,62,.24),'wood','solarium_deck')
    for x in range(15,59):box(c,'Deck board joint',(x,-2,.252),(.025,62,.012),'black','deck_joint')
    c.collection('SESC / Preserved factory halls')
    for x in (-57,-43,-29,-15):
        for y in (-27,16):
            w=12;d=34;h=5.5
            box(c,'Factory hall floor',(x,y,.1),(w,d,.2),'concrete','factory_floor')
            for side in (-1,1):
                box(c,'Brick factory sill',(x+side*w/2,y,1),(.3,d,2),'terracotta','factory_wall')
                box(c,'Factory upper wall',(x+side*w/2,y,4.7),(.3,d,1.6),'terracotta','factory_wall')
                for i in range(12):frame(c,'Factory clerestory',(x+side*w/2,y-d/2+(i+.5)*d/12,2.95),d/12-.18,1.75,'x')
            for side in (-1,1):
                verts=[(x,y-d/2,h+2),(x+side*w/2,y-d/2,h),(x+side*w/2,y+d/2,h),(x,y+d/2,h+2)]
                mesh(c,'Factory pitched tile roof',verts,[(0,1,2,3)],'terracotta','factory_pitched_roof')
                for line in range(24):
                    yy=y-d/2+line*d/23
                    beam(c,'Tile roof seam',(x,yy,h+2.03),(x+side*w/2,yy,h+.03),.035,'stone','roof_tile_joint')
            for yy in (y-d/2,y+d/2):
                for side in (-1,1):box(c,'Factory end pier',(x+side*4.5,yy,2.75),(3,.3,5.5),'terracotta','factory_end_wall')
                frame(c,'Factory entrance',(x,yy,2.45),5.7,4.7)
            for yy in (y-12,y-4,y+4,y+12):
                for side in (-1,1):beam(c,'Factory roof truss',(x,yy,h+2),(x+side*w/2,yy,h),.07,'metal','factory_truss')
    c.collection('SESC / Sports hall floors and courts')
    for z in (9,18,27,36):
        for side in (-1,1):
            box(c,'Basketball backboard',(17,8+side*12,z+3.2),(1.8,.1,1.05),'white','sports_equipment')
            strip(c,'Court perimeter',[(5,-5,z+.2),(29,-5,z+.2),(29,21,z+.2),(5,21,z+.2),(5,-5,z+.2)],.035,'white','sports_marking')
        for side in (-1,1):rail(c,'Hall perimeter rail',(3,8+side*15),(31,8+side*15),z+.2,1,'red')
    return {'features':['Two differentiated concrete sports/service towers','Irregular sports apertures and square service openings with red open metal grilles','Concrete pedestrian bridges at four levels','Cylindrical water tower','Retained pitched-roof brick factory halls','Timber solarium deck and sports equipment'],
            'dimensions':{'sportsTowerM':[29,34,43.5],'serviceTowerM':[13,27,48],'waterTowerHeightM':62,'status':'proportional-reconstruction-estimate'},
            'camera':{'location':[64,-185,98],'target':[1,2,20]},
            'notes':['Four bridge levels and two connected concrete blocks are verified by the operator.','Tower sizes, factory count/arrangement and local opening outlines are proportional estimates, not survey data.']}


def centre_pompidou(c):
    c.collection('Pompidou / Clear-span floor plates')
    for level in range(7):box(c,'Open exhibition floor '+str(level),(0,0,level*7),(166,45,.32),'concrete','clear_span_floor')
    c.collection('Pompidou / External primary steel')
    for i in range(14):
        x=-83.2+i*12.8
        for side in (-1,1):
            tag(c.cylinder('Exposed 850mm primary column',(x,side*25,21),.425,42,'white',16),'external_primary_column')
            beam(c,'External tension tie',(x,side*30,0),(x,side*30,42),.11,'white','external_tie')
        for level in range(1,7):
            z=level*7
            for side in (-1,1):
                ys=[side*22.5,side*30.5,side*25]
                verts=[(x+dx,yy,zz) for dx in (-.32,.32) for yy,zz in [(ys[0],z+.65),(ys[1],z),(ys[2],z-.65)]]
                mesh(c,'Eight-metre gerberette',verts,[(0,2,1),(3,4,5),(0,1,4,3),(1,2,5,4),(2,0,3,5)],'white','gerberette')
            for dz in (-.75,.75):beam(c,'45m lattice girder chord',(x,-22.5,z+dz),(x,22.5,z+dz),.15,'white','long_span_truss')
            for j in range(12):
                ya=-22.5+j*3.75;yb=ya+3.75
                beam(c,'Girder diagonal',(x,ya,z+(.75 if j%2 else -.75)),(x,yb,z+(-.75 if j%2 else .75)),.075,'white','long_span_truss')
    for side in (-1,1):
        for i in range(13):
            a=-83.2+i*12.8;b=a+12.8
            for z in (0,14,28):
                beam(c,'Two-level facade X brace',(a,side*30,z),(b,side*30,z+14),.085,'white','facade_cross_bracing')
                beam(c,'Two-level facade X brace',(b,side*30,z),(a,side*30,z+14),.085,'white','facade_cross_bracing')
    c.collection('Pompidou / Glazed envelope behind structure')
    for side in (-1,1):
        for level in range(6):
            for bay in range(52):frame(c,'Full-height facade glazing',(-81.6+bay*3.2,side*22.55,level*7+3.5),3.15,6.65)
        for level in range(6):
            for bay in range(15):frame(c,'End facade glazing',(side*83,-21+bay*3,level*7+3.5),2.95,6.65,'x')
    c.collection('Pompidou / Exterior escalator caterpillar')
    for level in range(6):
        xa=-77+level*25.3;xb=xa+14;za=.8+level*7;zb=za+7
        a=Vector((xa,-33,za));b=Vector((xb,-33,zb));direction=(b-a).normalized()
        side=Vector((0,1,0));up=direction.cross(side).normalized()
        seg=12;verts=[]
        for p in (a,b):
            verts.extend([tuple(p+side*(2.1*math.cos(TAU*j/seg))+up*(2.1*math.sin(TAU*j/seg))) for j in range(seg)])
        mesh(c,'Transparent escalator tube',verts,[(j,(j+1)%seg,(j+1)%seg+seg,j+seg) for j in range(seg)],'glass','escalator_tube')
        for t in [j/7 for j in range(8)]:
            p=a+(b-a)*t
            strip(c,'Escalator enclosure hoop',[tuple(p+side*(2.14*math.cos(TAU*j/24))+up*(2.14*math.sin(TAU*j/24))) for j in range(25)],.065,'white','escalator_hoop')
        stairs(c,'Escalator steps',(xa,-33,za-.8),2,xb-xa,7,40,'x','red')
        for yy in (-34.18,-31.82):beam(c,'Red escalator side',(xa,yy,za),(xb,yy,zb),.2,'red','escalator_guard')
        box(c,'Escalator landing',(xb+5.65,-33,zb-.85),(11.3,3,.2),'red','escalator_landing')
        # Horizontal glazed promenade joins the next inclined escalator flight.
        vs=[(xx,-33+2.1*math.cos(TAU*j/12),zb+2.1*math.sin(TAU*j/12)) for xx in (xb,xb+11.3) for j in range(12)]
        mesh(c,'Horizontal landing enclosure',vs,[(j,(j+1)%12,(j+1)%12+12,j+12) for j in range(12)],'glass','escalator_landing_glazing')
        for xx in (xb,xb+3.7,xb+7.4,xb+11.3):
            strip(c,'Landing enclosure hoop',[(xx,-33+2.14*math.cos(TAU*j/24),zb+2.14*math.sin(TAU*j/24)) for j in range(25)],.065,'white','escalator_hoop')
    c.collection('Pompidou / Services on rear facade')
    for i,x in enumerate([-76+j*10 for j in range(16)]):
        col=['blue','yellow','grass','red'][i%4];ztop=32+(i%3)*4
        strip(c,'Colour-coded riser',[(x,28.1,0),(x,28.1,ztop),(x+1.5,28.1,ztop+1.6),(x+5,28.1,ztop+1.6)],.48 if i%3 else .85,col,'external_services')
    for z in (8,22,36):beam(c,'Rear horizontal service trunk',(-80,29,z),(80,29,z),.65,'blue','external_services')
    for x in (-69,-47,-25,-3,19,41,63):
        strip(c,'Large ventilation intake',[(x,34,0),(x,34,5),(x,34.5,6.2),(x,37,6.8),(x,40,6.8)],1.3,'white','ventilation_intake')
    c.collection('Pompidou / Public piazza and exhibition use')
    box(c,'Public piazza',(0,-74,-.15),(190,70,.25),'paving','public_piazza')
    for x in range(-88,89,8):box(c,'Piazza paving line',(x,-74,-.018),(.025,69,.015),'stone','paving_joint')
    for level in (1,3,5):
        for x in (-60,-30,0,30,60):
            box(c,'Movable gallery partition',(x,0,level*7+1.7),(9,.18,3.2),'white','gallery_partition')
            furniture(c,'Gallery bench',x,-6,level*7+.2,scale=1.5)
    return {'features':['14 external steel portals','45m clear-span lattice girders and gerberettes','Two-level Saint Andrew bracing','Recessed glazed envelope','Glazed diagonal escalator with real steps','Colour-coded external services and large ventilation intakes','Urban piazza'],
            'dimensions':{'lengthM':166,'overallWidthM':60,'heightM':42,'portalSpacingM':12.8,'primarySpanM':45,'status':'official-primary-dimensions-local-details-estimated'},
            'camera':{'location':[205,-195,119],'target':[0,-4,19]},
            'notes':['Primary dimensions and structural counts follow museum documentation.','Escalator segment endpoints, interior exhibition layouts and pipe routes are visual reconstruction estimates.']}


def spherical_sail(c,name,cx,cy,base,height,half_width,angle=0,radius=75,
                   forward=None,rear=None,back_height=None):
    """A pair of spherical fan patches, meeting exactly at a small-circle ridge.

    The foot is the narrow end of each fan, following the official CMP east
    elevation.  The two sphere centres are mirrored across the hall centreline.
    All exterior vertices lie on radius-R spheres; selected boundaries are
    explicitly reconstruction estimates, not the original Yellow Book geometry.
    """
    forward=forward if forward is not None else height*.64
    rear=rear if rear is not None else height*.52
    back_height=back_height if back_height is not None else height*.64
    foot=Vector((half_width,0,0));peak=Vector((0,forward,height));back=Vector((0,-rear,back_height))
    u=peak-foot;v=back-foot;n=u.cross(v)
    circum=foot+(v.length_squared*n.cross(u)+u.length_squared*v.cross(n))/(2*n.length_squared)
    cr=(circum-foot).length
    assert cr<radius,'Spherical fan triangle exceeds the common radius'
    d=math.sqrt(radius*radius-cr*cr);nn=n.normalized()
    centre=min((circum+nn*d,circum-nn*d),key=lambda p:p.x)
    cross_radius=math.sqrt(radius*radius-centre.x*centre.x)
    a0=math.atan2(peak.z-centre.z,peak.y-centre.y)
    a1=math.atan2(back.z-centre.z,back.y-centre.y)
    delta=(a1-a0+math.pi)%TAU-math.pi
    ca,sa=math.cos(angle),math.sin(angle)
    def point(t,s,side,offset=0):
        a=a0+delta*s
        ridge=Vector((0,centre.y+cross_radius*math.cos(a),centre.z+cross_radius*math.sin(a)))
        radial=((foot*(1-t)+ridge*t)-centre).normalized()
        q=centre+radial*(radius+offset)
        x=side*q.x;y=q.y
        return (cx+x*ca-y*sa,cy+x*sa+y*ca,base+q.z)
    for side in (-1,1):
        rows=24;cols=28
        verts=[point(i/rows,j/cols,side) for i in range(rows+1) for j in range(cols+1)]
        chunk=len(verts)
        verts += [point(i/rows,j/cols,side,-.25) for i in range(rows+1) for j in range(cols+1)]
        faces=[]
        for i in range(rows):
            for j in range(cols):
                a=i*(cols+1)+j;b=a+1;d=(i+1)*(cols+1)+j;f=(a,b,d+1,d)
                if side<0:f=tuple(reversed(f))
                faces += [f,tuple(chunk+k for k in reversed(f))]
        for i in range(rows):
            for j in (0,cols):
                a=i*(cols+1)+j;b=(i+1)*(cols+1)+j;faces.append((a,b,chunk+b,chunk+a))
        for j in range(cols):
            a=rows*(cols+1)+j;b=a+1;faces.append((a,b,chunk+b,chunk+a))
        obj=mesh(c,name+(' left shell' if side<0 else ' right shell'),verts,faces,'white','spherical_roof_shell')
        for poly in obj.data.polygons:poly.use_smooth=True
        obj['sphere_radius_m']=radius;obj['boundary_selection']='CMP-elevation-informed-estimate'
        # Ribs radiate from a side bearing, unlike a generic barrel-vault roof.
        for j in range(0,cols+1,2):
            strip(c,name+' radiating rib',[point(i/rows,j/cols,side,-.1) for i in range(rows+1)],.16,'stone','shell_rib')
        for i in range(4,rows,2):
            strip(c,name+' ceramic panel seam',[point(i/rows,j/cols,side,.018) for j in range(cols+1)],.019,'stone','shell_tile_joint')
        for j in range(0,cols+1,2):
            strip(c,name+' ceramic radial seam',[point(i/rows,j/cols,side,.02) for i in range(rows+1)],.018,'stone','shell_tile_joint')
        for j in (0,cols):
            edge=[point(i/rows,j/cols,side,-.12) for i in range(rows+1)]
            glass=[]
            for i,p in enumerate(edge):
                glass.extend([(p[0],p[1],base+.12),p])
                if i%2==0 and i>0:
                    beam(c,name+' foyer bronze mullion',(p[0],p[1],base+.12),p,.085,'metal','foyer_glazing_frame')
            mesh(c,name+' inclined foyer glass',glass,[(2*i,2*i+2,2*i+3,2*i+1) for i in range(rows)],'glass','foyer_glazing')
        strip(c,name+' shell edge',[point(i/rows,0,side,.01) for i in range(rows+1)],.2,'white','shell_edge')
        strip(c,name+' shell rear edge',[point(i/rows,1,side,.01) for i in range(rows+1)],.2,'white','shell_edge')
    return height


def sydney_opera_house(c):
    podiummat=material(c,'Sydney granite podium',(.36,.31,.22),.87)
    c.collection('Sydney / Harbour podium and monumental steps')
    box(c,'Harbour water',(0,4,-1),(220,280,.2),'water','harbour_setting')
    outline=[(-61,-92),(52,-92),(60,-65),(59,66),(38,92),(-42,92),(-62,54)]
    tag(c.slab_polygon('Bennelong Point podium',outline,0,6,podiummat),'public_podium')
    for i in range(36):box(c,'Monumental approach tread',(0,-93-i*.8,6-i*.166),(82,.82,.18),podiummat,'monumental_steps')
    for x in range(-54,55,6):box(c,'Podium paving seam',(x,0,6.012),(.025,166,.014),'stone','paving_joint')
    c.collection('Sydney / Paired spherical roof families')
    # The front shell reverses direction; the three northern fans then decrease
    # in height.  Adjacent shell families overlap and the hall axes diverge.
    for hall,cx,scale,rotation in [('Concert',-24,1,math.radians(-3)),('Opera',22,.86,math.radians(4))]:
        series=[(-39,31,16,math.pi,23,19,23),(-8,48,21,0,31,26,31),
                (24,36,19,0,25,23,25),(49,24,15,0,18,18,18)]
        for i,(cy,h,w,direction,fwd,rear,backh) in enumerate(series):
            spherical_sail(c,hall+' shell '+str(i+1),cx,cy*scale+3,6.1,h*scale,w*scale,
                           rotation+direction,forward=fwd*scale,rear=rear*scale,back_height=backh*scale)
    spherical_sail(c,'Bennelong restaurant south',-27,-70,6.1,16,11,math.pi-.2,forward=16,rear=12,back_height=13)
    spherical_sail(c,'Bennelong restaurant north',-25,-55,6.1,18,11,-.2,forward=16,rear=12,back_height=13)
    c.collection('Sydney / Auditoria and selected interior geometry')
    for hx,hy,w,l in [(-26,5,24,58),(20,8,21,49)]:
        box(c,'Auditorium main floor',(hx,hy,7),(w,l,.4),'wood','auditorium_floor')
        box(c,'Stage platform',(hx,hy+l*.31,8),(w*.72,l*.19,1.6),'wood','auditorium_stage')
        for row in range(16):
            y=hy-l*.43+row*1.8;z=7.4+row*.27
            box(c,'Raked audience row',(hx,y,z),(w*.85,1.65,.32),'stone','auditorium_tier')
            for seat in range(14):
                x=hx-w*.39+seat*w*.78/13
                box(c,'Audience seat',(x,y,z+.42),(.64,.6,.16),'red','auditorium_seat')
                box(c,'Audience seat back',(x,y+.29,z+.78),(.64,.12,.65),'red','auditorium_seat')
        for side in (-1,1):rail(c,'Auditorium aisle guard',(hx+side*w*.49,hy-l*.45),(hx+side*w*.49,hy+l*.42),8,1.1,'metal',2)
    c.collection('Sydney / Podium glazed concourse')
    for x in [-52+i*4 for i in range(27)]:frame(c,'Podium south glass',(x,-85,3),3.8,4.5)
    for side in (-1,1):
        for y in [-65+i*5 for i in range(25)]:frame(c,'Podium side glass',(side*57,y,3),4.8,4.5,'x')
    return {'features':['Two main paired shell sequences and smaller restaurant shells','Analytic common-sphere roof surfaces with thickness','Radiating precast rib and panel seam geometry','Folded foyer glazing and mullions','Monumental podium steps','Selected auditorium floors, stages and raked seating'],
            'dimensions':{'podiumApproxM':[123,184,6],'sphereRadiusModelM':75,'status':'common-sphere-radius-documented-boundaries-and-local-size-estimated'},
            'camera':{'location':[210,-143,92],'target':[0,0,22]},
            'notes':['The official 2017 Conservation Management Plan, pages 26–27, documents the spherical fan construction and 246 ft common radius (approximately 75 m).','Shell boundary angles, shell spacing, podium outline and seating are reconstructive approximations informed by the official east elevation; no original Yellow Book coordinates were imported.','The model includes selected auditorium geometry, not all back-of-house rooms or acoustic construction.']}


def loft_lobe(c,name,cx,cy,width,depth,height,angle=0,lean=0,phase=0,mat='metal'):
    """Twisted rounded-rectangle gallery envelopes with flaring titanium walls.

    Museum riverfront photographs show flared, folded petal walls, not tapered
    cones.  Distinct widths, heights, twist and non-horizontal cornices give the
    central tower, side petals and long east gallery their different silhouettes.
    """
    n=64;layers=24;verts=[];ca,sa=math.cos(angle),math.sin(angle)
    def pt(a,t,inner=False):
        taper=.84-.16*math.sin(t*math.pi)+.24*t
        rx=width*.5*taper-(.23 if inner else 0);ry=depth*.5*taper-(.23 if inner else 0)
        aa=a+.14*math.sin(phase)*t
        co,si=math.cos(aa),math.sin(aa)
        x=rx*math.copysign(abs(co)**.65,co)+lean*(t*t-.18*math.sin(t*TAU))
        y=ry*math.copysign(abs(si)**.7,si)+depth*.1*math.sin(t*math.pi+phase)*t
        z=height*t+height*.11*math.sin(a+phase)*t**3+height*.045*math.cos(3*a-phase)*t**5
        return (cx+x*ca-y*sa,cy+x*sa+y*ca,z)
    for inside in (False,True):
        for layer in range(layers+1):verts += [pt(TAU*i/n,layer/layers,inside) for i in range(n)]
    chunk=n*(layers+1);faces=[]
    for k in range(layers):
        for i in range(n):
            j=(i+1)%n;f=(k*n+i,k*n+j,(k+1)*n+j,(k+1)*n+i);faces.append(f)
            faces.append(tuple(chunk+v for v in reversed(f)))
    for layer in (0,layers):
        for i in range(n):
            j=(i+1)%n;a=layer*n+i;b=layer*n+j;faces.append((a,b,b+chunk,a+chunk))
    obj=mesh(c,name+' titanium petal wall',verts,faces,mat,'titanium_curved_envelope')
    for polygon in obj.data.polygons:polygon.use_smooth=True
    roof=[pt(TAU*i/n,1) for i in range(n)]
    # A shallow folded gallery roof keeps the crown broad; no pointed cone cap.
    centre=(cx+lean*ca,cy+lean*sa,height*.96)
    mesh(c,name+' folded gallery roof',roof+[centre],[(i,(i+1)%n,n) for i in range(n)],mat,'titanium_curved_roof')
    for i in range(0,n,2):strip(c,name+' vertical titanium seam',[pt(TAU*i/n,k/32) for k in range(33)],.024,'steel','titanium_panel_joint')
    rows=max(18,round(height/.85))
    for k in range(1,rows):strip(c,name+' horizontal titanium seam',[pt(TAU*i/80,k/rows) for i in range(81)],.02,'steel','titanium_panel_joint')
    return obj


def bilbao_curved_ribbon(c,mat):
    """The river-facing concave titanium flank beside the glazed atrium."""
    n=30;m=18
    def pt(u,t,offset=0):
        width=12+5*t
        x=18+5*math.sin(t*math.pi)+u*width*.5
        y=34-15*t-4*math.sin(t*math.pi)+u*u*3+offset
        z=40*t+1.5*u*t*t
        return (x,y,z)
    verts=[pt(-1+2*j/m,i/n) for i in range(n+1) for j in range(m+1)]
    chunk=len(verts);verts += [pt(-1+2*j/m,i/n,-.3) for i in range(n+1) for j in range(m+1)]
    faces=[]
    for i in range(n):
        for j in range(m):
            a=i*(m+1)+j;f=(a,a+1,a+m+2,a+m+1);faces += [f,tuple(chunk+k for k in reversed(f))]
    for j in range(m):
        a=n*(m+1)+j;faces.append((a,a+1,a+1+chunk,a+chunk))
    for i in range(n):
        for j in (0,m):
            a=i*(m+1)+j;b=(i+1)*(m+1)+j;faces.append((a,b,b+chunk,a+chunk))
    ob=mesh(c,'River-facing concave titanium flank',verts,faces,mat,'atrium_titanium_flank')
    for poly in ob.data.polygons:poly.use_smooth=True
    for j in range(m+1):strip(c,'Flank vertical panel joint',[pt(-1+2*j/m,i/n,.018) for i in range(n+1)],.022,'steel','titanium_panel_joint')
    for i in range(1,47):strip(c,'Flank horizontal panel joint',[pt(-1+2*j/m,i/47,.018) for j in range(m+1)],.018,'steel','titanium_panel_joint')


def guggenheim_bilbao(c):
    titanium=material(c,'Bilbao titanium',(.56,.54,.47),.38,.72)
    limestone=material(c,'Bilbao limestone',(.62,.54,.39),.86)
    c.collection('Bilbao / Riverfront and stepped public approach')
    box(c,'Nervion river strip',(0,71,-.5),(240,55,.18),'water','river_setting')
    box(c,'River promenade',(0,39,.1),(218,18,.3),'paving','river_promenade')
    box(c,'Museum approach',(0,-34,.1),(165,60,.3),'paving','public_approach')
    for i in range(16):box(c,'Entry descending steps',(-16,-42+i*.6,3.2-i*.18),(27,.62,.18),'stone','entry_steps')
    c.collection('Bilbao / Orthogonal limestone galleries')
    for idx,(x,y,w,d,h) in enumerate([(-48,-13,28,38,19),(-24,-25,22,32,25),(1,-27,24,24,17),(42,-20,25,22,17)]):
        rect_shell(c,'Limestone gallery '+str(idx),(x,y),w,d,0,h,limestone,.45)
        box(c,'Limestone gallery roof',(x,y,h),(w,d,.35),limestone,'gallery_roof')
        for z in (0,7.6,15.2):
            if z<h:box(c,'Gallery floor',(x,y,z),(w-.5,d-.5,.3),'stone','gallery_floor')
        for side in (-1,1):
            for z in range(1,int(h),2):box(c,'Limestone bed joint',(x,y+side*(d/2+.02),z),(w,.025,.026),'stone','limestone_panel_joint')
        for j in range(4):frame(c,'Gallery strip glazing',(x-w/2+(j+.5)*w/4,y-d/2-.24,h-2),w/4-.25,2.4)
    c.collection('Bilbao / Sculpted titanium volumes')
    params=[(-49,13,27,25,21,-.2,2,.4),(-28,19,28,25,29,-.25,-3,.7),(-10,3,22,19,46,-.2,-3,1.7),(-5,17,24,19,37,.3,-3,.3),(21,6,25,23,36,.35,3,1.2),(39,13,28,27,26,-.15,4,.8),(66,11,62,27,19,-.08,3,1.8)]
    for i,p in enumerate(params):loft_lobe(c,'Titanium volume '+str(i+1),*p,mat=titanium)
    c.collection('Bilbao / Atrium glass and bridges')
    pts=[(-15,-4),(-14,18),(-9,31),(10,29),(16,4),(7,-13),(-6,-15)]
    heights=[32,31,29,32,38,39,37]
    for i in range(len(pts)):
        j=(i+1)%len(pts);a=pts[i];b=pts[j]
        verts=[(*a,0),(*b,0),(*b,heights[j]),(*a,heights[i])]
        mesh(c,'Atrium curtain glass',verts,[(0,1,2,3)],'glass','atrium_glazing')
        for k in range(7):
            t=k/6;x=a[0]+(b[0]-a[0])*t;y=a[1]+(b[1]-a[1])*t;h=heights[i]+(heights[j]-heights[i])*t
            beam(c,'Atrium steel mullion',(x,y,0),(x,y,h),.11,'white','atrium_glazing_frame')
        for z in (7.6,15.2,23):beam(c,'Atrium horizontal mullion',(*a,z),(*b,z),.08,'white','atrium_glazing_frame')
    sky=[(*xy,h) for xy,h in zip(pts,heights)]+[(0,1,43)]
    mesh(c,'Atrium skylight',sky,[(i,(i+1)%len(pts),len(pts)) for i in range(len(pts))],'glass','atrium_skylight')
    for z in (7.6,15.2):
        n=48;v=[]
        for zz in (z,z+.3):
            for r in (8.3,11.3):v.extend([(r*math.cos(i*TAU/n),r*math.sin(i*TAU/n),zz) for i in range(n)])
        f=[]
        for i in range(n):
            j=(i+1)%n;f.extend([(i,j,n+j,n+i),(2*n+i,3*n+i,3*n+j,2*n+j),(i,2*n+i,2*n+j,j),(n+i,n+j,3*n+j,3*n+i)])
        mesh(c,'Curved atrium walkway',v,f,'stone','atrium_walkway')
        strip(c,'Curved walkway rail',[(8.3*math.cos(i*TAU/n),8.3*math.sin(i*TAU/n),z+1.3) for i in range(n+1)],.055,'metal','atrium_guardrail')
    for x in (-5,5):
        tag(c.cylinder('Glass lift shaft',(x,0,13),1,26,'glass',20),'atrium_lift')
        for side in (-1,1):beam(c,'Lift guide',(x+side*.9,0,0),(x+side*.9,0,27),.09,'metal','lift_structure')
    c.collection('Bilbao / River-facing titanium flank and canopy')
    bilbao_curved_ribbon(c,titanium)
    # The curved river terrace canopy is supported on its conspicuous single pier.
    canopy=[];nx=24;ny=12
    for j in range(ny+1):
        y=28+j*18/ny
        for i in range(nx+1):
            x=-21+i*38/nx;z=25.2+3.6*math.sin(i*math.pi/nx)-.7*j/ny
            canopy.append((x,y,z))
    mesh(c,'River terrace curved canopy',canopy,[(j*(nx+1)+i,j*(nx+1)+i+1,(j+1)*(nx+1)+i+1,(j+1)*(nx+1)+i) for j in range(ny) for i in range(nx)],titanium,'river_terrace_canopy')
    tag(c.cylinder('Canopy round concrete pier',(-3,38,12.7),.7,25.4,'stone',24),'canopy_support')
    for x in (-18,-10,-2,6,14):beam(c,'Canopy branching support',(-3,38,21),(x,38,26.3),.11,'steel','canopy_structure')
    for y in (30,36,42):
        strip(c,'Canopy transverse rib',[(x,y,25.0+3.6*math.sin((x+21)*math.pi/38)-.7*(y-28)/18) for x in [-21+i*38/24 for i in range(25)]],.12,'steel','canopy_structure')
    c.collection('Bilbao / Bridge context and river gallery floor')
    box(c,'Long river gallery floor',(55,13,.25),(75,22,.5),'stone','large_gallery_floor')
    box(c,'La Salve bridge deck',(103,5,22),(10,153,2),'concrete','context_bridge')
    for y in (-54,50):box(c,'Bridge pier',(103,y,10.5),(4,5,21),'concrete','context_bridge')
    return {'features':['Distinct asymmetric titanium-clad curved volumes','Modeled titanium panel seams','Orthogonal limestone gallery wings','Tall faceted glazed atrium and skylight','Three-level organization and curved atrium walkways','Glass lift shafts','River terrace curved canopy and concave titanium flank','Riverfront promenade and La Salve context'],
            'dimensions':{'approxEnvelopeM':[164,86,48],'status':'proportional-reconstruction-estimate'},
            'camera':{'location':[133,189,82],'target':[7,8,19]},
            'notes':['The official museum confirms titanium/limestone/glass, the atrium and three levels; three official riverfront/detail photographs were reviewed to reconstruct the flared titanium walls and canopy.','Freeform surfaces, exact building boundary, atrium heights and gallery arrangement are hand-constructed visual approximations, not Gehry/CATIA production surfaces.','The art installations and exact bridge artwork are intentionally not reproduced.']}


def sendai_mediatheque(c):
    c.collection('Sendai / Perforated horizontal plates')
    tubes=[(-19,-18,3.1),(-6,-17,1.3),(9,-18,1.5),(20,-16,2.9),(-17,-4,1.5),(-3,-2,2.1),(14,-3,1.4),(-20,13,2.5),(-8,15,1.45),(5,14,1.7),(18,17,3.5),(0,5,1.1),(20,6,1.2)]
    levels=[0,5.1,9.2,13.3,17.4,22.7,28.2,35.3]
    for li,z in enumerate(levels):
        slab=box(c,'Thin plate '+str(li),(0,0,z),(50,50,.4),'white','perforated_floor_plate')
        slab.data=slab.data.copy()
        bpy.context.view_layer.objects.active=slab;slab.select_set(True)
        bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
        for ti,(x,y,r) in enumerate(tubes):
            cutter=c.cylinder('Temporary shaft cutter',(x,y,z),r*1.22,1.2,'concrete',20)
            mod=slab.modifiers.new('Tube opening '+str(ti+1),'BOOLEAN');mod.operation='DIFFERENCE';mod.solver='EXACT';mod.object=cutter
            bpy.context.view_layer.objects.active=slab
            bpy.ops.object.modifier_apply(modifier=mod.name)
            bpy.data.objects.remove(cutter,do_unlink=True)
        slab.select_set(False);slab['through_opening_count']=13
    c.collection('Sendai / Thirteen variable lattice tubes')
    for ti,(x,y,r) in enumerate(tubes):
        n=10 if r<2 else 14;segments=14
        def pt(k,a):
            t=k/segments;rx=r*(1+.12*math.sin(t*TAU+ti*.4))
            return (x+.55*math.sin(t*math.pi+ti)+rx*math.cos(a+t*.18),y+.45*math.sin(t*TAU+ti*.7)+rx*math.sin(a+t*.18),t*35.3)
        for j in range(n):
            a=j*TAU/n
            for k in range(segments):
                o=beam(c,'Tube %02d lattice column'%(ti+1),pt(k,a),pt(k+1,a),.095 if r<2 else .13,'white','lattice_tube')
                o['tube_number']=ti+1
                beam(c,'Tube %02d diagonal'%(ti+1),pt(k,a),pt(k+1,a+TAU/n),.055,'white','tube_diagonal')
        for k in range(segments+1):
            strip(c,'Tube %02d ring'%(ti+1),[pt(k,j*TAU/n) for j in range(n+1)],.075,'white','tube_ring')
        ring_wall(c,'Tube skylight curb',x,y,r*1.08,35.5,.99,.12,mat='white',segments=24)
        if ti in (0,3,10):
            for i in range(112):
                a=i*TAU/24;rr=min(r*.65,1.6);z=.3+i*34.7/112
                xy=[(x+s*math.cos(t),y+s*math.sin(t)) for s,t in [(rr-.75,a),(rr,a),(rr,a+.25),(rr-.75,a+.25)]]
                tag(c.slab_polygon('Tube spiral circulation',xy,z,.12,'metal'),'tube_stair')
        elif ti in (5,7):
            tag(c.cylinder('Tube glazed lift shaft',(x,y,17.5),r*.53,35,'glass',16),'tube_lift')
    c.collection('Sendai / South double skin and side glazing')
    for side in (-1,1):
        for x in [-24+i*2 for i in range(25)]:
            for z0,z1 in zip(levels,levels[1:]):frame(c,'Front and back curtain-wall cell',(x,side*25,z0+(z1-z0)/2),1.95,z1-z0-.15)
        for y in [-24+i*2 for i in range(25)]:
            for z0,z1 in zip(levels,levels[1:]):frame(c,'Side curtain-wall cell',(side*25,y,z0+(z1-z0)/2),1.95,z1-z0-.15,'x')
    for x in [-24+i*2 for i in range(25)]:
        box(c,'South outer glass skin',(x,-25.45,17.6),(1.96,.025,35.2),'glass','double_skin_facade')
        beam(c,'South outer skin vertical cable',(x,-25.48,.2),(x,-25.48,35.3),.025,'metal','double_skin_support')
    c.collection('Sendai / Library, gallery and civic floor use')
    def clear(x,y):return all(math.hypot(x-a,y-b)>r*1.4+2 for a,b,r in tubes)
    for z in (9.4,13.5):
        for x in (-16,-9,-2,5,12,19):
            for y in (-9,0,9):
                if clear(x,y):furniture(c,'Library shelving',x,y,z,'shelf',1.4)
        for x in (-15,-7,1,9,17):
            if clear(x,-20):furniture(c,'Window reading table',x,-20,z,scale=1.2)
    for z in (17.6,22.9):
        for x,y in [(-10,3),(5,-8),(5,18),(-15,-10)]:
            if clear(x,y):box(c,'Movable gallery panel',(x,y,z+1.6),(5,.15,3.2),'white','gallery_partition')
    for x,y in [(-11,-10),(6,7),(11,17)]:
        if clear(x,y):furniture(c,'Ground public table',x,y,.25,scale=1.3)
    c.collection('Sendai / Street edge')
    box(c,'Public sidewalk',(0,-30,-.16),(64,9,.25),'paving','urban_sidewalk')
    return {'features':['Thirteen variable steel lattice tubes','Seven inhabited levels with actual tube holes through plates','Spiral stairs and lifts inside selected tubes','South double-skin glass facade','Independent side curtain walls','Library shelves, public tables and gallery partitions'],
            'dimensions':{'sideApproxM':50,'officialMaximumHeightM':36.49,'aboveGroundFloors':7,'tubeCount':13,'status':'official-envelope-and-system-local-layout-estimated'},
            'camera':{'location':[84,-99,61],'target':[0,0,17]},
            'notes':['The operator confirms 13 tubes, seven above-ground floors, 36.49 m maximum height and the double skin. The approximately 50 m sides occur in the 1996 design archive.','Tube positions, lattice paths, exact level elevations and furniture layout are reconstructed estimates; basement rooms are omitted.']}


BUILDERS = {
    'villa-savoye': villa_savoye,
    'fallingwater': fallingwater,
    'unite-marseille': unite_marseille,
    'sesc-pompeia': sesc_pompeia,
    'centre-pompidou': centre_pompidou,
    'sydney-opera-house': sydney_opera_house,
    'guggenheim-bilbao': guggenheim_bilbao,
    'sendai-mediatheque': sendai_mediatheque,
}

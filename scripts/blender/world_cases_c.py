"""Eight individually authored, source-informed architectural reconstructions.

These are editable research models, not surveyed/as-built BIM. Published anchors
and the estimated/omitted parts are recorded in docs/world-case-sources-c.json.
Geometry is built afresh; no third-party mesh, photograph or drawing is embedded.
"""
import math
import random
import bpy
from mathutils import Vector

TAU = math.tau


def tagged(obj, feature):
    if isinstance(obj, (list, tuple)):
        for item in obj:
            item['feature'] = feature
    else:
        obj['feature'] = feature
    return obj


def box(c, name, loc, size, mat='concrete', feature='architectural_component'):
    return tagged(c.box(name, loc, size, mat), feature)


def box_beam(c, name, a, b, width, depth=None, mat='metal', feature='structural_member'):
    a, b = Vector(a), Vector(b)
    direction = b-a
    obj = box(c, name, (a+b)/2, (width, depth or width, direction.length), mat, feature)
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = direction.to_track_quat('Z', 'Y')
    return obj


def rotated_box(c, name, center, size, angle, mat='white', feature='architectural_component'):
    obj = box(c, name, center, size, mat, feature)
    obj.rotation_euler.z = angle
    return obj


def rotated_point(x, y, z, a, offset=(0, 0)):
    return (offset[0]+x*math.cos(a)-y*math.sin(a),
            offset[1]+x*math.sin(a)+y*math.cos(a), z)


def ring(c, name, rx, ry, inner_rx, inner_ry, z, thickness, mat='concrete', segments=96, feature='ring_slab'):
    verts = [(ax*math.cos(TAU*i/segments), ay*math.sin(TAU*i/segments), h)
             for h in (z, z+thickness) for ax, ay in ((rx, ry), (inner_rx, inner_ry))
             for i in range(segments)]
    def at(top, inner, i): return (top*2+inner)*segments+i%segments
    faces = []
    for i in range(segments):
        j=i+1
        faces.extend([(at(0,0,i),at(0,0,j),at(1,0,j),at(1,0,i)),
                      (at(0,1,i),at(1,1,i),at(1,1,j),at(0,1,j)),
                      (at(1,0,i),at(1,0,j),at(1,1,j),at(1,1,i)),
                      (at(0,0,i),at(0,1,i),at(0,1,j),at(0,0,j))])
    return tagged(c.mesh(name, verts, faces, mat), feature)


def surface(c, name, fn, nu, nv, mat, thickness=0, feature='curved_shell'):
    """A gridded surface; an optional vertical offset forms a closed thin shell."""
    verts=[fn(i/nu,j/nv) for i in range(nu+1) for j in range(nv+1)]
    faces=[]
    def ix(i,j):return i*(nv+1)+j
    for i in range(nu):
        for j in range(nv):faces.append((ix(i,j),ix(i+1,j),ix(i+1,j+1),ix(i,j+1)))
    if thickness:
        n=len(verts);verts += [(x,y,z-thickness) for x,y,z in verts]
        faces += [tuple(v+n for v in reversed(f)) for f in list(faces)]
        edges=[(ix(i,0),ix(i+1,0)) for i in range(nu)]
        edges += [(ix(nu,j),ix(nu,j+1)) for j in range(nv)]
        edges += [(ix(i+1,nv),ix(i,nv)) for i in range(nu)]
        edges += [(ix(0,j+1),ix(0,j)) for j in range(nv)]
        faces += [(a,a+n,b+n,b) for a,b in edges]
    obj=tagged(c.mesh(name,verts,faces,mat),feature)
    for poly in obj.data.polygons:poly.use_smooth=True
    return obj


def arc_wall(c, name, center, ri, ro, z, height, a0=0, a1=TAU, mat='stone', segments=48, feature='curved_wall'):
    verts=[]
    for h in (z,z+height):
        for r in (ri,ro):
            for i in range(segments+1):
                a=a0+(a1-a0)*i/segments
                verts.append((center[0]+r*math.cos(a),center[1]+r*math.sin(a),h))
    n=segments+1
    def ix(h,r,i):return (h*2+r)*n+i
    faces=[]
    for i in range(segments):
        faces.extend([(ix(0,0,i),ix(1,0,i),ix(1,0,i+1),ix(0,0,i+1)),
                      (ix(0,1,i),ix(0,1,i+1),ix(1,1,i+1),ix(1,1,i)),
                      (ix(1,0,i),ix(1,1,i),ix(1,1,i+1),ix(1,0,i+1)),
                      (ix(0,0,i),ix(0,0,i+1),ix(0,1,i+1),ix(0,1,i))])
    faces += [(ix(0,0,0),ix(0,1,0),ix(1,1,0),ix(1,0,0)),
              (ix(0,0,segments),ix(1,0,segments),ix(1,1,segments),ix(0,1,segments))]
    return tagged(c.mesh(name,verts,faces,mat),feature)


def barrel(c,name,x,y,width,length,z,height,mat='stone',feature='barrel_vault'):
    return surface(c,name,lambda u,v:(x+width*.5*math.cos(math.pi*u),y+(v-.5)*length,z+height*math.sin(math.pi*u)),32,4,mat,.28,feature)


def palm(c,name,x,y,height=9):
    tagged(c.beam(name+' / trunk',(x,y,0),(x+.3,y,height),.19,'wood'),'landscape')
    for j in range(9):
        a=j*TAU/9
        p0=(x+.3,y,height);p1=(x+math.cos(a)*2.4,y+math.sin(a)*2.4,height+.8)
        p2=(x+math.cos(a)*4.5,y+math.sin(a)*4.5,height-1.8)
        verts=[p0,(p1[0]-.55*math.sin(a),p1[1]+.55*math.cos(a),p1[2]),p2,
               (p1[0]+.55*math.sin(a),p1[1]-.55*math.cos(a),p1[2])]
        tagged(c.mesh(name+' / frond',verts,[(0,1,2),(0,2,3)],'leaf'),'landscape')


def paimio(c):
    """1933 arrangement: long ward wing, exposed sun terraces, angled commons."""
    c.collection('Paimio / wards and roof terrace')
    length=92;depth=12;fh=3.45;levels=7
    # Perimeter walls are built around the room windows, never behind the glass.
    for level in range(levels):
        z=level*fh
        box(c,f'Ward slab {level+1}',(0,0,z+.16),(length,depth,.32),'white','ward_floor')
        for y in (-depth/2,depth/2):
            box(c,f'Ward sill {level} {y}',(0,y,z+.72),(length,.28,.85),'white','perforated_facade')
            box(c,f'Ward lintel {level} {y}',(0,y,z+3.12),(length,.28,.66),'white','perforated_facade')
            for j in range(24):
                x=-length/2+(j+.5)*length/24
                box(c,'Window pier',(x-length/48,y,z+1.95),(.25,.3,1.55),'white','perforated_facade')
                tagged(c.window('Patient room window',(x,y,z+1.98),3.3,1.65),'ward_window')
        for x in (-length/2,length/2):box(c,'Ward end wall',(x,0,z+1.9),(.3,depth,3.15),'white','ward_wall')
        # Single-loaded corridor and repeated patient-room boundaries are estimates.
        room_width=length/24
        for j in range(24):
            mid=-length/2+(j+.5)*room_width
            # A real doorway gap in every estimated corridor partition.
            box(c,'Patient doorway lintel',(mid,2.1,z+2.95),(room_width,.18,.65),'white','estimated_partition')
            for sign in (-1,1):
                width=(room_width-.95)/2
                box(c,'Patient doorway jamb wall',(mid+sign*(.475+width/2),2.1,z+1.42),(width,.18,2.4),'white','estimated_partition')
        for j in range(1,24):
            x=-length/2+j*length/24
            box(c,'Patient room division',(x,-1.85,z+1.85),(.15,7.8,3.05),'white','estimated_partition')
    box(c,'Roof sun deck',(0,0,levels*fh),(length,depth,.26),'paving','roof_sun_deck')
    for y in (-6,6):
        box(c,'Roof parapet',(0,y,levels*fh+.53),(length,.18,1.06),'white','roof_sun_deck')
        for x in range(-43,44,7):
            tagged(c.beam('Roof deck column',(x,y*.6,levels*fh),(x,y*.6,levels*fh+2.6),.11,'white'),'roof_sun_deck')
    # Undulating edge of the lightweight rooftop canopy.
    surface(c,'Curved roof terrace canopy',lambda u,v:(-46+92*u,-4+8*v,levels*fh+2.75+.45*math.sin(math.pi*v)),24,8,'white',.16,'roof_sun_deck')
    c.collection('Paimio / seven open sun balconies')
    for level in range(levels):
        z=level*fh
        box(c,'Cantilever sun balcony',(54,-2,z+.2),(16,17,.4),'white','sun_balcony')
        box(c,'Balcony rear shear wall',(54,6.3,z+1.9),(16,.42,3.4),'white','sun_balcony_support')
        for x in (49,54,59):
            box(c,'Balcony single-row support',(x,1,z+1.9),(.55,.55,3.4),'white','sun_balcony_support')
        for y in (-10.4,):
            box(c,'Orange balcony rail',(54,y,z+1.16),(16,.12,.7),'terracotta','sun_balcony_rail')
        for x in (46,62):box(c,'Balcony side rail',(x,-2,z+1.16),(.12,17,.7),'terracotta','sun_balcony_rail')
    c.collection('Paimio / entrance and communal wings')
    # Museum plan establishes a non-orthogonal joining of the use-specific wings.
    angle=math.radians(34);origin=(-37,12)
    for level in range(4):
        z=level*fh
        rotated_box(c,'Communal wing floor',rotated_point(-12,0,z+.15,angle,origin),(40,13,.3),angle,'white','communal_wing')
        for side in (-6.5,6.5):
            for j in range(10):
                p=rotated_point(-30+j*3.6,side,z+2,angle,origin)
                parts=c.window('Communal glazing',p,3.05,1.8)
                # Rotate offsets as well as the frame axes around the window centre.
                pv=Vector(p)
                for obj in parts:
                    off=obj.location-pv
                    obj.location=pv+Vector((off.x*math.cos(angle)-off.y*math.sin(angle),off.x*math.sin(angle)+off.y*math.cos(angle),off.z))
                    obj.rotation_euler.z=angle
                    obj['feature']='communal_glazing'
            for zoff,height in ((.7,1.0),(3.12,.65)):
                rotated_box(c,'Communal spandrel',rotated_point(-12,side,z+zoff,angle,origin),(40,.28,height),angle,'white','communal_wing')
        for side in (-32,8):rotated_box(c,'Communal end',rotated_point(side,0,z+1.85,angle,origin),(.3,13,3.1),angle,'white','communal_wing')
    box(c,'Glazed staircase tower',(-40,8,12.3),(8,8,24.6),'glass','central_staircase')
    for z in [i*1.725 for i in range(14)]:
        box(c,'Stair landing',(-40,8,z+.15),(7.4,2,.22),'yellow','central_staircase')
    for i in range(14):
        x=-43.1+(i%2)*3.4
        for step in range(11):box(c,'Visible staircase step',(x,5.2+step*.35,i*1.725+step*.157), (2.5,.38,.15),'yellow','central_staircase')
    box(c,'Entrance canopy',(-42,-12,3.45),(20,11,.3),'white','entrance_canopy')
    for x in (-50,-35):tagged(c.cylinder('Entrance canopy column',(x,-15,1.7),.18,3.4,'white'),'entrance_canopy')
    box(c,'Service wing roof',(-64,33,7.1),(28,15,.35),'roof','service_wing')
    for z in (1.65,5.1):
        box(c,'Service floor',(-64,33,z-1.45),(28,15,.3),'white','service_wing')
        for x in range(-76,-50,4):tagged(c.window('Service window',(x,25.5,z+.4),2.8,1.7),'service_glazing')
        box(c,'Service rear',(-64,40.5,z+.2),(28,.3,3.1),'white','service_wing')
    tagged(c.cylinder('Heating plant chimney',(-78,42,14),1.25,28,'white'),'service_chimney')
    return {'features':['七层病房翼楼','真实分段开窗','七层敞开日光阳台','屋顶日光露台与弧形雨盖','斜接公共翼楼','可见楼梯与服务烟囱'],
            'dimensions':{'wardLengthEstimatedM':92,'wardDepthEstimatedM':12,'wardLevels':7,'storeyHeightEstimatedM':fh},
            'camera':{'location':[135,-145,95],'target':[-7,7,11]},
            'notes':['采用1933年开放阳台形态；后期封闭阳台和新增医疗楼不在本次范围。','翼楼角度、各房间尺度与服务翼长度由公开平面关系估算，未逐间测绘。']}


def lotus(c):
    c.collection('Lotus / ninefold podium and pools')
    tagged(c.cylinder('Prayer hall floor',(0,0,.35),17.5,.7,'stone',72),'prayer_hall')
    for i in range(5):tagged(c.cylinder('Circular stepped podium',(0,0,-.12-i*.23),36+i*.9,.25,'stone',144),'stepped_podium')
    for i in range(9):
        a=TAU*i/9
        # Curvilinear pond edges and shallow water geometry, one pool per entrance sector.
        xy=[]
        for j in range(32):
            t=TAU*j/32
            r=45+11*math.cos(t);side=8.8*math.sin(t)
            xy.append((r*math.cos(a)-side*math.sin(a),r*math.sin(a)+side*math.cos(a)))
        tagged(c.slab_polygon(f'Pool basin {i+1}',xy,-.35,.35,'stone'),'nine_pools')
        xy2=[(p[0]*.988,p[1]*.988) for p in xy]
        tagged(c.slab_polygon(f'Pool water {i+1}',xy2,.015,.04,'water'),'nine_pools')
        for j in range(7):
            p=rotated_point(29+j*.7,0,.1-j*.12,a)
            rotated_box(c,'Radial entrance stair',p,(.75,8,.15),a,'stone','nine_entrances')
    c.collection('Lotus / twenty-seven exterior marble petals')
    def leaf(name,a,kind):
        if kind=='inner':
            def fn(u,v):
                s=u;t=2*v-1;ang=a+t*(.28*(math.sin(math.pi*s)**.55)+.025)
                r=16.5-9.4*s+3.5*math.sin(math.pi*s)
                z=.7+33.6*math.sin(s*math.pi/2)-1.1*t*t*math.sin(math.pi*s)
                return r*math.cos(ang),r*math.sin(ang),z
        elif kind=='outer':
            def fn(u,v):
                s=u;t=2*v-1;ang=a+t*(.32*(math.sin(math.pi*s)**.65)+.025)
                r=25.5-13*s+4.1*math.sin(math.pi*s)
                z=.6+21.9*math.sin(s*math.pi/2)-1.4*t*t*math.sin(math.pi*s)
                return r*math.cos(ang),r*math.sin(ang),z
        else:
            def fn(u,v):
                s=u;t=2*v-1;ang=a+t*(.26*(math.sin(math.pi*s)**.58)+.025)
                r=19.8+16*s
                z=1.1+6.7*math.sin(math.pi*s)+3.2*s-1.2*t*t*math.sin(math.pi*s)
                return r*math.cos(ang),r*math.sin(ang),z
        return surface(c,name,fn,32,16,'white',.22,'external_'+kind+'_petal')
    for i in range(9):
        a=TAU*i/9
        for kind in ('inner','outer','entrance'):leaf(f'{kind.title()} leaf {i+1}',a,kind)
        # Columns sit below the inner leaf junctions; entrance is kept open.
        tagged(c.cylinder('Prayer hall radial pier',(16*math.cos(a),16*math.sin(a),4.5),.58,9,'white'),'prayer_hall_pier')
        # Radial glass screens sit between supports rather than on opaque walls.
        for j in (-1,1):
            aa=a+j*.11
            obj=box(c,'Entrance glass',(21*math.cos(aa),21*math.sin(aa),3.2),(.06,3.4,5.1),'glass','entrance_glazing')
            obj.rotation_euler.z=aa
    c.collection('Lotus / eighteen inner dome shell segments')
    for band in range(2):
        for i in range(9):
            a=TAU*(i+band*.5)/9
            def fn(u,v,a=a,band=band):
                theta=.22+(1.2-.22)*u
                phi=a+(v-.5)*TAU/9*.94
                radius=15.5-band*.6
                return radius*math.sin(theta)*math.cos(phi),radius*math.sin(theta)*math.sin(phi),15+radius*math.cos(theta)-band*.55
            surface(c,f'Interior dome leaf {band+1}-{i+1}',fn,18,12,'white',.16,'internal_dome_petal')
    c.collection('Lotus / prayer seating')
    for row in range(9):
        y=-11+row*2.3
        half=math.sqrt(max(0,14**2-y*y))
        for side in (-1,1):
            length=max(1,half-2)
            box(c,'Prayer bench',(side*(1.3+length/2),y,.55),(length,.48,.12),'wood','prayer_seating')
            box(c,'Prayer bench back',(side*(1.3+length/2),y+.24,.88),(length,.08,.52),'wood','prayer_seating')
    return {'features':['九重对称','27片独立外壳花瓣','18片独立内穹顶壳瓣','九入口与九水池','祈祷厅与长椅'],
            'dimensions':{'outerPetals':27,'internalDomePetals':18,'poolCount':9,'innerLeafPeakEstimatedM':34.3},
            'camera':{'location':[105,-125,77],'target':[0,0,12]},
            'notes':['叶片表面为依据公开形态重建的解析双曲面，未使用原结构放样数据。','UNESCO资料区分27片外瓣和18片内穹顶瓣；本模型分别保留。','场地桥、台阶和座椅位置是展示估算。']}


def birdnest(c):
    c.collection('Birds Nest / plinth and three-tier seating bowl')
    rx,ry=148,166.5
    tagged(c.cylinder('Stadium oval plinth',(0,0,-1.2),1,2.4,'paving',128),'stadium_plinth').scale=(179,196,2.4)
    box(c,'Football pitch',(0,0,.12),(68,105,.2),'grass','playing_field')
    for x in (-34,34):box(c,'Pitch side line',(x,0,.24),(.18,105,.015),'white','pitch_marking')
    for y in (-52.5,0,52.5):box(c,'Pitch cross line',(0,y,.24),(68,.18,.015),'white','pitch_marking')
    ring(c,'Running track',60,89,44,73,.18,.16,'terracotta',128,'running_track')
    for j in range(1,8):
        tagged(c.polyline('Track lane',[( (44+2*j)*math.cos(TAU*i/128),(73+2*j)*math.sin(TAU*i/128),.37) for i in range(129)],.045,'white'),'running_track')
    for tier,(startx,starty,z0,rows) in enumerate([(61,90,1,18),(84,113,18,13),(103,132,34,15)]):
        for j in range(rows):
            ring(c,f'Seating tier {tier+1} row {j+1}',startx+j*1.13+1.05,starty+j*1.13+1.05,
                 startx+j*1.13,starty+j*1.13,z0+j*.91,.35,'red',128,'seating_bowl')
        ring(c,'Concourse floor',startx+rows*1.13+3.5,starty+rows*1.13+3.5,
             startx+rows*1.13,starty+rows*1.13,z0+rows*.91,.5,'concrete',128,'concourse')
    # Broad radial aisles on the bowl surface, genuinely separate elements.
    for i in range(36):
        a=TAU*i/36
        for ri,ro,z0,z1 in ((61,81,1,17),(84,99,18,30),(103,121,34,47)):
            pts=[((ri+d)*math.cos(a+s),(ri+d+29)*math.sin(a+s),z0+(z1-z0)*d/(ro-ri)+.5)
                 for d,s in ((0,-.009),(ro-ri,-.009),(ro-ri,.009),(0,.009))]
            tagged(c.mesh('Spectator aisle',pts,[(0,1,2,3)],'paving'),'spectator_aisle')
    c.collection('Birds Nest / twenty-four main steel truss columns')
    # Highest main roof members, including their half-depth, approach the69m anchor.
    def top(a):return 54.45+11*math.cos(2*a)
    def side(a,z):
        scale=.91+.09*math.sin((z/max(1,top(a)))*math.pi/2)
        return (rx*scale*math.cos(a),ry*scale*math.sin(a),z)
    for i in range(24):
        a=TAU*i/24
        for sign in (-1,1):
            a0=a+sign*.022;a1=a+sign*.012+.055*math.sin(3*a)
            points=[side(a0+(a1-a0)*j/8,top(a)*j/8) for j in range(9)]
            for j in range(8):box_beam(c,'Main truss chord',points[j],points[j+1],1.6,1.15,'steel','main_truss_column')
        for j in range(8):
            zz=top(a)*j/8;zz1=top(a)*(j+1)/8
            box_beam(c,'Main truss lacing',side(a-.022,zz),side(a+.022,zz1),.7,.7,'steel','main_truss_column')
    c.collection('Birds Nest / interwoven facade and roof steel')
    # Rule-based diagonal ribbons recreate the interlaced visual order, not the
    # original engineered node coordinates or individual member sizing.
    for k in range(100):
        start=TAU*k/100
        direction=1 if k%2 else -1
        shift=direction*(.21+.18*((k*7)%11)/10)
        points=[side(start+shift*t/12,top(start)*t/12) for t in range(13)]
        for j in range(12):box_beam(c,'Interwoven facade box member',points[j],points[j+1],.78,1.05,'steel','interwoven_facade')
    for layer in range(4):
        points=[side(TAU*i/180,11+layer*11+4*math.sin(TAU*i/180*3+layer)) for i in range(181)]
        for j in range(180):box_beam(c,'Irregular circumferential ribbon',points[j],points[j+1],.7,1.1,'steel','interwoven_facade')
    # Open roof annulus and transversely braided box members.
    def roofpoint(a,t):
        return ((rx*(1-t)+86*t)*math.cos(a),(ry*(1-t)+117*t)*math.sin(a),top(a)+3*math.sin(math.pi*t))
    for k in range(96):
        a=TAU*k/96;shift=.21 if k%2 else -.21
        pp=[roofpoint(a+shift*j/10,j/10) for j in range(11)]
        for j in range(10):box_beam(c,'Braided roof member',pp[j],pp[j+1],.9,1.1,'steel','interwoven_roof')
    for t in (.1,.34,.6,.83,1):
        pp=[roofpoint(TAU*i/180,t) for i in range(181)]
        for j in range(180):box_beam(c,'Roof annular box member',pp[j],pp[j+1],.65,.85,'steel','interwoven_roof')
    surface(c,'Translucent roof membrane',lambda u,v:roofpoint(TAU*u,.1+.84*v),144,12,'glass',0,'roof_membrane')
    return {'features':['333×296米椭圆轮廓','24组主桁架柱','三维交织箱形外架','中央开口屋盖','三层看台与环廊','比赛场地和跑道'],
            'dimensions':{'publishedEnvelopeM':[333,296,69],'mainTrussColumns':24,'seatingTiers':3},
            'camera':{'location':[390,-440,300],'target':[0,0,27]},
            'notes':['整体轴向在模型中旋转为Y向长轴；外架节点与梁截面是规则化研究重建，未复制原结构计算模型。','屋面最高杆件外缘约69米；起伏轮廓和局部拱度属于估计。','看台逐排形态和通道是展示几何，不复原座位总数。']}


def kew(c):
    c.collection('Kew / central glass nave and lower wings')
    box(c,'Glasshouse foundation',(0,0,-.25),(110,32,.5),'stone','foundation')
    # The raised central nave and lower rounded wings are modelled separately.
    def roofbay(name,x0,x1,halfwidth,rise,wallheight,nx):
        def pt(u,v):return (x0+(x1-x0)*u,halfwidth*math.cos(math.pi*v),wallheight+rise*math.sin(math.pi*v))
        surface(c,name+' glass vault',pt,nx,20,'glass',.025,'glasshouse_glazing')
        for j in range(nx+1):
            x=x0+(x1-x0)*j/nx
            pp=[(x,halfwidth*math.cos(math.pi*i/32),wallheight+rise*math.sin(math.pi*i/32)) for i in range(33)]
            tagged(c.polyline(name+' iron rib',pp,.075,'white'),'iron_ribs')
            for side in (-1,1):
                tagged(c.beam(name+' side column',(x,side*halfwidth,.6),(x,side*halfwidth,wallheight),.075,'white'),'iron_ribs')
        for i in range(1,20):
            a=math.pi*i/20
            tagged(c.beam(name+' longitudinal glazing bar',(x0,halfwidth*math.cos(a),wallheight+rise*math.sin(a)),(x1,halfwidth*math.cos(a),wallheight+rise*math.sin(a)),.043,'white'),'glazing_bars')
        for side in (-1,1):
            for zz in (.7,2,wallheight):
                tagged(c.beam(name+' eaves rail',(x0,side*halfwidth,zz),(x1,side*halfwidth,zz),.065,'white'),'glazing_bars')
            box(c,name+' side glazing',((x0+x1)/2,side*halfwidth,(wallheight+.6)/2),(x1-x0,.035,wallheight-.6),'glass','glasshouse_glazing')
            box(c,name+' base wall',((x0+x1)/2,side*halfwidth,.35),(x1-x0,.3,.7),'stone','base_wall')
    roofbay('Central nave',-18,18,15,15.5,3.5,18)
    roofbay('East wing',18,46,8,7.2,3.1,14)
    roofbay('West wing',-46,-18,8,7.2,3.1,14)
    # Central gable glass is annular where the lower nave passes through it.
    for x in (-18,18):
        for j in range(30):
            y=-15+(j+.5)
            high=3.5+15.5*math.sqrt(max(0,1-y*y/225))
            low=3.1+7.2*math.sqrt(max(0,1-y*y/64)) if abs(y)<8 else .7
            if high>low+.2:
                box(c,'Central nave end glazing',(x,y,(high+low)/2),(.035,.97,high-low),'glass','central_nave_gable')
                tagged(c.beam('Gable iron mullion',(x,y-.5,low),(x,y-.5,high),.055,'white'),'glazing_bars')
    for sign in (-1,1):
        end=46*sign
        surface(c,'Rounded glazed end',lambda u,v,sign=sign,end=end:(end+sign*8*math.cos(math.pi*(u-.5))*math.sin(math.pi*v/2),8*math.sin(math.pi*(u-.5))*math.sin(math.pi*v/2),3.1+7.2*math.cos(math.pi*v/2)),24,16,'glass',.025,'rounded_glass_apse')
        for j in range(13):
            a=math.pi*(j/12-.5)
            pp=[(end+sign*8*math.cos(a)*math.sin(math.pi*v/32),8*math.sin(a)*math.sin(math.pi*v/32),3.1+7.2*math.cos(math.pi*v/32)) for v in range(17)]
            tagged(c.polyline('Apse iron rib',pp,.06,'white'),'iron_ribs')
        for i in range(24):
            a0=math.pi*(i/24-.5);a1=math.pi*((i+1)/24-.5)
            verts=[(end+sign*8*math.cos(a),8*math.sin(a),z) for z in (.7,3.1) for a in (a0,a1)]
            tagged(c.mesh('Apse vertical glass',verts,[(0,1,3,2)],'glass'),'rounded_glass_apse')
    c.collection('Kew / upper walkway and spiral stairs')
    for side in (-1,1):
        box(c,'Upper gallery walkway',(0,side*7.2,9),(32,1.5,.16),'metal','upper_walkway')
        for edge in (side*6.45,side*7.95):
            tagged(c.beam('Gallery handrail',(-16,edge,10.1),(16,edge,10.1),.045,'white'),'upper_walkway')
            for x in range(-16,17,2):tagged(c.beam('Gallery baluster',(x,edge,9),(x,edge,10.1),.025,'white'),'upper_walkway')
    for sx in (-13,13):
        sy=-5.4
        tagged(c.cylinder('Spiral stair central column',(sx,sy,4.5),.13,9,'white'),'spiral_stair')
        for step in range(50):
            a=step*TAU/20;zz=.18*step
            xy=[(sx+.25*math.cos(a),sy+.25*math.sin(a)),(sx+1.8*math.cos(a),sy+1.8*math.sin(a)),
                (sx+1.8*math.cos(a+.28),sy+1.8*math.sin(a+.28)),(sx+.25*math.cos(a+.28),sy+.25*math.sin(a+.28))]
            tagged(c.slab_polygon('Spiral stair tread',xy,zz,.08,'metal'),'spiral_stair')
        tagged(c.polyline('Spiral stair handrail',[(sx+1.85*math.cos(i*TAU/20),sy+1.85*math.sin(i*TAU/20),i*.18+1.0) for i in range(51)],.04,'white'),'spiral_stair')
    c.collection('Kew / planted interior and pond')
    for x in range(-42,43,7):
        for y in (-4.3,4.3):palm(c,'Tropical palm',x,y,7.8 if abs(x)>18 else 13)
    box(c,'Long central path',(0,0,.08),(104,3.2,.16),'paving','interior_path')
    pond=tagged(c.cylinder('Palm House pond',(0,-39,-.15),1,.15,'water',96),'landscape');pond.scale=(53,17,.15)
    for x in (-38,-21,0,21,38):box(c,'Parterre bed',(x,-22,.15),(13,5,.25),'grass','landscape')
    return {'features':['抬高中央玻璃大厅','低矮两翼和弧形端部','独立白色铁肋与玻璃分格','9米高廊道','两处真实螺旋楼梯','温室植物与前池'],
            'dimensions':{'publishedNominalLengthM':108,'publishedMaximumWidthM':30,'modelRoofHeightM':19,'upperWalkwayM':9},
            'camera':{'location':[115,-135,65],'target':[0,-4,7]},
            'notes':['Kew现行网页称屋顶19米，UNESCO提名资料约20米；模型采用19米。','铁肋间距、玻璃分格及植物种类布置为估算，没有复刻所有现状构件或植物。']}


def markthal(c):
    c.collection('Markthal / inhabited horseshoe arch')
    halfw=35;half_inner=24;outer_h=40;inner_h=29;half_len=60
    box(c,'Market ground floor',(0,0,-.2),(70,120,.4),'paving','market_floor')
    # Outer cladding is made cell-by-cell; glazed cells replace stone cells.
    for i in range(44):
        a0=math.pi*i/44;a1=math.pi*(i+1)/44
        for j in range(24):
            y0=-60+5*j;y1=y0+5
            glass=(j%4!=0 and i>1 and i<42 and i%4 in (1,2))
            verts=[(35*math.cos(a),y,40*math.sin(a)) for a,y in ((a0,y0),(a1,y0),(a1,y1),(a0,y1))]
            tagged(c.mesh('Apartment exterior glazing' if glass else 'Natural stone exterior panel',verts,[(0,1,2,3)],'glass' if glass else 'concrete'), 'apartment_glazing' if glass else 'stone_arch_cladding')
    # Arch end depth gives the visible solid housing section around the hall.
    for y in (-60,60):
        verts=[];faces=[]
        for i in range(65):
            a=math.pi*i/64
            verts.extend([(35*math.cos(a),y,40*math.sin(a)),(24*math.cos(a),y,29*math.sin(a))])
        for i in range(64):faces.append((i*2,i*2+1,i*2+3,i*2+2))
        tagged(c.mesh('Exposed arch housing end',verts,faces,'concrete'),'inhabited_arch')
    # Floor plates between the inner arch and the outer apartment skin.
    for level in range(1,11):
        z=level*3.55
        xo=35*math.sqrt(max(0,1-(z/40)**2));xi=24*math.sqrt(max(0,1-(z/29)**2)) if z<29 else 0
        for sign in (-1,1):
            if xo-xi>.2:box(c,'Apartment floor plate',(sign*(xo+xi)/2,0,z),(xo-xi,120,.22),'white','apartment_floor')
        for y in range(-55,56,10):
            for sign in (-1,1):
                if xo-xi>.5:box(c,'Apartment division',(sign*(xo+xi)/2,y,z+1.5),(xo-xi,.14,2.7),'white','estimated_apartment_partition')
    # Original colour composition acknowledges the hall mural without copying it.
    colors=['blue','yellow','terracotta','grass','red','white']
    for i in range(32):
        a0=math.pi*i/32;a1=math.pi*(i+1)/32
        for j in range(16):
            y0=-60+j*7.5;y1=y0+7.5
            verts=[(24*math.cos(a),y,29*math.sin(a)) for a,y in ((a0,y0),(a1,y0),(a1,y1),(a0,y1))]
            tagged(c.mesh('Abstract interior colour panel',verts,[(0,1,2,3)],colors[(i*3+j*7)%len(colors)]),'abstract_mural_replacement')
    c.collection('Markthal / transparent cable-net end facades')
    for y in (-60.08,60.08):
        # Trimmed polygonal glass front has a true arch boundary.
        verts=[(-24,y,0),(24,y,0)]+[(24*math.cos(math.pi*i/64),y,29*math.sin(math.pi*i/64)) for i in range(1,64)]
        tagged(c.mesh('Transparent end arch',verts,[tuple(range(len(verts)))],'glass'),'cable_net_glazing')
        for x in range(-22,23,3):
            height=29*math.sqrt(1-(x/24)**2)
            tagged(c.beam('Vertical pretension cable',(x,y,.1),(x,y,height),.035,'metal'),'cable_net')
        for z in range(3,29,3):
            width=24*math.sqrt(1-(z/29)**2)
            tagged(c.beam('Horizontal pretension cable',(-width,y,z),(width,y,z),.035,'metal'),'cable_net')
    c.collection('Markthal / ninety-six market stalls')
    for row in range(16):
        for col in range(6):
            x=-19+col*7.6;y=-53+row*7.05
            box(c,'Market stall counter',(x,y,.65),(4.6,3.2,1.3),'white','market_stall')
            box(c,'Stall awning',(x,y,2.8),(4.8,3.5,.14),colors[(row+col)%6],'market_stall')
            for dx in (-2.1,2.1):box(c,'Stall canopy post',(x+dx,y+1.4,1.75),(.08,.08,2.1),'metal','market_stall')
            box(c,'Produce tray',(x,y,1.36),(3.8,2.3,.15),colors[(row+col+2)%6],'market_stall')
    return {'features':['120×70×40米拱形住宅体','可穿越的中央市场空间','独立住宅楼板与玻璃开口','两端透明拉索玻璃幕墙','96个市场摊位','原创建筑色板内衬'],
            'dimensions':{'publishedEnvelopeM':[120,70,40],'marketStalls':96,'modelApartmentFloorPlates':10},
            'camera':{'location':[120,-180,96],'target':[0,0,17]},
            'notes':['内部彩色面板为原创抽象替代，不复制 Cornucopia 壁画。','拱线、住宅分隔及玻璃分格是公开外形的规则化估算；没有复原228套实际套型或地下停车层。']}


def burj(c):
    c.collection('Burj Khalifa / Y-plan spiral setbacks')
    box(c,'Tower foundation podium',(0,0,-2),(180,180,4),'stone','podium')
    glazing=bpy.data.materials.new('Burj blue-silver reflective glazing')
    glazing.diffuse_color=(.32,.48,.56,1)
    glazing.use_nodes=True
    shader=glazing.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value=(.32,.48,.56,1)
    shader.inputs['Metallic'].default_value=.48
    shader.inputs['Roughness'].default_value=.2
    shader.inputs['Transmission Weight'].default_value=.28
    c.materials['burj_glazing']=glazing
    def outline(tier,points=144):
        # Three rounded-ended wings. One arm shortens at each successive tier,
        # retaining visibly discrete, upward-spiralling setbacks. The ray/capsule
        # intersection gives a genuine Y floor plate instead of a tapered cone.
        core=max(5.2,18-1.6*(tier//3))
        result=[]
        for k in range(points):
            a=TAU*k/points
            best=core
            for wing in range(3):
                retreats=max(0,(tier+2-wing)//3)
                length=max(2.4,54-retreats*6.3)
                half_width=max(4.4,16-retreats*1.45)
                ca=math.cos(a-wing*TAU/3);sa=math.sin(a-wing*TAU/3)
                if ca>0:
                    best=max(best,min(length/ca,half_width/max(abs(sa),1e-8)))
                    discriminant=half_width**2-length**2*sa**2
                    if discriminant>=0:
                        best=max(best,length*ca+math.sqrt(discriminant))
            result.append((best*math.cos(a),best*math.sin(a)))
        return result
    tier_count=25;tier_height=26
    for tier in range(tier_count):
        xy=outline(tier);z=tier*tier_height
        n=len(xy)
        verts=[(x,y,zz) for zz in (z,z+tier_height) for x,y in xy]
        faces=[(j,(j+1)%n,(j+1)%n+n,j+n) for j in range(n)]
        tagged(c.mesh(f'Spiral setback glass tier {tier+1}',verts,faces,'burj_glazing'),'spiral_setback_glazing')
        tagged(c.slab_polygon('Setback terrace slab',xy,z+tier_height-.25,.25,'steel'),'setback_terrace')
        for j in range(0,n,4):
            x,y=xy[j]
            box_beam(c,'Vertical facade fin',(x,y,z),(x,y,z+tier_height),.28,.34,'steel','facade_fin')
        floor_count=7 if tier<10 else 6
        for floor in range(floor_count):
            zz=z+floor*tier_height/floor_count
            tagged(c.slab_polygon('Tower floor plate',xy,zz,.22,'concrete'),'tower_floor')
            tagged(c.polyline('Horizontal facade band',[(x,y,zz+.3) for x,y in xy+[xy[0]]],.12,'steel'),'facade_band')
        tagged(c.cylinder('Central buttressed core',(0,0,z+tier_height/2),max(2.7,12-tier*.36),tier_height,'concrete',24),'central_core')
    # Steel pinnacle rises from the remaining core; total architectural apex828m.
    c.collection('Burj Khalifa / pinnacle and spire')
    for i,(z0,z1,r0,r1) in enumerate([(650,690,7,5.7),(690,727,5.7,4.2),(727,758,4.2,3),(758,791,3,1.8),(791,818,1.8,.85),(818,828,.85,.2)]):
        verts=[(r*math.cos(TAU*k/32),r*math.sin(TAU*k/32),z) for z,r in ((z0,r0),(z1,r1)) for k in range(32)]
        faces=[(k,(k+1)%32,(k+1)%32+32,k+32) for k in range(32)]+[tuple(range(31,-1,-1)),tuple(range(32,64))]
        tagged(c.mesh('Pinnacle section',verts,faces,'steel'),'828m_spire')
    c.collection('Burj Khalifa / entrance podium and water landscape')
    for wing in range(3):
        a=wing*TAU/3
        for j in range(5):
            radius=54+j*9
            center=(radius*math.cos(a),radius*math.sin(a),6-j*.8)
            rotated_box(c,'Stepped entrance podium',center,(18,32,5.5),a,'glass','entrance_podium')
            rotated_box(c,'Podium roof', (center[0],center[1],center[2]+2.8),(18,33,.3),a,'steel','entrance_podium')
    pond=tagged(c.cylinder('Water feature',(110,-80,-.01),1,.08,'water',96),'water_landscape');pond.scale=(80,53,.08)
    for x,y in [(-90,-80),(-90,20),(80,-90),(90,40),(35,110)]:palm(c,'Podium palm',x,y,9)
    return {'features':['Y形三翼平面','逐级缩减的螺旋退台','160张可编辑楼板','玻璃表皮与竖向翼片','中央核心筒','828米尖顶'],
            'dimensions':{'publishedArchitecturalHeightM':828,'modelSetbackTiers':25,'modelFloorPlates':160},
            'camera':{'location':[1450,-1800,1040],'target':[0,0,398]},
            'notes':['828米高度和Y形退台原则来自SOM；每级轮廓、层位及幕墙模数为研究估算。','采用SOM项目事实栏160层计数建立160张楼板；该页正文另有162层表述，具体层位与统计口径未复原。','未复原酒店、住宅和办公内部装修、完整裙房及地下层。']}


def pantheon(c):
    c.collection('Pantheon / hollow rotunda and real entrance')
    inner=21.65;outer=27.9;spring=21.65
    tagged(c.cylinder('Rotunda floor',(0,0,-.15),outer,.3,'stone',128),'rotunda_floor')
    # The lower drum is a closed annular wall except for the actual entry gap.
    entrance_half=math.asin(2.45/inner)
    arc_wall(c,'Rotunda lower drum',(0,0),inner,outer,0,7.53,-math.pi/2+entrance_half,3*math.pi/2-entrance_half,'terracotta',180,'hollow_rotunda')
    arc_wall(c,'Rotunda upper drum',(0,0),inner,outer,7.53,spring-7.53,0,TAU,'terracotta',180,'hollow_rotunda')
    for z in (7.7,15.1,21.4):ring(c,'Drum stone cornice',outer+.3,outer+.3,inner-.12,inner-.12,z,.35,'stone',128,'drum_cornice')
    c.collection('Pantheon / open oculus and coffered dome')
    theta_min=math.asin(4.5/inner)
    def sphere(theta,a,r):return (r*math.sin(theta)*math.cos(a),r*math.sin(theta)*math.sin(a),spring+r*math.cos(theta))
    # Exterior shell has decreasing thickness towards the open crown.
    def outside(u,v):
        theta=theta_min+(math.pi/2-theta_min)*u;a=TAU*v
        thickness=1.35+4.9*math.sin(theta)**3
        return sphere(theta,a,inner+thickness)
    surface(c,'Continuous exterior dome',outside,48,128,'roof',0,'dome_exterior')
    # Five rings of 28 real recessed coffer panels, each inset in the inner surface.
    low=.43;high=1.38
    for row in range(5):
        t0=low+(high-low)*row/5;t1=low+(high-low)*(row+1)/5
        for j in range(28):
            a0=TAU*j/28;a1=TAU*(j+1)/28
            corners=[(t0,a0),(t0,a1),(t1,a1),(t1,a0)]
            inset=[(t0+.024,a0+.018),(t0+.024,a1-.018),(t1-.024,a1-.018),(t1-.024,a0+.018)]
            verts=[sphere(t,a,inner) for t,a in corners]+[sphere(t,a,inner+.7) for t,a in inset]
            faces=[(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)]
            tagged(c.mesh('Recessed dome coffer',verts,faces,'stone'),'dome_coffer')
    for a,b in ((theta_min,low),(high,math.pi/2)):
        surface(c,'Uncoffered inner dome band',lambda u,v,a=a,b=b:sphere(a+(b-a)*u,TAU*v,inner),12,128,'stone',0,'dome_interior')
    # Close the shell at the oculus without filling the opening.
    verts=[]
    for i in range(129):
        a=TAU*i/128
        verts.extend([sphere(theta_min,a,inner),sphere(theta_min,a,inner+1.35+4.9*math.sin(theta_min)**3)])
    tagged(c.mesh('Open oculus rim',verts,[(2*i,2*i+1,2*i+3,2*i+2) for i in range(128)],'stone'),'open_oculus')
    # Stepped rings on the exterior lower dome are actual thin annular elements.
    for j in range(6):
        z=spring+j*.75;r=math.sqrt(max(0,(inner+5.4)**2-(z-spring)**2))
        ring(c,'External dome step',r+.35,r+.35,r-.3,r-.3,z,.28,'stone',128,'exterior_dome_steps')
    c.collection('Pantheon / sixteen-column portico and pediment')
    box(c,'Portico stone podium',(0,-35.5,.12),(34.5,25,.24),'stone','portico')
    column_positions=[(-14+4*j,-45) for j in range(8)]
    column_positions += [(x,y) for y in (-38.5,-32) for x in (-14,-10,10,14)]
    for i,(x,y) in enumerate(column_positions):
        tagged(c.cylinder(f'Corinthian granite shaft {i+1}',(x,y,6.9),.73,12.1,'stone',32),'portico_column')
        tagged(c.cylinder('Column torus base',(x,y,.73),.93,.48,'stone',32),'column_base')
        tagged(c.cylinder('Capital bell',(x,y,13.05),.97,1.12,'stone',16),'corinthian_capital')
        box(c,'Capital abacus',(x,y,13.72),(2.1,2.1,.35),'stone','corinthian_capital')
        for a in range(8):
            ang=TAU*a/8
            obj=box(c,'Capital leaf',(x+.82*math.cos(ang),y+.82*math.sin(ang),13.2),(.32,.28,.85),'stone','corinthian_capital')
            obj.rotation_euler.z=ang
    box(c,'Portico entablature',(0,-38.3,14.9),(35,17.7,2.1),'stone','entablature')
    # Roof triangle with two open interior aisles below the entablature.
    verts=[(-18,-47,16),(18,-47,16),(0,-47,22),(-18,-28,16),(18,-28,16),(0,-28,22)]
    tagged(c.mesh('Triangular stone pediment',verts,[(0,1,2),(3,5,4),(0,3,4,1),(1,4,5,2),(2,5,3,0)],'stone'),'triangular_pediment')
    box(c,'Portico coffered ceiling',(0,-37,16),(31,18,.22),'wood','portico_ceiling')
    # Bronze leaves sit beside the opening, rotated open rather than sealing it.
    for sign in (-1,1):
        obj=box(c,'Open bronze entry leaf',(sign*3.1,-25.3,3.78),(2.45,.18,7.53),'metal','bronze_door')
        obj.rotation_euler.z=sign*math.radians(56)
    c.collection('Pantheon / interior marble articulation')
    for i in range(8):
        a=TAU*i/8;cx=20.5*math.cos(a);cy=20.5*math.sin(a)
        for off in (-1.6,1.6):
            x=cx-off*math.sin(a);y=cy+off*math.cos(a)
            tagged(c.cylinder('Interior aedicule column',(x,y,4),.34,7.7,'stone',24),'interior_aedicule')
        obj=box(c,'Interior aedicule lintel',(cx,cy,8.2),(4.3,.6,.65),'stone','interior_aedicule');obj.rotation_euler.z=a+math.pi/2
    for i in range(-4,5):
        for j in range(-4,5):
            x=i*4.5;y=j*4.5
            if x*x+y*y<19.7**2:
                box(c,'Marble floor square',(x,y,.025),(4.2,4.2,.04),'white' if (i+j)%2 else 'stone','marble_floor')
                if (i+j)%2==0:tagged(c.cylinder('Marble floor roundel',(x,y,.06),1.55,.03,'terracotta',32),'marble_floor')
    return {'features':['43.30米内径中空圆厅','真实开放天窗','140块凹入穹顶藻井','16根门廊柱','三角山花和开启铜门','室内柱式与石材地面'],
            'dimensions':{'publishedInteriorDiameterM':43.3,'publishedInteriorTheoreticalHeightM':43.3,'oculusDiameterM':9,'porticoColumns':16,'modelCoffers':140},
            'camera':{'location':[93,-128,78],'target':[0,-8,17]},
            'notes':['穹顶外厚度、柱头叶饰、檐部及材料纹理为研究估算。','未精确重建七座壁龛与历代祭坛、雕塑、题铭；室内柱式仅表达空间层次。']}


def gourna(c):
    """Documented public-building ensemble; not an invented entire village."""
    c.collection('New Gourna / mosque enclosure and prayer hall')
    # Mosque, theatre and khan are documented buildings; their shared display
    # positions and dimensions below are explicitly estimated, not a survey plan.
    mx,my=-31,12
    box(c,'Mosque stone floor',(mx,my,.1),(30,28,.2),'sand','mosque_floor')
    # Open courtyard enclosure uses door/arch gaps instead of a solid block.
    for x in (mx-15,mx+15):box(c,'Mosque side enclosure',(x,my,2.2),(.65,28,4.4),'sand','mosque_enclosure')
    box(c,'Mosque rear enclosure',(mx,my+14,2.2),(30,.65,4.4),'sand','mosque_enclosure')
    for x in (mx-10,mx+10):box(c,'Mosque entry wall',(x,my-14,2.2),(10,.65,4.4),'sand','mosque_enclosure')
    # Prayer hall is a hollow domed room with a genuine entrance.
    hallx,hally=mx,my+7
    for x in (hallx-7,hallx+7):box(c,'Prayer hall side',(x,hally,3.5),(.65,13.5,7),'sand','prayer_hall')
    box(c,'Prayer hall qibla wall',(hallx,hally+6.75,3.5),(14,.65,7),'sand','prayer_hall')
    for x in (hallx-5,hallx+5):box(c,'Prayer hall entry pier',(x,hally-6.75,3.5),(4,.65,7),'sand','prayer_hall')
    box(c,'Prayer hall entry lintel',(hallx,hally-6.75,6.1),(6,.65,1.8),'sand','prayer_hall')
    surface(c,'Earthen mosque dome',lambda u,v:(hallx+7*math.sin(math.pi*u/2)*math.cos(TAU*v),hally+7*math.sin(math.pi*u/2)*math.sin(TAU*v),7+5.8*math.cos(math.pi*u/2)),24,64,'sand',.35,'mosque_dome')
    # Courtyard arcades, barrel-vaulted roofs, with actual open bay spaces.
    for side in (-1,1):
        x=mx+side*10.6
        barrel(c,'Mosque side vault',x,my-3,6,15,4.2,2,'sand','earthen_vault')
        for j in range(5):box(c,'Arcade pier',(x-side*2.8,my-9+j*3,2),( .75,.75,4),'sand','courtyard_arcade')
    # Square base, octagonal shaft and open balcony of the minaret.
    minx,miny=mx+11,my+10
    box(c,'Minaret square base',(minx,miny,5),(4.6,4.6,10),'sand','minaret')
    tagged(c.cylinder('Minaret octagonal shaft',(minx,miny,13.1),1.8,6.2,'sand',8),'minaret')
    ring(c,'Minaret balcony',2.5,2.5,1.4,1.4,16,.3,'sand',32,'minaret').location=(minx,miny,0)
    for k in range(8):
        a=TAU*k/8
        tagged(c.beam('Minaret balcony column',(minx+2*math.cos(a),miny+2*math.sin(a),16.3),(minx+2*math.cos(a),miny+2*math.sin(a),18.4),.13,'sand'),'minaret')
    tagged(c.cylinder('Minaret cap',(minx,miny,18.6),2.3,.4,'sand',8),'minaret')
    c.collection('New Gourna / khan courtyard and vaulted rooms')
    kx,ky=22,19
    box(c,'Khan courtyard paving',(kx,ky,.05),(34,31,.1),'sand','khan_courtyard')
    # Four perimeter ranges enclose a real sky-open court.
    for sign in (-1,1):
        for j in range(6):
            x=kx-12.5+j*5;y=ky+sign*11
            barrel(c,'Khan vaulted room',x,y,4.8,8,4.0,2.1,'sand','khan_vault')
            for xx in (x-2.4,x+2.4):box(c,'Khan room side',(xx,y,2),(.3,8,4),'sand','khan_wall')
            box(c,'Khan outer wall',(x,y+sign*4,2),(4.8,.4,4),'sand','khan_wall')
            # Doorway is left between two actual jamb walls.
            for dx in (-1.65,1.65):box(c,'Khan entry jamb',(x+dx,y-sign*4,2),(1.5,.35,4),'sand','khan_doorway')
            box(c,'Khan entry lintel',(x,y-sign*4,3.6),(1.8,.35,.8),'sand','khan_doorway')
    for side in (-1,1):
        x=kx+side*15
        for j in range(4):
            y=ky-5.4+j*3.6
            box(c,'Khan side-room pier',(x,y,2),(4,.5,4),'sand','khan_wall')
        barrel(c,'Khan side arcade vault',x,ky,4,14.4,4,1.8,'sand','khan_vault')
        box(c,'Khan side exterior',(x+side*2,ky,2),(.4,14.4,4),'sand','khan_wall')
    c.collection('New Gourna / open-air theatre')
    tx,ty=15,-29
    for row in range(9):
        radius=8+row*.85
        arc_wall(c,'Theatre earthen seating',(tx,ty),radius,radius+.78,row*.36,.34,0,math.pi,'sand',48,'theatre_seating')
    box(c,'Theatre stage',(tx,ty-4,.25),(16,8,.5),'sand','theatre_stage')
    box(c,'Theatre rear stage wall',(tx,ty-8,3.5),(20,.6,7),'sand','theatre_wall')
    for sign in (-1,1):
        barrel(c,'Theatre side vault',tx+sign*12,ty-4,6,13,4,2.5,'sand','theatre_vault')
        box(c,'Theatre side enclosure',(tx+sign*15,ty-4,2),(.5,13,4),'sand','theatre_wall')
    c.collection('New Gourna / public paths and palms')
    box(c,'Shared public forecourt',(-4,-7,-.08),(92,75,.15),'sand','display_site')
    for x,y in [(-57,23),(-55,-8),(-20,-24),(48,28),(48,-8),(38,-51),(-8,37)]:palm(c,'Public-space palm',x,y,8)
    return {'features':['清真寺开放院落与拱顶祈祷厅','八角宣礼塔','Khan真实天井与桶拱房间','露天剧场阶梯看台','土色墙体和公共前场'],
            'dimensions':{'scope':'mosque-khan-theatre-ensemble','mosqueEnvelopeEstimatedM':[30,28],'khanEnvelopeEstimatedM':[34,31],'theatreSeatingRowsEstimated':9},
            'camera':{'location':[120,-155,103],'target':[-4,0,4]},
            'notes':['范围严格限于有文献支持的清真寺、Khan和剧场，未将三栋组群称为整个新古尔纳村复原。','各建筑尺寸、相对位置、房间数和构件厚度为公开资料基础上的展示估计；不是测绘总平面。','土拱形态与结构细节尚未对照完整档案逐构件复核。']}


BUILDERS = {
    'paimio-sanatorium': paimio,
    'lotus-temple': lotus,
    'beijing-national-stadium': birdnest,
    'kew-palm-house': kew,
    'markthal-rotterdam': markthal,
    'burj-khalifa': burj,
    'pantheon-rome': pantheon,
    'new-gourna': gourna,
}

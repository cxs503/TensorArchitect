"""Case-specific editable research reconstructions, group B.

Published source dimensions are recorded separately in world-case-sources-b.json.
Unpublished profiles, structural sizes, landscape and fit-out are approximations;
these are architectural study models, not surveyed or construction BIM records.
"""
import math
import bpy
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

TAU = math.tau


def tag(obj, feature):
    obj['feature'] = feature
    obj['geometry_basis'] = 'primary-source features; estimated detail dimensions'
    return obj


def material(c, key, color, rough=.7, metallic=0):
    m = bpy.data.materials.new(key)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    bs = m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = (*color, 1)
    bs.inputs['Roughness'].default_value = rough
    bs.inputs['Metallic'].default_value = metallic
    c.materials[key] = m
    return key


class Batch:
    """One editable mesh per architectural system, with disconnected solid parts."""
    def __init__(self, c, name, mat, feature):
        self.c, self.name, self.mat, self.feature = c, name, mat, feature
        self.v, self.f = [], []

    def quad(self, points):
        n = len(self.v); self.v.extend(points); self.f.append(tuple(range(n, n+len(points))))

    def box(self, loc, size):
        x,y,z=loc; a,b,d=[v/2 for v in size]; n=len(self.v)
        self.v += [(x-a,y-b,z-d),(x+a,y-b,z-d),(x+a,y+b,z-d),(x-a,y+b,z-d),
                   (x-a,y-b,z+d),(x+a,y-b,z+d),(x+a,y+b,z+d),(x-a,y+b,z+d)]
        self.f += [tuple(n+i for i in face) for face in
                   [(0,3,2,1),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)]]

    def finish(self):
        return tag(self.c.mesh(self.name,self.v,self.f,self.mat),self.feature) if self.v else None


def thick_surface(c, name, vertices, faces, thickness, mat, feature):
    """Close a surface along every actual boundary, including patio holes."""
    n=len(vertices); verts=[tuple(v) for v in vertices]+[(x,y,z-thickness) for x,y,z in vertices]
    fs=[tuple(f) for f in faces]+[tuple(i+n for i in reversed(f)) for f in faces]
    edges={}
    for face in faces:
        for a,b in zip(face,face[1:]+face[:1]):
            key=tuple(sorted((a,b)))
            if key in edges: edges[key]=None
            else: edges[key]=(a,b)
    for edge in edges.values():
        if edge is not None:
            a,b=edge;fs.append((a,b,b+n,a+n))
    return tag(c.mesh(name,verts,fs,mat),feature)


def sampled_patch(c,name,fn,nu,nv,mat,feature,thickness=.2):
    verts=[fn(i/nu,j/nv) for i in range(nu+1) for j in range(nv+1)]
    ix=lambda i,j:i*(nv+1)+j
    faces=[(ix(i,j),ix(i+1,j),ix(i+1,j+1),ix(i,j+1)) for i in range(nu) for j in range(nv)]
    return thick_surface(c,name,verts,faces,thickness,mat,feature)


def ellipse(cx,cy,rx,ry,n=64):
    return [(cx+rx*math.cos(TAU*i/n),cy+ry*math.sin(TAU*i/n)) for i in range(n)]


def sphere(c,name,center,radius,mat,feature,n=48,m=24):
    x,y,z=center;verts=[(x,y,z+radius)]
    for j in range(1,m):
        a=math.pi*j/m
        verts.extend([(x+radius*math.sin(a)*math.cos(TAU*i/n),y+radius*math.sin(a)*math.sin(TAU*i/n),z+radius*math.cos(a)) for i in range(n)])
    bottom=len(verts);verts.append((x,y,z-radius))
    faces=[(0,1+i,1+(i+1)%n) for i in range(n)]
    for j in range(m-2):
        a=1+j*n;b=a+n
        faces.extend([(a+i,b+i,b+(i+1)%n,a+(i+1)%n) for i in range(n)])
    a=1+(m-2)*n
    faces.extend([(a+i,bottom,a+(i+1)%n) for i in range(n)])
    return tag(c.mesh(name,verts,faces,mat),feature)


def flight_tube(c,cx,y0,y1,zc):
    n=64;verts=[]
    for inner in (False,True):
        for y in (y0,y1):
            rx,rz=(3.72,2.72) if inner else (3.8,2.8)
            verts.extend([(cx+rx*math.cos(TAU*i/n),y,zc+rz*math.sin(TAU*i/n)) for i in range(n)])
    faces=[]
    for i in range(n):
        j=(i+1)%n
        faces.extend([(i,n+i,n+j,j),(2*n+i,2*n+j,3*n+j,3*n+i),
                      (i,j,2*n+j,2*n+i),(n+i,3*n+i,3*n+j,n+j)])
    return tag(c.mesh('Hollow glazed flight tube',verts,faces,'glass'),'flight_tube')


def curtain(c,name,points,low,high,mat='glass',frame='metal',radius=.055):
    panels=Batch(c,name+' / glazing',mat,'glazing')
    for i,(a,b) in enumerate(zip(points,points[1:])):
        za,zb=low(*a),low(*b);ta,tb=high(*a),high(*b)
        panels.quad([(a[0],a[1],za),(b[0],b[1],zb),(b[0],b[1],tb),(a[0],a[1],ta)])
        tag(c.beam(name+' / mullion '+str(i),(a[0],a[1],za),(a[0],a[1],ta),radius,frame),'curtain_mullion')
    panels.finish()
    for fn,label in [(low,'sill'),(high,'head')]:
        tag(c.polyline(name+' / '+label,[(x,y,fn(x,y)) for x,y in points],radius,frame),'curtain_rail')


def desk_batch(c,positions,name='Reading tables',mat='wood'):
    tops=Batch(c,name+' / tops',mat,'interior_furniture')
    legs=Batch(c,name+' / supports','metal','interior_furniture')
    for x,y,z in positions:
        tops.box((x,y,z+.75),(1.6,.8,.09))
        for dx in (-.65,.65):
            for dy in (-.3,.3):legs.box((x+dx,y+dy,z+.37),(.06,.06,.74))
        for dy in (-.8,.8):
            tops.box((x,y+dy,z+.45),(.48,.48,.08));tops.box((x,y+dy*1.2,z+.75),(.48,.06,.55))
    tops.finish();legs.finish()


def palm(c,x,y,z,height=6,name='Palm'):
    tag(c.beam(name+' / trunk',(x,y,z),(x+.3,y,z+height),.16,'wood'),'landscape')
    verts=[];faces=[]
    for i in range(8):
        a=TAU*i/8;n=len(verts);dx,dy=math.cos(a),math.sin(a)
        verts.extend([(x+.3,y,z+height),(x+dx*1.7-dy*.35,y+dy*1.7+dx*.35,z+height+.55),
                      (x+dx*3,y+dy*3,z+height-.8),(x+dx*1.7+dy*.35,y+dy*1.7-dx*.35,z+height+.55)])
        faces.append((n,n+1,n+2,n+3))
    tag(c.mesh(name+' / fronds',verts,faces,'leaf'),'landscape')


def rolex_learning_center(c):
    c.collection('Rolex / continuous undulating floor and roof')
    w,d=166.,120.
    # Fourteen true perforations. Exact patio centres, contours and heights are
    # estimates; the published envelope and void count are retained.
    holes=[(-58,-35,13,10),(-23,-37,10,7),(14,-38,12,9),(56,-35,10,13),
           (-66,3,7,9),(-36,0,13,15),(2,-4,17,12),(40,2,10,8),(65,10,6,7),
           (-58,39,9,7),(-24,34,12,11),(11,34,7,7),(36,35,9,12),(63,40,6,6)]
    def inside(x,y,margin=1.):
        return any(((x-a)/(rx*margin))**2+((y-b)/(ry*margin))**2<1 for a,b,rx,ry in holes)
    def wave(x,y):
        return .85+5.2*math.exp(-((x+31)/30)**2-((y+5)/31)**2)+4.7*math.exp(-((x-46)/31)**2-((y-12)/28)**2)+1.4*math.exp(-((x+68)/24)**2-((y-36)/20)**2)
    points=[];edges=[]
    def ring(seq):
        start=len(points);points.extend(seq)
        edges.extend((start+i,start+(i+1)%len(seq)) for i in range(len(seq)))
    ring([(-83,-60),(83,-60),(83,60),(-83,60)])
    for a,b,rx,ry in holes:ring(ellipse(a,b,rx,ry,48))
    for i in range(1,55):
        for j in range(1,40):
            x=-83+i*166/55;y=-60+j*3
            if not inside(x,y,1.04):points.append((x,y))
    out=delaunay_2d_cdt([Vector(p) for p in points],edges,[],0,1e-6,False)
    xy=[tuple(v) for v in out[0]]
    faces=[tuple(f) for f in out[2] if not inside(sum(xy[i][0] for i in f)/len(f),sum(xy[i][1] for i in f)/len(f),.999)]
    thick_surface(c,'Undulating structural slab with 14 patio apertures',[(x,y,wave(x,y)) for x,y in xy],faces,.55,'concrete','undulating_floor_with_patios')
    roof=thick_surface(c,'Parallel curved white roof with 14 real openings',[(x,y,wave(x,y)+3.65) for x,y in xy],faces,.32,'white','undulating_roof_with_patios')
    roof['patio_count']=14
    c.collection('Rolex / perimeter and patio glass')
    perimeter=[]
    for a,b in [((-83,-60),(83,-60)),((83,-60),(83,60)),((83,60),(-83,60)),((-83,60),(-83,-60))]:
        count=round(math.dist(a,b)/3)
        perimeter.extend([(a[0]+(b[0]-a[0])*i/count,a[1]+(b[1]-a[1])*i/count) for i in range(count)])
    perimeter.append(perimeter[0]);curtain(c,'Outer curved-height curtain',perimeter,lambda x,y:wave(x,y)+.06,lambda x,y:wave(x,y)+3.31,'glass','white')
    for k,(a,b,rx,ry) in enumerate(holes):
        ringpoints=ellipse(a,b,rx,ry,48);ringpoints.append(ringpoints[0])
        curtain(c,'Patio '+str(k+1),ringpoints,lambda x,y:wave(x,y)+.06,lambda x,y:wave(x,y)+3.31,'glass','white',.035)
        tag(c.slab_polygon('Patio ground '+str(k+1),ellipse(a,b,rx*.95,ry*.95,48),.04,.12,'grass' if k%3==0 else 'paving'),'patio_ground')
    c.collection('Rolex / reading and library space')
    positions=[]
    for x in range(-70,75,7):
        for y in range(-48,50,7):
            if not inside(x,y,1.25):positions.append((x,y,wave(x,y)+.02))
    desk_batch(c,positions)
    shelf=Batch(c,'Open library stacks','wood','library_stacks')
    for x in range(-72,-38,5):
        for y in range(11,31,4):
            if inside(x,y,1.2):continue
            z=wave(x,y)
            for h in (.15,.65,1.15,1.65):shelf.box((x,y,z+h),(3,.45,.07))
            for dx in (-1.5,1.5):shelf.box((x+dx,y,z+.9),(.08,.45,1.8))
    shelf.finish()
    c.collection('Rolex / campus apron')
    tag(c.box('Campus paving',(0,0,-.2),(185,140,.25),'paving'),'site')
    return {'features':['14贯穿屋顶及起伏楼板的庭院','连续波状结构板','周边及庭院玻璃幕墙','开放阅览区和书架'],
            'dimensions':{'envelopeM':[166,120],'courtyards':14,'levels':1},
            'camera':{'location':[177,-162,129],'target':[0,0,3]},
            'notes':['14庭院中心与轮廓、曲面高程及家具为研究估计；并非原设计控制点。']}


def twa_flight_center(c):
    c.collection('TWA / four concrete wing shells')
    width=94.488
    for sx in (-1,1):
        for sy in (-1,1):
            def fn(u,v,sx=sx,sy=sy):
                return (sx*(.16+47.08*u)*(1-.23*v*v),sy*(.16+29.84*v)*(1-.23*u*u),
                        11+10*u*u+6*v*v-12*u*v+2.0*math.sin(math.pi*u)*math.sin(math.pi*v))
            obj=sampled_patch(c,'Wing shell '+str((sx,sy)),fn,30,22,'white','wing_shell',.65)
            obj['geometry_basis']='reconstructed shell profile; 310 ft published overall width'
    c.collection('TWA / piers and curving glazed enclosure')
    for sx in (-1,1):
        for sy in (-1,1):
            foot=(sx*17,sy*10,.4)
            tag(c.beam('Splayed concrete pier',foot,(sx*26,sy*15,12),1.15,'white'),'branching_pier')
            tag(c.beam('Splayed inner concrete pier',foot,(sx*10,sy*6,11),.8,'white'),'branching_pier')
    points=ellipse(0,0,39,23,100);points.append(points[0])
    def walltop(x,y):return 10+4.3*(abs(x)/39)**2+3.2*(abs(y)/23)**2
    curtain(c,'Sloping oval terminal curtain',points,lambda x,y:.55,walltop,'glass','metal',.10)
    tag(c.slab_polygon('Public concourse floor',ellipse(0,0,41,25,100),.2,.35,'stone'),'concourse')
    # Curved upper lounge balconies are open to the central concourse.
    for sy in (-1,1):
        outer=[(33*math.cos(t),sy*(3+17*math.sin(t))) for t in [math.pi*i/40 for i in range(41)]]
        inner=[(24*math.cos(t),sy*(3+10*math.sin(t))) for t in [math.pi*i/40 for i in range(40,-1,-1)]]
        tag(c.slab_polygon('Curving mezzanine',outer+inner,4.2,.35,'white'),'mezzanine')
        tag(c.polyline('Mezzanine balustrade',[(x,y,5.65) for x,y in inner],.11,'white'),'balustrade')
    c.collection('TWA / flight tubes')
    for sx in (-1,1):
        cx=sx*24
        for i in range(14):
            y=21+i*2.5
            ring=[(cx+3.8*math.cos(TAU*j/32),y,4+2.8*math.sin(TAU*j/32)) for j in range(33)]
            tag(c.polyline('Flight tube hoop',ring,.16,'white'),'flight_tube_frame')
        flight_tube(c,cx,21,53.5,4)
        tag(c.box('Flight tube red walkway',(cx,37,2.15),(6.5,34,.25),'red'),'flight_tube_walkway')
    c.collection('TWA / sunken lounge and arrivals')
    tag(c.slab_polygon('Sunken red lounge carpet',ellipse(0,-7,11,6,48),.56,.08,'red'),'sunken_lounge')
    seats=Batch(c,'Curving red lounge seats','red','lounge_seating')
    for i in range(36):
        a=TAU*i/36;x=11.6*math.cos(a);y=-7+6.6*math.sin(a)
        seats.box((x,y,1.05),(1.5,1.2,.6))
    seats.finish()
    for sx in (-1,1):
        for i in range(19):
            tag(c.box('Open concourse stair',(sx*(18+i*.35),-3, .55+i*.19),(.42,3.4,.2),'white'),'interior_stair')
    tag(c.box('Apron',(0,10,-.15),(125,115,.25),'paving'),'site')
    return {'features':['四片独立混凝土翼形曲面屋顶','分叉支承','曲面玻璃围护','开放夹层与红色下沉休息区','两条管状登机通道'],
            'dimensions':{'publishedRoofWidthM':width,'modelDepthM':86},
            'camera':{'location':[113,-117,67],'target':[0,8,9]},
            'notes':['复原范围为历史航站主厅与通道；新酒店楼不在本模型范围。壳体控制曲线和内部比例为估计。']}


def therme_vals(c):
    quartz=material(c,'Vals layered quartzite',(.22,.255,.255),.86)
    c.collection('Vals / pools and stone terrain')
    for x,y,w,d in [(-16.75,0,23.5,39),(17.75,0,21.5,39),(1,-12.75,12,13.5),(1,11.75,12,15.5)]:
        tag(c.box('Floor around true pool opening',(x,y,-.18),(w,d,.36),quartz),'pool_surround')
    tag(c.box('Indoor basin bottom',(1,-1,-1.5),(12,10,.3),quartz),'pool_basin')
    tag(c.box('Indoor bath water',(1,-1,.15),(12,10,.12),'water'),'indoor_pool')
    tag(c.box('Outdoor pool water',(19,-22,.0),(12,14,.12),'water'),'outdoor_pool')
    for x,y,w,d in [(19,-29,14,.6),(12,-22,.6,15),(26,-22,.6,15)]:
        tag(c.box('Outdoor basin coping',(x,y,.15),(w,d,.6),quartz),'pool_coping')
    # Unequal stone piers define occupied chambers, not one solid closed block.
    blocks=[(-24,-12,6,7),(-13,-13,7,6),(1,-13,7,5),(13,-12,5,8),(24,-10,5,10),
            (-24,1,5,7),(-13,1,8,6),(13,2,7,6),(24,6,5,8),
            (-23,13,7,6),(-12,13,7,7),(-1,13,7,7),(11,13,7,7),(23,14,7,6),(-3,6,4,4)]
    c.collection('Vals / fifteen masonry chambers and roof slabs')
    stone_lines=Batch(c,'Horizontal quartzite coursing', 'black','stone_courses')
    for i,(x,y,w,d) in enumerate(blocks):
        # Three-sided stone chamber with a real opening on its south side.
        for dx in (-w/2+.35,w/2-.35):tag(c.box('Chamber side',(x+dx,y,2.3),(.7,d,4.6),quartz),'stone_chamber')
        tag(c.box('Chamber back',(x,y+d/2-.35,2.3),(w,.7,4.6),quartz),'stone_chamber')
        tag(c.box('Stone lintel',(x,y-d/2+.25,4.1),(w,.5,1.0),quartz),'stone_lintel')
        tag(c.box('Independent roof plate '+str(i+1),(x,y,4.85),(w+2.3,d+2.3,.5),'concrete'),'separated_roof_plate')
        tag(c.box('Grass roof '+str(i+1),(x,y,5.14),(w+2.1,d+2.1,.08),'grass'),'grass_roof')
        for k in range(1,38):
            z=k*.12
            stone_lines.box((x,y+d/2+.006,z),(w,.012,.012))
            for dx in (-w/2-.006,w/2+.006):stone_lines.box((x+dx,y,z),(.012,d,.012))
        tag(c.box('Bath chamber bench',(x,y+.3,.5),(max(w-1.6,.5),.65,.5),quartz),'bath_bench')
    stone_lines.finish()
    # Low central spans cover the main pool; narrow slots remain between plates.
    for x,w in [(-6,5.8),(1,7.6),(8,5.8)]:
        tag(c.box('Pool hall roof',(x,-1,5.0),(w,12.2,.35),'concrete'),'slit_lit_pool_hall')
        tag(c.box('Pool hall turf',(x,-1,5.21),(w-.12,12,.06),'grass'),'grass_roof')
    c.collection('Vals / glazed southern openings')
    for x,w in [(-18,4),(-6,6),(8,4)]:
        c.window('Deep stone bay glazing',(x,-16.2,2.4),w,3.5,axis='y')
    c.collection('Vals / hillside and terrace')
    # A solid ground cut joins the grass roofs instead of a floating turf plate.
    hill=[(-38,18.5,5.2),(38,18.5,5.2),(48,55,12),(-48,55,12)]
    soil=material(c,'Vals hillside earth',(.19,.16,.105),.95)
    tag(c.mesh('Solid hillside ground',[(x,y,-.6) for x,y,z in hill]+hill,
               [(0,3,2,1),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)],soil),'hillside_ground')
    tag(c.mesh('Grass slope into roof',[(x,y,z+.025) for x,y,z in hill],[(0,1,2,3)],'grass'),'hillside')
    tag(c.box('South terrace',(-7,-25,-.15),(43,16,.3),'stone'),'terrace')
    for x in range(-24,9,4):
        tag(c.box('Reclining terrace bench',(x,-25,.55),(2.1,.7,.12),'wood'),'terrace_furniture')
    return {'features':['分离的石质浴室组团','石英岩横向层理','屋顶窄缝与草坡','室内外水池','南侧深窗洞及休憩露台'],
            'dimensions':{'modelEnvelopeM':[57,39,5.3],'modeledStoneChambers':15},
            'camera':{'location':[83,-91,57],'target':[0,1,3]},
            'notes':['模型尺度、15个室体的位置与池体尺寸为研究估计；未获得完整原图，未复原所有浴池或地下更衣区。']}


def bibliotheca_alexandrina(c):
    granite=material(c,'Alexandria granite',(.38,.38,.34),.85)
    c.collection('Alexandrina / sloping circular enclosure')
    r=80.;n=160
    top=lambda x,y:16+.2*y
    verts=[]
    for radius in (r,r-1.1):
        for upper in (False,True):
            verts.extend([(radius*math.cos(TAU*i/n),radius*math.sin(TAU*i/n),top(radius*math.cos(TAU*i/n),radius*math.sin(TAU*i/n)) if upper else -12) for i in range(n)])
    faces=[]
    for i in range(n):
        j=(i+1)%n;faces.extend([(i,j,n+j,n+i),(2*n+i,3*n+i,3*n+j,2*n+j),(n+i,n+j,3*n+j,3*n+i),(i,2*n+i,2*n+j,j)])
    tag(c.mesh('Granite cylindrical retaining wall',verts,faces,granite),'circular_stone_enclosure')
    # Every northlight has an actual aperture through the main roof plate.
    cells=[(x,y) for x in range(-70,71,8) for y in range(-70,71,8)
           if (abs(x)+3.5)**2+(abs(y)+3.5)**2<=76**2]
    roofpts=ellipse(0,0,r,r,n);roofedges=[(i,(i+1)%n) for i in range(n)]
    for x,y in cells:
        start=len(roofpts)
        roofpts.extend([(x-3.2,y-3),(x+3.2,y-3),(x+3.2,y+1),(x-3.2,y+1)])
        roofedges.extend((start+i,start+(i+1)%4) for i in range(4))
    triangulation=delaunay_2d_cdt([Vector(p) for p in roofpts],roofedges,[],0,1e-6,False)
    roofxy=[tuple(v) for v in triangulation[0]]
    def in_northlight(x,y):
        return any(abs(x-cx)<3.19999 and cy-2.99999<y<cy+.99999 for cx,cy in cells)
    tris=[tuple(f) for f in triangulation[2]
          if not in_northlight(sum(roofxy[i][0] for i in f)/len(f),sum(roofxy[i][1] for i in f)/len(f))]
    roof=thick_surface(c,'Inclined circular roof with northlight apertures',[(x,y,top(x,y)) for x,y in roofxy],tris,.45,'roof','inclined_disc_roof')
    roof['northlight_opening_count']=len(cells)
    c.collection('Alexandrina / north light sawtooth skylights')
    skylights=Batch(c,'North-facing skylight glass','glass','northlight_glazing')
    metal=Batch(c,'Skylight roof facets','steel','sawtooth_roof')
    ribs=Batch(c,'Skylight frame grid','white','roof_grid')
    for x,y in cells:
        z=top(x,y)
        skylights.quad([(x-3.2,y+1,z+.2),(x+3.2,y+1,z+.2),(x+3.2,y+1,z+2.5),(x-3.2,y+1,z+2.5)])
        metal.quad([(x-3.2,y-3,z-.6),(x+3.2,y-3,z-.6),(x+3.2,y+1,z+2.5),(x-3.2,y+1,z+2.5)])
        for xx in (x-3.2,x+3.2):
            metal.quad([(xx,y-3,z-.6),(xx,y+1,z+.2),(xx,y+1,z+2.5)])
        ribs.box((x,y+1,z+2.55),(6.6,.13,.13))
        ribs.box((x-3.25,y+1,z+1.35),(.12,.13,2.3));ribs.box((x+3.25,y+1,z+1.35),(.12,.13,2.3))
    skylights.finish();metal.finish();ribs.finish()
    c.collection('Alexandrina / seven stepped reading terraces')
    for level in range(7):
        y=-57+level*18;half=math.sqrt(max(1,74**2-(abs(y)+8)**2));z=-8+level*3
        tag(c.box('Reading terrace '+str(level+1),(0,y,z),(2*half,17.6,.4),'stone'),'stepped_reading_terrace')
        desk_batch(c,[(x,y-3,z+.21) for x in range(-int(half)+4,int(half)-3,5)],'Terrace '+str(level+1)+' tables')
    for x in range(-48,49,16):
        for y in range(-48,49,16):
            if x*x+y*y<65**2:
                h=top(x,y)+8
                tag(c.cylinder('Reading hall column',(x,y,-8+h/2),.45,h,'concrete',16),'reading_hall_column')
    c.collection('Alexandrina / facade joint and character study')
    # Simple original strokes evoke the documented inscription field; not a copy
    # of the artists' 4,000 characters or their original composition.
    for i in range(88):
        a=TAU*i/88;x=80.1*math.cos(a);y=80.1*math.sin(a);h=top(x,y)
        for z in range(3,int(h)-2,4):
            tangent=(-math.sin(a),math.cos(a))
            pts=[(x+tangent[0]*u,y+tangent[1]*u,z+v) for u,v in [(-.6,0),(-.6,1.5),(.5,1.0),(-.6,.5),(.6,0)]]
            tag(c.polyline('Abstract inscription strokes',pts,.045,'black'),'estimated_inscription_pattern')
    c.collection('Alexandrina / reflecting pool and planetarium')
    tag(c.slab_polygon('Reflecting pool',ellipse(0,0,91,91,128),-.25,.12,'water'),'reflecting_pool')
    tag(c.box('Arrival plaza',(0,-91,-.2),(210,35,.3),'paving'),'public_plaza')
    sphere(c,'Planetarium globe',(108,-19,5),15,'metal','planetarium_sphere')
    tag(c.box('Planetarium plinth',(108,-19,-.4),(36,36,.8),'concrete'),'planetarium_plinth')
    for x in (-15,15):
        for i in range(14):tag(c.box('Public entry stairs',(x,-81-i*.8,.3-i*.04),(8,.8,.24),'stone'),'entry_stairs')
    return {'features':['直径160米的倾斜圆盘屋顶','最高约32米圆形石墙','北向锯齿采光构件','七级阅览台地','环绕水池与球形天文馆'],
            'dimensions':{'diameterM':160,'roofMaxHeightM':32,'basementDepthM':12,'readingTerraces':7},
            'presentationGroundZ':-.4,
            'camera':{'location':[205,-228,185],'target':[7,0,11]},
            'notes':['屋顶细格、台地间距和天文馆尺寸为估计；外墙使用原创示意笔画，未复制原建筑文字艺术。']}


def marina_bay_sands(c):
    c.collection('Marina Bay Sands / three twin-wing towers')
    h=191.;levels=57
    for tower,cx in enumerate((-90.,0.,90.)):
        slabs=Batch(c,'Tower '+str(tower+1)+' / 57 floor plates','white','hotel_floor_plates')
        glass=Batch(c,'Tower '+str(tower+1)+' / glazing','glass','hotel_glazing')
        partitions=Batch(c,'Tower '+str(tower+1)+' / party partitions','concrete','hotel_partition_grid')
        band=Batch(c,'Tower '+str(tower+1)+' / facade spandrels','steel','horizontal_spandrels')
        def front(t):return -9-(26-5*tower)*(1-t)**2
        for floor in range(levels):
            z=.4+floor*(h-.4)/levels;t=floor/levels;tn=(floor+1)/levels
            for side in ('curved','rear'):
                yy=front(t) if side=='curved' else 10
                yn=front(tn) if side=='curved' else 10
                slabs.box((cx,yy,z),(54,13,.28))
                band.box((cx,yy-6.6 if side=='curved' else yy+6.6,z+.3),(54,.28,.45))
                for k in range(9):
                    x=cx-27+6*k
                    yf=yy-6.55 if side=='curved' else yy+6.55
                    yfn=yn-6.55 if side=='curved' else yn+6.55
                    glass.quad([(x+.06,yf,z+.4),(x+5.94,yf,z+.4),(x+5.94,yfn,z+(h-.4)/levels-.12),(x+.06,yfn,z+(h-.4)/levels-.12)])
                    partitions.box((x+.05,yy,z+1.65),(.12,12.9,3))
                for sx in (-1,1):
                    xx=cx+sx*27
                    glass.quad([(xx,yy-6.5,z+.3),(xx,yy+6.5,z+.3),(xx,yn+6.5,z+3.25),(xx,yn-6.5,z+3.25)])
            if floor>25:slabs.box((cx,(front(t)+10)/2,z),(54,max(1,10-front(t)),.28))
        slabs.finish();glass.finish();partitions.finish();band.finish()
        for k in range(10):
            xx=cx-27+k*6
            for delta in (-6.6,6.6):
                pts=[(xx,front(i/levels)+delta,.4+i*(h-.4)/levels) for i in range(levels+1)]
                tag(c.polyline('Curving tower mullion',pts,.10,'steel'),'tower_mullion')
            tag(c.beam('Rear tower mullion',(xx,16.6,.4),(xx,16.6,h),.10,'steel'),'tower_mullion')
        for xx in (cx-18,cx+18):
            tag(c.box('Concrete service core',(xx,1,h/2),(6,8,h),'concrete'),'service_core')
        tag(c.box('Tower crown pavilion',(cx,1,194),(48,25,5),'glass'),'skypark_pavilion')
    c.collection('Marina Bay Sands / atrium street')
    tag(c.box('Public concourse',(0,-7,.15),(258,62,.3),'paving'),'public_atrium_floor')
    for j in range(5):
        yy=-21+j*11
        tag(c.polyline('Atrium roof truss',[(-115,yy,9),(-72,yy,20),(0,yy,23),(72,yy,20),(115,yy,9)],.26,'white'),'atrium_roof_truss')
    sampled_patch(c,'Glazed atrium roof',lambda u,v:(-115+230*u,-23+46*v,9+14*math.sin(math.pi*u)),50,8,'glass','atrium_glass_roof',.06)
    c.collection('Marina Bay Sands / boat-shaped SkyPark')
    # Overall length is a modelling estimate; the 66.5m northern cantilever and
    # 151m pool are explicitly sourced from the architect's project description.
    deck=[]
    for i in range(41):
        t=i/40;deck.append((-156.5+340*t,21*math.sin(math.pi*t)**.26))
    deck += [(x,-y) for x,y in reversed(deck)]
    # Remove identical nose and stern endpoints before polygon triangulation.
    clean=[]
    for p in deck:
        if not clean or math.dist(p,clean[-1])>1e-5:clean.append(p)
    if math.dist(clean[0],clean[-1])<1e-5:clean.pop()
    tag(c.slab_polygon('Sculpted SkyPark structural deck',clean,196,3.3,'steel'),'skypark_deck')
    tag(c.slab_polygon('SkyPark timber walking surface',[(x,y*.98) for x,y in clean],199.3,.3,'wood'),'skypark_surface')
    tag(c.box('151 metre infinity pool',(-22,-8,199.68),(151,10.5,.15),'water'),'infinity_pool')
    tag(c.box('Pool coping edge',(-22,-13.6,199.8),(153,.4,.4),'white'),'pool_coping')
    tag(c.polyline('SkyPark perimeter balustrade',[(x,y,200.8) for x,y in clean+[clean[0]]],.10,'steel'),'skypark_balustrade')
    for start,length in [(-111,30),(-58,31),(3,32),(58,30),(112,42)]:
        tag(c.box('Sky garden planter',(start+length/2,9,199.95),(length,8,.55),'grass'),'sky_garden')
        for x in range(round(start)+3,round(start+length)-2,6):palm(c,x,9,200.25,5.5,'SkyPark palm')
    c.collection('Marina Bay Sands / waterfront forecourt')
    tag(c.box('Waterfront plaza',(0,-55,-.2),(360,160,.3),'paving'),'site')
    tag(c.box('Bay water',(0,-159,-.4),(420,100,.2),'water'),'waterfront')
    return {'features':['三座57层双翼弧形酒店塔楼','逐层楼板和幕墙分格','地面贯通中庭','船形空中花园','151米泳池和北端悬挑','屋顶花园植物'],
            'dimensions':{'towerHeightM':191,'floors':57,'skyparkHeightM':200,'poolLengthM':151,'skyparkLengthEstimateM':340},
            'camera':{'location':[440,-360,570],'target':[15,0,96]},
            'notes':['本模型包括酒店、空中花园和入口中庭；不覆盖整个综合度假区。各塔曲率、房间隔墙与花园布置为估计。']}


def hsbc_hong_kong(c):
    c.collection('HSBC / suspended office floors')
    heights=[138,180,153];centres=[-24,0,24];spacing=3.65
    for bay,(cx,hh) in enumerate(zip(centres,heights)):
        floors=Batch(c,'Bay '+str(bay+1)+' / suspended floors','white','suspended_office_floors')
        glass=Batch(c,'Bay '+str(bay+1)+' / curtain panels','glass','office_glazing')
        for level in range(int((hh-14)/spacing)):
            z=14+level*spacing
            # A clear lower banking hall and public ground are retained.
            floors.box((cx,0,z),(23.6,44,.22))
            for sy in (-1,1):
                for ix in range(8):
                    x=cx-11.8+ix*2.95
                    glass.quad([(x+.06,sy*22,z+.4),(x+2.89,sy*22,z+.4),(x+2.89,sy*22,z+3.35),(x+.06,sy*22,z+3.35)])
            for sx in (-1,1):
                for iy in range(14):
                    y=-22+iy*44/14
                    glass.quad([(cx+sx*11.8,y,z+.4),(cx+sx*11.8,y+44/14,z+.4),(cx+sx*11.8,y+44/14,z+3.35),(cx+sx*11.8,y,z+3.35)])
        floors.finish();glass.finish()
    c.collection('HSBC / eight compound masts and suspension trusses')
    mastx=[-36,-12,12,36]
    for i,x in enumerate(mastx):
        hh=max(heights[max(0,i-1):min(3,i+1)])+3
        for y in (-26,26):
            for dx in (-1.05,1.05):
                for dy in (-1.05,1.05):tag(c.cylinder('Compound mast tube',(x+dx,y+dy,hh/2),.55,hh,'steel',16),'compound_steel_mast')
            for z in range(6,int(hh),7):
                tag(c.box('Mast collar',(x,y,z),(3.5,3.5,.45),'steel'),'mast_collar')
    for z in (35,65,95,125,155):
        for bay,(cx,hh) in enumerate(zip(centres,heights)):
            if z+10>hh:continue
            for y in (-26,26):
                a=(cx-12,y,z);b=(cx+12,y,z);mid=(cx,y,z+9.5)
                for p,q in [(a,mid),(mid,b),(a,b)]:tag(c.beam('Suspension hanger truss',p,q,.55,'steel'),'suspension_truss')
                for x in (cx-7,cx+7):tag(c.beam('Hanger rod',(x,y,z-21),(x,y,z+6),.20,'steel'),'suspension_hanger')
    c.collection('HSBC / visible facade and service edges')
    for x in range(-34,35,3):
        idx=min(2,int((x+36)/24));hh=heights[idx]-4
        for y in (-22.15,22.15):tag(c.beam('Fine vertical facade rail',(x,y,14),(x,y,hh),.07,'metal'),'facade_mullion')
    for cx,hh in zip(centres,heights):
        for sy in (-1,1):tag(c.box('Edge service shaft',(cx+8,sy*19,hh/2+4),(5,5,hh-8),'metal'),'edge_service_core')
        tag(c.box('Roof machinery',(cx,2,hh-3),(15,29,5),'metal'),'roof_service')
    c.collection('HSBC / public undercroft and escalators')
    tag(c.box('Public plaza',(0,-3,-.2),(100,95,.35),'paving'),'public_undercroft')
    for sy in (-1,1):
        for i in range(42):tag(c.box('Escalator tread',(sy*4,-23+i*.55,.3+i*.27),(2,.58,.22),'metal'),'public_escalator')
        for x in (sy*4-1.2,sy*4+1.2):tag(c.polyline('Escalator balustrade',[(x,-23,1.4),(x,0,12.7)],.1,'steel'),'escalator_balustrade')
    tag(c.box('Reflective banking-hall underside',(0,0,13.65),(55,35,.15),'steel'),'sun_scoop_reflector')
    # Roof maintenance booms retain the exposed-machine character.
    for cx,hh in zip(centres,heights):
        for sy in (-1,1):
            tag(c.beam('Roof maintenance mast',(cx,sy*17,hh),(cx,sy*17,hh+7),.3,'steel'),'roof_maintenance')
            tag(c.beam('Roof maintenance boom',(cx,sy*17,hh+7),(cx+10,sy*24,hh+12),.2,'steel'),'roof_maintenance')
    return {'features':['三段不同高度的悬挂办公楼体','八组四管钢桅杆','外露吊挂桁架与吊杆','侧置服务核','地面公共架空空间及扶梯'],
            'dimensions':{'estimatedHeightM':180,'mastGroups':8,'modelFootprintM':[76,58]},
            'camera':{'location':[178,-210,140],'target':[0,0,87]},
            'notes':['八组桅杆和三段楼体依据官方描述；各段层数、桁架节点、尺寸与机电设备为研究估计。']}


def salk_institute(c):
    c.collection('Salk / twin laboratory buildings')
    length=245*.3048;depth=65*.3048
    for side in (-1,1):
        cy=side*28
        for level,z in enumerate((-7,-3,1,5,9,13,17)):
            tag(c.box('Laboratory / service floor',(0,cy,z),(length,depth,.4),'concrete'),'laboratory_service_floor')
            if level<6:
                for x in (-length/2+.4,length/2-.4):tag(c.box('End bearing wall',(x,cy,z+1.8),(.8,depth,3.2),'concrete'),'concrete_frame')
                for x in range(-32,33,8):
                    for sy in (-1,1):tag(c.box('Vierendeel vertical',(x,cy+sy*(depth/2-.3),z+1.8),(.55,.6,3.4),'concrete'),'vierendeel_structure')
                # Alternating glazed laboratory and deep concrete service bands.
                if level%2==0:
                    for sy in (-1,1):
                        for x in range(-32,33,8):c.window('Laboratory light bay',(x,cy+sy*(depth/2+.02),z+1.95),7.4,3.05,axis='y')
                else:
                    for sy in (-1,1):tag(c.box('Service-floor perimeter beam',(0,cy+sy*(depth/2),z+1.8),(length,.65,2.6),'concrete'),'interstitial_service_band')
        c.collection('Salk / angled teak study towers')
        for i,x in enumerate((-30,-15,0,15,30)):
            yy=side*14.3
            xy=[(x-4.6,yy-side*2.4),(x+1.1,yy-side*2.4),(x+5,yy+side*1.1),(x+5,yy+side*4.8),(x-4.6,yy+side*4.8)]
            for z in (.6,6.1,11.6,17.1):tag(c.slab_polygon('Study tower floor',xy,z,.4,'concrete'),'study_tower_floor')
            for px,py in xy:
                tag(c.box('Study tower concrete pier',(px,py,9),(.52,.52,17.2),'concrete'),'study_tower_pier')
            for floor in range(3):
                z=1+floor*5.5
                # Angular recess looks towards the ocean end of the courtyard.
                a=(x+1.1,yy-side*2.4);b=(x+5,yy+side*1.1)
                tag(c.mesh('Angled study glazing',[(a[0],a[1],z+1),(b[0],b[1],z+1),(b[0],b[1],z+4.6),(a[0],a[1],z+4.6)],[(0,1,2,3)],'glass'),'angled_study_glazing')
                # Split the teak infill around a genuine window opening.
                for dx in (-1.75,1.75):
                    tag(c.box('Teak window side panel',(x-1.8+dx,yy-side*2.45,z+2.8),(1.9,.2,4.3),'wood'),'teak_study_screen')
                for dz in (-1.725,1.725):
                    tag(c.box('Teak window head / sill panel',(x-1.8,yy-side*2.45,z+2.8+dz),(1.6,.2,.85),'wood'),'teak_study_screen')
                c.window('Study window',(x-1.8,yy-side*2.58,z+2.8),1.6,2.6,axis='y')
            tag(c.box('Study link bridge',(x,side*18,10.7),(3.1,5,.35),'concrete'),'study_link')
        c.collection('Salk / twin laboratory buildings')
    c.collection('Salk / travertine courtyard and water axis')
    trav=Batch(c,'Travertine courtyard paving','stone','travertine_courtyard')
    for x in range(-42,43,3):
        for y in range(-9,10,3):
            if abs(y)<.5:
                for yy in (-.85,.85):trav.box((x,yy,.43),(2.96,1.23,.18))
            else:trav.box((x,y,.43),(2.96,2.96,.18))
    trav.finish()
    tag(c.box('Central water rill',(0,0,.51),(88,.34,.04),'water'),'central_water_rill')
    tag(c.box('Rill west collection basin',(-46,0,.1),(3,7,.2),'water'),'water_basin')
    for i in range(10):tag(c.box('West descent step',(-43-i*.5,0,.3-i*.12),(.55,24,.16),'stone'),'courtyard_steps')
    # Only context, not a surveyed coastal terrain mesh.
    tag(c.box('Coastal terrace ground',(0,0,-.2),(105,100,.3),'grass'),'site')
    return {'features':['两侧对称实验楼','实验室与设备夹层交替','可见Vierendeel构架','朝海的折角书房塔','柚木屏与玻璃窗','石灰华庭院及中央水渠'],
            'dimensions':{'publishedLabFloorM':[length,depth],'modeledSlabLevels':7},
            'presentationGroundZ':-.4,
            'camera':{'location':[145,-35,62],'target':[0,0,7]},
            'notes':['实验楼层宽长来自运营方；庭院、书房及竖向标高为估计，未复原后续扩建和全部地下空间。']}


def fagus_factory(c):
    brick=material(c,'Fagus ochre brick',(.55,.36,.12),.86)
    c.collection('Fagus / glazed three-storey main building')
    L,D,H=63.,17.,12.3
    for z in (0,4.05,8.1,12.15):tag(c.box('Concrete floor plate',(0,0,z),(L,D,.28),'concrete'),'main_floor_plate')
    for x in range(-28,29,4):
        for y in (-6.8,6.8):tag(c.box('Recessed structural column',(x,y,6),(.38,.38,12),'concrete'),'recessed_structure')
    glass=Batch(c,'Continuous glazed curtain including corners','glass','corner_curtain_glazing')
    rails=Batch(c,'Dark factory window subdivisions','metal','window_grid')
    for sy in (-1,1):
        y=sy*8.55
        for i in range(21):
            x=-31.5+i*3
            for j in range(9):
                z=.35+j*1.3
                glass.quad([(x+.05,y,z),(x+2.95,y,z),(x+2.95,y,z+1.24),(x+.05,y,z+1.24)])
            rails.box((x,y,6),(.075,.10,12))
        for j in range(10):rails.box((0,y,.35+j*1.3),(63,.10,.075))
        for x in range(-27,28,9):
            tag(c.box('Yellow brick pier',(x,y+.15*sy,6),(.68,.68,11.9),brick),'ochre_brick_pier')
    for sx in (-1,1):
        x=sx*31.55
        for i in range(6):
            y=-8.5+i*17/6
            for j in range(9):
                z=.35+j*1.3
                glass.quad([(x,y+.05,z),(x,y+17/6-.05,z),(x,y+17/6-.05,z+1.24),(x,y+.05,z+1.24)])
            rails.box((x,y,6),(.1,.075,12))
        for j in range(10):rails.box((x,0,.35+j*1.3),(.1,17,.075))
    glass.finish();rails.finish()
    tag(c.box('Brick parapet',(0,0,12.55),(63.5,17.5,.65),brick),'brick_parapet')
    tag(c.box('Flat roof',(0,0,12.91),(62.8,16.8,.12),'roof'),'flat_roof')
    # The entrance bay interrupts the curtain and remains a separately editable
    # construction; the end glazing deliberately has no heavy corner columns.
    c.collection('Fagus / entrance and clock')
    for x in (-6.5,6.5):tag(c.box('Entrance brick jamb',(x,-9.5,3.4),(1.5,2,6.8),brick),'entrance_pier')
    tag(c.box('Entrance canopy',(0,-10.2,3.5),(12,4,.3),'concrete'),'entrance_canopy')
    for x in (-3.5,0,3.5):c.window('Entrance door',(x,-9.55,1.7),2.8,3.1,axis='y')
    clock=tag(c.cylinder('Clock face',(24,-8.98,10.5),1.1,.09,'white',48),'clock')
    clock.rotation_euler[0]=math.pi/2
    tag(c.beam('Clock long hand',(24,-9.08,10.5),(24,-9.08,11.28),.035,'black'),'clock_hand')
    tag(c.beam('Clock short hand',(24,-9.08,10.5),(24.55,-9.08,10.5),.04,'black'),'clock_hand')
    c.collection('Fagus / attached workshops and storage')
    for name,x,y,w,d,h in [('Storehouse',18,30,22,21,18),('Workroom',-17,25,39,20,5.5),('Drying house',-20,48,34,24,8)]:
        for dx in (-w/2,w/2):tag(c.box(name+' side',(x+dx,y,h/2),(.45,d,h),brick),'industrial_annex_wall')
        for dy in (-d/2,d/2):
            if name=='Storehouse':
                for floor in range(5):
                    z=floor*3.6
                    tag(c.box('Storehouse solid spandrel',(x,y+dy,z+1.2),(w,.5,2.4),brick),'storehouse_masonry')
                    for i in range(4):
                        xx=x-w/2+(i+.5)*w/4
                        for dx in (-1.8,1.8):tag(c.box('Storehouse window pier',(xx+dx,y+dy,z+3), (1.9,.5,1.2),brick),'storehouse_masonry')
                        c.window('Small storehouse window',(xx,y+dy,z+2.95),1.6,.85,axis='y')
                continue
            tag(c.box(name+' plinth',(x,y+dy,.6),(w,.45,1.2),brick),'industrial_annex_plinth')
            tag(c.box(name+' lintel',(x,y+dy,h-.5),(w,.45,1),brick),'industrial_annex_lintel')
            count=max(2,int(w/4))
            for i in range(count):
                xx=x-w/2+(i+.5)*w/count
                tag(c.box(name+' pier',(xx-w/count/2,y+dy,h/2),(.6,.5,h),brick),'industrial_annex_pier')
                c.window(name+' industrial window',(xx,y+dy,h/2),w/count-.7,h-2,axis='y')
        tag(c.box(name+' roof',(x,y,h+.15),(w+1,d+1,.3),'roof'),'industrial_annex_roof')
        if name=='Storehouse':
            for z in (3.6,7.2,10.8,14.4):tag(c.box('Storehouse floor',(x,y,z),(w,d,.3),'concrete'),'storage_floor')
    tag(c.cylinder('Factory chimney',(35,47,15),1.7,30,brick,40),'industrial_chimney')
    for z in (2,26,29):tag(c.cylinder('Chimney collar',(35,47,z),1.9,.32,brick,40),'chimney_collar')
    c.collection('Fagus / manufacturing fit-out and forecourt')
    machines=Batch(c,'Workshop benches','wood','industrial_workbench')
    for x in range(-25,26,6):
        for y in (-3,3):machines.box((x,y,1.1),(3.5,1.2,.2))
    machines.finish()
    tag(c.box('Factory forecourt',(0,13,-.25),(105,110,.3),'paving'),'site')
    return {'features':['三层主楼的连续玻璃幕墙','无厚重支柱的玻璃转角','后退承重柱及黄赭砖墩','独立窗框细分','五层仓库、生产附房和烟囱'],
            'dimensions':{'mainLevels':3,'mainEnvelopeEstimateM':[63,17,12.9]},
            'camera':{'location':[116,-119,70],'target':[0,17,8]},
            'notes':['选取主楼及相邻生产体量；总平面、幕墙分格与尺寸为公开形态研究估计，不代表整个遗产地实测。']}


BUILDERS = {
    'rolex-learning-center': rolex_learning_center,
    'twa-flight-center': twa_flight_center,
    'therme-vals': therme_vals,
    'bibliotheca-alexandrina': bibliotheca_alexandrina,
    'marina-bay-sands': marina_bay_sands,
    'hsbc-hong-kong': hsbc_hong_kong,
    'salk-institute': salk_institute,
    'fagus-factory': fagus_factory,
}


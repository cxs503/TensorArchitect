"""Independent nested interval integration. Split strain bands on each Cartesian axis and use 4-point Gauss quadrature."""
import io, json, math, sys, zipfile
import ezdxf
from pathlib import Path
from numpy.polynomial.legendre import leggauss

nodes,weights=leggauss(4)
def integrate_rect(bounds,strain,limits,stress):
    x0,x1,y0,y1=bounds
    c,g,h=(strain[k] for k in ('center','gradientXPerMm','gradientYPerMm'))
    def split(a,b,values):return sorted({a,b,*[v for v in values if a<v<b]})
    def gauss(a,b):return [((a+b+(b-a)*x)/2,w*(b-a)/2) for x,w in zip(nodes,weights)]
    cuts=split(x0,x1,((v-c-h*y)/g for y in (y0,y1) for v in limits) if g else [])
    result=[0.,0.,0.]
    for xmin,xmax in zip(cuts,cuts[1:]):
        for x,wx in gauss(xmin,xmax):
            yc=split(y0,y1,((v-c-g*x)/h for v in limits) if h else [])
            for ymin,ymax in zip(yc,yc[1:]):
                for y,wy in gauss(ymin,ymax):
                    force=stress(c+g*x+h*y)*wx*wy
                    for i,v in enumerate((force,force*y,force*x)):result[i]+=v
    return result
def solve(s,f):
    b,h=s['widthMm'],s['depthMm']
    fc,peak=s['concrete']['strengthMPa'],s['concrete']['peakStrain']
    fy,E=s['steel']['yieldMPa'],s['steel']['modulusMPa']
    def concrete(v):
        t=min(1.,max(0.,v/peak));return fc*t*(2-t)
    def steel(v):return min(fy,max(-fy,E*v))
    t=integrate_rect((-b/2,b/2,-h/2,h/2),f,[0,peak],concrete)
    for p in s['patches']:
        x,y,w,d=(p[k] for k in ('xMm','yMm','widthMm','depthMm'))
        patch=(x-w/2,x+w/2,y-d/2,y+d/2)
        diff=integrate_rect(patch,f,[0,peak,-fy/E,fy/E],lambda v:steel(v)-concrete(v))
        t=[v+z for v,z in zip(t,diff)]
    return [t[0]/1e3,t[1]/1e6,t[2]/1e6]
plan=json.loads(Path(sys.argv[1]).read_bytes())
report=json.loads(Path(sys.argv[2]).read_bytes())
items=[]
for p in plan['tasks']:
    task=next(t for t in report['tasks'] if t['id']==p['id'])
    assert task['status']=='calculated' and not task['result']['engineeringApproved']
    s,f=p['input']['section'],p['input']['strain'];ref=solve(s,f);r=task['result']['results']
    vals=[r[k] for k in ('axialKN','momentXKNm','momentYKNm')]
    error=[abs(a-b) for a,b in zip(vals,ref)]
    assert max(error)<1e-7,(p['id'],error)
    items.append({'case':p['id'],'depthMm':s['depthMm'],'steelAreaMm2':r['steelAreaMm2'],'N_kN':vals[0],'Mx_kNm':vals[1],'My_kNm':vals[2],'reference':ref,'absoluteError':error})
with zipfile.ZipFile(Path(sys.argv[2]).with_name('delivery.zip')) as z:
    drawings=json.loads(z.read('drawing-index.json'))
    assert len(drawings)==2*len(items)
    for case,p in zip(items,plan['tasks']):
        sh=next(row for row in drawings if row['taskId']==p['id'] and row['kind']=='measured-geometry')
        meta=sh['sourceReferences'][0];scale=meta['scale'];section=p['input']['section']
        task=next(t for t in report['tasks'] if t['id']==p['id']);assert sh['sourceInputSHA256']==task['inputSHA256']
        doc=ezdxf.read(io.StringIO(z.read(sh['dxf']).decode('utf8')))
        segments=list(doc.modelspace().query('LINE[layer=="TA_GEOMETRY"]'))
        assert doc.units==4 and len(segments)==meta['sourceLineCount']==4*(1+len(section['patches']))
        w,h=section['widthMm'],section['depthMm'];start=segments[0].dxf.start
        rects=[(0,0,w,h)]+[(v['xMm'],v['yMm'],v['widthMm'],v['depthMm']) for v in section['patches']]
        maximum=0.
        for i,(x,y,b,d) in enumerate(rects):
            points=[(x-b/2,y-d/2),(x+b/2,y-d/2),(x+b/2,y+d/2),(x-b/2,y+d/2)]
            for j,seg in enumerate(segments[4*i:4*i+4]):
                for actual,expect in [(seg.dxf.start,points[j]),(seg.dxf.end,points[(j+1)%4])]:
                    coords=((actual.x-start.x)*scale-w/2,(actual.y-start.y)*scale-h/2)
                    maximum=max(maximum,math.dist(coords,expect))
        assert maximum<.02,maximum
        case.update({'drawingSegments':len(segments),'maxDXFCoordinateErrorMm':maximum})
print(json.dumps({'dossierId':plan['dossierId'],'sourceRevision':plan['sourceRevision'],'cases':items,'engineeringApproved':False},indent=2))

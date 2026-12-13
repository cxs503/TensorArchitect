"""Fixed public WP-011 candidate: editable layer station drawings, not construction drawings."""
import csv, json, math, re, sys
from collections import defaultdict
from pathlib import Path
import ezdxf
from ezdxf import units
from rebar_candidate_calculation_audit import source_data, audit
from rebar_candidate_exchange import SOURCE, need, sha

APP = 'TA_WP011_STATIONS'
AX = 'XYZ'
TOL = 1e-6  # mm


def layer_data(source):
    project, rows, props = source_data(source)
    review = audit(project, rows, props)
    groups = defaultdict(list)
    for r in rows:
        groups[(r['host'], props[r['bar_id']]['Layer'])].append(r)
    result = []
    for (host, layer), bars in sorted(groups.items()):
        along = max(range(3), key=lambda i: abs(bars[0]['end_m'][i]-bars[0]['start_m'][i]))
        station = max((i for i in range(3) if i != along), key=lambda i: max(r['start_m'][i] for r in bars)-min(r['start_m'][i] for r in bars))
        normal = 3-along-station
        depth = bars[0]['start_m'][normal]*1000
        points = []
        for r in bars:
            a,b = [[v*1000 for v in r[k]] for k in ('start_m','end_m')]
            need(abs(a[normal]-depth)<=TOL and abs(b[normal]-depth)<=TOL and abs(a[station]-b[station])<=TOL and abs(abs(a[along]-b[along])-r['length_m']*1000)<=TOL, 'nonparallel or nonplanar bar')
            points.append(dict(guid=r['guid'], bar_id=r['bar_id'], station_mm=a[station], low_mm=min(a[along],b[along]), high_mm=max(a[along],b[along]), diameter_mm=r['diameter_mm']))
        points.sort(key=lambda r:r['station_mm'])
        need(len(points)>1 and all(b['station_mm']-a['station_mm']>TOL for a,b in zip(points,points[1:])), 'duplicate stations')
        result.append(dict(host=host,layer=layer,station_axis=AX[station],bar_axis=AX[along],normal_axis=AX[normal],depth_mm=depth,bars=points))
    return result, review


def title(g):
    return f"REFERENCE ONLY - {g['host']} {g['layer']} - {len(g['bars'])} bars; H={g['station_axis']} V={g['bar_axis']} {g['normal_axis']}={g['depth_mm']:.3f} mm; BIM rev3 / analysis rev1"


def tag(e, kind, *ids):
    e.set_xdata(APP, [(1000, x) for x in (SOURCE,kind,*ids)])


def point(r, end):
    return (r['station_mm'],r[end+'_mm'],0.)


def write_sheet(path,g):
    doc=ezdxf.new('R2013'); doc.units=units.MM; doc.appids.new(APP)
    for layer in ('BARS','SPACING','NOTES'): doc.layers.new(layer)
    m=doc.modelspace(); bars=g['bars']; base=min(r['low_mm'] for r in bars)-120
    for r in bars:
        e=m.add_line(point(r,'low'),point(r,'high'),dxfattribs={'layer':'BARS'}); tag(e,'bar',r['guid'])
    for a,b in zip(bars,bars[1:]):
        d=m.add_linear_dim(base=(a['station_mm'],base),p1=point(a,'low'),p2=point(b,'low'),angle=0,override={'dimtxt':25,'dimasz':10,'dimdec':3},dxfattribs={'layer':'SPACING'}); d.render(); tag(d.dimension,'gap',a['guid'],b['guid'])
    t=m.add_text(title(g),height=35,dxfattribs={'layer':'NOTES','insert':(bars[0]['station_mm'],max(r['high_mm'] for r in bars)+100)});tag(t,'title')
    doc.saveas(path)


def verify_rendered_gap(doc,e,a,b,base,seen):
    # Fixed R2013 linear dimension format emitted by write_sheet; not a general CAD renderer.
    name=e.dxf.geometry
    need(name.startswith('*D') and name not in seen and name in doc.blocks,'invalid or reused dimension block')
    seen.add(name)
    texts=[x for x in doc.blocks[name] if x.dxftype() in ('TEXT','MTEXT','ATTRIB','ATTDEF')]
    need(len(texts)==1 and texts[0].dxftype()=='MTEXT','missing or duplicate rendered dimension text')
    t=texts[0]
    need(re.fullmatch(r'[0-9]+(?:[.,][0-9]{1,3})?',t.text) is not None,'invalid rendered dimension text')
    actual=float(t.text.replace(',','.')); expected=b['station_mm']-a['station_mm']
    error=abs(actual-expected)
    need(error<=0.000500001,'rendered dimension value mismatch')  # 3 decimal mm display rounding
    midpoint=e.dxf.text_midpoint; x=(a['station_mm']+b['station_mm'])/2
    # ezdxf can raise crowded text slightly above the dimension line.
    need(abs(midpoint.x-x)<=TOL and base-TOL<=midpoint.y<=base+25+TOL and abs(midpoint.z)<=TOL and math.dist(t.dxf.insert,midpoint)<=TOL,'rendered dimension position mismatch')
    need(t.dxf.layer=='SPACING' and abs(t.dxf.char_height-25)<=TOL,'rendered dimension style mismatch')
    return error


def verify_sheet(path,g):
    doc=ezdxf.readfile(path); need(doc.units==units.MM,'wrong units'); report=doc.audit();need(not report.errors and not report.fixes,'DXF audit')
    bars=g['bars']; expected={('bar',r['guid']):r for r in bars}; expected.update({('gap',a['guid'],b['guid']):(a,b) for a,b in zip(bars,bars[1:])}); expected[('title',)]=None
    err=0.; render_err=0.; seen=set(); base=min(r['low_mm'] for r in bars)-120
    for e in doc.modelspace():
        x=[t.value for t in e.get_xdata(APP)];key=tuple(x[1:]);need(x[0]==SOURCE and key in expected,'invalid source or identity');r=expected.pop(key)
        if key[0]=='bar':
            need(e.dxftype()=='LINE' and e.dxf.layer=='BARS','invalid bar entity'); delta=max(math.dist(e.dxf.start,point(r,'low')),math.dist(e.dxf.end,point(r,'high')))
        elif key[0]=='gap':
            a,b=r;need(e.dxftype()=='DIMENSION' and e.dxf.layer=='SPACING' and e.dxf.text in ('','<>'),'invalid dimension');delta=max(math.dist(e.dxf.defpoint2,point(a,'low')),math.dist(e.dxf.defpoint3,point(b,'low')),abs(e.get_measurement()-(b['station_mm']-a['station_mm'])))
            render_err=max(render_err,verify_rendered_gap(doc,e,a,b,base,seen))
        else:
            need(e.dxftype()=='TEXT' and e.dxf.layer=='NOTES' and e.dxf.text==title(g),'missing reference status');delta=0.
        err=max(err,delta);need(delta<=TOL,'coordinate or measurement mismatch')
    need(not expected,'missing entity');return dict(bars=len(bars),dimensions=len(bars)-1,max_error_mm=err,rendered_dimensions=len(seen),max_rendered_rounding_error_mm=render_err)


def run(source,out):
    groups,review=layer_data(source);out=Path(out);out.mkdir(parents=True,exist_ok=False);checks={};files={};table=[]
    for g in groups:
        path=out/(g['host']+'-'+g['layer']+'.dxf');write_sheet(path,g);checks[path.name]=verify_sheet(path,g);files[path.name]=sha(path)
        for i,r in enumerate(g['bars']): table.append(dict(source_sha256=SOURCE,host=g['host'],layer=g['layer'],station_axis=g['station_axis'],bar_axis=g['bar_axis'],normal_axis=g['normal_axis'],depth_mm=g['depth_mm'],**r,gap_from_previous_mm='' if not i else r['station_mm']-g['bars'][i-1]['station_mm']))
    path=out/'stations.csv'
    with path.open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(table[0]));w.writeheader();w.writerows(table)
    with path.open(newline='') as f: need(list(csv.DictReader(f))==[{k:str(v) for k,v in r.items()} for r in table],'station CSV readback mismatch')
    files[path.name]=sha(path);report=dict(source_sha256=SOURCE,model_revision=review['model_revision'],analysis_revision=review['analysis_source_revision'],engineering_approved=False,formal_calculation_book_allowed=False,scope='fixed public synthetic station drawings; not construction or anchorage details',checks=checks,files_sha256=files);(out/'receipt.json').write_text(json.dumps(report,indent=2)+'\n');return report


if __name__=='__main__': print(json.dumps(run(sys.argv[1],sys.argv[2]),indent=2))

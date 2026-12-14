"""Editable synthetic analysis topology, not a construction drawing."""
import hashlib, json, sys
from pathlib import Path
import ezdxf


def main(assembly, out):
    assert not out.exists()
    data=json.loads(assembly.read_text()); digest=hashlib.sha256(assembly.read_bytes()).hexdigest()
    assert data['engineeringApproved'] is False
    nodes={n['id']:n['position'] for n in data['nodes']}; expected={}
    doc=ezdxf.new('R2013'); doc.units=6; doc.appids.new('TA_SCOPE'); m=doc.modelspace()
    def add(key, layer, points):
        assert key not in expected
        expected[key]=(layer,points)
        entity=m.add_line(*points,dxfattribs={'layer':layer}) if len(points)==2 else m.add_3dface(points,dxfattribs={'layer':layer})
        entity.set_xdata('TA_SCOPE',[(1000,key),(1000,digest)])
    for e in data['members']: add(e['objectId'],'FRAME',[nodes[e['from']],nodes[e['to']]])
    for s in data['surfaces']:
        pos={n['id']:n['position'] for n in s['nodes']}
        for e in s['elements']:
            p=[pos[i] for i in e['nodeIds']]; add(s['objectId']+'/'+e['id'],s['type'].upper(),p if len(p)==4 else [*p,p[-1]])
    for f in data['feet']:
        x,y,z=f['center'];L,B=f['L']/2,f['B']/2
        add(f['objectId'],'FOOTING',[[x-L,y-B,z],[x+L,y-B,z],[x+L,y+B,z],[x-L,y+B,z]])
    def read(path):
        received=ezdxf.readfile(path); assert not received.audit().errors
        rows={}
        for e in received.modelspace():
            if not e.has_xdata('TA_SCOPE'): continue
            key,h=[x.value for x in e.get_xdata('TA_SCOPE')]; assert h==digest and key not in rows
            vertices=[list(e.dxf.start),list(e.dxf.end)] if e.dxftype()=='LINE' else [list(e.dxf.get('vtx'+str(i))) for i in range(4)]
            rows[key]=(e.dxf.layer,vertices)
        assert rows==expected; return received
    out.mkdir(); path=out/'analysis-topology.dxf';doc.saveas(path); received=read(path)
    received.modelspace().add_text('SYNTHETIC ANALYSIS ONLY - REVIEW COPY',dxfattribs={'height':.2});review=out/'analysis-topology-review.dxf';received.saveas(review);read(review)
    print(json.dumps({'entities':len(expected),'frame':len(data['members']),'plateFaces':sum(len(s['elements']) for s in data['surfaces'] if s['type']=='plate'),'wallFaces':sum(len(s['elements']) for s in data['surfaces'] if s['type']=='wall'),'footings':len(data['feet']),'coordinatesExact':True,'editReopen':True,'assemblySHA256':digest,'engineeringApproved':False},indent=2))


if __name__=='__main__': main(*map(Path,sys.argv[1:]))

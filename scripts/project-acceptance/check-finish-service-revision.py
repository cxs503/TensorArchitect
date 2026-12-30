import hashlib,json,pathlib,sys,tempfile
import ezdxf
from decimal import Decimal as D
root=pathlib.Path(sys.argv[1]);count=0;lines=0
for name,w,v,d,t in [('residential','3.6','4.4','4.2','.2'),('office','5.4','6.2','5.2','.24')]:
    w,v,d,t=map(D,(w,v,d,t));area=(w+v)*d;perimeter=2*(w+v+2*d);door=D('.9');h=D('2.1');skirting=(perimeter-2*door)*D('.1')
    budget=2*(area*40+(area-D('.36'))*50+(perimeter*D('2.6')-2*door*h-skirting)*10+skirting*20+(2*h+door)*t*30)
    for stage in ['before','after']:
        manifest=json.loads((root/name/(stage+'.json')).read_text());assert abs(D(str(manifest['knownSubtotal']))-budget)<D('1e-7');assert manifest['engineeringApproved'] is False
        for p in manifest['plans']:
            file=root/name/(stage+'-'+p['name']);original=file.read_bytes();assert hashlib.sha256(original).hexdigest()==p['sha256'];doc=ezdxf.readfile(file);assert not doc.audit().errors and doc.units==4
            entities=list(doc.modelspace());assert len(entities)==p['entityCount']
            for group in p['groups']:
                vs=group['verticesM'];offset=group['firstEntityOrdinal']-1
                for i,a in enumerate(vs):
                    b=vs[(i+1)%len(vs)];e=entities[offset+i];assert e.dxftype()=='LINE' and e.dxf.layer==group['layer']
                    for pos,ref in [(e.dxf.start,a),(e.dxf.end,b)]:assert abs(pos.x-ref[0]*1000)<1e-6 and abs(pos.y-ref[1]*1000)<1e-6
                    lines+=1
            first=next(e for e in entities if e.dxftype()=='LINE');x=first.dxf.start;first.dxf.start=(x.x+25,x.y,x.z)
            with tempfile.TemporaryDirectory() as tmp:
                edit=pathlib.Path(tmp)/'edited.dxf';doc.saveas(edit);read=ezdxf.readfile(edit);assert not read.audit().errors and read.units==4;assert abs(next(iter(read.modelspace().query('LINE'))).dxf.start.x-x.x-25)<1e-6
            assert file.read_bytes()==original;count+=1
print(json.dumps({'dxf_edit_reopen':count,'line_checks':lines,'independent_decimal_budget_cases':4}))

"""Independent negative probes and DXF edit/reopen on temporary copies.
Invoke on a declared synthetic frozen stage only. Requires ezdxf.
"""
import argparse
import copy
import csv
import hashlib
import io
import json
import runpy
import zipfile
from pathlib import Path
import ezdxf

m = runpy.run_path(str(Path(__file__).with_name('check-stage-finish.py')))


def run(path, pin, task, slab, index, room, side, exclusion, output):
    path, output = Path(path), Path(output)
    rows = m['receive'](path,pin,task,slab,index,room,side,exclusion)
    negatives, drawings = [], []
    with zipfile.ZipFile(path) as z:
        p = json.loads(z.read('bim-and-coordination/model-and-coordination/project.tensorarchitect-building.json'))
        prefix = 'tasks/'+task+'/'
        i = json.loads(z.read(prefix+'resolved-input.json'))
        r = json.loads(z.read(prefix+'execution.json'))['result']['results']
        def table(n):
            return list(csv.reader(io.StringIO(z.read(prefix+'tables/'+n).decode('utf-8-sig'))))[1:]
        q, l = table('horizontal-finish-quantities.csv'), table('horizontal-finish-materials.csv')
        # Each probe changes a deep copy, never the issued ZIP.
        for probe in ('model-revision','hole-position','missing-patch','duplicate-patch','table-quantity','material-volume','fabricated-missing-price'):
            pp,ii,rr,qq,ll = copy.deepcopy((p,i,r,q,l))
            if probe=='model-revision': rr['projectRevision']+=1
            if probe=='hole-position': ii['horizontalFinish']['selections'][0][side]['exclusions'][0]['x']+=.01
            if probe=='missing-patch': rr['rooms'][0][side]['patches'].pop()
            if probe=='duplicate-patch': rr['rooms'][0][side]['patches'].append(copy.deepcopy(rr['rooms'][0][side]['patches'][0]))
            if probe=='table-quantity': qq[0][5]=str(float(qq[0][5])+.01)
            if probe=='material-volume': ll[0][3]=str(float(ll[0][3])+.01)
            if probe=='fabricated-missing-price': next(row for row in ll if row[-1]=='')[-1]='0'
            try: m['audit'](pp,ii,rr,qq,ll,slab,index,room,side,exclusion)
            except ValueError as e: negatives.append({'probe':probe,'reason':str(e)})
            else: raise AssertionError('accepted '+probe)
        for n in z.namelist():
            if not(n.startswith('drawings/interiors/'+task+'-') and n.endswith('.dxf')): continue
            doc=ezdxf.read(io.StringIO(z.read(n).decode('utf-8-sig')))
            assert doc.units==4 and not doc.audit().errors
            def sig(d):
                return [(e.dxftype(),e.dxf.layer,tuple(e.dxf.start),tuple(e.dxf.end)) if e.dxftype()=='LINE' else (e.dxftype(),e.dxf.layer,e.dxf.text,tuple(e.dxf.insert),e.dxf.height) for e in d.modelspace()]
            before=sig(doc)
            line=next(e for e in doc.modelspace() if e.dxftype()=='LINE' and e.dxf.layer in ('TA_GEOMETRY','TA_TABLE'))
            handle=line.dxf.handle; old=tuple(line.dxf.end)
            line.dxf.end=(old[0]+1,old[1],old[2]); out=output/Path(n).name
            out.parent.mkdir(parents=True,exist_ok=True); doc.saveas(out); rd=ezdxf.readfile(out)
            assert tuple(rd.entitydb[handle].dxf.end)==(old[0]+1,old[1],old[2])
            rd.entitydb[handle].dxf.end=old; rd.saveas(out); rd2=ezdxf.readfile(out)
            assert sig(rd2)==before and not rd2.audit().errors
            drawings.append({'file':n,'entities':len(before),'editMm':1,'restored':True})
    assert drawings and hashlib.sha256(path.read_bytes()).hexdigest()==pin
    return {'geometry':rows,'negative':negatives,'cad':drawings,'ezdxf':ezdxf.__version__,'scope':'synthetic stage, not target CAD or formal signoff'}


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('archive','pin','task','slab','room','surface','exclusion','output'): p.add_argument(name)
    p.add_argument('index',type=int)
    a=p.parse_args(); print(json.dumps(run(a.archive,a.pin,a.task,a.slab,a.index,a.room,a.surface,a.exclusion,a.output),indent=2))

"""Public synthetic room label evidence through native reviewed-floor delivery."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT/'scripts/project-acceptance/dxf-room-area-handoff.py'
spec = importlib.util.spec_from_file_location('review', CLI.with_name('dxf-room-wall-opening-review.py'))
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class RoomAreaHandoff(unittest.TestCase):
    def test_two_levels_source_to_editable_model(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def write(name, data):
                p = root/name
                p.write_text(json.dumps(data), encoding='utf-8')
                return p
            def sidecar(p):
                return {'file': p.name, 'sha256': sha(p)}
            def node(code, *args):
                r = subprocess.run(['node','--input-type=module','-e',code,*map(str,args)], cwd=ROOT, capture_output=True, text=True)
                self.assertEqual(r.returncode, 0, r.stderr)
                return r.stdout
            project = root/'base.json'
            node("""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';const p=createBimProject({id:'PUBLIC-AREA-HANDOFF',floorCount:2});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.types=[{id:'SYN-DOOR',name:'Synthetic door',category:'door',materialId:null,parameters:{width:1.2,height:2.1,frameWidth:.05,frameDepth:.08,panelThickness:.04,operation:'fixed'}}];fs.writeFileSync(process.argv[1],JSON.stringify(normalizeBuildingProject(p)));""",project)
            base = json.loads(project.read_text())
            floors, entries, texts = [], [], []
            for i, level in enumerate(base['levels']):
                prefix = 'F'+str(i)
                d = ezdxf.new('R2013', units=6)
                b = d.blocks.new('ROOM')
                corners = [(0,0),(6,0),(6,4),(0,4)]
                outer = b.add_lwpolyline(corners, close=True)
                labels = [b.add_text(t, dxfattribs={'insert':p}) for t,p in [('24.00 m²',(3,2)),('Office',(3,3)),(str(i+101),(4,3))]]
                walls = [(b.add_line(a,c),b.add_line((a[0]+n[0],a[1]+n[1]),(c[0]+n[0],c[1]+n[1]))) for a,c,n in zip(corners,corners[1:]+corners[:1],[(0,-.2),(.2,0),(0,.2),(-.2,0)])]
                jambs = [b.add_line((1,0),(1,-.2)),b.add_line((2.2,-.2),(2.2,0))]
                top = d.modelspace().add_blockref('ROOM',(10,20,3*i))
                def h(e): return [top.dxf.handle,e.dxf.handle]
                wp = [[h(a),h(c)] for a,c in walls]
                jp = list(map(h,jambs))
                texts.append(h(labels[0])[-1])
                source = root/(prefix+'.dxf')
                d.saveas(source,fmt='bin')
                def bind_source():
                    bind = {'sourceSHA256':sha(source),'unitEvidenceSHA256':None}
                    plane = write(prefix+'-plane.json',{**bind,'frameId':prefix,'source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,3*i],'uAxis':[1,0,0],'vAxis':[0,1,0]})
                    bind['projectionEvidenceSHA256'] = sha(plane)
                    boundary = write(prefix+'-boundary.json',{**bind,'selectionSource':'synthetic','outer':[h(outer)],'holes':[]})
                    bind['boundarySelectionSHA256'] = sha(boundary)
                    wall = write(prefix+'-wall.json',{**bind,'selectionSource':'synthetic','pairs':wp})
                    bind['wallSelectionSHA256'] = sha(wall)
                    op = write(prefix+'-opening.json',{**bind,'selectionSource':'synthetic','openings':[{'wallLinePaths':wp[0],'jambLinePaths':jp,'declaredKind':'door'}]})
                    report = write(prefix+'-report.json',review.inspect(source,boundary,sha(boundary),plane,sha(plane),wall,sha(wall),op,sha(op)))
                    manifest = write(prefix+'-area.json',{'sourceSHA256':sha(source),'unitEvidenceSHA256':None,'levels':[{'levelId':level['id'],'frameId':prefix,'projection':sidecar(plane),'planRegion':[-1,-1,7,5],'excludedRegions':[],'rooms':[{'roomId':prefix+'-R','boundary':sidecar(boundary),'areaPath':h(labels[0]),'namePath':h(labels[1]),'numberPath':h(labels[2])}]}]})
                    return report,manifest
                rp,mp = bind_source()
                floors.append({'sourceSHA256':sha(source),'reportSHA256':sha(rp),'levelId':level['id'],'elevation':level['elevation'],'translation':[6,5],'reference':'Synthetic explicit placement','room':{'id':prefix+'-R','name':prefix+' design name','kind':'office','reference':'Synthetic decision'},'walls':[{'id':prefix+'-W'+str(j),'name':'Wall '+str(j),'linePaths':p,'kind':'external','height':3.1,'reference':'Synthetic explicit wall'} for j,p in enumerate(wp)],'openings':[{'id':prefix+'-D','name':'Door','jambLinePaths':jp,'kind':'door','typeId':'SYN-DOOR','height':2.1,'sill':0,'reference':'Synthetic explicit door'}]})
                entries.append({'source':source.name,'review':rp.name,'manifest':mp.name,'manifestSHA256':sha(mp)})
            admission = {'projectSHA256':sha(project),'projectId':base['id'],'projectRevision':base['revision'],'reference':'Synthetic only','floors':floors}
            ap = write('admission.json',admission)
            ep = write('evidence.json',entries)
            def run(name):
                return subprocess.run([sys.executable,str(CLI),str(project),str(ap),sha(ap),str(ep),sha(ep),str(root/name)],cwd=ROOT,capture_output=True,text=True)
            result = run('good')
            self.assertEqual(result.returncode,0,result.stderr)
            out = root/'good'
            receipt = json.loads((out/'area-handoff.json').read_text())
            self.assertEqual(receipt['sourceMapSHA256'],sha(out/'delivery/source-map.json'))
            self.assertFalse(receipt['engineeringApproved'])
            self.assertEqual([r['areaM2'] for r in receipt['rooms']],[24,24])
            self.assertEqual([r['sourceNumber'] for r in receipt['rooms']],['101','102'])
            self.assertEqual(len(json.loads((out/'delivery/source-map.json').read_text())['mapping']),12)
            for f in (out/'delivery').glob('*.dxf'):
                self.assertFalse(ezdxf.readfile(f).audit().errors)
            # Same floor admission, wrong source label: edit actual binary DXF, then
            # independently rebind the entire review and area manifest to the new bytes.
            source = root/entries[1]['source']
            doc = ezdxf.readfile(source)
            doc.entitydb[texts[1]].dxf.text = '25.00 m²'
            doc.saveas(source,fmt='bin')
            self.assertEqual(ezdxf.readfile(source).entitydb[texts[1]].dxf.text,'25.00 m²')
            self.assertNotEqual(run('stale').returncode,0)
            self.assertFalse((root/'stale').exists())
            rp,mp = bind_source()
            floors[1].update(sourceSHA256=sha(source),reportSHA256=sha(rp))
            entries[1].update(manifestSHA256=sha(mp))
            write('admission.json',admission);write('evidence.json',entries)
            bad = run('bad')
            self.assertNotEqual(bad.returncode,0)
            self.assertIn('area:area-mismatch',bad.stderr)
            self.assertFalse((root/'bad').exists())
            doc = ezdxf.readfile(source);doc.entitydb[texts[1]].dxf.text = '24.00 m²';doc.saveas(source,fmt='bin')
            rp,mp = bind_source()
            floors[1].update(sourceSHA256=sha(source),reportSHA256=sha(rp))
            entries[1].update(manifestSHA256=sha(mp))
            write('admission.json',admission);write('evidence.json',entries)
            self.assertEqual(run('repaired').returncode,0)
            wrong = json.loads(mp.read_text());wrong['levels'][0]['levelId'] = 'WRONG'
            write(mp.name,wrong);entries[1]['manifestSHA256'] = sha(mp);write('evidence.json',entries)
            bad = run('wrong-level')
            self.assertNotEqual(bad.returncode,0);self.assertIn('Room identity',bad.stderr)
            self.assertFalse((root/'wrong-level').exists())
            # Change the same room and wall objects, preserve the door jambs and IDs,
            # and use the original native model as the existing revision base.
            doc = ezdxf.readfile(source)
            doc.entitydb[outer.dxf.handle].set_points([(0,0),(7,0),(7,4),(0,4)])
            new_corners = [(0,0),(7,0),(7,4),(0,4)]
            for (a,c), (pa,pb), n in zip(walls,zip(new_corners,new_corners[1:]+new_corners[:1]),[(0,-.2),(.2,0),(0,.2),(-.2,0)]):
                doc.entitydb[a.dxf.handle].dxf.start = pa
                doc.entitydb[a.dxf.handle].dxf.end = pb
                doc.entitydb[c.dxf.handle].dxf.start = (pa[0]+n[0],pa[1]+n[1])
                doc.entitydb[c.dxf.handle].dxf.end = (pb[0]+n[0],pb[1]+n[1])
            doc.entitydb[texts[1]].dxf.text = '28.00 m²'
            doc.saveas(source,fmt='bin')
            rp,mp = bind_source()
            f = floors[1];f.update(sourceSHA256=sha(source),reportSHA256=sha(rp))
            entry = entries[1];entry.update(manifestSHA256=sha(mp))
            prior = out/'delivery';native = prior/'model.json'
            old_model = json.loads(native.read_text())
            rev = write('revision.json',{**admission,'projectSHA256':sha(native),'projectRevision':old_model['revision'],'revisionOfSourceMapSHA256':sha(prior/'source-map.json'),'floors':[f]})
            evidence = write('revision-evidence.json',[entry])
            new = root/'revision'
            result = subprocess.run([sys.executable,str(CLI),str(native),str(rev),sha(rev),str(evidence),sha(evidence),str(new),'--previous',str(prior),'--previous-sha',sha(prior/'source-map.json')],cwd=ROOT,capture_output=True,text=True)
            self.assertEqual(result.returncode,0,result.stderr)
            ledger = json.loads((new/'area-handoff.json').read_text())
            self.assertEqual(ledger['rooms'][0]['areaM2'],28)
            model = json.loads((new/'delivery/model.json').read_text())
            self.assertEqual(model['revision'],old_model['revision']+1)
            quantity = json.loads((new/'delivery/admitted-quantities.json').read_text())
            self.assertEqual(next(q['area'] for q in quantity['rows'] if q['id']=='F1-R'),28)
            old_rooms = {r['id']:r for r in old_model['bim']['authoring']['rooms']}
            new_rooms = {r['id']:r for r in model['bim']['authoring']['rooms']}
            self.assertEqual(old_rooms['F0-R'],new_rooms['F0-R'])
            self.assertEqual(set(old_rooms),set(new_rooms))
            print('Independent area 6*4=24 -> 7*4=28 m2, native revision +1, unchanged F0-R, retained hosted door and stable IDs verified by native revision gate')


if __name__ == '__main__':
    unittest.main()

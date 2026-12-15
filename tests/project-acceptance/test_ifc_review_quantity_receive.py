"""Independent, bounded STEP receiving regression for public synthetic IFC4.
Not a general IFC parser, MVD certification, commercial CAD or engineering approval.
Does not read TA_InternalRoundtrip or call TensorArchitect's importer.
"""
import hashlib
import json
import math
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def split_args(s):
    args, start, depth, quoted, i = [], 0, 0, False, 0
    while i < len(s):
        c = s[i]
        if c == "'":
            if quoted and i+1 < len(s) and s[i+1] == "'":
                i += 2
                continue
            quoted = not quoted
        elif not quoted:
            if c == '(':
                depth += 1
            elif c == ')':
                depth -= 1
            elif c == ',' and depth == 0:
                args.append(s[start:i]); start = i+1
        if depth < 0:
            raise ValueError('bad STEP nesting')
        i += 1
    if quoted or depth:
        raise ValueError('bad STEP argument')
    return args+[s[start:]]

class Graph:
    def __init__(self, path):
        self.header, data = path.read_text(encoding='utf-8').split('\nDATA;\n',1)
        if "FILE_SCHEMA(('IFC4'));" not in self.header:
            raise ValueError('unsupported schema')
        self.rows = {}
        body, self.footer = data.split('\nENDSEC;',1)
        for line in body.splitlines():
            m = re.fullmatch(r'(#\d+)=(IFC[A-Z0-9]+)\((.*)\);',line)
            if not m or m[1] in self.rows:
                raise ValueError('unsupported or duplicate STEP record')
            self.rows[m[1]] = (m[2],split_args(m[3]))
    def of(self, kind):
        return [(n,a) for n,(k,a) in self.rows.items() if k == kind]
    def get(self,n,kind):
        k,a = self.rows[n]
        if k != kind: raise ValueError('unexpected '+k)
        return a
    def product(self,guid):
        ids = [n for n,(_,a) in self.rows.items() if a[0]==repr(guid)]
        if len(ids)!=1: raise ValueError('missing or duplicate GUID')
        return ids[0]
    def list(self,s):
        if not (s.startswith('(') and s.endswith(')')): raise ValueError('expected aggregate')
        return split_args(s[1:-1])
    def sets(self,n):
        return [a[5] for _,a in self.of('IFCRELDEFINESBYPROPERTIES') if n in self.list(a[4])]
    def diagnostic(self,n):
        return [x for x in self.sets(n) if self.rows[x][0]=='IFCPROPERTYSET' and self.rows[x][1][2].startswith("'TA_ReviewGeometry_")]
    def qtos(self,n):
        return [x for x in self.sets(n) if self.rows[x][0]=='IFCELEMENTQUANTITY']
    def fields(self,n):
        return self.list(self.get(n,'IFCPROPERTYSET')[4])
    def review(self,n):
        ds=self.diagnostic(n)
        if not ds or self.qtos(n): raise ValueError('review quantity isolation absent')
        for d in ds:
            markers=[self.get(f,'IFCPROPERTYSINGLEVALUE')[2] for f in self.fields(d) if self.get(f,'IFCPROPERTYSINGLEVALUE')[0]=="'QuantityEligible'"]
            if markers!=['IFCBOOLEAN(.F.)']: raise ValueError('missing or conflicting diagnostic marker')
        return ds
    def solid(self,n):
        shape=self.get(self.rows[n][1][6],'IFCPRODUCTDEFINITIONSHAPE')
        rep,=self.list(shape[2]); body=self.get(rep,'IFCSHAPEREPRESENTATION')
        if body[1:3]!=["'Body'","'SweptSolid'"]: raise ValueError('unsupported shape')
        solid,=self.list(body[3]); return solid,self.get(solid,'IFCEXTRUDEDAREASOLID')
    def volume(self,n):
        _,s=self.solid(n);p=self.get(s[0],'IFCRECTANGLEPROFILEDEF');v=float(p[3])*float(p[4])*float(s[3]);
        if not math.isfinite(v) or v<=0: raise ValueError('invalid volume')
        return v
    def review_box(self,n):
        v=self.volume(n);ds=self.review(n);values=[]
        for d in ds:
            for f in self.fields(d):
                a=self.get(f,'IFCPROPERTYSINGLEVALUE')
                if a[0] in ("'NetVolume'","'GrossVolume'"):
                    m=re.fullmatch(r'IFCVOLUMEMEASURE\((.*)\)',a[2])
                    if not m or not math.isclose(float(m[1]),v,rel_tol=0,abs_tol=1e-9):raise ValueError('stale diagnostic volume')
                    values.append(float(m[1]))
        if not values:raise ValueError('missing volume evidence')
        return v
    def links(self):
        return sorted((k,a[4],a[5]) for k in ('IFCRELVOIDSELEMENT','IFCRELFILLSELEMENT','IFCRELCONTAINEDINSPATIALSTRUCTURE','IFCRELAGGREGATES') for _,a in self.of(k))
    def write(self,path):
        path.write_text(self.header+'\nDATA;\n'+'\n'.join(n+'='+k+'('+','.join(a)+');' for n,(k,a) in self.rows.items())+'\nENDSEC;'+self.footer,encoding='utf-8')

class Receiving(unittest.TestCase):
    def test_independent_review_receiving(self):
        with tempfile.TemporaryDirectory() as tmp:
            out=Path(tmp);subprocess.run(['node',str(ROOT/'scripts/project-acceptance/ifc-review-quantity-receive.mjs'),tmp],check=True)
            src=out/'source.ifc';expected=json.loads((out/'expected.json').read_text());self.assertEqual(sha(src),expected['sourceSHA256'])
            g=Graph(src);links=g.links(); boxes=[]
            for c in expected['boxes']:
                n=g.product(c['guid']);self.assertEqual(g.volume(n),c['volume']);level=g.product(c['level']);self.assertEqual([a[5] for _,a in g.of('IFCRELCONTAINEDINSPATIALSTRUCTURE') if n in g.list(a[4])],[level]);
                if c['review']:self.assertEqual(g.review_box(n),6)
                else:self.assertTrue(g.qtos(n));self.assertFalse(g.diagnostic(n))
                boxes.append(n)
            host,fill,space=(g.product(expected[k]) for k in ('host','fill','space'))
            for n in (host,fill,space):g.review(n)
            opening,=[a[4] for _,a in g.of('IFCRELFILLSELEMENT') if a[5]==fill]
            self.assertEqual([a[4] for _,a in g.of('IFCRELVOIDSELEMENT') if a[5]==opening],[host])
            self.assertTrue(any(space in g.list(a[5]) for _,a in g.of('IFCRELAGGREGATES')))
            n=boxes[0];solid,s=g.solid(n);s[3]='4.';edit=out/'edited.ifc';g.write(edit);reopened=Graph(edit)
            self.assertEqual(reopened.volume(n),8);self.assertEqual(reopened.links(),links)
            with self.assertRaisesRegex(ValueError,'stale diagnostic volume'):reopened.review_box(n)
            self.assertEqual(reopened.review_box(boxes[1]),6)
            self.assertEqual(reopened.review_box(boxes[2]),6)
            original=Graph(src);self.assertEqual([k for k in g.rows if g.rows[k]!=original.rows[k]],[solid])
            for mode in ('missing','conflict','quantity'):
                h=Graph(src);d=h.diagnostic(n)[0];a=h.get(d,'IFCPROPERTYSET');fields=h.fields(d);marker=next(f for f in fields if h.get(f,'IFCPROPERTYSINGLEVALUE')[0]=="'QuantityEligible'")
                if mode=='missing':a[4]='('+','.join(f for f in fields if f!=marker)+')'
                elif mode=='conflict':h.get(marker,'IFCPROPERTYSINGLEVALUE')[2]='IFCBOOLEAN(.T.)'
                else:
                    relation=next(a for _,a in h.of('IFCRELDEFINESBYPROPERTIES') if a[5] in h.qtos(boxes[3]));relation[4]='('+','.join(h.list(relation[4])+[n])+')'
                path=out/(mode+'.ifc');h.write(path)
                with self.assertRaises(ValueError):Graph(path).review(n)
            self.assertEqual(sha(src),expected['sourceSHA256']);print(json.dumps({'sourceSHA256':sha(src),'editedSHA256':sha(edit),'records':len(g.rows),'boxVolumes_m3':[6,6,6,6,6],'editedVolume_m3':8,'changedIfcRecords':[solid],'reviewBoxes':3,'controls':2,'reviewHostFillSpace':3,'relationshipRecords':len(links),'rejected':['stale-volume','missing-marker','conflicting-marker','attached-formal-quantity'],'sourceUnchanged':True},sort_keys=True))

if __name__=='__main__':unittest.main()

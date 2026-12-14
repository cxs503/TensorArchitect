"""Independent native DXF receipt for WP-010 #320 retained synthetic delivery.
Not a production gate, structural solver or professional approval.
Usage: python frame-calculation-cad-receipt.py extracted/results output_dir
"""
import csv, hashlib, json, math, re, sys
from pathlib import Path
from collections import defaultdict
import ezdxf


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


HEADERS = {'frame-displacement': ['工况 / 组合', '节点', 'X位移 / m', 'Y位移 / m', 'Z位移 / m'],
           'frame-extrema': ['工况 / 组合', '杆件', '分量', '最小值', '最大值', '单位']}
MARK = re.compile(r'ROW (\d+) \| LINES (\d+)-(\d+)/(\d+) \| GROUP 1/1(?: \| CONT-IN)?(?: \| CONT-OUT)?')


def parse(doc, digest):
    texts = list(doc.modelspace().query('TEXT'))
    notes = [e.dxf.text for e in texts if e.dxf.layer == 'TA_NOTE']
    require([n for n in notes if n.startswith('INPUT SHA256 ')] == ['INPUT SHA256 ' + digest], 'input digest mismatch')
    ids = [n.removeprefix('TABLE-ID 1/1 ') for n in notes if n.startswith('TABLE-ID ')]
    require(len(ids) == 1 and ids[0] in HEADERS, 'unsupported table')
    table = ids[0]
    header = [e for e in texts if e.dxf.layer == 'TA_TEXT' and abs(e.dxf.insert.y - 256) < 1e-5]
    header.sort(key=lambda e: e.dxf.insert.x)
    require([e.dxf.text for e in header] == HEADERS[table], 'headers changed')
    xs = [e.dxf.insert.x for e in header]
    data = [e for e in texts if e.dxf.layer == 'TA_TEXT' and 45 < e.dxf.insert.y < 250]
    used = set(); segments = []
    for e in texts:
        if e.dxf.layer != 'TA_NOTE' or not e.dxf.text.startswith('ROW '):
            continue
        match = MARK.fullmatch(e.dxf.text)
        require(match is not None, 'row marker malformed')
        row, start, end, total = map(int, match.groups())
        require(1 <= start <= end <= total, 'bad continuation range')
        require(('CONT-IN' in e.dxf.text) == (start > 1) and ('CONT-OUT' in e.dxf.text) == (end < total), 'continuation mismatch')
        # Native writer's receiving marker is 3.5 mm below the final data baseline.
        cells = {}
        for idx, t in enumerate(data):
            delta = t.dxf.insert.y - e.dxf.insert.y - 3.5
            line = end - round(delta / 3.6)
            if start <= line <= end and abs(delta - (end-line)*3.6) < 1e-4:
                col = min(range(len(xs)), key=lambda i: abs(xs[i]-t.dxf.insert.x))
                require(abs(xs[col]-t.dxf.insert.x)<1e-4 and idx not in used and (col,line) not in cells, 'ambiguous CAD cell')
                cells[col,line] = t.dxf.text; used.add(idx)
        segments.append((table,row,start,end,total,cells))
    require(len(used)==len(data), 'unassigned native cell text')
    return segments


def join(segments):
    rows = defaultdict(dict); spans = defaultdict(set); totals = {}
    for table,row,start,end,total,cells in segments:
        key = table,row
        require(totals.setdefault(key,total)==total, 'inconsistent row length')
        seq=set(range(start,end+1))
        require(not spans[key]&seq, 'duplicate row fragment')
        spans[key].update(seq); rows[key].update(cells)
    result = {}
    for key, cells in rows.items():
        require(spans[key]==set(range(1,totals[key]+1)), 'missing row fragment')
        values=[]
        for col in range(len(HEADERS[key[0]])):
            lines=sorted(i for c,i in cells if c==col)
            require(lines and lines==list(range(1,len(lines)+1)), 'missing cell text')
            values.append(''.join(cells[col,i] for i in lines))
        result[key]=values
    return result


def compare(rows, expected):
    require(rows.keys()==expected.keys(), 'missing/extra rows')
    maxerr=0.; cells=0
    for key, vals in expected.items():
        for actual, ref in zip(rows[key],vals,strict=True):
            cells+=1
            if isinstance(ref,str):
                require(actual==ref, f'identity/unit mismatch {key}: {actual!r} != {ref!r}')
            else:
                n=float(actual); require(math.isfinite(n) and n==ref, f'numeric mismatch {key}: {n} != {ref}')
                maxerr=max(maxerr,abs(n-ref))
    return cells,maxerr


def run(root,out):
    out.mkdir(parents=True,exist_ok=True)
    manifest=json.loads((root/'manifest-4.json').read_text()); receipt=json.loads((root/'receipt.json').read_text())['records'][0]
    c=json.loads((root/'calculation-4.json').read_text()); digest=receipt['inputSHA256']
    resolved=[x for x in manifest['files'] if x['name'].endswith('-solve/resolved-input.json')]
    require(len(resolved)==1,'missing resolved input')
    entry=resolved[0]; model_path=root/entry['name'].replace('/','__')
    require(model_path.stat().st_size==entry['bytes'] and sha(model_path)==entry['sha256'],'resolved input manifest mismatch')
    require(json.loads(model_path.read_text())['model']==c['input']==json.loads((root/'model-4.json').read_text()),'resolved/analysis model mismatch')
    require(c['sourceRevision']==receipt['sourceRevision'] and c['sourceModelHash']==receipt['sourceModelSHA256'],'analysis source revision mismatch')
    expected={}; count=defaultdict(int)
    def add(table,row):
        count[table]+=1; expected[table,count[table]]=row
    for case in c['loadCases']+c['combinations']:
        cid=case['selection']['id']
        for n in case['nodes']: add('frame-displacement',[cid,n['id'],*n['displacement']])
        for m in case['members']:
            for component,ext in m['sectionForceExtrema'].items():
                add('frame-extrema',[cid,m['id'],component,ext['min']['value'],ext['max']['value'],'N' if component in ('N','Vy','Vz') else 'N·m'])
    entries=[x for x in manifest['files'] if re.search(r'/[^/]+-solve-\d+\.dxf$',x['name'])]
    require(entries and len({x['name'] for x in entries})==len(entries),'bad manifest inventory')
    segments=[]; pagecounts=defaultdict(int); fragments=0; edits=0; first_page_count=0
    for entry in entries:
        p=root/entry['name'].replace('/','__')
        require(p.is_file() and p.stat().st_size==entry['bytes'] and sha(p)==entry['sha256'],'missing/changed manifest CAD: '+str(p))
        doc=ezdxf.readfile(p); require(not doc.audit().errors,'CAD audit errors')
        s=parse(doc,digest); require(s,'empty page'); segments.extend(s);pagecounts[s[0][0]]+=1
        fragments+=sum(a>1 for _,_,a,_,_,_ in s)
        if not edits: first_page_count=len(s)
        # Independent edit/save/reopen on every calculation sheet. Never change original.
        doc.modelspace().add_text('REVIEW COPY - NOT APPROVED',dxfattribs={'insert':(15,5),'height':2})
        q=out/'roundtrip.dxf';doc.saveas(q);reopened=ezdxf.readfile(q)
        require(parse(reopened,digest)==s and any(e.dxf.text=='REVIEW COPY - NOT APPROVED' for e in reopened.modelspace().query('TEXT')),'edit roundtrip changed table')
        if not edits: q.replace(out/'review-copy.dxf')
        edits+=1
    q.unlink()
    rows=join(segments); cells,err=compare(rows,expected)
    negative={}
    def reject(name,fn):
        try: fn()
        except (ValueError,KeyError) as e: negative[name]=str(e);return
        raise ValueError('negative unexpectedly accepted '+name)
    reject('missing-page',lambda:compare(join(segments[first_page_count:]),expected))
    reject('duplicate-fragment',lambda:join(segments+[segments[0]]))
    reject('wrong-input',lambda:parse(ezdxf.readfile(root/entries[0]['name'].replace('/','__')),'0'*64))
    bad=ezdxf.readfile(root/entries[0]['name'].replace('/','__'))
    cell=next(e for e in bad.modelspace().query('TEXT') if e.dxf.layer=='TA_TEXT' and abs(e.dxf.insert.x-173)<1e-4 and abs(e.dxf.insert.y-242.5)<1e-4)
    cell.dxf.text='123';q=out/'negative-changed-value.dxf';bad.saveas(q)
    reject('changed-value',lambda:compare(join(parse(ezdxf.readfile(q),digest)+segments[first_page_count:]),expected))
    for table,headers in HEADERS.items():
        with (out/(table+'.csv')).open('w',newline='',encoding='utf-8-sig') as f:
            w=csv.writer(f);w.writerow(['row',*headers,'inputSHA256']);w.writerows([i,*rows[table,i],digest] for i in range(1,count[table]+1))
    summary={'scope':'#320 retained public synthetic frame only','base':'b142b7fa5dc3e3ce41f90e22f198fc15a7f5f199','inputSHA256':digest,'sourceRevision':c['sourceRevision'],'sourceModelSHA256':c['sourceModelHash'],'resolvedInputFileSHA256':sha(model_path),'calculationFileSHA256':sha(root/'calculation-4.json'),'manifestFileSHA256':sha(root/'manifest-4.json'),'pages':dict(pagecounts),'rows':dict(count),'cells':cells,'maxNumericError':err,'continuationFragments':fragments,'editedReopened':edits,'negative':negative,'engineeringApproved':False,'readyForConstruction':False,'limitations':['Retained artifact subset, not full delivery manifest verification','No full building, IFC application, DWG, font/print or professional acceptance','DXF extrema do not preserve simultaneous internal force vectors']}
    (out/'receipt.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n');print(json.dumps(summary,ensure_ascii=False))

if __name__=='__main__': run(Path(sys.argv[1]),Path(sys.argv[2]))

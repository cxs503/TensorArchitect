import io,json,zipfile,sys,csv
from pathlib import Path
from audit import audit

def rewrite(z,n,raw):
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as out:
        for name in z.namelist():out.writestr(name,raw if name==n else z.read(name))
    return zipfile.ZipFile(io.BytesIO(buf.getvalue()))

def mutate_csv(z,n,col,value):
    rows=list(csv.reader(io.StringIO(z.read(n).decode('utf-8-sig'))));i=rows[0].index(col);rows[1][i]=value;buf=io.StringIO();csv.writer(buf).writerows(rows);return rewrite(z,n,buf.getvalue().encode('utf-8-sig'))
with zipfile.ZipFile(sys.argv[1]) as outer:
    with zipfile.ZipFile(io.BytesIO(outer.read('office-before.zip'))) as z:
        n='tasks/finish-R0-0/tables/horizontal-finish-quantities.csv'; source='tasks/finish-R0-0/resolved-input.json';d=json.loads(z.read(source));d['project']['bim']['authoring']['openings'][0]['width']+=0.1
        variants={'wrong area':mutate_csv(z,n,'净面积 / m²','52.1'),'wrong rate':mutate_csv(z,n,'单价 / CNY/m²','41'),'changed opening with stale quantity':rewrite(z,source,json.dumps(d).encode())}
        summary='finish-cost-stage/summary.json';d=json.loads(z.read(summary));d['projectRevision']+=1;variants['mixed revision']=rewrite(z,summary,json.dumps(d).encode())
        for name,variant in variants.items():
            try:audit(variant)
            except AssertionError:print(name+': rejected')
            else:raise AssertionError(name+' unexpectedly accepted')
    with zipfile.ZipFile(io.BytesIO(outer.read('residential-missing-price.zip'))) as z:
        n='finish-cost-stage/summary.json';d=json.loads(z.read(n));d['selectedTotal']=d['knownSubtotal'];variant=rewrite(z,n,json.dumps(d).encode())
        try:audit(variant)
        except AssertionError:print('missing price presented as complete: rejected')
        else:raise AssertionError('missing price accepted')

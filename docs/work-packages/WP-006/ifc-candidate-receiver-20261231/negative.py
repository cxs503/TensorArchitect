import io,json,re,sys,zipfile
from audit import audit,sha

def replace_member(q,name,data):
    manifest=json.loads(q.read('manifest.json'))
    for f in manifest['files']:
        if f['name']==name:f.update(bytes=len(data),sha256=sha(data));break
    else:raise ValueError('Missing member in manifest')
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED) as w:
        for n in q.namelist():
            w.writestr(n,data if n==name else json.dumps(manifest).encode() if n=='manifest.json' else q.read(n))
    return zipfile.ZipFile(out)

def run(path):
    results={}
    with zipfile.ZipFile(path) as z:
        for size in [2,4]:
            with zipfile.ZipFile(io.BytesIO(z.read(f'stage-archives/{size}-storeys-after.zip'))) as after, zipfile.ZipFile(io.BytesIO(z.read(f'stage-archives/{size}-storeys-before.zip'))) as before:
                name='footing-stage/combined-candidate.ifc'; data=after.read(name).decode()
                # Change the first reinforcing bar's nominal diameter, leaving its solid unchanged.
                line=next(x for x in data.splitlines() if '=IFCREINFORCINGBAR(' in x)
                fields=line.split(','); assert len(fields)==14
                fields[9]=str(float(fields[9])+0.001)
                wrong=data.replace(line,','.join(fields),1).encode()
                cases={'wrong-diameter':wrong,'old-candidate':before.read(name),'wrong-quantity-eligibility':data.replace("'QuantityEligible',$,IFCBOOLEAN(.F.)","'QuantityEligible',$,IFCBOOLEAN(.T.)",1).encode()}
                for key,value in cases.items():
                    assert value!=after.read(name)
                    with replace_member(after,name,value) as mutated:
                        assert mutated.testzip() is None
                        try: audit(mutated)
                        except AssertionError as e: results[f'{size}-{key}']={'rejected':True,'diagnostic':str(e)[:250]}
                        else: raise AssertionError(f'Unexpected acceptance: {size}-{key}')
    return results
if __name__=='__main__':print(json.dumps(run(sys.argv[1]),indent=2))

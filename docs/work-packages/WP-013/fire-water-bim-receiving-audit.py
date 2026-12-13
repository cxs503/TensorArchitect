"""Independent physical residuals, source coordinates, versioned tables and CAD readback."""
import csv, hashlib, json, math, pathlib, sys
import ezdxf
p=pathlib.Path(sys.argv[1]); load=lambda n:json.loads((p/n).read_text())
x,model,net,calc,geom,r=[load(n+'.json') for n in ('input','source-bim','hydraulic-input','calculation','geometry','receipt')]
checks=0; max_error=0

def check(v):
    global checks
    assert v
    checks+=1

def near(a,b,tol=1e-8):
    global max_error
    e=abs(a-b)/max(1,abs(a),abs(b)); max_error=max(max_error,e); check(e<=tol)

for f in r['files']: check(hashlib.sha256((p/f['name']).read_bytes()).hexdigest()==f['sha256'])
objs={v['id']:v for v in model['bim']['elements']}; levels={v['id']:v for v in model['levels']}; buildings={v['id']:v for v in model['buildings']}
links={v['id']:v for v in net['links']}; nodes={v['id']:v for v in net['nodes']}; rowmap={v['id']:v for v in x['nodes']}
for g in geom:
    o=objs[g['objectId']]; h=o['geometry']; l=levels[o['levelId']]; b=buildings[l['buildingId']]; offset=(b['x'],b['y'],l['elevation'])
    for key,k in [('startM','start'),('endM','end')]:
        for a,z,v in zip(g[key],h[k],offset):near(a,z+v)
    near(g['lengthM'],math.dist(g['startM'],g['endM'])); near(g['innerDiameterM'],h['diameter']-2*h['wallThickness']); near(links[g['objectId']]['lengthM'],g['lengthM']); near(links[g['objectId']]['diameterM'],g['innerDiameterM'])
    for a,b in [(g['startM'],rowmap[g['from']]['pointM']),(g['endM'],rowmap[g['to']]['pointM'])]:near(math.dist(a,b),0)
for a in nodes.values():near(a['elevationM'],rowmap[a['id']]['pointM'][2])
rho,grav,mu=net['fluid']['densityKgM3'],net['fluid']['gravityMS2'],net['fluid']['dynamicViscosityPaS']; limits={v['id']:v for v in x['outlets']}
for s in calc['results']:
    h=s['hydraulic']['results']; by={v['id']:v for v in h['nodes']}; bal={k:0 for k in by}; check(h['converged'])
    for q in h['links']:
        link=links[q['id']]; flow=q['flowM3S']; D=link['diameterM']; v=flow/(math.pi*D**2/4); re=abs(v)*rho*D/mu
        # Independent Colebrook fixed point; no solver friction-factor reuse.
        check(re>4000); f=.02
        for _ in range(100):f=(-2*math.log10(link['roughnessM']/D/3.7+2.51/(re*math.sqrt(f))))**-2
        loss=(f*link['lengthM']/D+link['minorLossCoefficient'])*v*abs(v)/(2*grav)
        near(q['frictionFactor'],f,1e-7); near(q['computedHeadLossM'],loss,1e-7); near(by[q['from']]['headM']-by[q['to']]['headM'],loss,1e-7)
        bal[q['from']]-=flow;bal[q['to']]+=flow
    for k,n in by.items():
        near(n['pressurePa'],rho*grav*(n['headM']-nodes[k]['elevationM'])); near(bal[k]+n['boundarySupplyM3S']-n['demandM3S']-n['emitterFlowM3S'],0,1e-12)
    for o in s['outletChecks']:
        lim=limits[o['outletId']]; e=lim['emitter']; near(o['flowM3S'],e['coefficientM3SPerHeadPower']*max(0,o['pressurePa']/(rho*grav)-e['thresholdHeadM'])**e['exponent'])
    near(s['requiredVolumeM3'],max(s['actualSupplyM3S'],s['minimumDemandM3S'])*s['scenario']['durationS'])
check(calc['governingFlowScenarioId']=='both' and calc['governingVolumeScenarioId']=='upper')
for n in ('scenarios','outlets','pipe-duty','pipe-quantities'):
    for row in csv.DictReader((p/(n+'.csv')).open(encoding='utf-8-sig')):
        for k in ('modelSHA256','inputSHA256','resultSHA256'):check(row[k]==r[k])
# Validate independently editable native drawing structure, not every CAD cell or printed font.
files=sorted(p.glob('*.dxf'))
for f in files:
    d=ezdxf.readfile(f); a=d.audit();check(not a.errors and not a.fixes);check(len(d.modelspace())>0);check(d.units==4)
    check(any(r['inputSHA256'][:20] in e.dxf.text for e in d.modelspace().query('TEXT')))
for f in files[-2:]:
    d=ezdxf.readfile(f); d.modelspace().add_text('independent edit check',dxfattribs={'height':2}); out=p/(f.stem+'-edit.dxf');d.saveas(out);check(any(e.dxf.text=='independent edit check' for e in ezdxf.readfile(out).modelspace().query('TEXT')))
check(not r['engineeringApproved'] and r['coverage']['realProjectDenominator'] is None)
print(json.dumps({'checks':checks,'maxScaledError':max_error,'cadFiles':len(files),'editedCopies':2}))

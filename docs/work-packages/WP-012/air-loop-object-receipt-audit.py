"""Independent CSV/geometry/pressure/room/thermal check of the public fixture."""
import csv, hashlib, json, math, pathlib, sys
fixture, output = map(pathlib.Path, sys.argv[1:3])
load = lambda p: json.loads(p.read_text())
p, x, y = (load(fixture / (n + '.json')) for n in ('source-bim', 'input', 'calculation'))
r = load(output / 'receipt.json')
checks = 0
max_error = 0.0

def check(value):
    global checks
    assert value
    checks += 1

def near(a, b):
    global max_error
    e = abs(a-b)/max(1, abs(a), abs(b))
    max_error = max(max_error, e)
    check(e <= 1e-9)

for f, name in zip(r['files'], ['roomRows', 'objectRows', 'crossings']):
    data = (output / f['name']).read_bytes()
    check(hashlib.sha256(data).hexdigest() == f['sha256'])
    rows = list(csv.DictReader(data.decode('utf-8-sig').splitlines()))
    check(len(rows) == f['rows'] == len(r[name]))
    for a, b in zip(rows, r[name]):
        for key in ['modelSHA256', 'inputSHA256', 'resultSHA256', 'conditionId']:
            check(a[key] == r[key])
        for key, v in b.items():
            if isinstance(v, (int, float)):
                near(float(a[key]), v)
            else:
                check(a[key] == ('' if v is None else str(v)))

rs = y['results']; entries = {q['objectId']: q for q in r['objectRows']}
for q in rs['components']:
    row = entries[q['objectId']]
    near(row['flowM3S'], q['flowM3S']); near(row['pressureLossPa'], q['lossK']*row['flowM3S']**2)
    near(row['pressureLossPa'], q['inletPressurePa']-q['outletPressurePa'])
check(len(entries)==29)
levels = {l['id']:l for l in p['levels']}; buildings = {b['id']:b for b in p['buildings']}
expected = {}
for obj in p['bim']['elements']:
    g=obj['geometry']; l=levels[obj['levelId']]; b=buildings[l['buildingId']]
    check(entries[obj['id']]['levelId']==l['id']); check(entries[obj['id']]['systemId']==obj['systemId'])
    if g['kind']!='segment': continue
    a=[g['start'][i]+v for i,v in enumerate((b['x'], b['y'], l['elevation']))]
    z=[g['end'][i]+v for i,v in enumerate((b['x'], b['y'], l['elevation']))]
    for lev in levels.values():
        h=lev['elevation']
        if lev['buildingId']==l['buildingId'] and min(a[2],z[2])<h<max(a[2],z[2]):
            w=(h-a[2])/(z[2]-a[2]); expected[(obj['id'],lev['id'])]=[a[i]+w*(z[i]-a[i]) for i in range(3)]
check(len(expected)==len(r['crossings'])==3)
for v in r['crossings']:
    for k,a in zip(('xM','yM','zM'),expected.pop((v['objectId'],v['crossedLevelId']))): near(v[k],a)
check(not expected)
service=x['connectorPressureInput']['interfaceInput']['combinedInput']['returnPressureInput']['returnInput']['roomServiceInput']; supply=service['supply']; source={v['spaceId']:v for v in service['rooms']}; terminals={t['id']:t for t in service['fanInput']['terminals']}
def air(t,rh):
    pv=rh*610.94*math.exp(17.625*t/(243.04+t)); w=.621945*pv/(101325-pv); v=287.055*(t+273.15)/(101325-pv); return w,v
ws,vs=air(supply['temperatureC'],supply['relativeHumidity'])
for row in r['roomRows']:
    if row['spaceId'] not in source:
        check(row['serviceStatus']=='unmapped' and row['actualSupplyM3S'] is None); continue
    req=source[row['spaceId']]; w,_=air(req['temperatureC'],req['relativeHumidity']); prior=terminals[req['terminalId']]['requiredFlowM3S']
    topology=next(v for v in x['connectorPressureInput']['interfaceInput']['combinedInput']['loopInput']['rooms'] if v['spaceId']==row['spaceId'])
    flow=max(req['minimumSupplyM3S'],req['sensibleW']*vs/((1006+1860*ws)*(req['temperatureC']-supply['temperatureC'])),req['moistureKgS']*vs/(w-ws),prior,topology['minimumSupplyM3S'])
    near(row['minimumSupplyM3S'],flow); check(row['actualSupplyM3S']>=flow)
fan=entries['fan']; near(fan['fanShaftPowerW'],fan['flowM3S']*fan['fanPressureRisePa']/rs['fan']['operatingPoint']['totalEfficiency'])
d=rs['thermalDuty']['thermal']; coil=entries['coil']; m=rs['totalDryAirKgS']; mi=d['inlet']; tc=d['coilTemperatureC']; wc=d['coil']['outlet']['humidityRatio']; enthalpy=lambda t,w:1006*t+w*(2501000+1860*t)
near(coil['condensateKgS'],m*(mi['humidityRatio']-wc)); near(coil['coolingW'],m*(enthalpy(mi['temperatureC'],mi['humidityRatio'])-enthalpy(tc,wc)-(mi['humidityRatio']-wc)*4180*tc)); near(coil['reheatW'],m*(1006+1860*wc)*(d['supply']['temperatureC']-tc))
check(r['coverage']['realProjectDenominator'] is None and not r['fullModelServiceVerified'] and not r['engineeringApproved'])
print(json.dumps({'checks':checks,'maximumScaledError':max_error,'status':'passed-public-synthetic-fixture'}))

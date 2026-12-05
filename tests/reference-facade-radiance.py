#!/usr/bin/env python3
"""Execute an independent Radiance cross-check; never silently skip a missing engine.

Install into a separate venv: python -m pip install pyradiance==1.3.1
Run: python tests/reference-facade-radiance.py --output docs/facade-radiance-validation.json

Geometry is independently constructed here from explicit dimensions, not from sceneSurfaces.
NOAA sun directions are shared inputs; this is not an independent solar-position test.
"""
import argparse
import copy
import datetime
import hashlib
import importlib.metadata
import json
import math
import pathlib
import platform
import random
import subprocess
import tempfile

try:
    import pyradiance as pr
except ImportError as exc:
    raise SystemExit('Radiance was NOT executed: install pinned pyradiance==1.3.1 in an isolated venv.') from exc

ROOT = pathlib.Path(__file__).resolve().parents[1]
SEED = 1729
RAYS_PER_CASE = 3000
RAY_MISMATCH_LIMIT = 0
DIRECT_IRRADIANCE_TOLERANCE = .15  # W/m², fixed before running
DENSE_INCIDENT_RELATIVE_TOLERANCE = .05
DENSE_SKY_ABSOLUTE_TOLERANCE = .02


def sha(data):
    return hashlib.sha256(data).hexdigest()


def node(program, data=None):
    completed = subprocess.run(['node', '--input-type=module', '-e', program],
                               input=json.dumps(data) if data is not None else '',
                               capture_output=True, text=True, cwd=ROOT, check=True)
    return json.loads(completed.stdout)


def world(scene, u, v, n, vector=False):
    a = math.radians(scene['facade']['azimuth'])
    origin = {'x': 0, 'y': 0, 'z': 0} if vector else scene['facade']['origin']
    return (origin['x'] - u * math.cos(a) + n * math.sin(a),
            origin['y'] + v,
            origin['z'] + u * math.sin(a) + n * math.cos(a))


def radiance_geometry(scene):
    # All rays start in an aperture and point outwards. Coplanar wall/glazing cannot
    # occlude them, so this independently assembled reference contains only shades/boxes.
    out = ['void plastic opaque\n0\n0\n5 0 0 0 0 0\n']

    def polygon(name, points):
        coords = [c for p in points for c in world(scene, *p)]
        out.append(f'opaque polygon {name}\n0\n0\n{len(coords)} ' + ' '.join(f'{x:.15g}' for x in coords) + '\n')

    for i, w in enumerate(scene['windows']):
        u, v, r, t = w['u'], w['v'], w['u'] + w['width'], w['v'] + w['height']
        if w['overhang']:
            d = w['overhang']
            polygon(f'window_{i}_top', [(u,t,0),(r,t,0),(r,t,d),(u,t,d)])
        for side, position in [('leftFin',u),('rightFin',r)]:
            if w[side]:
                polygon(f'window_{i}_{side}', [(position,v,0),(position,t,0),(position,t,w[side]),(position,v,w[side])])
    for i, b in enumerate(scene['obstacles']):
        # Build all six faces directly from eight box vertices, independently of JS mesh.
        u,v,n = b['u'],b['v'],b['n']; r,t,f = u+b['width'],v+b['height'],n+b['depth']
        corners = [(u,v,n),(r,v,n),(r,t,n),(u,t,n),(u,v,f),(r,v,f),(r,t,f),(u,t,f)]
        for j, face in enumerate([(0,1,2,3),(4,5,6,7),(0,3,7,4),(1,2,6,5),(3,2,6,7),(0,1,5,4)]):
            polygon(f'box_{i}_face_{j}', [corners[k] for k in face])
    return ''.join(out).encode()


def ray_line(scene, point, direction):
    coords = (*world(scene, *point), *world(scene, *direction, vector=True))
    return ' '.join(f'{x:.15g}' for x in coords) + '\n'


def ray_hits(scene, octree, rays):
    payload = ''.join(ray_line(scene,(r['u'],r['v'],r.get('n',0)),tuple(r['direction'][k] for k in ('u','v','n'))) for r in rays).encode()
    output = pr.rtrace(payload, octree, header=False, outspec='s', params=['-ab','0','-av','0','0','0','-bv+'])
    names = output.decode().split()
    if len(names) != len(rays):
        raise RuntimeError(f'Radiance returned {len(names)} records for {len(rays)} rays')
    return [name != '*' for name in names], {'inputSha256':sha(payload),'outputSha256':sha(output)}


def grid(window, size):
    return [(window['u']+(x+.5)/size*window['width'],window['v']+(y+.5)/size*window['height'],0)
            for y in range(size) for x in range(size)]


def random_rays(scene, rng, low_sun=False):
    out=[]
    for _ in range(RAYS_PER_CASE):
        w=rng.choice(scene['windows'])
        vertical=rng.uniform(.0001,.15) if low_sun else rng.uniform(.0001,.9999)
        phi=rng.uniform(-math.pi/2+.0001,math.pi/2-.0001); r=math.sqrt(1-vertical*vertical)
        out.append({'u':w['u']+rng.uniform(.0001,.9999)*w['width'],
                    'v':w['v']+rng.uniform(.0001,.9999)*w['height'],
                    'direction':{'u':r*math.sin(phi),'v':vertical,'n':r*math.cos(phi)}})
    return out


def instant_radiance(scene, geometry, sun, directory):
    # A small deterministic solar source isolates projection and direct shadowing.
    # -ds 0 and -dj 0 request one central shadow sample, matching a geometric sun point.
    if sun['altitude'] <= 0 or sun['local']['n'] <= 0:
        raise RuntimeError('Instant irradiance reference requires an outward sun above the horizon')
    diameter=.01
    solid_angle=2*math.pi*(1-math.cos(math.radians(diameter/2)))
    radiance=scene['scenario']['dni']/solid_angle
    dx,dy,dz=(sun['direction'][k] for k in ('x','y','z'))
    light=(f'\nvoid light sunlight\n0\n0\n3 {radiance:.15g} {radiance:.15g} {radiance:.15g}\n'
           f'sunlight source solar\n0\n0\n4 {dx:.15g} {dy:.15g} {dz:.15g} {diameter}\n').encode()
    octree=directory/'sun.oct';octree.write_bytes(pr.oconv(stdin=geometry+light))
    points=[p for w in scene['windows'] for p in grid(w,20)]
    payload=''.join(ray_line(scene,p,(0,0,1)) for p in points).encode()
    params=['-ab','0','-av','0','0','0','-dt','0','-dc','1','-ds','0','-dj','0','-dr','0','-bv+']
    output=pr.rtrace(payload,octree,header=False,irradiance=True,params=params)
    values=[float(line.split()[0]) for line in output.decode().splitlines()]
    if len(values)!=len(points):raise RuntimeError('Radiance irradiance output length mismatch')
    return [sum(values[i*400:(i+1)*400])/400 for i in range(len(scene['windows']))],{
        'solarSourceAngularDiameterDegrees':diameter,'sourceRadianceWm2Sr':radiance,
        'samplesPerWindow':400,'parameters':['-h','-I+',*params],
        'inputSha256':sha(payload),'outputSha256':sha(output)}


def dense_reference(scene, octree, times):
    # Different aperture density and different angular quadrature from the browser kernel.
    # Sky: equal-area Fibonacci/irrational rotation sampling of the quarter sphere.
    count=2048;golden=(math.sqrt(5)-1)/2
    directions=[]
    for i in range(count):
        vertical=(i+.5)/count;phi=math.pi*((i*golden+.5)%1-.5);r=math.sqrt(1-vertical*vertical)
        directions.append({'u':r*math.sin(phi),'v':vertical,'n':r*math.cos(phi)})
    rows=[]
    for w in scene['windows']:
        solar=0;solar_points=grid(w,30)
        for t in times:
            if t['energy']<=0:continue
            rays=[{'u':p[0],'v':p[1],'direction':t['direction']} for p in solar_points]
            hits,_=ray_hits(scene,octree,rays)
            solar+=t['energy']*(len(hits)-sum(hits))/len(hits)
        visible=0;sky_points=grid(w,12)
        # Chunk by 12 sensor points to bound memory and retain all actual rays.
        for start in range(0,len(sky_points),12):
            rays=[{'u':p[0],'v':p[1],'direction':d} for p in sky_points[start:start+12] for d in directions]
            hits,_=ray_hits(scene,octree,rays);visible+=len(hits)-sum(hits)
        rows.append({'id':w['id'],'incidentKWhM2':solar,'skyView':visible/(len(sky_points)*len(directions))})
    return {'solarGrid':30,'solarTimeStepMinutes':5,'skyGrid':12,'skyDirections':count,
            'skySampling':'equal-solid-angle Fibonacci / irrational azimuth rotation, independent of product grid',
            'windows':rows}


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=pathlib.Path,required=True);args=parser.parse_args()
    default=node("import {DEFAULT_SCENE} from './dist/core/facade-scene.js'; console.log(JSON.stringify(DEFAULT_SCENE));")
    rotated=copy.deepcopy(default);rotated['facade']['azimuth']=233;rotated['facade']['origin']={'x':10,'y':3,'z':-20}
    rotated['windows'][0].update(leftFin=.9,rightFin=.3);rotated['windows'][4]['overhang']=1.5
    rotated['scenario'].update(startHour=14,endHour=16)
    low=copy.deepcopy(default);low['location']={'latitude':0,'longitude':0,'timezone':0};low['scenario'].update(month=3,day=21,startHour=17.4,endHour=18.4,stepMinutes=10)
    neighbor=copy.deepcopy(default);neighbor['facade'].update(width=6,height=8,azimuth=180);neighbor['obstacles']=[]
    neighbor['location']={'latitude':45,'longitude':0,'timezone':0};neighbor['scenario'].update(month=6,day=21,startHour=11,endHour=13,stepMinutes=30)
    lower={'id':'W01','name':'lower','u':1,'v':1,'width':2,'height':2,'glassSHGC':.5,'overhang':0,'leftFin':0,'rightFin':0,'locked':False}
    upper={**lower,'id':'W02','name':'upper','v':4,'overhang':1.5};neighbor['windows']=[lower,upper];neighbor['constraints']['maxProjection']=3
    scenes=[('default',default),('rotated-and-translated',rotated),('low-sun',low),('neighbor-shade',neighbor)]
    rng=random.Random(SEED)
    cases=[{'id':name,'scene':scene,'rays':random_rays(scene,rng,name=='low-sun')} for name,scene in scenes]
    actual=node("""
      import fs from 'node:fs';
      import {evaluateScene,traceSceneRays} from './dist/core/facade-solver.js';
      import {sunPosition} from './dist/core/physics.js';
      const cases=JSON.parse(fs.readFileSync(0,'utf8'));
      console.log(JSON.stringify(cases.map(c=>{
        const fine=evaluateScene(c.scene,{quality:'fine'}),standard=evaluateScene(c.scene),times=[];
        const a=c.scene.facade.azimuth*Math.PI/180;
        for(let start=c.scene.scenario.startHour;start<c.scene.scenario.endHour-1e-10;start+=5/60){
          const dt=Math.min(5/60,c.scene.scenario.endHour-start),hour=start+dt/2;
          const s=sunPosition({...c.scene.location,...c.scene.scenario,hour});
          const d={u:-Math.cos(a)*s.direction.x+Math.sin(a)*s.direction.z,v:s.direction.y,n:Math.sin(a)*s.direction.x+Math.cos(a)*s.direction.z};
          times.push({hour,direction:d,energy:s.altitude>0&&d.n>0?c.scene.scenario.dni*d.n*dt/1000:0});
        }
        for(const r of [fine,standard])for(const w of r.windows)delete w.grid;
        return {id:c.id,fine,standard,times,hits:traceSceneRays(c.scene,c.rays).map(x=>x.blocked)};
      })));
    """,cases)
    prroot=pathlib.Path(pr.__file__).parent
    version=subprocess.run([str(prroot/'bin/rtrace'),'-version'],capture_output=True,text=True,check=True).stdout.strip()
    result={'engineVersion':'0.2.0','status':'executed','executedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'pyradianceVersion':importlib.metadata.version('pyradiance'),'numpyVersion':importlib.metadata.version('numpy'),'radianceVersion':version,
            'pythonVersion':platform.python_version(),'platform':platform.platform(),'randomSeed':SEED,
            'rtraceBinarySha256':sha((prroot/'bin/rtrace').read_bytes()),
            'sourceSha256':{str(path.relative_to(ROOT)):sha(path.read_bytes()) for path in [ROOT/'dist/core/facade-scene.js',ROOT/'dist/core/facade-solver.js',ROOT/'dist/core/facade-search.js',ROOT/'dist/core/physics.js',ROOT/'dist/core/geometry.js',pathlib.Path(__file__)]},
            'tolerances':{'randomRayMismatchCount':RAY_MISMATCH_LIMIT,'instantIrradianceAbsoluteWm2':DIRECT_IRRADIANCE_TOLERANCE,'denseIncidentRelative':DENSE_INCIDENT_RELATIVE_TOLERANCE,'denseSkyAbsolute':DENSE_SKY_ABSOLUTE_TOLERANCE},
            'sources':['https://lbnl-eta.github.io/pyradiance/','https://radsite.lbl.gov/radiance/man_html/rtrace.1.html'],
            'cases':[],'limitations':[
              'Independent Radiance engine and independently assembled shade/box surfaces. Shared explicit scene and NOAA solar directions; no independent solar-position validation in this record.',
              'Visibility and direct-only irradiation cross-checks, not a reflected indoor daylight simulation or a thermal/energy model.',
              'Four synthetic validation scenes, no customer project, site measurement, CAD receipt, professional review or code certification.',
              'Dense-reference differences are numerical observations for this example, not universal error bounds. Radiance binaries are external test dependencies, not shipped with the browser app.']}
    with tempfile.TemporaryDirectory(prefix='tensorarchitect-radiance-') as td:
        directory=pathlib.Path(td)
        for case,check in zip(cases,actual):
            scene=case['scene'];geometry=radiance_geometry(scene)
            octree=directory/'opaque.oct';octree.write_bytes(pr.oconv(stdin=geometry))
            hits,hit_hashes=ray_hits(scene,octree,case['rays'])
            mismatches=sum(a!=b for a,b in zip(hits,check['hits']))
            irradiance,instant_settings=instant_radiance(scene,geometry,check['fine']['sun'],directory)
            instant=[]
            for w,rad in zip(check['fine']['windows'],irradiance):
                js=scene['scenario']['dni']*check['fine']['sun']['local']['n']*w['instantSunlitFraction']
                instant.append({'id':w['id'],'radianceWm2':rad,'javascriptWm2':js,'absoluteDifferenceWm2':abs(rad-js)})
            row={'id':case['id'],'scene':scene,'geometrySha256':sha(geometry),'sun':check['fine']['sun'],
                 'randomRays':{'count':len(hits),'mismatches':mismatches,**hit_hashes},
                 'instantIrradiance':{'settings':instant_settings,'windows':instant,'maxAbsoluteDifferenceWm2':max(w['absoluteDifferenceWm2'] for w in instant)},
                 'standard':check['standard'],'fine':check['fine']}
            if case['id']=='default':
                dense=dense_reference(scene,octree,check['times'])
                for ref,w in zip(dense['windows'],check['fine']['windows']):
                    ref['fineIncidentRelativeDifference']=abs(ref['incidentKWhM2']-w['incidentKWhM2'])/max(ref['incidentKWhM2'],1e-12)
                    ref['fineSkyAbsoluteDifference']=abs(ref['skyView']-w['skyView'])
                dense['passed']=all(w['fineIncidentRelativeDifference']<=DENSE_INCIDENT_RELATIVE_TOLERANCE and w['fineSkyAbsoluteDifference']<=DENSE_SKY_ABSOLUTE_TOLERANCE for w in dense['windows'])
                row['denseReference']=dense
            row['passed']=(mismatches<=RAY_MISMATCH_LIMIT and row['instantIrradiance']['maxAbsoluteDifferenceWm2']<=DIRECT_IRRADIANCE_TOLERANCE and row.get('denseReference',{}).get('passed',True))
            result['cases'].append(row)
            print(json.dumps({'case':case['id'],'rayMismatches':mismatches,'maxIrradianceErrorWm2':row['instantIrradiance']['maxAbsoluteDifferenceWm2'],'passed':row['passed']}),flush=True)
    result['passed']=all(c['passed'] for c in result['cases'])
    args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(f'Wrote {args.output}; passed={result["passed"]}',flush=True)
    if not result['passed']:raise SystemExit(1)


if __name__=='__main__':
    main()

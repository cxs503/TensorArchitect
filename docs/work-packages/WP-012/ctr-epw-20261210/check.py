"""Independent PDF word coordinates, decimal temperature histogram and per-hour CSV readback."""
from collections import Counter
from decimal import Decimal as D
from hashlib import sha256
import csv, json, sys
from pathlib import Path
import fitz

root,results=map(Path,sys.argv[1:3])
receipt=json.loads((results/'weather-comparison.json').read_bytes())
a,b=receipt['before'],receipt['after']
for k,v in [('before',a),('after',b)]:
    name=receipt['originals'][k]['name'];w=fitz.open(root/name)[1].get_text('words')
    anchors=[t for t in w if t[4]=='5,618'];assert len(anchors)==1
    baseline=(anchors[0][1]+anchors[0][3])/2
    row=sorted([x for x in w if x[1]<=baseline<=x[3]],key=lambda x:x[0])
    assert ' '.join(t[4] for t in row if t[0]<365)=='EXT WALL - FIBER CEMENT - SMALL: Wood Frame, 16" o.c.'
    assert int(row[-1][4])==v['assembly']['printedUaBtuHourF'] and float(row[-2][4])==v['assembly']['uBtuHourFt2F']
assert [v['assembly']['printedUaBtuHourF'] for v in (a,b)]==[225,275]
assert [v['buildingPrintedUaBtuHourF'] for v in (a,b)]==[3901,4104]
weather=(root/receipt['originals']['weather']['name']).read_text().splitlines()[8:]
rows=list(csv.DictReader((results/'weather-comparison.csv').open()))
assert len(rows)==len(weather)==8760
assert sha256((results/'weather-comparison.csv').read_bytes()).hexdigest()==receipt['hourlyCSV']['sha256']
hists=[Counter() for _ in range(12)]
base=D(65); factor=D('1055.05585262')/D(3600)*D('1.8')/1000
for raw,line in zip(weather,rows):
    fields=raw.split(',');year,m,d,h=map(int,fields[:4]);t=D(fields[6]);hists[m-1][t]+=1
    assert [int(line[k]) for k in ['epwSourceYear','month','day','hourEndingLocalStandard']]==[year,m,d,h]
    assert D(line['dryBulbC'])==t
    delta=base-(t*D('1.8')+32)
    for side,dt in [('Below',max(delta,0)),('Above',max(-delta,0))]:
        for typ,mult in [('beforeWall',225),('afterWall',275),('deltaWall',50),('beforeEnvelope',3901),('afterEnvelope',4104)]:
            column=typ+side+('Index' if 'Envelope' in typ else '')+'KWh'
            expected=D(mult)*D(dt)/D('1.8')*factor
            assert abs(D(line[column])-expected)<D('1e-9')
totals=[]
for hist,native in zip(hists,receipt['months']):
    low=sum(max(D(0),(base-32)/D('1.8')-t)*n for t,n in hist.items())
    high=sum(max(D(0),t-(base-32)/D('1.8'))*n for t,n in hist.items())
    assert sum(hist.values())==native['hours'] and abs(low-D(str(native['differenceBelowK'])))<D('1e-8')
    assert abs(high-D(str(native['differenceAboveK'])))<D('1e-8')
    totals.append((low,high))
low,high=map(sum,zip(*totals));year=receipt['year']
for key,expected in [('deltaWallBelowKWh',50*low*factor),('deltaWallAboveKWh',50*high*factor),
                     ('afterEnvelopeBelowIndexKWh',4104*low*factor),('beforeEnvelopeBelowIndexKWh',3901*low*factor)]:
    assert abs(D(str(year[key]))-expected)<D('1e-7')
print(json.dumps({'sourceRevision':receipt['sourceRevision'],'station':receipt['weather']['station'],'hours':len(rows),'sourceYears':receipt['weather']['sourceYears'],
    'belowDegreeHours':float(low),'aboveDegreeHours':float(high),'wallBeforeBelowKWh':year['beforeWallBelowKWh'],'wallAfterBelowKWh':year['afterWallBelowKWh'],
    'wallDeltaBelowKWh':year['deltaWallBelowKWh'],'wallDeltaAboveKWh':year['deltaWallAboveKWh'],
    'buildingIndexDeltaBelowKWh':year['afterEnvelopeBelowIndexKWh']-year['beforeEnvelopeBelowIndexKWh'],
    'hourlyColumnComparisons':len(rows)*10,'siteEnergyEstablished':False,'engineeringApproved':False},indent=2))

"""Regenerate independent reference fixtures. Test runtime needs no Python dependency.

Solar ephemeris: US Naval Observatory approximate solar coordinates, independent
of the NOAA fractional-year series used by the app. Sky reference: SciPy adaptive
integration (unshaded); dense aperture quadrature with ray/plane occlusion (shaded).
"""
from datetime import datetime, timezone, timedelta
from math import sin, cos, asin, atan2, pi, sqrt
from pathlib import Path
import json
import numpy as np
from scipy.integrate import dblquad

D2R=pi/180
def usno(year,month,day,hour,lat,lon,tz):
    stamp=datetime(year,month,day,tzinfo=timezone.utc)+timedelta(hours=hour-tz)
    jd=stamp.timestamp()/86400+2440587.5
    d=jd-2451545
    g=(357.529+.98560028*d)%360
    q=(280.459+.98564736*d)%360
    lon_s=(q+1.915*sin(g*D2R)+.020*sin(2*g*D2R))%360
    obliquity=(23.439-.00000036*d)*D2R
    ra=atan2(cos(obliquity)*sin(lon_s*D2R),cos(lon_s*D2R))/D2R%360
    dec=asin(sin(obliquity)*sin(lon_s*D2R))
    eqt=((q-ra+180)%360-180)*4
    ha=(hour*60+4*lon-60*tz+eqt)/4-180
    lt=lat*D2R; ha*=D2R
    v=[-cos(dec)*sin(ha),sin(lt)*sin(dec)+cos(lt)*cos(dec)*cos(ha),
       cos(lt)*sin(dec)-sin(lt)*cos(dec)*cos(ha)]
    return {'direction':dict(zip(['x','y','z'],v)),
            'altitude':asin(v[1])/D2R,'azimuth':atan2(v[0],v[2])/D2R%360}

solar=[]
for lat,lon,tz in [(30.2741,120.1551,8),(51.5074,-.1278,0),(-37.8136,144.9631,10),(1.3521,103.8198,8)]:
    for month in [3,6,9,12]:
        for hour in [8,12,16]:
            args={'year':2026,'month':month,'day':21,'hour':hour,'latitude':lat,'longitude':lon,'timezone':tz}
            solar.append({'input':args,'expected':usno(2026,month,21,hour,lat,lon,tz)})

# Window 2m wide, sill=.8m, height=2m, centre sensor at x=0,y=.8m,depth=2m.
def kernel(y,x):
    r2=x*x+(y-.8)**2+4
    return (1+2*(y-.8)/sqrt(r2))/3*(y-.8)*2/(r2*r2)
integral,error=dblquad(kernel,-1,1,lambda _:.8,lambda _:2.8,epsabs=1e-12,epsrel=1e-12)
unshaded=100*.65*integral/(7*pi/9)

def dense_sky(overhang,fin,n=1600):
    x=np.linspace(-1,1,n,endpoint=False)+1/n
    y=np.linspace(.8,2.8,n,endpoint=False)+1/n
    X,Y=np.meshgrid(x,y)
    dx=X;dy=Y-.8;dn=2
    blocked=np.zeros_like(X,dtype=bool)
    if overhang>0:
        t=(2.8-Y)/dy
        xx=X+t*dx;zz=t*dn
        blocked|=(zz<=overhang)&(abs(xx)<=1)
    if fin>0:
        t=(np.sign(dx)-X)/dx
        yy=Y+t*dy;zz=t*dn
        blocked|=(zz<=fin)&(yy>=.8)&(yy<=2.8)
    r2=dx*dx+dy*dy+4
    integrand=(1+2*dy/np.sqrt(r2))/3*dy*dn/(r2*r2)
    return 100*.65*np.where(blocked,0,integrand).sum()*4/n**2/(7*pi/9)

data={'sources':{
    'solar':'https://aa.usno.navy.mil/faq/sun_approx',
    'sky':'https://www.cie.co.at/publications/cie-standard-overcast-sky-and-clear-sky'},
    'solar':solar,'sky':{
    'window':{'width':2,'height':2,'sill':.8},'point':{'x':0,'y':.8,'depth':2},'VT':.65,
    'unshaded':unshaded,'quadAbsError':error,
    'shaded':[{'overhang':o,'fin':f,'expected':dense_sky(o,f),'apertureGrid':1600}
              for o,f in [(1,0),(0,.5),(1,.5)]]}}
path=Path(__file__).with_name('reference-physics.json')
path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({'solarCases':len(solar),'sky':data['sky']},ensure_ascii=False,indent=2))

import test from 'node:test';
import assert from 'node:assert/strict';
import {saturationPressurePa,psychrometricState,mixMoistAir,coolMoistAir} from '../../dist/core/hvac/psychrometrics.js';
function suite(test,assert){
  const near=(a,b,rel=1e-10,abs=1e-12)=>assert.ok(Math.abs(a-b)<=Math.max(abs,Math.abs(b)*rel),`${a} vs ${b}`);
  const str=(t,r,m)=>({temperatureC:t,relativeHumidity:r,dryAirKgS:m,sources:{temperatureC:'synthetic T',relativeHumidity:'synthetic RH',dryAirKgS:'synthetic dry-air mass flow'}});
  const P=101325,src={pressurePa:'synthetic pressure'},cs={...src,outletTemperatureC:'synthetic leaving temperature'};
  const air=(t,r,p=P)=>psychrometricState({temperatureC:t,relativeHumidity:r,pressurePa:p,sources:{temperatureC:'synthetic T',relativeHumidity:'synthetic RH',pressurePa:'synthetic pressure'}});
  const values=[];
  test('saturation pressure versus independent IAPWS-IF97 table',()=>{
    for(const [t,ref] of [[0,611.3],[20,2338.8],[30,4245.5],[40,7384.4],[60,19953]]){
      const actual=saturationPressurePa(t);
      near(actual,ref,.006);
      values.push({temperatureC:t,referencePa:ref,actualPa:actual,relativeError:Math.abs(actual-ref)/ref});
    }
  });
  test('dew point inverse and dry or below-range status',()=>{
    for(const [t,r,p] of [[30,.6,P],[40,.85,80000],[20,.5,110000],[60,1,60000]]){
      const a=air(t,r,p);let lo=0,hi=60;
      for(let k=0;k<70;k++){const mid=(lo+hi)/2;if(saturationPressurePa(mid)<a.vaporPressurePa)lo=mid;else hi=mid;}
      near(a.dewPointC,(lo+hi)/2,0,.01);near(a.relativeHumidity,r);
      near(a.humidityRatio,.621945*a.vaporPressurePa/(p-a.vaporPressurePa));
      near(a.specificVolumeM3PerKgDryAir,287.055*(t+273.15)/(p-a.vaporPressurePa));
    }
    assert.equal(air(0,.5).dewPointStatus,'below-liquid-water-range');
    assert.equal(air(20,0).dewPointStatus,'dry');assert.equal(air(20,0).dewPointC,null);
  });
  test('adiabatic mixture analytic and independent constituent balance',()=>{
    const a=air(35,.6),b=air(24,.5),m1=1,m2=3;
    const r=mixMoistAir({pressurePa:P,streams:[str(35,.6,m1),str(24,.5,m2)],sources:src});
    const w=(m1*a.humidityRatio+m2*b.humidityRatio)/4;
    const t=(m1*(1006+1860*a.humidityRatio)*35+m2*(1006+1860*b.humidityRatio)*24)/(4*(1006+1860*w));
    near(r.outlet.humidityRatio,w);near(r.outlet.temperatureC,t);near(r.dryAirKgS,4);
    near(r.waterResidualKgS,0,0,1e-10*4*w);near(r.energyResidualW,0,0,1e-10*4*r.outlet.enthalpyJPerKgDryAir);
    const same=mixMoistAir({pressurePa:P,streams:[str(24,.5,2),str(24,.5,5)],sources:src});near(same.outlet.temperatureC,24);near(same.outlet.humidityRatio,b.humidityRatio);
  });
  test('cooling dry, wet, identity and condensate energy accounting',()=>{
    for(const [t,wet] of [[30,false],[25,false],[12,true],[0,true]]){
      const r=coolMoistAir({pressurePa:P,inlet:str(30,.6,2),outletTemperatureC:t,sources:cs});
      assert.equal(r.condensateKgS>0,wet);
      near(r.waterResidualKgS,0,0,1e-10*2*r.inlet.air.humidityRatio);
      near(r.energyResidualW,0,0,1e-10*Math.max(1,2*r.inlet.air.enthalpyJPerKgDryAir));
      const wi=r.inlet.air.humidityRatio,wo=r.outlet.humidityRatio;
      const independent=2*(1006*(30-t)+wi*(2501000+1860*30)-wo*(2501000+1860*t)-(wi-wo)*4180*t);
      near(r.coolingW,independent,1e-10,1e-9);
      if(wet)near(r.outlet.relativeHumidity,1);
      else near(wo,wi);
      assert.equal(r.engineeringApproval,false);
    }
    const a=coolMoistAir({pressurePa:P,inlet:str(30,.6,2),outletTemperatureC:30,sources:cs});near(a.coolingW,0);
  });
  test('reject supersaturated mix, invalid inputs, missing sources and accessors',()=>{
    assert.throws(()=>mixMoistAir({pressurePa:P,streams:[str(0,1,1),str(60,1,1)],sources:src}),/supersaturation/);
    for(const [t,r,p] of [[-1,.5,P],[61,.5,P],[20,1.1,P],[20,-.1,P],[20,NaN,P],[20,.5,0],[20,.5,Infinity]])assert.throws(()=>air(t,r,p));
    assert.throws(()=>coolMoistAir({pressurePa:P,inlet:str(30,.6,2),outletTemperatureC:31,sources:cs}));
    assert.throws(()=>coolMoistAir({pressurePa:P,inlet:str(30,.6,0),outletTemperatureC:12,sources:cs}));
    assert.throws(()=>coolMoistAir({pressurePa:P,inlet:str(30,.6,2),outletTemperatureC:12,sources:src}));
    const invalid=str(30,.6,1);Object.defineProperty(invalid,'dryAirKgS',{get(){throw new Error('accessor executed');}});
    assert.throws(()=>coolMoistAir({pressurePa:P,inlet:invalid,outletTemperatureC:12,sources:cs}),/exact data fields/);
  });
  return values;
}
suite(test,assert);

test('saturated endpoint and identical streams preserve the validated temperature hull',()=>{
  const stream=(temperatureC,relativeHumidity,dryAirKgS)=>({temperatureC,relativeHumidity,dryAirKgS,sources:{temperatureC:'synthetic',relativeHumidity:'synthetic',dryAirKgS:'synthetic'}});
  for(const pressurePa of [60000,101325,110000])for(const temperatureC of [0,20,60])for(const relativeHumidity of [0,.5,1]){
    const r=mixMoistAir({pressurePa,streams:[stream(temperatureC,relativeHumidity,1),stream(temperatureC,relativeHumidity,3)],sources:{pressurePa:'synthetic'}});
    assert.equal(r.outlet.temperatureC,temperatureC);
    assert.ok(Math.abs(r.outlet.relativeHumidity-relativeHumidity)<1e-10);
    assert.ok(Math.abs(r.waterResidualKgS)<=1e-10*Math.max(1,r.dryAirKgS*r.outlet.humidityRatio));
    assert.ok(Math.abs(r.energyResidualW)<=1e-10*Math.max(1,Math.abs(r.dryAirKgS*r.outlet.enthalpyJPerKgDryAir)));
  }
  for(const t of [-1e-10,60+1e-10])assert.throws(()=>mixMoistAir({pressurePa:101325,streams:[stream(t,.5,1),stream(20,.5,3)],sources:{pressurePa:'synthetic'}}),/temperatureC/);
  assert.throws(()=>mixMoistAir({pressurePa:101325,streams:[stream(0,1,1),stream(60,1,1)],sources:{pressurePa:'synthetic'}}),/supersaturation/);
});

test('unequal dry-air flows use an independent sensible-energy weighted reference',()=>{
  const stream=(temperatureC,relativeHumidity,dryAirKgS)=>({temperatureC,relativeHumidity,dryAirKgS,sources:{temperatureC:'synthetic',relativeHumidity:'synthetic',dryAirKgS:'synthetic'}});
  for(const pressurePa of [60000,101325,110000]){
    const streams=[stream(0,.1,1e-6),stream(20,.3,100),stream(59.999999,.2,1e4)];
    const r=mixMoistAir({pressurePa,streams,sources:{pressurePa:'synthetic'}});
    const c=r.inlet.map(x=>x.dryAirKgS*(1006+1860*x.air.humidityRatio));
    const t=c.reduce((sum,x,i)=>sum+x*streams[i].temperatureC,0)/c.reduce((sum,x)=>sum+x,0);
    assert.ok(Math.abs(r.outlet.temperatureC-t)<=1e-10);
    assert.ok(r.outlet.temperatureC>=0&&r.outlet.temperatureC<=59.999999);
    assert.ok(Math.abs(r.waterResidualKgS)<=1e-10*Math.max(1,r.dryAirKgS*r.outlet.humidityRatio));
    assert.ok(Math.abs(r.energyResidualW)<=1e-10*Math.max(1,Math.abs(r.dryAirKgS*r.outlet.enthalpyJPerKgDryAir)));
  }
});

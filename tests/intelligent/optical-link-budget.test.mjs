import test from 'node:test';
import assert from 'node:assert/strict';
import {checkDuplexOpticalLink} from '../../dist/core/intelligent/optical-link-budget.js';
const source='SYNTHETIC-TEST: explicit invented envelopes, not manufacturer data';
const endpoint=(deviceId,portId)=>({deviceId,portId,profile:'synthetic-duplex',medium:'synthetic-fiber',rateMbps:1000,txWavelengthNm:1310,rxWavelengthMinNm:1300,rxWavelengthMaxNm:1320,txMinDbm:-5,txMaxDbm:0,rxSensitivityDbm:-20,rxOverloadDbm:-1,maxLengthM:10000,source});
const segment=(id,lengthM)=>({id,medium:'synthetic-fiber',lengthM,minDbPerKm:.2,maxDbPerKm:.5,source});
const component=(id)=>({id,minLossDb:.4,maxLossDb:1,source});
const route=(prefix,length)=>({wavelengthNm:1310,segments:[segment(prefix+'1',length),segment(prefix+'2',1000)],components:[component(prefix+'c1'),component(prefix+'c2')],reserveDb:3,reserveSource:source});
const fixture=()=>({linkId:'L1',topology:'passive-duplex-point-to-point',a:endpoint('A','P1'),b:endpoint('B','P1'),aToB:route('F',4000),bToA:route('R',6000)});
let maxError=0;
function near(a,b){const e=Math.abs(a-b)/Math.max(1,Math.abs(b));maxError=Math.max(maxError,e);assert.ok(e<=1e-10,`${a} vs ${b}`);}
function reference(tx,rx,p){const mw=db=>10**(db/10),db=m=>10*Math.log10(m);let low=mw(tx.txMinDbm),high=mw(tx.txMaxDbm);for(const s of p.segments){low*=mw(-s.maxDbPerKm)**(s.lengthM/1000);high*=mw(-s.minDbPerKm)**(s.lengthM/1000);}for(const c of p.components){low*=mw(-c.maxLossDb);high*=mw(-c.minLossDb);}return [db(low),db(high),db(low/mw(rx.rxSensitivityDbm)),db(mw(rx.rxOverloadDbm)/high)];}
test('asymmetric duplex power bounds agree with independent linear mW products',()=>{const x=fixture(),copy=structuredClone(x),r=checkDuplexOpticalLink(x);assert.deepEqual(x,copy);assert.equal(r.status,'pass-given-inputs');for(const [tx,rx,p,o] of [[x.a,x.b,x.aToB,r.aToB],[x.b,x.a,x.bToA,r.bToA]]){const ref=reference(tx,rx,p);[o.receivedMinDbm,o.receivedMaxDbm,o.sensitivityMarginDb,o.overloadMarginDb].forEach((v,i)=>near(v,ref[i]));near(o.lengthM,p.segments[0].lengthM+1000);}near(r.aToB.receivedMinDbm,-9.5);near(r.aToB.receivedMaxDbm,-1.8);near(r.bToA.receivedMinDbm,-10.5);near(r.bToA.receivedMaxDbm,-2.2);assert.equal(r.readyForConstruction,false);console.log('synthetic duplex:',JSON.stringify({forward:[r.aToB.receivedMinDbm,r.aToB.receivedMaxDbm],reverse:[r.bToA.receivedMinDbm,r.bToA.receivedMaxDbm],maxError}));});
test('deterministic 200 asymmetric cases against linear reference',()=>{for(let i=0;i<200;i++){const x=fixture();x.aToB.segments[0].lengthM=100+i*31;x.bToA.segments[0].lengthM=200+i*19;x.a.txMinDbm=-10+i/100;x.b.txMaxDbm=-1+i/200;x.aToB.components[0].maxLossDb=.5+i/100;const r=checkDuplexOpticalLink(x);for(const [tx,rx,p,o] of [[x.a,x.b,x.aToB,r.aToB],[x.b,x.a,x.bToA,r.bToA]])[o.receivedMinDbm,o.receivedMaxDbm,o.sensitivityMarginDb,o.overloadMarginDb].forEach((v,j)=>near(v,reference(tx,rx,p)[j]));}console.log('max reference relative error:',maxError);});
test('weak signal, overload and distance fail independently in either direction',()=>{let x=fixture();x.b.rxSensitivityDbm=-8;let r=checkDuplexOpticalLink(x);assert.equal(r.aToB.sensitivityCheck.status,'fail');assert.equal(r.aToB.overloadCheck.status,'pass');assert.equal(r.bToA.status,'pass-given-inputs');assert.equal(r.status,'fail');x=fixture();x.b.txMaxDbm=5;r=checkDuplexOpticalLink(x);assert.equal(r.bToA.overloadCheck.status,'fail');assert.equal(r.bToA.sensitivityCheck.status,'pass');x=fixture();x.a.maxLengthM=6000;r=checkDuplexOpticalLink(x);assert.equal(r.aToB.lengthCheck.status,'pass');assert.equal(r.bToA.lengthCheck.status,'fail');assert.equal(r.status,'fail');});
test('incompatible profiles, rates, media and directional wavelengths withhold optical verdict',()=>{for(const change of [x=>x.b.profile='other',x=>x.a.rateMbps=10000,x=>x.bToA.segments[0].medium='other',x=>x.aToB.wavelengthNm=1550,x=>x.b.rxWavelengthMinNm=1311]){const x=fixture();change(x);const r=checkDuplexOpticalLink(x);const rejected=[r.aToB,r.bToA].filter(o=>o.status==='incompatible');assert.ok(rejected.length);assert.equal(r.status,'fail');for(const o of rejected){assert.equal(o.receivedMinDbm,null);assert.equal(o.sensitivityCheck,null);}}});
test('strict input validation, including missing source and unknown approval',()=>{const changes=[x=>delete x.bToA,x=>x.topology='PON',x=>x.b=x.a,x=>x.a.txMinDbm=1,x=>x.b.rxOverloadDbm=-30,x=>x.b.maxLengthM=0,x=>x.aToB.segments=[],x=>x.aToB.segments[0].lengthM=NaN,x=>x.aToB.segments[0].minDbPerKm=-1,x=>x.aToB.segments[0].maxDbPerKm=.1,x=>x.aToB.components[0].maxLossDb=.1,x=>x.aToB.components[0].id='F1',x=>delete x.a.source,x=>x.aToB.reserveSource='',x=>x.engineeringApproved=true,x=>x.aToB.reserveDb=-1,x=>delete x.aToB.segments[0],x=>Object.defineProperty(x.a,'txMinDbm',{get(){throw Error('must not invoke');},enumerable:true})];for(const change of changes){const x=fixture();change(x);assert.throws(()=>checkDuplexOpticalLink(x),{name:/TypeError|RangeError/});}console.log('invalid input cases:',changes.length);});

function boundaryFixture(direction) {
  const input = fixture();
  for (const key of ['aToB', 'bToA']) {
    input[key].segments = [{ ...segment(key, 0.001), minDbPerKm: 0, maxDbPerKm: 0 }];
    input[key].components = [];
    input[key].reserveDb = 0;
  }
  input.a.rxOverloadDbm = 5;
  input.b.rxOverloadDbm = 5;
  const forward = direction === 'aToB';
  return {
    input, tx: forward ? input.a : input.b, rx: forward ? input.b : input.a,
    path: input[direction], other: forward ? 'bToA' : 'aToB',
  };
}

const limits = [
  {
    check: 'lengthCheck', unit: 'm', expectedActual: 1.3,
    cases: [[1.2999999999999998, 'above', 'fail'], [1.3, 'equal', 'pass'], [1.3000000000000003, 'below', 'pass']],
    setup({ rx, path }, limit) {
      path.segments = [0.8, 0.4, 0.1].map((length, i) => segment('fiber-' + i, length));
      rx.maxLengthM = limit;
    },
  },
  {
    check: 'sensitivityCheck', unit: 'dB', expectedActual: 3,
    cases: [[2.9999999999999996, 'above', 'pass'], [3, 'equal', 'pass'], [3.0000000000000004, 'below', 'fail']],
    setup({ tx, rx, path }, limit) {
      tx.txMinDbm = -4;
      rx.rxSensitivityDbm = -8.11;
      path.segments = [{ ...segment('fiber', 100), minDbPerKm: 0.1, maxDbPerKm: 0.1 }];
      path.components = [{ ...component('connection'), minLossDb: 1.1, maxLossDb: 1.1 }];
      path.reserveDb = limit;
    },
  },
  {
    check: 'overloadCheck', unit: 'dB', expectedActual: 0,
    cases: [[0.09999999999999999, 'below', 'fail'], [0.1, 'equal', 'pass'], [0.10000000000000002, 'above', 'pass']],
    setup({ tx, rx, path }, limit) {
      tx.txMaxDbm = 0.4;
      rx.rxOverloadDbm = limit;
      path.segments = [{ ...segment('fiber', 1000), minDbPerKm: 0.3, maxDbPerKm: 0.3 }];
    },
  },
];

for (const limit of limits) {
  test(limit.check + ' includes equality and distinguishes the two nearest input neighbors in each direction', () => {
    for (const direction of ['aToB', 'bToA']) {
      for (const [value, comparison, status] of limit.cases) {
        const data = boundaryFixture(direction);
        limit.setup(data, value);
        const result = checkDuplexOpticalLink(data.input);
        const check = result[direction][limit.check];
        assert.equal(check.comparison, comparison, String(value));
        assert.equal(check.status, status, String(value));
        if (comparison === 'equal') assert.equal(check.actual, limit.expectedActual, limit.unit);
        assert.equal(result[data.other].status, 'pass-given-inputs');
        assert.equal(result.status, status === 'pass' ? 'pass-given-inputs' : 'fail');
      }
    }
  });
}

test('a decimal overload hidden by binary subtraction fails in either direction', () => {
  for (const direction of ['aToB', 'bToA']) {
    const { input, tx, rx, path, other } = boundaryFixture(direction);
    tx.txMaxDbm = 0.3;
    rx.rxOverloadDbm = 0.09999999999999999;
    path.components = [{ ...component('splice'), minLossDb: 0.2, maxLossDb: 0.2 }];
    const result = checkDuplexOpticalLink(input);
    assert.equal(result[direction].receivedMaxDbm, 0.1);
    assert.equal(result[direction].overloadMarginDb, -1e-17);
    assert.equal(result[direction].overloadCheck.status, 'fail');
    assert.equal(result[other].status, 'pass-given-inputs');
    assert.equal(result.status, 'fail');
  }
});

test('a subnormal coefficient yields a strict shortfall even when displayed margins coincide', () => {
  for (const direction of ['aToB', 'bToA']) {
    const { input, tx, rx, path } = boundaryFixture(direction);
    tx.txMinDbm = -4;
    rx.rxSensitivityDbm = -4.1;
    path.reserveDb = 0.1;
    path.segments[0].maxDbPerKm = Number.MIN_VALUE;
    // Loss = 0.001 m * (5e-324 dB/km) / 1000 = 5e-330 dB.
    const result = JSON.parse(JSON.stringify(checkDuplexOpticalLink(input)));
    const check = result[direction].sensitivityCheck;
    assert.equal(check.actual, check.limit);
    assert.equal(check.comparison, 'below');
    assert.equal(check.status, 'fail');
    assert.equal(result.status, 'fail');
    path.segments[0].maxDbPerKm = 0;
    assert.equal(checkDuplexOpticalLink(input)[direction].sensitivityCheck.comparison, 'equal');
  }
});

test('300 fibers and 300 components retain the same exact boundary in either order', () => {
  const { input, tx, rx, path } = boundaryFixture('aToB');
  tx.txMinDbm = -4;
  rx.rxSensitivityDbm = -67.065;
  rx.maxLengthM = 130;
  path.reserveDb = 3;
  path.segments = Array.from({ length: 300 }, (_, i) => segment('fiber-' + i, [0.8, 0.4, 0.1][i % 3]));
  path.components = Array.from({ length: 300 }, (_, i) => {
    const lossDb = [0.1, 0.2, 0.3][i % 3];
    return { ...component('component-' + i), minLossDb: lossDb, maxLossDb: lossDb };
  });
  for (let order = 0; order < 2; order++) {
    const result = checkDuplexOpticalLink(input).aToB;
    assert.equal(result.status, 'pass-given-inputs');
    assert.equal(result.lengthCheck.comparison, 'equal');
    assert.equal(result.sensitivityCheck.comparison, 'equal');
    assert.equal(result.minLossDb, 60.026);
    assert.equal(result.maxLossDb, 60.065);
    assert.equal(result.losses.length, 600);
    assert.equal(result.losses[0].id, path.segments[0].id);
    path.segments.reverse();
    path.components.reverse();
  }
  path.segments.push(segment('extra', 1));
  assert.throws(() => checkDuplexOpticalLink(input), TypeError);
});

"""Compare synthetic directional budgets to exact rational arithmetic. Requires Python 3 and Node."""
import json
from fractions import Fraction
from pathlib import Path
from random import Random
import subprocess
import sys

ENGINE = Path(__file__).resolve().parents[3] / 'dist/core/intelligent/optical-link-budget.js'
SOURCE = 'Public synthetic verification fixture'


def q(value):
    return Fraction(str(value))


def segment(index, length, minimum, maximum):
    return dict(id=f'fiber-{index}', medium='fiber', lengthM=length, minDbPerKm=minimum,
                maxDbPerKm=maximum, source=SOURCE)


def item(index, minimum, maximum):
    return dict(id=f'item-{index}', minLossDb=minimum, maxLossDb=maximum, source=SOURCE)


def endpoint(device):
    return dict(deviceId=device, portId='1', profile='pair', medium='fiber', rateMbps=1000,
                txWavelengthNm=1310, rxWavelengthMinNm=1300, rxWavelengthMaxNm=1320,
                txMinDbm=-4, txMaxDbm=0, rxSensitivityDbm=-20, rxOverloadDbm=1,
                maxLengthM=10000, source=SOURCE)


def route():
    return dict(wavelengthNm=1310, segments=[segment(0, .001, 0, 0)], components=[],
                reserveDb=0, reserveSource=SOURCE)


def fixture():
    return dict(linkId='SYN', topology='passive-duplex-point-to-point',
                a=endpoint('A'), b=endpoint('B'), aToB=route(), bToA=route())


def fixtures():
    for key, tx_key, rx_key in [('aToB', 'a', 'b'), ('bToA', 'b', 'a')]:
        limits = {
            'length': [1.2999999999999998, 1.3, 1.3000000000000003],
            'reserve': [2.9999999999999996, 3, 3.0000000000000004],
            'overload': [.09999999999999999, .1, .10000000000000002],
            'hidden-overload': [.09999999999999999], 'tiny-loss': [5e-324],
        }
        for kind, values in limits.items():
            for value in values:
                x = fixture()
                p, tx, rx = x[key], x[tx_key], x[rx_key]
                if kind == 'length':
                    p['segments'] = [segment(i, n, 0, 0) for i, n in enumerate([.8, .4, .1])]
                    rx['maxLengthM'] = value
                elif kind == 'reserve':
                    p.update(segments=[segment(0, 100, .1, .1)], components=[item(0, 1.1, 1.1)], reserveDb=value)
                    rx['rxSensitivityDbm'] = -8.11
                elif kind == 'overload':
                    p['segments'] = [segment(0, 1000, .3, .3)]
                    tx['txMaxDbm'], rx['rxOverloadDbm'] = .4, value
                elif kind == 'hidden-overload':
                    p['components'] = [item(0, .2, .2)]
                    tx['txMaxDbm'], rx['rxOverloadDbm'] = .3, value
                else:
                    p['segments'][0]['maxDbPerKm'] = value
                    rx['rxSensitivityDbm'], p['reserveDb'] = -4.1, .1
                yield f'{key}/{kind}/{value}', x
    rng = Random(94)
    for i in range(256):
        x = fixture()
        for key in ['aToB', 'bToA']:
            p = x[key]
            p['reserveDb'] = rng.randrange(1000) / 100
            p['segments'] = [segment(j, rng.randrange(1, 500000) / 100, rng.randrange(20) / 100,
                                     rng.randrange(20, 80) / 100) for j in range(3)]
            p['components'] = [item(0, rng.randrange(20) / 100, rng.randrange(20, 400) / 100)]
        yield f'generated-{i}', x


def reference(tx, rx, p):
    length = sum(q(s['lengthM']) for s in p['segments'])
    def loss(kind):
        return (sum(q(s['lengthM']) * q(s[kind + 'DbPerKm']) / 1000 for s in p['segments'])
                + sum(q(c[kind + 'LossDb']) for c in p['components']))
    low, high = q(tx['txMinDbm']) - loss('max'), q(tx['txMaxDbm']) - loss('min')
    sensitivity = low - q(rx['rxSensitivityDbm'])
    overload = q(rx['rxOverloadDbm']) - high
    bits = [length <= min(q(tx['maxLengthM']), q(rx['maxLengthM'])), sensitivity >= q(p['reserveDb']), overload >= 0]
    return [list(map(float, [length, low, high, sensitivity, overload])), bits]


def main():
    module = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ENGINE
    rows = list(fixtures())
    runner = """
        import fs from 'node:fs';
        import { pathToFileURL } from 'node:url';
        const { checkDuplexOpticalLink } = await import(pathToFileURL(process.argv[1]));
        const results = JSON.parse(fs.readFileSync(0)).map(input => {
          const { aToB, bToA } = checkDuplexOpticalLink(input);
          return [aToB, bToA].map(d => [
            [d.lengthM, d.receivedMinDbm, d.receivedMaxDbm, d.sensitivityMarginDb, d.overloadMarginDb],
            [d.lengthCheck, d.sensitivityCheck, d.overloadCheck].map(c => c.status === 'pass'),
          ]);
        });
        process.stdout.write(JSON.stringify(results));
    """
    run = subprocess.run(['node', '--input-type=module', '-e', runner, str(module)], check=True,
                         input=json.dumps([x for _, x in rows]), capture_output=True, text=True)
    results = json.loads(run.stdout)
    assert len(results) == len(rows)
    verdict_errors, max_error = [], 0
    for (name, x), pair in zip(rows, results):
        for (key, tx, rx), (numbers, bits) in zip([('aToB', 'a', 'b'), ('bToA', 'b', 'a')], pair):
            expected, expected_bits = reference(x[tx], x[rx], x[key])
            max_error = max(max_error, *(abs(a - b) for a, b in zip(expected, numbers)))
            if expected_bits != bits:
                verdict_errors.append(dict(case=name, path=key, expected=expected_bits, observed=bits))
    print(json.dumps(dict(duplexCases=len(rows), directions=2 * len(rows), checks=6 * len(rows),
                          maxAbsReadoutError=max_error, verdictDifferences=verdict_errors), indent=2))
    return 1 if verdict_errors or max_error > 1e-10 else 0


if __name__ == '__main__':
    sys.exit(main())

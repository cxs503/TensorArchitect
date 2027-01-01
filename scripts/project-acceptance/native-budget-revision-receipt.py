"""WP-016: compare independently generated v2 native budget candidates; never approve them."""
import argparse
import hashlib
import json
from decimal import Decimal
from pathlib import Path


def demand(ok, message):
    if not ok:
        raise ValueError(message)


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def number(value):
    demand(type(value) in (int, float), 'non-numeric amount')
    n = Decimal(str(value))
    demand(n.is_finite() and n >= 0, 'invalid numeric amount')
    return n


def close(a, b):
    return abs(a-b) <= max(Decimal('0.0000001'), max(abs(a), abs(b))*Decimal('0.0000000001'))


def index(report, binding, project, currency):
    rev, key = binding['revision'], binding['projectKey']
    demand(type(rev) is int and rev >= 0 and isinstance(key, str) and bool(key), 'invalid binding')
    demand(report['format'] == 'tensorarchitect-construction-budget' and report['scopeIdentityVersion'] == 2, 'unsupported report/identity version')
    demand((report['projectId'], report['projectRevision'], report['projectKey'], report['currency']) == (project, rev, key, currency), 'stale or foreign report')
    demand(report['reviewOnly'] is True and report['engineeringApproved'] is False and report['readyForConstruction'] is False and report['scopeDeclaredComplete'] is False and report['complete'] is False and report['totalCost'] is None, 'not a partial native candidate')
    result, subtotal = {}, Decimal(0)
    for row in report['rows']:
        ids = row['objectIds']
        demand(len(ids) == 1 and all(isinstance(x, str) and x.strip() for x in [ids[0], row['kind'], row['scopeCode'], row['measurementBasis'], row['unit']]), 'missing scope or measurement')
        identity = json.dumps([ids[0], row['kind'], row['scopeCode']], ensure_ascii=False, separators=(',', ':'))
        demand(row['scopeIdentity'] == identity and row['id'] == 'native-scope-'+hashlib.sha256(identity.encode()).hexdigest() and identity not in result, 'scope identity mismatch or duplicate')
        demand(row['currency'] == currency and row['sourceProjectKey'] == key, 'stale or foreign row')
        demand(isinstance(row['provenance'], list) and len(row['provenance']) > 0, 'missing provenance')
        refs = [(p['sourceId'], p['rowId']) for p in row['provenance']]
        demand(len(set(refs)) == len(refs) and all(isinstance(x, str) and x.strip() for p in refs for x in p), 'invalid provenance')
        q, adjusted, rate, cost = (row[k] for k in ('baseQuantity', 'calculatedQuantity', 'unitRate', 'cost'))
        factor = number(row['factor'])
        if q is None:
            demand(adjusted is None and cost is None, 'unknown quantity counted')
        else:
            demand(adjusted is not None and close(number(q)*factor, number(adjusted)), 'quantity arithmetic mismatch')
        if rate is None:
            demand(cost is None, 'missing price counted')
        else:
            number(rate)
            if cost is not None:
                demand(adjusted is not None and close(number(adjusted)*number(rate), number(cost)), 'amount arithmetic mismatch')
                demand(row['priceSource'] and row['priceDate'] and row['status'] == 'priced', 'unqualified amount in subtotal')
                subtotal += number(cost)
        result[identity] = row
    demand(close(subtotal, number(report['knownCost'])), 'subtotal mismatch')
    return result, subtotal


def compare(before, after, request):
    project, currency = request['projectId'], request['currency']
    old, new = request['before'], request['after']
    demand(new['revision'] > old['revision'] and new['projectKey'] != old['projectKey'], 'not a forward revision')
    affected = request['affectedObjectIds']
    demand(isinstance(affected, list) and affected and len(set(affected)) == len(affected) and all(isinstance(x, str) and x.strip() for x in affected), 'explicit unique affected objects required')
    a, total_a = index(before, old, project, currency)
    b, total_b = index(after, new, project, currency)
    demand(before['measurementMode'] == after['measurementMode'], 'measurement mode changed')
    changes, unchanged = [], []
    for identity in sorted(a.keys() | b.keys()):
        x, y = a.get(identity), b.get(identity)
        oid = (x or y)['objectIds'][0]
        payload = lambda row: None if row is None else {k:v for k,v in row.items() if k != 'sourceProjectKey'}
        if canonical(payload(x)) == canonical(payload(y)):
            unchanged.append(identity)
            continue
        demand(oid in affected, 'unexpected change outside declared affected objects: '+identity)
        ca, cb = (row['cost'] if row is not None else None for row in (x, y))
        changes.append({'scopeIdentity':identity, 'objectId':oid, 'change':'added' if x is None else 'removed' if y is None else 'modified', 'before':x, 'after':y, 'comparableCostDelta':str(number(cb)-number(ca)) if ca is not None and cb is not None else None})
    return {'format':'tensorarchitect-native-budget-revision-candidate', 'schemaVersion':1, 'projectId':project, 'currency':currency, 'before':old, 'after':new, 'inputDigests':{'before':digest(before),'after':digest(after),'request':digest(request)}, 'changed':changes,'unchangedScopeIdentities':unchanged, 'unpricedBefore':[k for k,r in a.items() if r['cost'] is None], 'unpricedAfter':[k for k,r in b.items() if r['cost'] is None], 'affectedWithoutChangedRows':sorted(set(affected)-{x['objectId'] for x in changes}), 'knownSubtotalBefore':str(total_a),'knownSubtotalAfter':str(total_b),'knownSubtotalDelta':str(total_b-total_a), 'totalCost':None,'reviewOnly':True,'engineeringApproved':False,'readyForConstruction':False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('report_pair', type=Path, help='JSON with before and after v2 report objects')
    parser.add_argument('request', type=Path, help='trusted expected project/revisions/keys and affectedObjectIds')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    pair = json.loads(args.report_pair.read_text())
    request = json.loads(args.request.read_text())
    receipt = compare(pair['before'], pair['after'], request)
    with args.output.open('x', encoding='utf-8') as out:
        out.write(json.dumps(receipt, ensure_ascii=False, indent=2)+'\n')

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


def verify_summaries(report, rows, currency, subtotal):
    selected = list(rows.values())
    complete = all(r['status'] == 'priced' for r in selected)
    totals = report['totals']
    demand(len(totals) == 1 and totals[0]['currency'] == currency, 'invalid currency totals')
    t = totals[0]
    demand(close(number(t['knownCost']), subtotal) and t['complete'] is complete and t['unpricedCount'] == sum(r['cost'] is None for r in selected) and t['incompleteCount'] == sum(r['status'] != 'priced' for r in selected), 'invalid currency summary')
    demand((t['totalCost'] is not None and close(number(t['totalCost']), subtotal)) if complete else t['totalCost'] is None, 'invalid currency total')
    disciplines = report['byDiscipline']
    ids = [d['id'] for d in disciplines]
    demand(len(ids) == len(set(ids)) and all(r['discipline'] in ids for r in selected), 'missing or duplicate discipline summary')
    required_gaps = set()
    for d in disciplines:
        group = [r for r in selected if r['discipline'] == d['id']]
        amount = sum((number(r['cost']) for r in group if r['cost'] is not None), Decimal(0))
        ready = bool(group) and all(r['status'] == 'priced' for r in group)
        demand(d['discipline'] == d['id'] and d['currency'] == currency and type(d['required']) is bool and d['rowCount'] == len(group) and close(number(d['knownCost']), amount) and d['complete'] is ready and d['status'] == ('priced' if ready else 'incomplete' if group else 'not-configured'), 'invalid discipline summary')
        demand((d['totalCost'] is not None and close(number(d['totalCost']), amount)) if ready else d['totalCost'] is None, 'invalid discipline total')
        if d['required'] and not group:
            required_gaps.add(d['id'])
    gaps = report['missing']
    actual = [g['discipline'] for g in gaps if g['code'] == 'discipline-cost-missing']
    demand(len(actual) == len(required_gaps) and set(actual) == required_gaps, 'missing required discipline gap')
    expected = sorted(canonical({'itemId':r['id'], 'discipline':r['discipline'], **reason}) for r in selected for reason in r['reasons'])
    observed = sorted(canonical(g) for g in gaps if 'itemId' in g)
    demand(expected == observed and any(g['code'] == 'scope-unconfirmed' for g in gaps), 'missing or altered row issue')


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
        demand(isinstance(row['reasons'], list) and row['status'] in ('priced', 'incomplete'), 'invalid native row status')
        demand((cost is not None and not row['reasons']) if row['status'] == 'priced' else (cost is None and bool(row['reasons'])), 'inconsistent amount and row status')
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
    verify_summaries(report, result, currency, subtotal)
    return result, subtotal


def valid_sha(value):
    return isinstance(value, str) and len(value) == 64 and all(c in '0123456789abcdef' for c in value)


def verify_strict_source(report, binding):
    demand(type(report.get('sourceBindingVersion')) is int and report['sourceBindingVersion'] == 2, 'strict v2 producer report required')
    evidence = report.get('externalPacketEvidence')
    demand(isinstance(evidence, list), 'strict external packet evidence required')
    sources, refs = set(), {}
    for packet in evidence:
        demand(isinstance(packet, dict), 'invalid packet evidence')
        source = packet.get('sourceId')
        demand(isinstance(source, str) and source.strip() and source != 'verified-native-mep' and source not in sources, 'invalid packet source identity')
        sources.add(source)
        demand(packet.get('projectSHA256') == binding['projectSHA256'] and valid_sha(packet.get('packetSHA256')), 'stale or invalid packet evidence')
        demand(isinstance(packet.get('sourceEvidence'), str) and packet['sourceEvidence'].strip(), 'missing packet source evidence')
        prices = packet.get('priceEvidence')
        demand(isinstance(prices, list), 'missing packet price evidence')
        for price in prices:
            demand(isinstance(price, dict) and isinstance(price.get('rowId'), str) and price['rowId'].strip(), 'invalid price evidence identity')
            ref = (source, price['rowId'])
            demand(ref not in refs, 'duplicate packet row evidence')
            demand(all(k in price for k in ('unitRate', 'priceSource', 'priceDate')), 'missing price evidence field')
            rate, origin_text, date = (price[k] for k in ('unitRate', 'priceSource', 'priceDate'))
            demand(origin_text is None or isinstance(origin_text, str), 'invalid price source evidence')
            demand(date is None or isinstance(date, str), 'invalid price date evidence')
            refs[ref] = (None if rate is None else number(rate), (origin_text or '').strip(), date or None)
    used = set()
    for row in report['rows']:
        for origin in row['provenance']:
            if origin['sourceId'] == 'verified-native-mep':
                continue
            ref = (origin['sourceId'], origin['rowId'])
            demand(ref in refs and ref not in used, 'missing or reused external row evidence')
            rate = row['unitRate']
            actual = (None if rate is None else number(rate), row['priceSource'], row['priceDate'])
            demand(refs[ref] == actual, 'external price evidence differs from selected row')
            used.add(ref)
    demand(used == set(refs), 'unconsumed external row evidence')


def compare(before, after, request):
    project, currency = request['projectId'], request['currency']
    old, new = request['before'], request['after']
    demand(new['revision'] > old['revision'] and new['projectKey'] != old['projectKey'], 'not a forward revision')
    # Full-source reports must not silently fall back to a geometry-only receipt.
    mode = request.get('sourceBindingVersion', 1)
    demand(type(mode) is int and mode in (1, 2), 'unsupported receiving source binding version')
    full_pinned = mode == 2 or any('projectSHA256' in value for value in (before, after, old, new))
    if full_pinned:
        for report, binding in ((before, old), (after, new)):
            expected = binding.get('projectSHA256')
            demand(valid_sha(expected), 'trusted full project SHA required')
            demand(report.get('projectSHA256') == expected, 'stale or foreign full project source')
    if mode == 2:
        demand(old['projectSHA256'] != new['projectSHA256'], 'distinct full sources required')
        verify_strict_source(before, old)
        verify_strict_source(after, new)
    affected = request['affectedObjectIds']
    demand(isinstance(affected, list) and affected and len(set(affected)) == len(affected) and all(isinstance(x, str) and x.strip() for x in affected), 'explicit unique affected objects required')
    a, total_a = index(before, old, project, currency)
    b, total_b = index(after, new, project, currency)
    demand(before['measurementMode'] == after['measurementMode'], 'measurement mode changed')
    demand({(d['id'], d['required']) for d in before['byDiscipline']} == {(d['id'], d['required']) for d in after['byDiscipline']}, 'discipline scope changed')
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
    return {'format':'tensorarchitect-native-budget-revision-candidate', 'schemaVersion':1, **({'sourceBindingVersion':2, 'sourceEvidenceAuthenticated':False} if mode == 2 else {}), 'projectId':project, 'currency':currency, 'before':old, 'after':new, 'inputDigests':{'before':digest(before),'after':digest(after),'request':digest(request)}, 'changed':changes,'unchangedScopeIdentities':unchanged, 'unpricedBefore':[k for k,r in a.items() if r['cost'] is None], 'unpricedAfter':[k for k,r in b.items() if r['cost'] is None], 'affectedWithoutChangedRows':sorted(set(affected)-{x['objectId'] for x in changes}), 'knownSubtotalBefore':str(total_a),'knownSubtotalAfter':str(total_b),'knownSubtotalDelta':str(total_b-total_a), 'totalCost':None,'reviewOnly':True,'engineeringApproved':False,'readyForConstruction':False}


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

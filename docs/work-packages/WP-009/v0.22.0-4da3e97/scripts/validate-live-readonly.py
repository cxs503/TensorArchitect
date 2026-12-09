#!/usr/bin/env python3
"""Read-only v0.22 HTTP acceptance against an exact CI public publish package.

Uses only Python's standard library, standard TLS verification and GET/HEAD.
No token, cookie value, model input, project or history write is accepted.
Existing output reports are never overwritten. Source ZIP downloads are left
to the separate complete-source acceptance procedure.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path, PurePosixPath
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'
HTML_PAGES = [
    'index', 'agent', 'atlas', 'bim', 'building', 'building-mission',
    'construction', 'design-production', 'engineering', 'facade', 'legacy',
    'mission', 'native-dwg', 'photo-reconstruction', 'project-intake', 'world',
]
UI_PAGES = [
    'agent', 'bim', 'building', 'construction', 'design-production',
    'engineering', 'photo-reconstruction', 'project-intake', 'native-dwg',
]
KEY_ROUTES = (
    ['/' + name + '.html' for name in HTML_PAGES]
    + ['/' + name + '-ui.js' for name in UI_PAGES]
    + ['/project-shell.js', '/project-shell.css', '/core/platform-project.js',
       '/core/project/platform-schema.js', '/core/project/platform-storage.js',
       '/core/project/browser-context.js',
       '/core/project-migration/engineering-evidence.js',
       '/core/project-migration/engineering-production.js',
       '/core/building-library.js', '/core/building-session.js',
       '/core/building-launch.js', '/core/design-production.js',
       '/core/engineering-delivery.js', '/core/project-intake-storage.js',
       '/core/photo-reconstruction.js', '/core/construction-session.js',
       '/agent.css', '/native-dwg-worker.js', '/build-info.json', '/validation.json',
       '/core/project-delivery/production-baseline.js',
       '/core/project-structural-workflow.js', '/project-structural-workflow-ui.js',
       '/design-production.css']
)
STATUS_PATHS = ['/api/agent/status', '/api/design/status', '/api/bim/status',
                '/api/production-workspaces/status']
NATIVE_ROUTES = ['/native-dwg.html', '/native-dwg-worker.js']
HEADER_NAMES = [
    'content-type', 'content-length', 'content-encoding', 'etag',
    'cache-control', 'cdn-cache-control', 'cloudflare-cdn-cache-control',
    'vary', 'x-content-type-options', 'content-security-policy',
    'strict-transport-security', 'referrer-policy', 'permissions-policy',
    'x-frame-options', 'cross-origin-opener-policy', 'cross-origin-resource-policy',
    'date', 'server', 'cf-cache-status', 'cf-ray', 'age',
]
HASH = re.compile(r'^[0-9a-f]{64}$')


def now():
    return datetime.now(timezone.utc).isoformat()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'Duplicate JSON key: ' + str(key))
        result[key] = value
    return result


def parse_json(data):
    return json.loads(data, object_pairs_hook=unique_object)


def safe_file(directory, name):
    require(isinstance(name, str) and name and '\\' not in name
            and not name.startswith('/') and '..' not in PurePosixPath(name).parts,
            'Unsafe package member name')
    path = directory / name
    require(path.is_file() and not path.is_symlink()
            and path.resolve().is_relative_to(directory.resolve()),
            'Missing or unsafe publish file: ' + name)
    return path


def native_policies(text):
    require(isinstance(text, str), 'Publish metadata is missing asset header rules')
    policies, route = {}, None
    for line in text.splitlines():
        if line.startswith('/'):
            route = line.strip()
        elif route and line.lstrip().lower().startswith('content-security-policy:'):
            policies[route] = line.split(':', 1)[1].strip()
    for route in NATIVE_ROUTES:
        require(route in policies and "'wasm-unsafe-eval'" in policies[route],
                'Publish metadata is missing the original native DWG CSP: ' + route)
    return policies


def verify_package(directory, version, source):
    checks_path = safe_file(directory, 'publish-checksums.json')
    checks = parse_json(checks_path.read_bytes())
    required = ['deployment-manifest.json', 'asset-manifest.json', 'release-receipt.json',
                'mission-manifest.json', 'publish-index.json', 'cloudflare-assets.zip',
                'cloudflare-worker.js', 'mission-worker.js',
                'frontend-startup-validation.json', 'relay-manifest.json']
    require(all(name in checks for name in required), 'Incomplete public publish package checksums')
    for name, record in checks.items():
        path = safe_file(directory, name)
        require(path.stat().st_size == record['bytes'] and file_sha(path) == record['sha256'],
                'Publish package checksum mismatch: ' + name)
    read = lambda name: parse_json(safe_file(directory, name).read_bytes())
    manifest, receipt, mission = map(read, ['deployment-manifest.json', 'release-receipt.json', 'mission-manifest.json'])
    index, registered, relay = read('publish-index.json'), read('asset-manifest.json')['manifest'], read('relay-manifest.json')
    release = manifest['release']
    for label, value in [('deployment', release), ('receipt', receipt), ('index', index)]:
        require(value['applicationVersion'] == version and value['sourceRevision'] == source,
                label + ' release identity mismatch')
        require(value['releaseId'] == release['releaseId'], label + ' release ID mismatch')
    require(receipt['status'] == 'completed' and receipt['gates']['tests']['failed'] == 0,
            'A completed passing release receipt is required')
    require(manifest['deploymentProfile'] == 'public'
            and manifest['authentication']['mode'] == 'public-visitor-sessions'
            and manifest['authentication']['requiresAccess'] is False,
            'This is not the public visitor deployment package')
    require(release['receiptSHA256'] == file_sha(directory / 'release-receipt.json'), 'Release receipt digest mismatch')
    require(mission['applicationVersion'] == version and mission == receipt['gates']['agentWorkerBuild'],
            'Mission Worker is not the receipt-bound build')
    for name, record in [('cloudflare-worker.js', manifest['worker']), ('mission-worker.js', mission['worker'])]:
        path = directory / name
        require(path.stat().st_size == record['bytes'] and file_sha(path) == record['sha256'],
                'Worker bytes mismatch: ' + name)
    config = manifest['requiredMetadata']['assets']['config']
    require(config['run_worker_first'] is True and config['html_handling'] == 'none'
            and config['not_found_handling'] == 'none', 'Unsafe or unexpected asset routing metadata')
    require(any(b.get('name') == 'PUBLIC_ACCESS_ENABLED' and b.get('type') == 'plain_text'
                and b.get('text') == 'true' for b in manifest['requiredMetadata']['bindings']),
            'Public access opt-in is missing')
    policies = native_policies(config.get('_headers'))
    require(relay['deploymentManifest'] == manifest and relay['missionManifest'] == mission
            and relay['assetManifest']['manifest'] == registered
            and relay['assetManifestSHA256'] == file_sha(directory / 'asset-manifest.json'),
            'Publish manifests disagree')
    assets = {}
    for item in manifest['assets']:
        route = item['route']
        require(route.startswith('/') and '\\' not in route and '..' not in PurePosixPath(route).parts
                and route not in assets and item['path'] == 'assets' + route,
                'Invalid or duplicate static route')
        require(type(item['bytes']) is int and 0 <= item['bytes'] <= 25 * 1024 * 1024
                and HASH.fullmatch(item['sha256']) and registered.get(route) == {'hash': item['hash'], 'size': item['bytes']},
                'Static asset metadata mismatch: ' + route)
        assets[route] = item
    require(set(assets) == set(registered), 'Static allowlists differ')
    require(len(KEY_ROUTES) == len(set(KEY_ROUTES)), 'Acceptance route list contains duplicates')
    require(set(KEY_ROUTES) <= set(assets), 'A required v0.22 route is absent from the publish package')
    require(index['archive']['file'] == 'cloudflare-assets.zip'
            and index['archive']['bytes'] == checks['cloudflare-assets.zip']['bytes']
            and index['archive']['sha256'] == checks['cloudflare-assets.zip']['sha256'], 'Asset ZIP index mismatch')
    with zipfile.ZipFile(directory / 'cloudflare-assets.zip') as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)) and set(names) == {p[1:] for p in assets},
                'Asset ZIP has missing, additional or duplicate members')
        expected = {}
        for route in KEY_ROUTES:
            content = archive.read(route[1:])
            require(len(content) == assets[route]['bytes'] and sha(content) == assets[route]['sha256'],
                    'CI ZIP member differs from its manifest: ' + route)
            expected[route] = content
    build = parse_json(expected['/build-info.json'])
    require(build['version'] == version and build['sourceRevision'] == source
            and build['releaseId'] == release['releaseId']
            and build['sourceContentSHA256'] == release['sourceContentSHA256']
            and build['verificationStatus'] == 'software-checks-passed', 'CI build-info identity mismatch')
    return manifest, mission, assets, expected, policies, {
        'status': 'passed', 'sourceRevision': source, 'applicationVersion': version,
        'releaseId': release['releaseId'], 'sourceContentSHA256': release['sourceContentSHA256'],
        'deploymentManifestSHA256': file_sha(directory / 'deployment-manifest.json'),
        'assetManifestSHA256': file_sha(directory / 'asset-manifest.json'),
        'receiptSHA256': file_sha(directory / 'release-receipt.json'),
        'publishChecksumsSHA256': file_sha(checks_path), 'assetZIP': index['archive'],
        'registeredAssets': len(assets), 'selectedAssets': len(KEY_ROUTES),
        'frontendWorkerSHA256': manifest['worker']['sha256'], 'missionWorkerSHA256': mission['worker']['sha256'],
    }


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def cookie_metadata(headers):
    result = []
    for raw in headers.get_all('Set-Cookie', []):
        jar = SimpleCookie()
        try:
            jar.load(raw)
        except Exception:
            result.append({'parseable': False, 'valueRecorded': False})
            continue
        for name, value in jar.items():
            result.append({'name': name, 'path': value['path'], 'secure': bool(value['secure']),
                           'httpOnly': bool(value['httponly']), 'sameSite': value['samesite'],
                           'domainPresent': bool(value['domain']), 'maxAge': value['max-age'],
                           'valueRecorded': False})
    return result


def safe_headers(headers):
    result = {name: headers.get(name) for name in HEADER_NAMES if headers.get(name) is not None}
    result['setCookieMetadata'] = cookie_metadata(headers)
    if headers.get('location'):
        location = urllib.parse.urlsplit(headers['location'])
        result['redirectLocation'] = {
            'scheme': location.scheme, 'host': location.hostname, 'path': location.path,
            'queryPresent': bool(location.query), 'credentialsPresent': bool(location.username or location.password),
        }
    return result


def check_public_headers(headers):
    directives = {part.strip().lower() for part in headers.get('cache-control', '').split(',')}
    require({'private', 'no-store'} <= directives, 'Public response lost private/no-store cache protection')
    require(headers.get('x-content-type-options', '').lower() == 'nosniff', 'Missing nosniff response header')
    require('cookie' in {part.strip().lower() for part in headers.get('vary', '').split(',')}
            or headers.get('vary') == '*', 'Public response does not vary by Cookie')
    for name in ['cdn-cache-control', 'cloudflare-cdn-cache-control']:
        if name in headers:
            require('no-store' in {v.strip().lower() for v in headers[name].split(',')}, name + ' lost no-store')
    require(headers.get('cf-cache-status', '').upper() not in {'HIT', 'STALE', 'UPDATING', 'REVALIDATED'},
            'Public visitor response was unexpectedly served from shared cache')


def project_status(path, data):
    allowed = {
        '/api/agent/status': ['apiVersion', 'configured', 'publicAccess', 'release', 'model', 'runtime', 'storage', 'capabilities', 'operations'],
        '/api/design/status': ['configured', 'status', 'provider', 'model', 'capabilities'],
        '/api/bim/status': ['configured', 'provider', 'model', 'automaticEngineeringApproval', 'capabilities'],
        '/api/production-workspaces/status': ['configured', 'available', 'authenticated', 'storage', 'limits', 'identityScope', 'calculatedResultsStored'],
        '/api/agent/runtime-check': ['format', 'schemaVersion', 'status', 'release', 'bindingConfigured', 'runtime',
                                     'requiredBinding', 'executed', 'modelInvoked', 'persistenceAccessed',
                                     'engineeringApproved', 'checks', 'cache'],
    }[path]
    return {key: data[key] for key in allowed if key in data}


class Acceptance:
    def __init__(self, args):
        self.args = args
        self.output = args.output.resolve()
        self.output.parent.mkdir(parents=True, exist_ok=True)
        # Reserve the path before any network request, never replace a prior run.
        with self.output.open('x', encoding='utf-8') as handle:
            handle.write('{}\n')
        self.report = {
            'format': 'tensorarchitect-v022-live-readonly-http', 'schemaVersion': 1,
            'startedAt': now(), 'status': 'running', 'origin': args.origin,
            'expectedVersion': args.version, 'expectedSource': args.source,
            'validatorSHA256': file_sha(Path(__file__)),
            'scope': 'Actual remote HTTP against exact CI public assets; no browser, model inference, cloud project or history writes.',
            'requestMethodsAllowed': ['GET', 'HEAD'], 'redirectsFollowed': False,
            'credentialHeadersSent': False, 'cookieValuesRecorded': False,
            'tlsVerificationDisabled': False, 'userAgent': USER_AGENT,
            'modelInvoked': False, 'productionHistoryWritten': False, 'cloudProjectsWritten': False,
            'sourceArchivesDownloaded': False, 'engineeringApproved': False,
            'sourceArchiveVerification': 'Owned by the separate complete-source download and restoration acceptance.',
            'staticComparisonPolicy': 'Ordinary GET bodies must equal exact CI ZIP bytes. Present ETags must match; omitted ETags are recorded. Conditional requests require 304 and the original CSP.',
            'checks': [], 'requests': [],
        }
        context = ssl.create_default_context()
        require(context.check_hostname and context.verify_mode == ssl.CERT_REQUIRED, 'TLS verification is not enabled')
        self.opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=context), NoRedirect())
        self.checkpoint()

    def checkpoint(self):
        # Only this run's newly reserved file is updated; completed prior files remain untouched.
        temporary = self.output.with_name(self.output.name + '.' + str(os.getpid()) + '.tmp')
        temporary.write_text(json.dumps(self.report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        os.replace(temporary, self.output)

    def check(self, name, operation, *, critical=False):
        record = {'name': name, 'startedAt': now()}
        result = None
        try:
            result = operation()
            record.update({'status': 'passed', **(result if isinstance(result, dict) else {})})
        except Exception as error:
            record.update({'status': 'failed', 'error': {'name': type(error).__name__, 'message': str(error)[:1000]}})
        record['finishedAt'] = now()
        self.report['checks'].append(record)
        self.checkpoint()
        print(json.dumps({'check': name, 'status': record['status']}, ensure_ascii=False), flush=True)
        if critical and record['status'] != 'passed':
            raise ValueError('Critical check failed: ' + name)
        return result if record['status'] == 'passed' else None

    def request(self, route, *, method='GET', etag=None, maximum=2 * 1024 * 1024):
        require(method in {'GET', 'HEAD'}, 'Only GET and HEAD are permitted')
        require(route.startswith('/') and not route.startswith('//') and '?' not in route and '#' not in route,
                'Only fixed same-origin paths are permitted')
        headers = {'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity',
                   'Cache-Control': 'no-cache', 'Origin': self.args.origin}
        if etag is not None:
            headers['If-None-Match'] = etag
        request = urllib.request.Request(self.args.origin + route, method=method, headers=headers)
        record = {'method': method, 'path': route, 'startedAt': now(),
                  'conditional': etag is not None, 'requestIfNoneMatch': etag}
        self.report['requests'].append(record)
        started = time.monotonic()
        try:
            try:
                response = self.opener.open(request, timeout=self.args.timeout)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                body = response.read(maximum + 1)
                record.update({'httpStatus': response.status, 'headers': safe_headers(response.headers),
                               'bytes': len(body), 'sha256': sha(body), 'bodyTruncated': len(body) > maximum})
                require(response.geturl() == self.args.origin + route, 'A redirect was unexpectedly followed')
            require(len(body) <= maximum, 'Response exceeds the acceptance resource bound')
            return response.status, record['headers'], body
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            # Do not persist proxy URLs, authorization values or raw transport errors.
            record['transportError'] = {'name': type(error).__name__, 'message': 'HTTP/TLS transport failed; no response was accepted.'}
            raise RuntimeError('HTTP/TLS transport failed for ' + method + ' ' + route) from None
        finally:
            record['elapsedMs'] = round((time.monotonic() - started) * 1000)
            record['finishedAt'] = now()
            self.checkpoint()

    def static(self, route, *, asset_route=None, method='GET', conditional=False, require_cookie=False):
        asset_route = asset_route or route
        item, expected = self.assets[asset_route], self.expected[asset_route]
        expected_etag = '"' + item['sha256'] + '"'
        status, headers, body = self.request(route, method=method,
                                             etag=expected_etag if conditional else None,
                                             maximum=max(len(expected) + 1, 65536))
        require(status == (304 if conditional else 200), 'Unexpected HTTP status: ' + str(status))
        check_public_headers(headers)
        # ETag/Content-Length may be omitted by the transport intermediary.
        # Actual CI-byte equality is mandatory for every ordinary GET; a present
        # validator must still match. Conditional requests still require 304.
        if headers.get('etag') is not None:
            require(headers['etag'] == expected_etag, 'ETag differs from the exact CI asset SHA-256')
        if not conditional or headers.get('content-type') is not None:
            require(headers.get('content-type', '').split(';')[0].lower() == item['mime'].split(';')[0].lower(),
                    'Static response MIME differs from the publish manifest')
        require(headers.get('content-encoding', '').lower() in {'', 'identity'}, 'Unexpected encoded static response')
        if asset_route in self.policies:
            require(headers.get('content-security-policy') == self.policies[asset_route],
                    'Native DWG CSP differs from the exact publish metadata')
        if conditional or method == 'HEAD':
            require(body == b'', 'HEAD/304 response contained a body')
        else:
            require(body == expected, 'Response bytes differ from the exact CI ZIP member')
            require(len(body) == item['bytes'] and sha(body) == item['sha256'], 'Live asset digest or size differs')
        if 'content-length' in headers and not conditional:
            require(headers['content-length'] == str(item['bytes']), 'Static Content-Length differs from manifest')
        if require_cookie:
            cookies = [c for c in headers['setCookieMetadata'] if c.get('name') == '__Host-tensorarchitect-visitor']
            require(len(cookies) == 1, 'A fresh public GET did not issue exactly one visitor session cookie')
            cookie = cookies[0]
            require(cookie['path'] == '/' and cookie['secure'] and cookie['httpOnly']
                    and cookie['sameSite'].lower() == 'lax' and not cookie['domainPresent'],
                    'Visitor cookie security attributes changed')
        return {'path': route, 'method': method, 'httpStatus': status, 'manifestRoute': asset_route,
                'assetSHA256': item['sha256'], 'assetBytes': item['bytes'],
                'exactCIBytes': method == 'GET' and not conditional, 'conditional': conditional,
                'etagObserved': headers.get('etag'), 'expectedETag': expected_etag}

    def api(self, route, *, runtime=False):
        status, headers, body = self.request(route, maximum=512 * 1024)
        require(status == (503 if runtime else 200), 'Unexpected API HTTP status: ' + str(status))
        check_public_headers(headers)
        require(headers.get('content-type', '').split(';')[0].lower() == 'application/json', 'API did not return JSON')
        data = parse_json(body)
        require(isinstance(data, dict), 'API response is not an object')
        record = {'path': route, 'httpStatus': status, 'bytes': len(body), 'sha256': sha(body),
                  'reportedState': project_status(route, data)}
        # Record actual non-sensitive status before asserting its expected meaning.
        self.report.setdefault('statusResponses', []).append(record)
        if route in ['/api/agent/status', '/api/agent/runtime-check']:
            release = data.get('release', {})
            require(release.get('version') == self.args.version and release.get('sourceRevision') == self.args.source
                    and release.get('kernelSHA256') == self.mission['worker']['sha256'],
                    'Mission release bindings do not identify the deployed CI Worker')
        if route == '/api/agent/status':
            require(data.get('apiVersion') == 1 and data.get('publicAccess') is True, 'Public Agent status identity changed')
            require(data.get('runtime', {}).get('configured') is False and data.get('configured') is False,
                    'Runtime configuration differs from the expected unconfigured deployment')
            require(data.get('model', {}).get('configured') is True and data.get('storage', {}).get('configured') is True,
                    'Previously configured Agent model/storage binding is unavailable')
            require(data.get('capabilities', {}).get('engineeringApproved') is False, 'Agent status claims engineering approval')
        elif route == '/api/design/status':
            require(data.get('configured') is True, 'Existing design model binding is unavailable')
        elif route == '/api/bim/status':
            require(data.get('configured') is True, 'Existing BIM model binding is unavailable')
            require(data.get('automaticEngineeringApproval') is False, 'BIM status claims automatic engineering approval')
        elif route == '/api/production-workspaces/status':
            require(data.get('configured') is True and data.get('available') is True
                    and data.get('authenticated') is True and data.get('storage') == 'd1'
                    and data.get('identityScope') == 'browser-visitor-session'
                    and data.get('calculatedResultsStored') is False, 'Production input storage status changed')
        elif runtime:
            require(data.get('format') == 'tensorarchitect-agent-runtime-check'
                    and data.get('status') == 'unconfigured' and data.get('bindingConfigured') is False
                    and data.get('executed') is False and data.get('modelInvoked') is False
                    and data.get('persistenceAccessed') is False and data.get('engineeringApproved') is False
                    and data.get('checks') == [] and data.get('executions') == [],
                    'Runtime diagnostic is not the expected passive unconfigured result')
        return record

    def run(self):
        try:
            def local_package():
                self.manifest, self.mission, self.assets, self.expected, self.policies, record = verify_package(
                    self.args.publish_dir.resolve(), self.args.version, self.args.source)
                self.report['package'] = record
                self.report['selectedRoutes'] = KEY_ROUTES
                return record
            self.check('Exact CI public publish package verified locally', local_package, critical=True)
            self.check('Fresh public homepage: exact bytes, no redirect, secure visitor cookie',
                       lambda: self.static('/', asset_route='/index.html', require_cookie=True), critical=True)
            self.check('Live release identity matches the exact CI build-info',
                       lambda: self.static('/build-info.json'), critical=True)
            for route in KEY_ROUTES:
                if route == '/build-info.json':
                    continue
                self.check('Exact static asset ' + route, lambda route=route: self.static(route))
            self.check('Anonymous HEAD homepage retains public safety headers',
                       lambda: self.static('/', asset_route='/index.html', method='HEAD'))
            for route in NATIVE_ROUTES:
                self.check('Native CSP retained on HEAD ' + route,
                           lambda route=route: self.static(route, method='HEAD'))
                self.check('Native CSP retained on conditional GET ' + route,
                           lambda route=route: self.static(route, conditional=True))
                self.check('Native CSP retained on conditional HEAD ' + route,
                           lambda route=route: self.static(route, method='HEAD', conditional=True))
            agent_status = None
            for route in STATUS_PATHS:
                result = self.check('Read-only status ' + route, lambda route=route: self.api(route))
                if route == '/api/agent/status':
                    agent_status = result
            if agent_status is not None:
                self.check('Fixed runtime GET remains 503/unconfigured without execution',
                           lambda: self.api('/api/agent/runtime-check', runtime=True))
            else:
                self.report['checks'].append({'name': 'Fixed runtime diagnostic', 'status': 'failed',
                    'error': {'name': 'PreconditionFailed', 'message': 'Runtime GET was not sent because expected unconfigured Agent status was not verified.'}})
            self.check('Release identity and exact build-info remain unchanged at completion',
                       lambda: self.static('/build-info.json'))
        except Exception as error:
            self.report['fatalError'] = {'name': type(error).__name__, 'message': str(error)[:1000]}
        finally:
            failed = [c for c in self.report['checks'] if c['status'] != 'passed']
            self.report['status'] = 'failed' if failed or 'fatalError' in self.report else 'passed'
            self.report['summary'] = {'passed': len(self.report['checks']) - len(failed), 'failed': len(failed),
                                      'requests': len(self.report['requests']),
                                      'requestMethods': sorted({r['method'] for r in self.report['requests']})}
            self.report['finishedAt'] = now()
            self.checkpoint()
            print(json.dumps({'status': self.report['status'], **self.report['summary'], 'report': str(self.output)}), flush=True)
        return 0 if self.report['status'] == 'passed' else 1


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--publish-dir', required=True, type=Path, help='Exact extracted CI TensorArchitect-cloudflare-publish directory')
    parser.add_argument('--origin', required=True, help='Exact HTTPS public origin; no path, query or credentials')
    parser.add_argument('--version', required=True, help='Expected applicationVersion, e.g. 0.22.0')
    parser.add_argument('--source', required=True, help='Exact final main push source SHA, 40 lowercase hex characters')
    parser.add_argument('--output', required=True, type=Path, help='New JSON receipt path; existing files are refused')
    parser.add_argument('--timeout', type=float, default=30, help='Per-request timeout in seconds, default 30')
    args = parser.parse_args()
    parsed = urllib.parse.urlsplit(args.origin)
    require(parsed.scheme == 'https' and parsed.netloc and not parsed.username and not parsed.password
            and parsed.path in {'', '/'} and not parsed.query and not parsed.fragment,
            'Origin must be HTTPS without credentials, query, fragment or path')
    args.origin = urllib.parse.urlunsplit(('https', parsed.netloc, '', '', ''))
    require(re.fullmatch(r'[0-9a-f]{40}', args.source), 'Expected source must be a full 40-character SHA')
    require(re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?', args.version), 'Invalid expected version')
    require(0 < args.timeout <= 60, 'Per-request timeout must be between 0 and 60 seconds')
    return args


if __name__ == '__main__':
    try:
        raise SystemExit(Acceptance(arguments()).run())
    except (ValueError, OSError) as error:
        print(json.dumps({'status': 'not-started', 'error': str(error)[:1000]}), file=sys.stderr)
        raise SystemExit(2)

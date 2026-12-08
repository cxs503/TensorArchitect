"""Upload only a verified Workers static manifest with its short-lived upload JWT.

Input JSON is read from stdin, never from command-line arguments or a saved token
file. Output is intended for a private deployment orchestrator, because a final
Cloudflare completion JWT must be passed to the subsequent script upload. Do not
log its raw stdout. No account API token is required by this asset-only phase.
"""
from pathlib import Path
from hashlib import sha256
import base64
import json
import re
import secrets
import sys
import urllib.request
import urllib.error

ROOT = Path(__file__).resolve().parent.parent


def main():
    session = json.load(sys.stdin)
    account = session['accountId']
    token = session['jwt']
    if not re.fullmatch(r'[a-f0-9]{32}', account):
        raise ValueError('Invalid account ID')
    if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_.-]+', token):
        raise ValueError('Invalid upload JWT')
    directory = ROOT / 'build' / 'cloudflare'
    manifest = json.loads((directory / 'deployment-manifest.json').read_text())
    assets = {item['hash']: item for item in manifest['assets']}
    batches = session['buckets']
    if not isinstance(batches, list) or len(batches) > 1000:
        raise ValueError('Invalid upload batches')
    uploaded = 0
    completion = token if not batches else None
    for bucket in batches:
        boundary = 'TensorArchitect-' + secrets.token_hex(20)
        parts = []
        for digest in bucket:
            if digest not in assets or not re.fullmatch(r'[a-f0-9]{32}', digest):
                raise ValueError('Upload session requested an unknown asset')
            record = assets[digest]
            file = (directory / record['path']).resolve()
            if directory.resolve() not in file.parents or file.is_symlink():
                raise ValueError('Unsafe static asset path')
            data = file.read_bytes()
            if len(data) != record['bytes'] or sha256(data).hexdigest() != record['sha256']:
                raise ValueError('Static asset changed after its validated build')
            parts.extend([
                ('--'+boundary+'\r\n').encode(),
                ('Content-Disposition: form-data; name="'+digest+'"; filename="'+digest+'"\r\n').encode(),
                ('Content-Type: '+record['mime']+'\r\n\r\n').encode(),
                base64.b64encode(data), b'\r\n',
            ])
        parts.append(('--'+boundary+'--\r\n').encode())
        request = urllib.request.Request(
            'https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/assets/upload?base64=true',
            data=b''.join(parts), method='POST',
            headers={'Authorization': 'Bearer '+token,
                     'User-Agent': 'TensorArchitect-Release-Operator/1.0 (+https://github.com/cxs503/TensorArchitect)',
                     'Content-Type': 'multipart/form-data; boundary='+boundary},
        )
        try:
            with urllib.request.urlopen(request, timeout=55) as response:
                value = json.load(response)
        except urllib.error.HTTPError as error:
            # Do not print token-bearing request headers or the raw response body.
            raise RuntimeError('Cloudflare static upload returned HTTP '+str(error.code)) from None
        if not value.get('success'):
            raise RuntimeError('Cloudflare static upload did not succeed')
        if value.get('result', {}).get('jwt'):
            completion = value['result']['jwt']
        uploaded += len(bucket)
        print(json.dumps({'stage':'assets-uploaded','files':uploaded}), file=sys.stderr, flush=True)
    if not completion:
        raise RuntimeError('No asset completion JWT returned; the Worker was not deployed')
    print(json.dumps({'completionJWT':completion,'uploadedFiles':uploaded,'batches':len(batches)}))


if __name__ == '__main__':
    main()

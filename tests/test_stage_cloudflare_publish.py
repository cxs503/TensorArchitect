"""Offline policy tests: every HTTP request is intercepted; no real token is used."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import zipfile


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/stage-cloudflare-publish.py"
SPEC = importlib.util.spec_from_file_location("stage_cloudflare_publish", SCRIPT)
STAGER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(STAGER)

SOURCE = "a" * 40
RELEASE = "public-synthetic-policy-fixture"
REQUEST_TOKEN = "fixture-oidc-request-secret-not-a-real-token"
OIDC_TOKEN = "fixture-oidc-identity-not-a-real-jwt"
ASSET_TOKEN = "fixture-asset-session-not-a-real-jwt"
COMPLETION_TOKEN = "fixture-asset-completion-not-a-real-jwt"
ASSET_HASH = "c" * 32
CLOSED = (503, {"error": "release_not_authorized"})
STAGED = (201, {"status": "staged"})


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Response(io.BytesIO):
    def __init__(self, status, value):
        super().__init__(value if isinstance(value, bytes) else json.dumps(value).encode())
        self.status = status


class StagingPolicyTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="ta-stager-policy-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.calls = []
        self.routes = {}
        self.output = ""
        self.error = None
        self.exit_code = None
        self.worker = b"export default {fetch(){return new Response('public fixture')}};"
        self.asset = b"<html><body>Public synthetic release fixture</body></html>"
        record = {"bytes": len(self.worker), "sha256": digest(self.worker)}
        self.manifest = {
            "deploymentProfile": "public",
            "release": {"sourceRevision": SOURCE, "releaseId": RELEASE, "applicationVersion": "0.19.0"},
            "worker": record,
            "assets": [{"route": "/index.html", "path": "assets/index.html", "hash": ASSET_HASH,
                        "bytes": len(self.asset), "sha256": digest(self.asset), "mime": "text/html"}],
        }
        self.assets = {"manifest": {"/index.html": {"hash": ASSET_HASH, "size": len(self.asset)}}}
        self.mission = {"applicationVersion": "0.19.0", "worker": record}
        self.write_bundle()
        for name in ["cloudflare-worker.js", "mission-worker.js"]:
            (self.root / name).write_bytes(self.worker)
        with zipfile.ZipFile(self.root / "cloudflare-assets.zip", "w") as archive:
            archive.writestr("index.html", self.asset)

    def write_bundle(self):
        for name, value in [("deployment-manifest.json", self.manifest),
                            ("asset-manifest.json", self.assets), ("mission-manifest.json", self.mission)]:
            (self.root / name).write_text(json.dumps(value) + "\n")
        self.asset_digest = digest((self.root / "asset-manifest.json").read_bytes())
        relay = {"deploymentManifest": self.manifest, "assetManifest": self.assets,
                 "missionManifest": self.mission, "assetManifestSHA256": self.asset_digest}
        (self.root / "relay-manifest.json").write_text(json.dumps(relay) + "\n")

    def session(self, buckets=None):
        return {"accountId": "d427178f587644e1d8c9632eee249803", "sourceRevision": SOURCE,
                "releaseId": RELEASE, "assetManifestSHA256": self.asset_digest,
                "result": {"jwt": ASSET_TOKEN, "buckets": [] if buckets is None else buckets}}

    def authorized_routes(self, buckets=None):
        return {"manifest": [STAGED], "cloudflare-worker.js": [STAGED],
                "mission-worker.js": [STAGED], "session": [(200, self.session(buckets))],
                "completion": [STAGED],
                "assets-upload": [(200, {"success": True, "result": {"jwt": COMPLETION_TOKEN}})]}

    def fake_urlopen(self, request, timeout):
        url = request.full_url
        self.assertEqual(request.get_header("User-agent"), STAGER.USER_AGENT)
        if url == "https://oidc.invalid/fixture?request=public&audience=" + STAGER.AUDIENCE:
            self.calls.append(("identity", request))
            self.assertEqual(request.get_header("Authorization"), "Bearer " + REQUEST_TOKEN)
            return Response(200, {"value": OIDC_TOKEN})
        prefix = STAGER.ORIGIN + "/ci/" + SOURCE + "/"
        if url.startswith(prefix):
            name = url[len(prefix):]
            self.assertIn(name, ("manifest", "cloudflare-worker.js", "mission-worker.js", "session", "completion"))
            self.assertEqual(request.get_header("Authorization"), "Bearer " + OIDC_TOKEN)
            self.assertEqual(request.get_method(), "GET" if name == "session" else "POST")
        elif url == "https://api.cloudflare.com/client/v4/accounts/d427178f587644e1d8c9632eee249803/workers/assets/upload?base64=true":
            name = "assets-upload"
            self.assertEqual(request.get_header("Authorization"), "Bearer " + ASSET_TOKEN)
            self.assertEqual(request.get_method(), "POST")
        else:
            self.fail("Unplanned network target in fully offline policy test")
        self.calls.append((name, request))
        self.assertIn(name, self.routes, "Unexpected stage must not be silently simulated")
        events = self.routes[name]
        status, value = events.pop(0) if len(events) > 1 else events[0]
        response = Response(status, value)
        if status >= 400:
            raise urllib.error.HTTPError(url, status, "public fixture rejection", {}, response)
        return response

    def execute(self, routes, optional=True):
        self.routes = {name: list(events) for name, events in routes.items()}
        environment = {"GITHUB_SHA": SOURCE,
                       "ACTIONS_ID_TOKEN_REQUEST_URL": "https://oidc.invalid/fixture?request=public",
                       "ACTIONS_ID_TOKEN_REQUEST_TOKEN": REQUEST_TOKEN}
        stdout, stderr = io.StringIO(), io.StringIO()
        args = [str(self.root)] + (["--optional-activation"] if optional else [])
        with patch.dict(os.environ, environment, clear=True), \
                patch.object(STAGER.urllib.request, "urlopen", side_effect=self.fake_urlopen), \
                patch.object(STAGER.time, "sleep") as sleep, \
                patch.object(STAGER.time, "time", return_value=1800000000), \
                patch("socket.create_connection", side_effect=AssertionError("Real network is forbidden")), \
                contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            try:
                self.exit_code = STAGER.main(args)
            except Exception as error:
                self.error = error
            self.sleep_calls = sleep.call_count
        self.output = stdout.getvalue() + stderr.getvalue()
        for secret in [REQUEST_TOKEN, OIDC_TOKEN, ASSET_TOKEN, COMPLETION_TOKEN]:
            self.assertNotIn(secret, self.output)
            self.assertNotIn(secret, str(self.error))
        return [json.loads(line) for line in stdout.getvalue().splitlines()]

    def count(self, name):
        return sum(actual == name for actual, _ in self.calls)

    def assert_failure(self):
        self.assertIsInstance(self.error, RuntimeError)
        self.assertIsNone(self.exit_code)
        self.assertNotIn('"staging": "staging-not-authorized"', self.output)

    def test_optional_first_exact_closed_window_skips_without_staging(self):
        reports = self.execute({"manifest": [CLOSED]})
        self.assertIsNone(self.error)
        self.assertEqual(self.exit_code, 0)
        self.assertEqual([name for name, _ in self.calls], ["identity", "manifest"])
        self.assertEqual(self.sleep_calls, 0)
        self.assertEqual(reports, [{"status": "verified-bundle-published", "staging": "staging-not-authorized",
                                    "workerDeployed": False, "sourceRevision": SOURCE, "releaseId": RELEASE}])

    def test_required_closed_window_retries_then_fails(self):
        self.execute({"manifest": [CLOSED]}, optional=False)
        self.assert_failure()
        self.assertEqual(self.count("manifest"), 180)
        self.assertEqual(self.sleep_calls, 179)
        self.assertEqual(self.count("session"), 0)

    def test_required_mode_can_wait_for_explicit_initial_authorization(self):
        routes = self.authorized_routes()
        routes["manifest"] = [CLOSED, STAGED]
        reports = self.execute(routes, optional=False)
        self.assertIsNone(self.error)
        self.assertEqual(self.exit_code, 0)
        self.assertEqual(self.count("manifest"), 2)
        self.assertEqual(self.sleep_calls, 1)
        self.assertEqual(reports[-1]["status"], "assets-staged-awaiting-operator-worker-publication")
        self.assertIs(reports[-1]["workerDeployed"], False)

    def test_identity_signature_and_hash_rejections_are_not_optional_success(self):
        for response in [(401, {"error": "identity_rejected"}),
                         (400, {"error": "manifest_digest_mismatch"}),
                         (400, {"error": "invalid_staged_artifact"}),
                         (403, {"error": "release_not_authorized"}),
                         (409, {"error": "release_not_authorized"}),
                         (500, {"error": "release_not_authorized"}),
                         (409, {"error": "immutable_stage_conflict"})]:
            with self.subTest(status=response[0], error=response[1]["error"]):
                self.calls, self.error, self.exit_code = [], None, None
                self.execute({"manifest": [response]})
                self.assert_failure()
                self.assertEqual(self.count("manifest"), 1)
                self.assertEqual(self.sleep_calls, 0)

    def test_other_503_shapes_and_values_cannot_hide_failures(self):
        for value in [{"error": "temporarily_unavailable"}, {"error": "release_not_authorized "},
                      {"error": ["release_not_authorized"]}, {"status": "release_not_authorized"},
                      ["release_not_authorized"], "release_not_authorized", None, b"not-json", b"\xff",
                      b'{"error":"release_not_authorized"}' + b" " * 4096 + b"trailing-invalid-data"]:
            with self.subTest(value=repr(value)):
                self.calls, self.error, self.exit_code = [], None, None
                self.execute({"manifest": [(503, value)]})
                self.assert_failure()
                self.assertEqual(self.count("manifest"), 1)

    def test_not_authorized_on_second_manifest_attempt_cannot_skip(self):
        self.execute({"manifest": [(409, {"error": "manifest_required"}), CLOSED]})
        self.assert_failure()
        self.assertEqual(self.count("manifest"), 2)
        self.assertEqual(self.sleep_calls, 1)

    def test_revocation_after_manifest_acceptance_fails_at_every_stage(self):
        for name in ["cloudflare-worker.js", "mission-worker.js", "session", "completion"]:
            with self.subTest(stage=name):
                self.calls, self.error, self.exit_code = [], None, None
                routes = self.authorized_routes()
                routes[name] = [CLOSED]
                self.execute(routes)
                self.assert_failure()
                self.assertEqual(self.count(name), 1)
                self.assertEqual(self.sleep_calls, 0)

    def test_authorized_optional_mode_continues_actual_staging_protocol(self):
        routes = self.authorized_routes([[ASSET_HASH]])
        routes["session"] = [(202, {"status": "awaiting_asset_session"}), (200, self.session([[ASSET_HASH]]))]
        reports = self.execute(routes)
        self.assertIsNone(self.error)
        self.assertEqual(self.exit_code, 0)
        self.assertEqual(self.count("assets-upload"), 1)
        completion = next(request for name, request in self.calls if name == "completion")
        value = json.loads(completion.data)
        self.assertEqual(value["jwt"], COMPLETION_TOKEN)
        self.assertEqual(value["sourceRevision"], SOURCE)
        self.assertEqual(value["assetManifestSHA256"], self.asset_digest)
        self.assertEqual(value["uploadedAssets"], 1)
        self.assertEqual(reports[-1]["status"], "assets-staged-awaiting-operator-worker-publication")
        self.assertIs(reports[-1]["workerDeployed"], False)
        self.assertNotIn("staging-not-authorized", self.output)

    def test_manifest_visibility_retry_is_preserved(self):
        routes = self.authorized_routes()
        routes["cloudflare-worker.js"] = [(409, {"error": "manifest_required"}), STAGED]
        self.execute(routes)
        self.assertIsNone(self.error)
        self.assertEqual(self.exit_code, 0)
        self.assertEqual(self.count("cloudflare-worker.js"), 2)
        self.assertEqual(self.sleep_calls, 1)

    def test_source_mismatch_fails_before_any_identity_or_relay_request(self):
        self.manifest["release"]["sourceRevision"] = "b" * 40
        self.write_bundle()
        self.execute({"manifest": [CLOSED]})
        self.assert_failure()
        self.assertEqual(self.calls, [])

    def test_worker_hash_and_length_mismatches_fail_before_optional_request(self):
        for name in ["cloudflare-worker.js", "mission-worker.js"]:
            for changed in [b"x" * len(self.worker), self.worker + b"extra"]:
                with self.subTest(worker=name, bytes=len(changed)):
                    self.calls, self.error, self.exit_code = [], None, None
                    (self.root / name).write_bytes(changed)
                    self.execute({"manifest": [CLOSED]})
                    self.assert_failure()
                    self.assertEqual(self.calls, [])
                    (self.root / name).write_bytes(self.worker)

    def test_inconsistent_relay_manifest_cannot_be_hidden_by_closed_window(self):
        path = self.root / "relay-manifest.json"
        relay = json.loads(path.read_text())
        relay["assetManifestSHA256"] = "d" * 64
        path.write_text(json.dumps(relay))
        self.execute({"manifest": [CLOSED]})
        self.assert_failure()
        self.assertEqual(self.calls, [])

    def test_asset_session_identity_mismatch_still_fails(self):
        routes = self.authorized_routes()
        session = self.session()
        session["sourceRevision"] = "b" * 40
        routes["session"] = [(200, session)]
        self.execute(routes)
        self.assert_failure()
        self.assertEqual(self.count("completion"), 0)

    def test_archive_hash_mismatch_still_prevents_upload_and_completion(self):
        with zipfile.ZipFile(self.root / "cloudflare-assets.zip", "w") as archive:
            archive.writestr("index.html", b"changed public fixture")
        self.execute(self.authorized_routes([[ASSET_HASH]]))
        self.assert_failure()
        self.assertEqual(self.count("assets-upload"), 0)
        self.assertEqual(self.count("completion"), 0)

    def test_optional_skip_is_not_available_for_other_routes(self):
        for name, value in [("session", None), ("completion", {}), ("cloudflare-worker.js", b"fixture")]:
            with self.subTest(stage=name):
                with self.assertRaises(ValueError):
                    STAGER.relay(name, value, optional_initial_activation=True)


if __name__ == "__main__":
    unittest.main()

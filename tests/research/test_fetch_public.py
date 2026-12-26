"""Tests for bounded retry and fail-closed verification in research fetch_public scripts."""
import base64
import gzip
import hashlib
import http.server
import importlib.util
import io
import json
import os
import pathlib
import socketserver
import sys
import tarfile
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from contextlib import redirect_stdout
from email.message import Message
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parents[2]


def load_module(name, relative_path):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


editor13_fetch = load_module('editor13_fetch_under_test', 'scripts/research/editor13/fetch_public.py')
editor14_fetch = load_module('editor14_fetch_under_test', 'scripts/research/editor14/fetch_public.py')


def http_headers(mapping=None):
    msg = Message()
    for key, value in (mapping or {}).items():
        if isinstance(value, (list, tuple)):
            for item in value:
                msg.add_header(key, str(item))
        else:
            msg[key] = str(value)
    return msg


def make_http_error(url, code, reason='Error', headers=None, body=b'error'):
    return urllib.error.HTTPError(url, code, reason, http_headers(headers), io.BytesIO(body))


class FakeResponse:
    def __init__(self, url, body, *, status=200, headers=None, read_error=None):
        self._url = url
        self._stream = io.BytesIO(body)
        self.status = status
        raw_headers = {'Content-Length': str(len(body))} if headers is None else headers
        self.headers = http_headers(raw_headers)
        self._read_error = read_error
        self.closed = False

    def geturl(self):
        return self._url

    def getcode(self):
        return self.status

    def read(self, amt=None):
        if self._read_error is not None:
            raise self._read_error
        return self._stream.read(amt)

    def close(self):
        self.closed = True

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()
        return False


class SequencedOpener:
    def __init__(self, routes):
        self.routes = {url: list(outcomes) for url, outcomes in routes.items()}
        self.calls = []

    def open(self, request, timeout=None):
        url = request.full_url if hasattr(request, 'full_url') else str(request)
        self.calls.append((url, timeout, dict(request.header_items()) if hasattr(request, 'header_items') else {}))
        queue = self.routes.get(url)
        if not queue:
            raise AssertionError(f'unexpected or exhausted URL fetch: {url}')
        outcome = queue.pop(0)
        if isinstance(outcome, BaseException):
            raise outcome
        if callable(outcome):
            return outcome(url)
        return FakeResponse(url, outcome)


def build_synthetic_fixture():
    """Construct synthetic pinned bytes, hashes, pins and SQL sources matching probe/verify contracts."""
    peers = {'react': '^17.0.2 || ^18.2.0 || ^19.0.0', 'react-dom': '^17.0.2 || ^18.2.0 || ^19.0.0'}

    def npm_doc(version, tarball, extra_peers=None):
        doc = {
            'name': 'pkg',
            'version': version,
            'unusedField': 'ignored-by-historical-selection',
            'engines': {'node': '>=20'},
            'dist': {
                'shasum': '0' * 40,
                'tarball': tarball,
                'fileCount': 3,
                'integrity': 'sha512-synthetic',
                'signatures': [{'keyid': 'SHA256:synthetic', 'sig': 'synthetic'}],
                'unpackedSize': 123,
                'extraDistField': 'ignored',
            },
        }
        if extra_peers is not None:
            doc['peerDependencies'] = extra_peers
        selected = {k: doc[k] for k in ('version', 'engines', 'peerDependencies', 'dist') if k in doc}
        selected['dist'] = {
            k: selected['dist'][k]
            for k in ('shasum', 'tarball', 'fileCount', 'integrity', 'signatures', 'unpackedSize')
            if k in selected['dist']
        }
        return json.dumps(doc).encode(), (json.dumps(selected, indent=2, ensure_ascii=False) + '\n').encode()

    pkg_json = json.dumps(
        {'name': '@excalidraw/excalidraw', 'version': '0.18.1', 'license': 'MIT', 'peerDependencies': peers}
    ).encode()
    index_dts = b'export declare const Excalidraw: unknown; export declare const serializeAsJSON: unknown; export declare const loadFromBlob: unknown; export declare const CaptureUpdateAction: unknown;\n'
    types_dts = b'export interface Props { onChange: unknown; onPointerUpdate: unknown; viewModeEnabled: boolean; updateScene: unknown; getSceneElements: unknown; addFiles: unknown; }\n'

    tar_buffer = io.BytesIO()
    with tarfile.open(fileobj=tar_buffer, mode='w:gz') as archive:
        for member_name, payload in [
            ('package/package.json', pkg_json),
            ('package/dist/types/excalidraw/index.d.ts', index_dts),
            ('package/dist/types/excalidraw/types.d.ts', types_dts),
        ]:
            info = tarfile.TarInfo(member_name)
            info.size = len(payload)
            archive.addfile(info, io.BytesIO(payload))
    tarball_bytes = tar_buffer.getvalue()
    tarball_url = 'https://registry.npmjs.org/@excalidraw/excalidraw/-/excalidraw-0.18.1.tgz'
    integrity = 'sha512-' + base64.b64encode(hashlib.sha512(tarball_bytes).digest()).decode()

    pins_doc = {
        'schema_version': 1,
        'packages': [
            {
                'key': 'excalidraw',
                'name': '@excalidraw/excalidraw',
                'version': '0.18.1',
                'tarball': tarball_url,
                'integrity': integrity,
                'archive_license': None,
                'checks': [
                    {
                        'path': 'package/dist/types/excalidraw/index.d.ts',
                        'sha256': hashlib.sha256(index_dts).hexdigest(),
                        'symbols': ['Excalidraw', 'serializeAsJSON', 'loadFromBlob', 'CaptureUpdateAction'],
                    },
                    {
                        'path': 'package/dist/types/excalidraw/types.d.ts',
                        'sha256': hashlib.sha256(types_dts).hexdigest(),
                        'symbols': ['onChange', 'onPointerUpdate', 'viewModeEnabled', 'updateScene', 'getSceneElements', 'addFiles'],
                    },
                ],
            }
        ],
    }

    react_wire, react_expected = npm_doc('19.1.0', 'https://registry.npmjs.org/react/-/react-19.1.0.tgz')
    rdom_wire, rdom_expected = npm_doc(
        '19.1.0', 'https://registry.npmjs.org/react-dom/-/react-dom-19.1.0.tgz', {'react': '^19.1.0'}
    )
    fastify_wire, fastify_expected = npm_doc('5.6.1', 'https://registry.npmjs.org/fastify/-/fastify-5.6.1.tgz')
    excal_wire, excal_expected = npm_doc('0.18.1', tarball_url, peers)

    migration_md = b'# Fastify v5 Migration\n'
    typescript_md = b'# Fastify v5 TypeScript\n'
    validation_md = b'# Fastify v5 Validation\n'

    public_urls = {
        'https://registry.npmjs.org/react/19.1.0': react_wire,
        'https://registry.npmjs.org/react-dom/19.1.0': rdom_wire,
        'https://registry.npmjs.org/fastify/5.6.1': fastify_wire,
        'https://registry.npmjs.org/@excalidraw%2fexcalidraw/0.18.1': excal_wire,
        'https://raw.githubusercontent.com/fastify/fastify/v5.6.1/docs/Guides/Migration-Guide-V5.md': migration_md,
        'https://raw.githubusercontent.com/fastify/fastify/v5.6.1/docs/Reference/TypeScript.md': typescript_md,
        'https://raw.githubusercontent.com/fastify/fastify/v5.6.1/docs/Reference/Validation-and-Serialization.md': validation_md,
        tarball_url: tarball_bytes,
    }
    expected_public_bytes = {
        'react_19.1.0.json': react_expected,
        'react-dom_19.1.0.json': rdom_expected,
        'fastify_5.6.1.json': fastify_expected,
        '_excalidraw-excalidraw_0.18.1.json': excal_expected,
        'excalidraw-0.18.1-declarations/package.json': pkg_json,
        'excalidraw-0.18.1-declarations/dist--types--excalidraw--index.d.ts': index_dts,
        'excalidraw-0.18.1-declarations/dist--types--excalidraw--types.d.ts': types_dts,
        'fastify-v5.6.1-migration.md': migration_md,
        'fastify-v5.6.1-typescript.md': typescript_md,
        'fastify-v5.6.1-validation.md': validation_md,
    }
    hashes = {name: hashlib.sha256(raw).hexdigest() for name, raw in expected_public_bytes.items()}

    sql_payloads = {
        'sql/mariadb-json.md': (
            'https://raw.githubusercontent.com/mariadb-corporation/mariadb-docs/f1d0c1c733efc86dbc685b5943a9ca01b0ae678b/server/reference/data-types/string-data-types/json.md',
            b'JSON is an alias for LONGTEXT\n',
        ),
        'sql/mariadb-11.8.3.md': (
            'https://raw.githubusercontent.com/mariadb-corporation/mariadb-docs/7c033de04c329f643143f76cf086915d6a4c61d4/release-notes/community-server/11.8/11.8.3.md',
            b'# MariaDB 11.8.3 Release Notes\n',
        ),
        'sql/mysql-json_binary.h': (
            'https://raw.githubusercontent.com/mysql/mysql-server/mysql-8.4.7/sql-common/json_binary.h',
            b'/* mysql 8.4.7 json_binary.h */\n',
        ),
        'sql/mysql-version': (
            'https://raw.githubusercontent.com/mysql/mysql-server/mysql-8.4.7/MYSQL_VERSION',
            b'MYSQL_VERSION_MAJOR=8\nMYSQL_VERSION_MINOR=4\nMYSQL_VERSION_PATCH=7\n',
        ),
    }
    sources = {
        'public/' + name: {'sha256': digest, 'url': 'https://registry.npmjs.org/synthetic'}
        for name, digest in hashes.items()
    }
    sql_urls = {}
    for name, (url, raw) in sql_payloads.items():
        sources[name] = {'sha256': hashlib.sha256(raw).hexdigest(), 'url': url}
        sql_urls[url] = raw

    return {
        'pins_doc': pins_doc,
        'public_urls': public_urls,
        'hashes': hashes,
        'sql_urls': sql_urls,
        'sources': sources,
        'tarball_url': tarball_url,
    }


class Editor13FetchRetryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name) / 'repo'
        (self.root / 'docs/research').mkdir(parents=True)
        self.fixture = build_synthetic_fixture()
        (self.root / 'docs/research/feasibility-pins.json').write_text(json.dumps(self.fixture['pins_doc']))

    def test_fetch_retries_503_429_and_timeouts_with_backoff_then_succeeds(self):
        url = 'https://registry.npmjs.org/react/19.1.0'
        expected = b'{"version":"19.1.0"}'
        opener = SequencedOpener(
            {
                url: [
                    make_http_error(url, 500, 'Internal Server Error'),
                    make_http_error(url, 429, 'Too Many Requests', headers={'Retry-After': '3'}),
                    urllib.error.URLError(TimeoutError('connect timed out')),
                    expected,
                ]
            }
        )
        sleeps = []
        with patch.object(editor13_fetch, 'opener', opener), patch('time.sleep', side_effect=sleeps.append):
            result = editor13_fetch.fetch(url, 1024)
        self.assertEqual(result, expected)
        self.assertEqual(len(opener.calls), 4)
        self.assertEqual(sleeps, [1.0, 3.0, 4.0])

    def test_fetch_retries_mid_stream_read_timeout_and_caps_huge_retry_after(self):
        url = 'https://raw.githubusercontent.com/fastify/fastify/v5.6.1/docs/Reference/TypeScript.md'
        expected = b'# TypeScript\n'
        opener = SequencedOpener(
            {
                url: [
                    lambda u: FakeResponse(u, b'partial', read_error=TimeoutError('read timed out')),
                    make_http_error(url, 503, 'Service Unavailable', headers={'Retry-After': '86400'}),
                    expected,
                ]
            }
        )
        sleeps = []
        with patch.object(editor13_fetch, 'opener', opener), patch('time.sleep', side_effect=sleeps.append):
            result = editor13_fetch.fetch(url, 1024)
        self.assertEqual(result, expected)
        self.assertEqual(len(opener.calls), 3)
        self.assertEqual(sleeps, [1.0, editor13_fetch.MAX_BACKOFF_SECONDS])

    def test_fetch_gives_up_after_retry_limit_without_extra_sleep(self):
        url = 'https://registry.npmjs.org/fastify/5.6.1'
        for label, make_err in [
            ('503', lambda: make_http_error(url, 503, 'Service Unavailable')),
            ('504', lambda: make_http_error(url, 504, 'Gateway Timeout')),
            ('429', lambda: make_http_error(url, 429, 'Too Many Requests')),
            ('timeout', lambda: TimeoutError('socket timed out')),
        ]:
            with self.subTest(case=label):
                opener = SequencedOpener({url: [make_err() for _ in range(editor13_fetch.MAX_ATTEMPTS + 1)]})
                sleeps = []
                with patch.object(editor13_fetch, 'opener', opener), patch('time.sleep', side_effect=sleeps.append):
                    with self.assertRaises(OSError):
                        editor13_fetch.fetch(url, 1024)
                self.assertEqual(len(opener.calls), editor13_fetch.MAX_ATTEMPTS)
                self.assertEqual(len(sleeps), editor13_fetch.MAX_ATTEMPTS - 1)
                self.assertEqual(sleeps, sorted(sleeps))
                self.assertGreater(sleeps[-1], sleeps[0])

    def test_non_temporary_errors_and_wrong_sizes_fail_at_once_without_retry(self):
        url = 'https://registry.npmjs.org/react/19.1.0'
        cases = [
            ('http_404', make_http_error(url, 404, 'Not Found'), urllib.error.HTTPError),
            ('http_403', make_http_error(url, 403, 'Forbidden'), urllib.error.HTTPError),
            ('http_400', make_http_error(url, 400, 'Bad Request'), urllib.error.HTTPError),
            ('redirect', ValueError('redirect rejected'), ValueError),
            ('final_url_mismatch', lambda u: FakeResponse('https://registry.npmjs.org/other', b'ok'), ValueError),
            ('oversize_stream', lambda u: FakeResponse(u, b'x' * 17, headers={}), ValueError),
            ('oversize_content_length', lambda u: FakeResponse(u, b'x', headers={'Content-Length': '999'}), ValueError),
            ('truncated_content_length', lambda u: FakeResponse(u, b'short', headers={'Content-Length': '10'}), ValueError),
        ]
        for label, outcome, expected_exc in cases:
            with self.subTest(case=label):
                opener = SequencedOpener({url: [outcome, b'should-never-be-fetched']})
                sleeps = []
                with patch.object(editor13_fetch, 'opener', opener), patch('time.sleep', side_effect=sleeps.append):
                    with self.assertRaises(expected_exc):
                        editor13_fetch.fetch(url, 16)
                self.assertEqual(len(opener.calls), 1)
                self.assertEqual(sleeps, [])

    def test_unapproved_urls_denied_before_network_access(self):
        for bad_url in [
            'http://registry.npmjs.org/react/19.1.0',
            'https://evil.example/react/19.1.0',
            'https://registry.npmjs.org/react/latest',
            'https://registry.npmjs.org/react/19.1.0?view=latest',
            'https://raw.githubusercontent.com/fastify/fastify/main/docs/Reference/TypeScript.md',
            'https://raw.githubusercontent.com/fastify/fastify/v5.6.1/docs/Reference/Other.md',
            'file:///etc/passwd',
        ]:
            with self.subTest(url=bad_url):
                opener = SequencedOpener({})
                sleeps = []
                with patch.object(editor13_fetch, 'opener', opener), patch('time.sleep', side_effect=sleeps.append):
                    with self.assertRaisesRegex(ValueError, 'unapproved URL'):
                        editor13_fetch.fetch(bad_url, 1024)
                self.assertEqual(opener.calls, [])
                self.assertEqual(sleeps, [])

    def test_run_retries_temporary_failures_then_writes_verified_outputs(self):
        routes = {url: [raw] for url, raw in self.fixture['public_urls'].items()}
        routes['https://registry.npmjs.org/react/19.1.0'] = [
            make_http_error('https://registry.npmjs.org/react/19.1.0', 503, 'Service Unavailable'),
            self.fixture['public_urls']['https://registry.npmjs.org/react/19.1.0'],
        ]
        routes[self.fixture['tarball_url']] = [
            TimeoutError('archive download timed out'),
            make_http_error(self.fixture['tarball_url'], 502, 'Bad Gateway'),
            self.fixture['public_urls'][self.fixture['tarball_url']],
        ]
        opener = SequencedOpener(routes)
        sleeps = []
        out = pathlib.Path(self.tmp.name) / 'editor13-out'
        with (
            patch.object(editor13_fetch, 'ROOT', self.root),
            patch.object(editor13_fetch, 'opener', opener),
            patch.object(editor13_fetch.probe, 'HASHES', self.fixture['hashes']),
            patch('time.sleep', side_effect=sleeps.append),
            redirect_stdout(io.StringIO()),
        ):
            editor13_fetch.run(out)
            inspected = editor13_fetch.probe.inspect(out)
        self.assertFalse(inspected['runtime_tested'])
        self.assertEqual(sleeps, [1.0, 1.0, 2.0])

    def test_run_changed_markdown_doc_fails_at_once_before_remaining_fetches(self):
        migration_url = 'https://raw.githubusercontent.com/fastify/fastify/v5.6.1/docs/Guides/Migration-Guide-V5.md'
        routes = {url: [raw] for url, raw in self.fixture['public_urls'].items()}
        routes[migration_url] = [b'# Tampered Migration\n', self.fixture['public_urls'][migration_url]]
        opener = SequencedOpener(routes)
        sleeps = []
        out = pathlib.Path(self.tmp.name) / 'changed-doc-out'
        with (
            patch.object(editor13_fetch, 'ROOT', self.root),
            patch.object(editor13_fetch, 'opener', opener),
            patch.object(editor13_fetch.probe, 'HASHES', self.fixture['hashes']),
            patch('time.sleep', side_effect=sleeps.append),
        ):
            with self.assertRaisesRegex(ValueError, 'hash mismatch: fastify-v5.6.1-migration.md'):
                editor13_fetch.run(out)
        self.assertEqual(len(opener.calls), 5)
        self.assertEqual(sleeps, [])
        self.assertFalse(out.exists())

    def test_run_changed_input_fails_at_once_without_retry_or_side_effects(self):
        react_url = 'https://registry.npmjs.org/react/19.1.0'
        tampered = json.loads(self.fixture['public_urls'][react_url])
        tampered['dist']['shasum'] = 'f' * 40
        routes = {url: [raw] for url, raw in self.fixture['public_urls'].items()}
        routes[react_url] = [json.dumps(tampered).encode(), self.fixture['public_urls'][react_url]]
        opener = SequencedOpener(routes)
        sleeps = []
        out = pathlib.Path(self.tmp.name) / 'changed-npm-out'
        with (
            patch.object(editor13_fetch, 'ROOT', self.root),
            patch.object(editor13_fetch, 'opener', opener),
            patch.object(editor13_fetch.probe, 'HASHES', self.fixture['hashes']),
            patch('time.sleep', side_effect=sleeps.append),
        ):
            with self.assertRaisesRegex(ValueError, 'hash mismatch'):
                editor13_fetch.run(out)
        self.assertEqual(len(opener.calls), 1)
        self.assertEqual(sleeps, [])
        self.assertFalse(out.exists())

    def test_run_corrupt_or_tampered_archive_fails_at_once_without_retry(self):
        for label, bad_archive in [
            ('corrupt_gzip_bytes', b'not-a-valid-gzip-stream'),
            ('wrong_archive_sha512', self.fixture['public_urls'][self.fixture['tarball_url']] + b'extra'),
        ]:
            with self.subTest(case=label):
                routes = {url: [raw] for url, raw in self.fixture['public_urls'].items()}
                routes[self.fixture['tarball_url']] = [bad_archive, self.fixture['public_urls'][self.fixture['tarball_url']]]
                opener = SequencedOpener(routes)
                sleeps = []
                out = pathlib.Path(self.tmp.name) / f'bad-archive-{label}'
                with (
                    patch.object(editor13_fetch, 'ROOT', self.root),
                    patch.object(editor13_fetch, 'opener', opener),
                    patch.object(editor13_fetch.probe, 'HASHES', self.fixture['hashes']),
                    patch('time.sleep', side_effect=sleeps.append),
                ):
                    with self.assertRaises((ValueError, gzip.BadGzipFile)):
                        editor13_fetch.run(out)
                tarball_calls = [c for c in opener.calls if c[0] == self.fixture['tarball_url']]
                self.assertEqual(len(tarball_calls), 1)
                self.assertEqual(sleeps, [])
                self.assertFalse(out.exists())

    def test_existing_output_dir_is_preserved_without_network_calls(self):
        existing = pathlib.Path(self.tmp.name) / 'existing-out'
        existing.mkdir()
        sentinel = existing / 'keep.txt'
        sentinel.write_text('preserve')
        opener = SequencedOpener({})
        with patch.object(editor13_fetch, 'opener', opener):
            with self.assertRaises(FileExistsError):
                editor13_fetch.run(existing)
        self.assertEqual(opener.calls, [])
        self.assertEqual(sentinel.read_text(), 'preserve')


class Editor14FetchRetryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name) / 'repo'
        (self.root / 'docs/research').mkdir(parents=True)
        self.fixture = build_synthetic_fixture()
        (self.root / 'docs/research/feasibility-pins.json').write_text(json.dumps(self.fixture['pins_doc']))

    def test_editor14_retries_temporary_sql_and_public_errors_then_succeeds(self):
        public_routes = {url: [raw] for url, raw in self.fixture['public_urls'].items()}
        public_routes['https://registry.npmjs.org/fastify/5.6.1'] = [
            make_http_error('https://registry.npmjs.org/fastify/5.6.1', 503, 'Service Unavailable'),
            self.fixture['public_urls']['https://registry.npmjs.org/fastify/5.6.1'],
        ]
        sql_routes = {url: [raw] for url, raw in self.fixture['sql_urls'].items()}
        mariadb_url = self.fixture['sources']['sql/mariadb-json.md']['url']
        sql_routes[mariadb_url] = [
            make_http_error(mariadb_url, 503, 'Service Unavailable'),
            make_http_error(mariadb_url, 429, 'Too Many Requests'),
            self.fixture['sql_urls'][mariadb_url],
        ]
        pub_opener = SequencedOpener(public_routes)
        sql_opener = SequencedOpener(sql_routes)
        sleeps = []
        out = pathlib.Path(self.tmp.name) / 'editor14-ok'
        with (
            patch.object(editor14_fetch.old, 'ROOT', self.root),
            patch.object(editor14_fetch.old, 'opener', pub_opener),
            patch.object(editor14_fetch.old.probe, 'HASHES', self.fixture['hashes']),
            patch.object(editor14_fetch, 'opener', sql_opener),
            patch.object(editor14_fetch.verify, 'SOURCES', self.fixture['sources']),
            patch('time.sleep', side_effect=sleeps.append),
            redirect_stdout(io.StringIO()),
        ):
            editor14_fetch.run(out)
            inspected = editor14_fetch.old.probe.inspect(out / 'public')
        self.assertEqual(sleeps, [1.0, 1.0, 2.0])
        self.assertFalse(inspected['runtime_tested'])
        for name, meta in self.fixture['sources'].items():
            self.assertTrue((out / name).is_file(), name)
            self.assertEqual(hashlib.sha256((out / name).read_bytes()).hexdigest(), meta['sha256'])

    def test_editor14_gives_up_after_sql_retry_limit_and_cleans_partial_output(self):
        public_routes = {url: [raw] for url, raw in self.fixture['public_urls'].items()}
        mariadb_url = self.fixture['sources']['sql/mariadb-json.md']['url']
        sql_routes = {url: [raw] for url, raw in self.fixture['sql_urls'].items()}
        sql_routes[mariadb_url] = [
            make_http_error(mariadb_url, 503, 'Service Unavailable')
            for _ in range(editor14_fetch.MAX_ATTEMPTS + 1)
        ]
        pub_opener = SequencedOpener(public_routes)
        sql_opener = SequencedOpener(sql_routes)
        sleeps = []
        out = pathlib.Path(self.tmp.name) / 'editor14-exhausted'
        with (
            patch.object(editor14_fetch.old, 'ROOT', self.root),
            patch.object(editor14_fetch.old, 'opener', pub_opener),
            patch.object(editor14_fetch.old.probe, 'HASHES', self.fixture['hashes']),
            patch.object(editor14_fetch, 'opener', sql_opener),
            patch.object(editor14_fetch.verify, 'SOURCES', self.fixture['sources']),
            patch('time.sleep', side_effect=sleeps.append),
            redirect_stdout(io.StringIO()),
        ):
            with self.assertRaises(urllib.error.HTTPError):
                editor14_fetch.run(out)
        self.assertEqual(len(sql_opener.calls), editor14_fetch.MAX_ATTEMPTS)
        self.assertEqual(sleeps, [1.0, 2.0, 4.0])
        self.assertFalse(out.exists())

    def test_editor14_changed_or_oversize_sql_input_fails_at_once_and_cleans_output(self):
        mariadb_url = self.fixture['sources']['sql/mariadb-json.md']['url']
        for label, bad_outcome in [
            ('changed_digest', self.fixture['sql_urls'][mariadb_url] + b'drifted'),
            ('oversize_body', lambda u: FakeResponse(u, b'x', headers={'Content-Length': str(editor14_fetch.verify.LIMIT + 1)})),
        ]:
            with self.subTest(case=label):
                public_routes = {url: [raw] for url, raw in self.fixture['public_urls'].items()}
                sql_routes = {url: [raw] for url, raw in self.fixture['sql_urls'].items()}
                sql_routes[mariadb_url] = [bad_outcome, self.fixture['sql_urls'][mariadb_url]]
                pub_opener = SequencedOpener(public_routes)
                sql_opener = SequencedOpener(sql_routes)
                sleeps = []
                out = pathlib.Path(self.tmp.name) / f'editor14-{label}'
                with (
                    patch.object(editor14_fetch.old, 'ROOT', self.root),
                    patch.object(editor14_fetch.old, 'opener', pub_opener),
                    patch.object(editor14_fetch.old.probe, 'HASHES', self.fixture['hashes']),
                    patch.object(editor14_fetch, 'opener', sql_opener),
                    patch.object(editor14_fetch.verify, 'SOURCES', self.fixture['sources']),
                    patch('time.sleep', side_effect=sleeps.append),
                    redirect_stdout(io.StringIO()),
                ):
                    with self.assertRaises(ValueError):
                        editor14_fetch.run(out)
                self.assertEqual(len(sql_opener.calls), 1)
                self.assertEqual(sleeps, [])
                self.assertFalse(out.exists())

    def test_editor14_rejects_mutable_sql_urls_before_network(self):
        opener = SequencedOpener({})
        with patch.object(editor14_fetch, 'opener', opener):
            for bad_url in [
                'https://raw.githubusercontent.com/mariadb-corporation/mariadb-docs/main/server/reference/data-types/string-data-types/json.md',
                'https://mariadb.com/docs/server/reference/data-types/string-data-types/json.md',
                'http://raw.githubusercontent.com/mysql/mysql-server/mysql-8.4.7/MYSQL_VERSION',
            ]:
                with self.assertRaises(ValueError):
                    editor14_fetch.fetch(bad_url)
        self.assertEqual(opener.calls, [])

    def test_both_fetchers_retry_with_bounded_delay_for_long_numeric_retry_after(self):
        for mod, url in [
            (editor13_fetch, 'https://registry.npmjs.org/react/19.1.0'),
            (editor14_fetch, self.fixture['sources']['sql/mariadb-json.md']['url']),
        ]:
            for header, delay in [('9' * 310, 16.0), ('9' * 5000, 16.0), ('0' * 5000 + '3', 3.0)]:
                with self.subTest(fetcher=mod.__name__, digits=len(header)):
                    opener = SequencedOpener({
                        url: [make_http_error(url, 503, headers={'Retry-After': header}), b'pinned bytes'],
                    })
                    sleeps = []
                    with patch.object(mod, 'opener', opener), patch('time.sleep', side_effect=sleeps.append):
                        self.assertEqual(mod.fetch(url, 1024), b'pinned bytes')
                    self.assertEqual([call[0] for call in opener.calls], [url, url])
                    self.assertEqual(sleeps, [delay])

    def test_both_fetchers_reject_unpinned_archive_urls_before_network(self):
        pinned_url = self.fixture['tarball_url']
        for mod, public_fetcher in [(editor13_fetch, editor13_fetch), (editor14_fetch, editor14_fetch.old)]:
            for url in [
                'https://registry.npmjs.org/@excalidraw%2fexcalidraw/latest',
                'https://registry.npmjs.org/@excalidraw%2fexcalidraw/0.18.1',
                pinned_url.replace('0.18.1', '0.18.2'),
                pinned_url + '?view=latest',
            ]:
                with self.subTest(fetcher=mod.__name__, url=url):
                    self.fixture['pins_doc']['packages'][0]['tarball'] = url
                    (self.root / 'docs/research/feasibility-pins.json').write_text(json.dumps(self.fixture['pins_doc']))
                    opener = SequencedOpener({})
                    sleeps = []
                    out = pathlib.Path(self.tmp.name) / 'unpinned-archive'
                    with (
                        patch.object(public_fetcher, 'ROOT', self.root),
                        patch.object(public_fetcher, 'opener', opener),
                        patch.object(editor14_fetch, 'opener', opener),
                        patch('time.sleep', side_effect=sleeps.append),
                    ):
                        with self.assertRaisesRegex(ValueError, 'unapproved archive URL'):
                            mod.run(out)
                    self.assertEqual(opener.calls, [])
                    self.assertEqual(sleeps, [])
                    self.assertFalse(out.exists())

    def test_cli_main_reports_clean_exit_on_exhausted_retries(self):
        url = 'https://registry.npmjs.org/react/19.1.0'
        for label, mod, target_mod in [
            ('editor13', editor13_fetch, editor13_fetch),
            ('editor14', editor14_fetch, editor14_fetch.old),
        ]:
            with self.subTest(script=label):
                opener = SequencedOpener(
                    {url: [make_http_error(url, 503, 'Service Unavailable') for _ in range(mod.MAX_ATTEMPTS)]}
                )
                out = pathlib.Path(self.tmp.name) / f'cli-fail-{label}'
                stderr = io.StringIO()
                with (
                    patch.object(target_mod, 'opener', opener),
                    patch('time.sleep'),
                    patch.object(sys, 'argv', ['fetch_public.py', '--output-dir', str(out)]),
                    patch.object(sys, 'stderr', stderr),
                ):
                    with self.assertRaises(SystemExit) as ctx:
                        mod.main()
                self.assertEqual(ctx.exception.code, 1)
                self.assertIn('public input unavailable or changed:', stderr.getvalue())
                self.assertFalse(out.exists())


class LoopbackTransportRetryTests(unittest.TestCase):
    """Exercise real urllib.request + NoRedirect + TCP socket retry behavior on 127.0.0.1."""

    RESPONSE_TIMEOUT = 10.0

    def setUp(self):
        self.routes = {}
        self.requests = []
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                outer.requests.append(self.path)
                actions = outer.routes.get(self.path)
                if not actions:
                    self.send_error(400, 'Unexpected request')
                    return
                actions.pop(0)(self)

            def log_message(self, fmt, *args):
                return

        class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
            daemon_threads = True

        self.server = Server(('127.0.0.1', 0), Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self._stop_server)

        # The default opener sees this proxy and would send absolute request URLs
        # to the fixture. The test client must send origin-form requests directly.
        self.enterContext(patch.dict(os.environ, {'http_proxy': self.url(''), 'no_proxy': 'example.invalid'}))
        self.enterContext(patch.object(
            editor13_fetch, 'opener', urllib.request.build_opener(editor13_fetch.NoRedirect()),
        ))
        self.client = urllib.request.build_opener(urllib.request.ProxyHandler({}), editor13_fetch.NoRedirect())

    def _stop_server(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def url(self, path):
        return f'http://127.0.0.1:{self.port}{path}'

    @staticmethod
    def respond(status, body=b'', headers=None):
        def action(handler):
            handler.send_response(status)
            handler.send_header('Content-Length', str(len(body)))
            for name, value in (headers or {}).items():
                handler.send_header(name, value)
            handler.end_headers()
            if body:
                handler.wfile.write(body)
        return action

    def test_real_http_503_and_timeout_retry_then_succeed(self):
        stalled = threading.Event()
        release_stall = threading.Event()
        self.addCleanup(release_stall.set)

        def stall(_handler):
            stalled.set()
            release_stall.wait()

        def slow_success(handler):
            # Regression check for applying the stall's deadline to a healthy response.
            time.sleep(0.1)
            self.respond(200, b'pinned-bytes')(handler)

        self.routes['/transient'] = [
            self.respond(503, b'unavailable'),
            stall,
            slow_success,
        ]
        sleeps = []
        open_request = self.client.open

        def open_attempt(request, timeout):
            return open_request(request, timeout=0.05 if len(sleeps) == 1 else timeout)

        def record_retry(delay):
            sleeps.append(delay)
            if len(sleeps) == 2:
                # Ensure the stalled handler has consumed its route before retrying.
                self.assertTrue(stalled.wait(self.RESPONSE_TIMEOUT), 'stall request never reached the fixture')

        with patch.object(self.client, 'open', side_effect=open_attempt):
            data = editor13_fetch.fetch_bytes(
                self.url('/transient'),
                64,
                client=self.client,
                timeout=self.RESPONSE_TIMEOUT,
                max_attempts=4,
                base_backoff=0.25,
                max_backoff=2.0,
                sleep_fn=record_retry,
            )
        self.assertEqual(data, b'pinned-bytes')
        self.assertEqual(self.requests, ['/transient'] * 3)
        self.assertEqual(sleeps, [0.25, 0.5])

    def test_redirect_and_oversize_fail_at_once_with_proxy_configured(self):
        self.routes['/redirect'] = [self.respond(302, headers={'Location': self.url('/oversize')})]
        self.routes['/oversize'] = [self.respond(200, b'0123456789')]
        sleeps = []
        for path, message in [('/redirect', 'redirect rejected'), ('/oversize', 'exceeds byte limit')]:
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, message):
                editor13_fetch.fetch_bytes(
                    self.url(path), 4, client=self.client, timeout=self.RESPONSE_TIMEOUT, sleep_fn=sleeps.append,
                )
        self.assertEqual(self.requests, ['/redirect', '/oversize'])
        self.assertEqual(sleeps, [])


if __name__ == '__main__':
    unittest.main()

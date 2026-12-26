#!/usr/bin/env python3
"""Fetch pinned public inputs without installing or executing packages.

Registry metadata is reconstructed in the historical npm-view representation;
its byte hash must still match. Registry changes therefore fail closed.
"""
import argparse, gzip, hashlib, http.client, importlib.util, io, json, pathlib, re, shutil, tarfile, time
import urllib.error, urllib.request
from decimal import Decimal

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('feasibility', HERE.parent / 'probe_feasibility.py')
feasibility = importlib.util.module_from_spec(spec); spec.loader.exec_module(feasibility)
spec = importlib.util.spec_from_file_location('editor13_probe', HERE / 'probe.py')
probe = importlib.util.module_from_spec(spec); spec.loader.exec_module(probe)
ROOT = HERE.parents[2]

TIMEOUT_SECONDS = 30
MAX_ATTEMPTS = 4
BASE_BACKOFF_SECONDS = 1.0
MAX_BACKOFF_SECONDS = 16.0
USER_AGENT = 'guildboard-editor13-probe'
NPM_METADATA_URLS = {
    'react_19.1.0.json': 'https://registry.npmjs.org/react/19.1.0',
    'react-dom_19.1.0.json': 'https://registry.npmjs.org/react-dom/19.1.0',
    'fastify_5.6.1.json': 'https://registry.npmjs.org/fastify/5.6.1',
    '_excalidraw-excalidraw_0.18.1.json': 'https://registry.npmjs.org/@excalidraw%2fexcalidraw/0.18.1',
}
FASTIFY_DOCS_BASE = 'https://raw.githubusercontent.com/fastify/fastify/v5.6.1/docs/'
FASTIFY_DOC_URLS = {
    'fastify-v5.6.1-migration.md': FASTIFY_DOCS_BASE + 'Guides/Migration-Guide-V5.md',
    'fastify-v5.6.1-typescript.md': FASTIFY_DOCS_BASE + 'Reference/TypeScript.md',
    'fastify-v5.6.1-validation.md': FASTIFY_DOCS_BASE + 'Reference/Validation-and-Serialization.md',
}
ARCHIVE_URL = 'https://registry.npmjs.org/@excalidraw/excalidraw/-/excalidraw-0.18.1.tgz'
PUBLIC_URLS = frozenset((*NPM_METADATA_URLS.values(), *FASTIFY_DOC_URLS.values(), ARCHIVE_URL))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        if len(args) > 1 and hasattr(args[1], 'close'):
            args[1].close()
        raise ValueError('redirect rejected')


opener = urllib.request.build_opener(NoRedirect())


def is_temporary_error(error):
    if isinstance(error, urllib.error.HTTPError):
        return error.code == 429 or 500 <= error.code < 600
    if isinstance(error, TimeoutError):
        return True
    if isinstance(error, urllib.error.URLError):
        return isinstance(error.reason, TimeoutError)
    return False


def retry_delay(attempt, error, *, base_backoff=BASE_BACKOFF_SECONDS, max_backoff=MAX_BACKOFF_SECONDS):
    delay = min(max_backoff, base_backoff * (2 ** (attempt - 1)))
    if isinstance(error, urllib.error.HTTPError) and error.headers is not None:
        header = error.headers.get('Retry-After')
        retry_after = header.strip() if isinstance(header, str) else ''
        if re.fullmatch(r'[0-9]+', retry_after):
            capped = min(Decimal(retry_after), Decimal(str(max_backoff)))
            delay = max(delay, float(capped))
    return delay


def read_verified_body(response, url, limit):
    if response.geturl() != url:
        raise ValueError('unexpected final URL')
    status = getattr(response, 'status', None)
    if status is None and hasattr(response, 'getcode'):
        status = response.getcode()
    if status is not None and status != 200:
        raise ValueError(f'unexpected HTTP status: {status}')
    headers = getattr(response, 'headers', None)
    declared_length = None
    if headers is not None:
        if hasattr(headers, 'get_all'):
            raw_lengths = headers.get_all('Content-Length') or []
        else:
            single = headers.get('Content-Length')
            raw_lengths = [single] if single is not None else []
        if raw_lengths:
            parsed = set()
            for item in raw_lengths:
                text = str(item).strip()
                if not re.fullmatch(r'[0-9]+', text):
                    raise ValueError('invalid Content-Length')
                parsed.add(int(text))
            if len(parsed) != 1:
                raise ValueError('conflicting Content-Length headers')
            declared_length = next(iter(parsed))
            if declared_length > limit:
                raise ValueError('artifact exceeds byte limit')
    data = feasibility.read_bounded(response, limit)
    if declared_length is not None and len(data) != declared_length:
        raise ValueError('response size does not match Content-Length')
    return data


def fetch_bytes(
    url,
    limit,
    *,
    client=None,
    user_agent=USER_AGENT,
    timeout=TIMEOUT_SECONDS,
    max_attempts=MAX_ATTEMPTS,
    base_backoff=BASE_BACKOFF_SECONDS,
    max_backoff=MAX_BACKOFF_SECONDS,
    sleep_fn=None,
):
    if max_attempts < 1:
        raise ValueError('max_attempts must be at least 1')
    active_opener = opener if client is None else client
    pause = time.sleep if sleep_fn is None else sleep_fn
    for attempt in range(1, max_attempts + 1):
        request = urllib.request.Request(
            url,
            headers={'Accept-Encoding': 'identity', 'User-Agent': user_agent},
        )
        try:
            with active_opener.open(request, timeout=timeout) as response:
                return read_verified_body(response, url, limit)
        except Exception as error:
            if isinstance(error, urllib.error.HTTPError):
                error.close()
            if not is_temporary_error(error) or attempt >= max_attempts:
                raise
            pause(retry_delay(attempt, error, base_backoff=base_backoff, max_backoff=max_backoff))


def fetch(url, limit):
    if url not in PUBLIC_URLS:
        raise ValueError('unapproved URL')
    return fetch_bytes(url, limit)


def verify_hash(name, raw):
    if hashlib.sha256(raw).hexdigest() != probe.HASHES[name]:
        raise ValueError('historical hash mismatch: ' + name)
    return raw


def run(out):
    out = pathlib.Path(out)
    out.mkdir(parents=True, exist_ok=False)
    try:
        pins = json.loads((ROOT / 'docs/research/feasibility-pins.json').read_text())['packages'][0]
        if pins['tarball'] != ARCHIVE_URL:
            raise ValueError('unapproved archive URL')
        data = {}
        for name, url in NPM_METADATA_URLS.items():
            metadata = json.loads(fetch(url, 4 * 1024 * 1024))
            # Match the old npm-view selected fields and order, retaining its hash.
            selected = {k: metadata[k] for k in ('version', 'engines', 'peerDependencies', 'dist') if k in metadata}
            dist = selected['dist']
            selected['dist'] = {k: dist[k] for k in ('shasum', 'tarball', 'fileCount', 'integrity', 'signatures', 'unpackedSize') if k in dist}
            raw = (json.dumps(selected, indent=2, ensure_ascii=False) + '\n').encode()
            data[name] = verify_hash(name, raw)
        for name, url in FASTIFY_DOC_URLS.items():
            data[name] = verify_hash(name, fetch(url, 128 * 1024))
        archive = fetch(ARCHIVE_URL, feasibility.MAX_ARCHIVE)
        feasibility.inspect_archive(archive, pins)
        # Repeat bounded decompression only after the shared inspector validated the
        # archive integrity, every member, duplicates, selected types and hashes.
        with gzip.GzipFile(fileobj=io.BytesIO(archive)) as stream:
            expanded = feasibility.read_bounded(stream, feasibility.MAX_UNPACKED)
        wanted = {
            'package/package.json': 'package.json',
            'package/dist/types/excalidraw/index.d.ts': 'dist--types--excalidraw--index.d.ts',
            'package/dist/types/excalidraw/types.d.ts': 'dist--types--excalidraw--types.d.ts',
        }
        with tarfile.open(fileobj=io.BytesIO(expanded), mode='r|') as tar:
            for member in tar:
                if member.name in wanted:
                    name = 'excalidraw-0.18.1-declarations/' + wanted[member.name]
                    raw = feasibility.read_bounded(tar.extractfile(member), feasibility.MAX_SELECTED)
                    data[name] = verify_hash(name, raw)
        if set(data) != set(probe.HASHES):
            raise ValueError('incomplete public inputs')
        for name, raw in data.items():
            verify_hash(name, raw)
        for name, raw in data.items():
            target = out / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
    except BaseException:
        shutil.rmtree(out, ignore_errors=True)
        raise
    print('public source bytes match historical hashes; run probe separately')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output-dir', required=True)
    args = parser.parse_args()
    try:
        run(pathlib.Path(args.output_dir))
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError, http.client.HTTPException) as error:
        parser.exit(1, 'public input unavailable or changed: ' + str(error) + '\n')


if __name__ == '__main__':
    main()

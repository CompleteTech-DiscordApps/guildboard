#!/usr/bin/env python3
"""Fetch the accepted public inputs; SQL documents stay outside the repository."""
import argparse, hashlib, http.client, importlib.util, json, pathlib, shutil, tarfile, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


old = module('editor13_fetch', HERE.parent / 'editor13/fetch_public.py')
verify = module('editor14_verify', ROOT / 'scripts/verification/verify_editor_feasibility.py')
NoRedirect = old.NoRedirect
TIMEOUT_SECONDS = old.TIMEOUT_SECONDS
MAX_ATTEMPTS = old.MAX_ATTEMPTS
BASE_BACKOFF_SECONDS = old.BASE_BACKOFF_SECONDS
MAX_BACKOFF_SECONDS = old.MAX_BACKOFF_SECONDS
USER_AGENT = 'guildboard-editor14'
opener = urllib.request.build_opener(NoRedirect())


def fetch(url, limit=verify.LIMIT):
    if verify.PINNED_SQL_URL.fullmatch(url) is None:
        raise ValueError('unapproved SQL source URL')
    return old.fetch_bytes(
        url,
        limit,
        client=opener,
        user_agent=USER_AGENT,
        timeout=TIMEOUT_SECONDS,
        max_attempts=MAX_ATTEMPTS,
        base_backoff=BASE_BACKOFF_SECONDS,
        max_backoff=MAX_BACKOFF_SECONDS,
    )


def run(out):
    out = pathlib.Path(out)
    out.mkdir(parents=True, exist_ok=False)
    try:
        pins = json.loads((ROOT / 'docs/research/feasibility-pins.json').read_text())['packages'][0]
        if pins['tarball'] != 'https://registry.npmjs.org/@excalidraw/excalidraw/-/excalidraw-0.18.1.tgz':
            raise ValueError('unapproved archive URL')
        old.run(out / 'public')
        sql_data = {}
        for name, entry in verify.SOURCES.items():
            if not name.startswith('sql/'):
                continue
            verify.immutable_source(name, entry['url'])
            raw = fetch(entry['url'], verify.LIMIT)
            if len(raw) > verify.LIMIT or hashlib.sha256(raw).hexdigest() != entry['sha256']:
                raise ValueError('SQL source unavailable or changed: ' + name)
            sql_data[name] = raw
        (out / 'sql').mkdir()
        for name, raw in sql_data.items():
            (out / name).write_bytes(raw)
    except BaseException:
        shutil.rmtree(out, ignore_errors=True)
        raise
    print('14 source inputs fetched and hash checked')


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--output-dir', type=pathlib.Path, required=True)
    a = p.parse_args()
    try:
        run(a.output_dir)
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError, http.client.HTTPException) as e:
        p.exit(1, 'public input unavailable or changed: ' + str(e) + '\n')


if __name__ == '__main__':
    main()

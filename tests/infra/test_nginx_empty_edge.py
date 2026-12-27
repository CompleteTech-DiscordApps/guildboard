"""Local empty-edge experiment; requires nginx and openssl on PATH."""
import os
import pathlib
import socket
import ssl
import stat
import subprocess
import tempfile
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
TEMPLATE = ROOT / 'infra/godaddy/nginx/empty-edge.conf.template'


def port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


class EmptyEdge(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.path = pathlib.Path(cls.tmp.name)
        cls.http, cls.https = port(), port()
        while cls.https == cls.http:
            cls.https = port()
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=guildboard.example', '-keyout', str(cls.path / 'key.pem'), '-out', str(cls.path / 'cert.pem')], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        # The master loads the key before workers drop privileges.
        (cls.path / 'key.pem').chmod(0o600)
        challenge = cls.path
        for part in ('acme', '.well-known', 'acme-challenge'):
            challenge /= part
            challenge.mkdir()
            challenge.chmod(0o755)
        token = challenge / 'token'
        token.write_text('challenge')
        token.chmod(0o644)
        cls.path.chmod(0o711)
        config = TEMPLATE.read_text()
        for old, new in {'@HTTP_PORT@': str(cls.http), '@HTTPS_PORT@': str(cls.https), '@CERT@': str(cls.path / 'cert.pem'), '@KEY@': str(cls.path / 'key.pem'), '@ACME_ROOT@': str(cls.path / 'acme')}.items():
            config = config.replace(old, new)
        cls.config = cls.path / 'nginx.conf'
        cls.config.write_text(config)
        cls.nginx = os.environ.get('GUILDBOARD_NGINX', 'nginx')
        subprocess.run([cls.nginx, '-t', '-p', str(cls.path), '-c', str(cls.config)], check=True)
        cls.process = subprocess.Popen([cls.nginx, '-p', str(cls.path), '-c', str(cls.config), '-g', 'daemon off;'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                with socket.create_connection(('127.0.0.1', cls.http), timeout=.1):
                    break
            except OSError:
                if cls.process.poll() is not None:
                    raise RuntimeError('nginx failed to start')
                time.sleep(.02)
        else:
            raise RuntimeError('nginx did not start')

    @classmethod
    def tearDownClass(cls):
        cls.process.terminate()
        cls.process.wait(timeout=5)
        cls.tmp.cleanup()

    def request(self, raw, tls=False, sni='guildboard.example'):
        with socket.create_connection(('127.0.0.1', self.https if tls else self.http), timeout=2) as sock:
            if tls:
                ctx = ssl._create_unverified_context()
                sock = ctx.wrap_socket(sock, server_hostname=sni)
            with sock:
                sock.sendall(raw.encode())
                result = b''
                try:
                    while True:
                        data = sock.recv(4096)
                        if not data:
                            break
                        result += data
                except (ConnectionResetError, ssl.SSLError):
                    pass
                return result

    def test_worker_permissions(self):
        # Check access for a different worker account even when running as non-root.
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o711)
        self.assertEqual(stat.S_IMODE((self.path / 'key.pem').stat().st_mode), 0o600)
        directory = self.path
        for part in ('acme', '.well-known', 'acme-challenge'):
            directory /= part
            with self.subTest(directory=part):
                self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o755)
        self.assertEqual(stat.S_IMODE((directory / 'token').stat().st_mode), 0o644)

    def test_http_challenge_and_redirect(self):
        response = self.request('GET /.well-known/acme-challenge/token HTTP/1.1\r\nHost: guildboard.example\r\nConnection: close\r\n\r\n')
        self.assertIn(b'200 OK', response)
        self.assertTrue(response.endswith(b'challenge'))
        response = self.request('GET /board HTTP/1.1\r\nHost: guildboard.example\r\nConnection: close\r\n\r\n')
        self.assertIn(b'301 Moved', response)
        self.assertIn(b'Location: https://guildboard.example/board', response)

    def test_unknown_and_conflicting_authority(self):
        for tls in (False, True):
            for request in (
                'GET / HTTP/1.1\r\nHost: evil.example',
                'GET /.well-known/acme-challenge/token HTTP/1.1\r\nHost: evil.example',
                'GET http://evil.example/ HTTP/1.1\r\nHost: guildboard.example',
                'GET https://evil.example/ HTTP/1.1\r\nHost: guildboard.example',
                'GET http://evil.example/.well-known/acme-challenge/token HTTP/1.1\r\nHost: guildboard.example',
                'GET / HTTP/1.0',
                'GET /.well-known/acme-challenge/token HTTP/1.0',
            ):
                with self.subTest(tls=tls, request=request):
                    response = self.request(request + '\r\nConnection: close\r\n\r\n', tls)
                    self.assertEqual(b'', response)
        for sni in ('evil.example', None):
            with self.subTest(sni=sni):
                with self.assertRaises(ssl.SSLError):
                    self.request('GET / HTTP/1.1\r\nHost: guildboard.example\r\n\r\n', True, sni)

    def test_authority_guards_close_connection(self):
        challenge = '/.well-known/acme-challenge/token'
        for tls in (False, True):
            for path in (challenge, '/board'):
                for target, host in (
                    (f'http://guildboard.example{path}', 'evil.example'),
                    (f'https://guildboard.example{path}', 'evil.example'),
                    (path, 'guildboard.example:8080'),
                    (f'http://guildboard.example:8080{path}', 'guildboard.example:80'),
                    (f'https://guildboard.example:8080{path}', 'guildboard.example:443'),
                    (f'http://guildboard.example:443{path}', 'guildboard.example:80'),
                    (f'http://guildboard.example{path}', 'guildboard.example'),
                ):
                    with self.subTest(tls=tls, target=target, host=host):
                        raw = f'GET {target} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n'
                        self.assertEqual(b'', self.request(raw, tls))
            for host in ('guildboard.example', 'guildboard.example:80', 'guildboard.example:443'):
                with self.subTest(tls=tls, approved_host=host):
                    raw = f'GET {challenge} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n'
                    response = self.request(raw, tls)
                    self.assertIn(b'404 Not Found' if tls else b'200 OK', response)

    def test_invalid_replacement_is_rejected_without_changing_running_edge(self):
        invalid = self.path / 'invalid.conf'
        invalid.write_text(self.config.read_text() + '\ninvalid_directive on;\n')
        result = subprocess.run([self.nginx, '-t', '-p', str(self.path), '-c', str(invalid)], capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        response = self.request('GET / HTTP/1.1\r\nHost: guildboard.example\r\nConnection: close\r\n\r\n', True)
        self.assertIn(b'404 Not Found', response)

    def test_empty_https_routes(self):
        for path in ('/', '/api', '/socket', '/activity-assets/foo', '/healthz/live', '/.well-known/acme-challenge/token'):
            with self.subTest(path=path):
                response = self.request(f'GET {path} HTTP/1.1\r\nHost: guildboard.example\r\nConnection: close\r\n\r\n', True)
                self.assertIn(b'404 Not Found', response)
                self.assertNotIn(b'challenge', response)


if __name__ == '__main__':
    unittest.main()

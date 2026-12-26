"""Offline contract checks; these do not start services or prove sandboxing."""
import configparser
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
UNITS = ROOT / 'infra/godaddy/services'


def unit(name):
    parser = configparser.ConfigParser(interpolation=None, strict=False)
    parser.optionxform = str
    parser.read(UNITS / name)
    return parser


class ServiceUnits(unittest.TestCase):
    def test_identity_and_boundaries(self):
        for name, user, groups, families in [
            ('guildboard-api@.service', 'guildboard-api', 'guildboard-db guildboard-assets', 'AF_UNIX AF_INET AF_INET6'),
            ('guildboard-migrate@.service', 'guildboard-migrate', 'guildboard-db', 'AF_UNIX'),
            ('guildboard-backup@.service', 'guildboard-backup', 'guildboard-assets guildboard-db', 'AF_UNIX AF_INET AF_INET6'),
        ]:
            with self.subTest(name=name):
                s = unit(name)['Service']
                self.assertEqual(s['User'], user)
                self.assertEqual(s['Group'], user)
                self.assertEqual(s['SupplementaryGroups'], groups)
                self.assertEqual(s['RestrictAddressFamilies'], families)
                for key in ('NoNewPrivileges', 'ProtectHome', 'PrivateTmp', 'PrivateDevices', 'ProtectKernelTunables', 'ProtectKernelModules', 'ProtectControlGroups', 'RestrictNamespaces', 'LockPersonality'):
                    self.assertEqual(s[key], 'yes')
                self.assertEqual(s['ProtectSystem'], 'strict')
                self.assertEqual(s['CapabilityBoundingSet'], '')
                self.assertEqual(s['UMask'], '0077')
    def test_slot_and_oneshot_policy(self):
        api = unit('guildboard-api@.service')
        self.assertEqual(api['Unit']['StartLimitIntervalSec'], '60')
        self.assertEqual(api['Unit']['StartLimitBurst'], '5')
        self.assertEqual(api['Service']['Restart'], 'on-failure')
        self.assertEqual(api['Service']['RestartSec'], '2')
        self.assertEqual(api['Service']['TimeoutStopSec'], '35')
        self.assertEqual(api['Service']['ReadWritePaths'], '/var/lib/guildboard/assets')
        for name in ('guildboard-migrate@.service', 'guildboard-backup@.service'):
            u = unit(name)
            self.assertEqual(u['Service']['Type'], 'oneshot')
            self.assertNotIn('Install', u)
        migrate = unit('guildboard-migrate@.service')['Service']
        self.assertEqual(migrate['RuntimeDirectory'], 'guildboard-migrate')
        self.assertEqual(migrate['RuntimeDirectoryMode'], '0700')
        self.assertNotIn('ReadWritePaths', migrate)
        self.assertNotIn('ReadWritePaths', unit('guildboard-backup@.service')['Service'])
    def test_backup_temporary_storage_is_documented(self):
        backup = unit('guildboard-backup@.service')['Service']
        self.assertEqual(backup['PrivateTmp'], 'yes')
        readme = (UNITS / 'README.md').read_text()
        self.assertIn('read-only view of finalized assets', readme)
        self.assertIn('private `/tmp` and `/var/tmp` writable', readme)
    def test_credentials_are_separated(self):
        for name, expected in [('guildboard-api@.service', {'session-secret', 'discord-client-secret'}), ('guildboard-migrate@.service', set()), ('guildboard-backup@.service', {'backup-key', 'offhost-backup-credential'})]:
            contents = (UNITS / name).read_text()
            credentials = {line.split('=', 1)[1].split(':', 1)[0] for line in contents.splitlines() if line.startswith('LoadCredential=')}
            self.assertEqual(credentials, expected)
            self.assertNotIn('Environment=SESSION_SECRET', contents)
    def test_systemd_syntax_offline(self):
        with tempfile.TemporaryDirectory() as tmp:
            for source in UNITS.glob('*.service'):
                # The release binaries do not exist in this checkout. Check the unit
                # syntax with an installed harmless executable, without starting it.
                lines = source.read_text().splitlines()
                lines = ['ExecStart=/usr/bin/true' if line.startswith('ExecStart=') else line for line in lines]
                (Path(tmp) / source.name).write_text('\n'.join(lines) + '\n')
            result = subprocess.run(['systemd-analyze', 'verify', *map(str, Path(tmp).glob('*.service'))], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == '__main__':
    unittest.main()

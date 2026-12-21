import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT_PATH = resolve(process.cwd(), '../../scripts/backup-db.sh');

function findBash(): string | null {
  const candidates =
    process.platform === 'win32'
      ? ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe']
      : ['/usr/bin/env', '/bin/bash', '/usr/bin/bash'];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

const BASH = findBash();
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function toPosixPath(p: string): string {
  if (process.platform !== 'win32') return p;
  return p.replace(/^([A-Za-z]):\\/, (_m, d: string) => `/${d.toLowerCase()}/`).replace(/\\/g, '/');
}

function writeStub(binDir: string, name: string, script: string) {
  const filePath = join(binDir, name);
  writeFileSync(filePath, `#!/usr/bin/env bash\n${script}\n`, { mode: 0o755 });
}

function runBackup(opts: {
  backupDir: string;
  binDir: string;
  recipient?: string;
  includeSystemPath?: boolean;
}) {
  const posixBin = toPosixPath(opts.binDir);
  const basePath = opts.includeSystemPath === false ? '/usr/bin:/bin' : '/usr/bin:/bin';
  const controlledPath = `${posixBin}:${basePath}`;
  const env: Record<string, string> = {
    ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
    ...(process.env.TEMP ? { TEMP: process.env.TEMP } : {}),
    ...(process.env.TMP ? { TMP: process.env.TMP } : {}),
    PATH: controlledPath,
    BACKUP_DIR: toPosixPath(opts.backupDir),
    RETENTION_DAYS: '14',
    CONTAINER_NAME: 'test-db',
    POSTGRES_USER: 'testuser',
    POSTGRES_DB: 'testdb',
  };
  if (opts.recipient !== undefined) {
    env.BACKUP_AGE_RECIPIENT = opts.recipient;
  }
  return spawnSync(
    BASH!,
    ['-c', 'export PATH="$1"; shift; exec bash "$1"', '_', controlledPath, toPosixPath(SCRIPT_PATH)],
    {
      env,
      encoding: 'utf8',
    },
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe.skipIf(!BASH)('scripts/backup-db.sh fail-closed encryption and cleanup', () => {
  it('succeeds when BACKUP_AGE_RECIPIENT is set and age is available, producing valid .age and .sha256 without plaintext', () => {
    const root = makeTempDir('sf-backup-ok-');
    const backupDir = join(root, 'backups');
    const binDir = join(root, 'bin');
    mkdirSync(backupDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    writeStub(binDir, 'docker', "printf '%s\\n' '-- SQL DUMP' 'SELECT 1;'");
    writeStub(
      binDir,
      'age',
      'out=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; -r) shift 2;; *) src="$1"; shift;; esac; done; printf "AGE-ENCRYPTED:" > "$out"; cat "$src" >> "$out"',
    );

    const res = runBackup({ backupDir, binDir, recipient: 'age1testrecipient' });
    expect(res.status).toBe(0);

    const files = readdirSync(backupDir);
    const ageFiles = files.filter((f) => f.endsWith('.sql.gz.age'));
    const shaFiles = files.filter((f) => f.endsWith('.sql.gz.age.sha256'));
    const plainFiles = files.filter((f) => f.endsWith('.sql.gz'));
    const tmpDirs = files.filter((f) => f.startsWith('.backup-tmp'));

    expect(ageFiles).toHaveLength(1);
    expect(shaFiles).toHaveLength(1);
    expect(plainFiles).toHaveLength(0);
    expect(tmpDirs).toHaveLength(0);

    const ageBytes = readFileSync(join(backupDir, ageFiles[0]!));
    const expectedHash = createHash('sha256').update(ageBytes).digest('hex');
    const shaContent = readFileSync(join(backupDir, shaFiles[0]!), 'utf8').trim();
    expect(shaContent.split(/\s+/)[0]).toBe(expectedHash);
  });

  it('fails closed when BACKUP_AGE_RECIPIENT is set and age is missing (including minimal cron PATH), preserving existing backups', () => {
    const root = makeTempDir('sf-backup-no-age-');
    const backupDir = join(root, 'backups');
    const binDir = join(root, 'bin');
    mkdirSync(backupDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    const existingFile = join(backupDir, 'stockflow_20260101T000000Z.sql.gz.age');
    writeFileSync(existingFile, 'EXISTING-VALID-BACKUP');
    writeStub(binDir, 'docker', "printf '%s\\n' '-- SQL DUMP'");

    const res = runBackup({
      backupDir,
      binDir,
      recipient: 'age1testrecipient',
      includeSystemPath: false,
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("'age' binary is not available in PATH");

    const files = readdirSync(backupDir);
    expect(files).toEqual(['stockflow_20260101T000000Z.sql.gz.age']);
    expect(readFileSync(existingFile, 'utf8')).toBe('EXISTING-VALID-BACKUP');
  });

  it('fails closed when age encryption command fails, publishing no plaintext or incomplete backup and preserving existing backups', () => {
    const root = makeTempDir('sf-backup-age-fail-');
    const backupDir = join(root, 'backups');
    const binDir = join(root, 'bin');
    mkdirSync(backupDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    const existingFile = join(backupDir, 'stockflow_20260101T000000Z.sql.gz.age');
    writeFileSync(existingFile, 'EXISTING-VALID-BACKUP');
    writeStub(binDir, 'docker', "printf '%s\\n' '-- SQL DUMP'");
    writeStub(binDir, 'age', 'echo "age simulated error" >&2; exit 2');

    const res = runBackup({ backupDir, binDir, recipient: 'age1testrecipient' });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('age encryption failed');

    const files = readdirSync(backupDir);
    expect(files).toEqual(['stockflow_20260101T000000Z.sql.gz.age']);
    expect(readFileSync(existingFile, 'utf8')).toBe('EXISTING-VALID-BACKUP');
  });

  it('fails closed when pg_dump fails and cleans up temp artifacts', () => {
    const root = makeTempDir('sf-backup-pgdump-fail-');
    const backupDir = join(root, 'backups');
    const binDir = join(root, 'bin');
    mkdirSync(backupDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    const existingFile = join(backupDir, 'stockflow_20260101T000000Z.sql.gz');
    writeFileSync(existingFile, 'EXISTING-VALID-BACKUP');
    writeStub(binDir, 'docker', 'echo "pg_dump connection error" >&2; exit 1');

    const res = runBackup({ backupDir, binDir });
    expect(res.status).not.toBe(0);

    const files = readdirSync(backupDir);
    expect(files).toEqual(['stockflow_20260101T000000Z.sql.gz']);
  });

  it('fails closed when gzip fails and cleans up temp artifacts', () => {
    const root = makeTempDir('sf-backup-gzip-fail-');
    const backupDir = join(root, 'backups');
    const binDir = join(root, 'bin');
    mkdirSync(backupDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    const existingFile = join(backupDir, 'stockflow_20260101T000000Z.sql.gz');
    writeFileSync(existingFile, 'EXISTING-VALID-BACKUP');
    writeStub(binDir, 'docker', "printf '%s\\n' '-- SQL DUMP'");
    writeStub(binDir, 'gzip', 'echo "gzip simulated error" >&2; exit 1');

    const res = runBackup({ backupDir, binDir });
    expect(res.status).not.toBe(0);

    const files = readdirSync(backupDir);
    expect(files).toEqual(['stockflow_20260101T000000Z.sql.gz']);
  });
});

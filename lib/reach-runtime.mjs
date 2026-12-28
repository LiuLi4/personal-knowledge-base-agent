import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { zipSync } from 'fflate';
import { ROOT, inside } from './base.mjs';
import { nativeReach } from './reach-native.mjs';

export const reachVersion = '1.6.3';
export const reachFiles = [
  '__main__.py',
  'agent_reach/__init__.py',
  ...[
    'channels/__init__',
    'channels/base',
    'channels/github',
    'channels/web',
    'runtime/__init__',
    'runtime/result',
    'runtime/run',
    'utils/__init__',
    'utils/process',
    'utils/text',
    'utils/url',
  ].map((x) => 'agent_reach/' + x + '.py'),
];
const args = ['-I', '-S', '-B', '-X', 'utf8'];
async function interpreter() {
  const win = process.platform === 'win32';
  const env = process.env,
    opt = env.PKB_REACH_PYTHON;
  if (opt === 'native') return;
  const dirs = win
    ? [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Python'), env.ProgramFiles]
        .filter(Boolean)
        .flatMap((dir) => ['314', '313', '312', '311', '310'].map((v) => path.join(dir, 'Python' + v)))
    : [
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/Library/Frameworks/Python.framework/Versions/Current/bin',
        ...(process.platform === 'darwin' ? [] : ['/usr/bin']),
      ];
  const options = opt ? [opt] : dirs.map((dir) => path.join(dir, win ? 'python.exe' : 'python3'));
  for (const exe of options) {
    if (
      !path.isAbsolute(exe) ||
      /^[\\/]{2}|WindowsApps/i.test(exe) ||
      !/^python(?:3(?:\.\d+)?)?(?:\.exe)?$/i.test(path.basename(exe))
    )
      continue;
    try {
      const real = await fs.realpath(exe);
      if (inside(ROOT, real) || !(await fs.stat(real)).isFile()) continue;
      return real;
    } catch {}
  }
}

async function run(exe, payload) {
  // Electron stores sources in ASAR. Only this fixed, credential-free zipapp goes on disk.
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pkb-reach-'));
  try {
    const file = path.join(tmp, 'runner.pyz');
    const entries = await Promise.all(
      reachFiles.map(async (rel) => [
        rel,
        await fs.readFile(path.join(ROOT, 'vendor', 'agent-reach', rel)),
      ]),
    );
    await fs.writeFile(file, zipSync(Object.fromEntries(entries), { level: 0 }), {
      flag: 'wx',
      mode: 0o600,
    });
    const env = { HOME: tmp, TMPDIR: tmp, TMP: tmp, TEMP: tmp, USERPROFILE: tmp, LANG: 'en_US.UTF-8' };
    for (const k of ['SystemRoot', 'SystemDrive', 'WINDIR']) if (process.env[k]) env[k] = process.env[k];
    if (process.platform === 'darwin') env.SSL_CERT_FILE = '/etc/ssl/cert.pem';
    const stdout = await new Promise((ok, fail) => {
      const child = execFile(
        exe,
        [...args, file],
        {
          cwd: tmp,
          env,
          windowsHide: true,
          shell: false,
          timeout: payload.op === 'version' ? 5500 : 24500,
          maxBuffer: 1024 * 1024,
          killSignal: 'SIGKILL',
        },
        (err, output) => (err ? fail(err) : ok(output)),
      );
      child.stdin?.on('error', () => {});
      child.stdin?.end(JSON.stringify(payload));
    });
    return JSON.parse(stdout);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

export function reachRuntime() {
  let detected;
  const detect = () =>
    (detected ??= (async () => {
      const exe = await interpreter();
      if (exe) {
        try {
          if ((await run(exe, { op: 'version' })).version === reachVersion) return exe;
        } catch {}
      }
      return null;
    })());
  return {
    async status() {
      return { version: reachVersion, runtime: (await detect()) ? 'python' : 'native' };
    },
    async query(payload) {
      const exe = await detect();
      if (!exe) return nativeReach(payload);
      try {
        return await run(exe, payload);
      } catch (e) {
        return { error: e.killed ? 'TIMEOUT' : 'UPSTREAM_BROKEN' };
      }
    },
  };
}

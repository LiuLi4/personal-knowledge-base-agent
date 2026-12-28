import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import {
  assert,
  atomic,
  context,
  exists,
  expand,
  hash,
  inside,
  json,
  locked,
  privateHome,
  realDir,
  ROOT,
} from '../lib/base.mjs';
import { demo } from '../examples/demo.mjs';

const same = (a, b) => path.relative(a, b) === '';
const keyFor = (dir) => hash(process.platform === 'win32' ? dir.toLowerCase() : dir).slice(0, 32);
export function folderName(raw) {
  const name = String(raw ?? '').trim();
  assert(
    name.length &&
      name.length <= 64 &&
      !/^[.]|[. ]$|[<>:"/\\|?*\u0000-\u001f]|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(
        name,
      ),
    '请输入可在 Mac 和 Windows 使用的文件夹名称，最多 64 个字符',
  );
  return name;
}
export function localPath(raw, platform = process.platform) {
  if (typeof raw !== 'string' || /[\0\n\r]/.test(raw)) return false;
  if (platform === 'win32') return /^[a-z]:[\\/]/i.test(raw) && !raw.slice(2).includes(':');
  return raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/Network/');
}
export function knownCliPaths(
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  home = os.homedir(),
) {
  const windows = platform === 'win32',
    p = windows ? path.win32 : path.posix;
  const bin = windows ? 'codex.exe' : 'codex';
  const dirs = (env.PATH || env.Path || '')
    .split(p.delimiter)
    .map((v) => v.replace(/^"|"$/g, ''))
    .filter((v) => localPath(v, platform));
  if (windows) {
    if (env.LOCALAPPDATA) dirs.push(p.join(env.LOCALAPPDATA, 'Programs', 'Codex', 'bin'));
    if (env.APPDATA) dirs.push(p.join(env.APPDATA, 'npm'));
  } else {
    dirs.push(
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/Applications/Codex.app/Contents/Resources',
      p.join(home, 'Applications/Codex.app/Contents/Resources'),
    );
  }
  dirs.push(
    p.join(home, '.local', 'bin'),
    p.join(home, '.codex', 'bin'),
    p.join(home, '.npm-global', 'bin'),
  );
  const triple =
    (arch === 'arm64' ? 'aarch64' : 'x86_64') + (windows ? '-pc-windows-msvc' : '-apple-darwin');
  const paths = [];
  for (const dir of new Set(dirs)) {
    paths.push(p.join(dir, bin));
    const modules = windows ? p.join(dir, 'node_modules') : p.join(dir, '..', 'lib', 'node_modules');
    for (const prefix of [modules, p.join(modules, '@openai', 'codex', 'node_modules')]) {
      const vendor = p.join(prefix, '@openai', 'codex-' + platform + '-' + arch, 'vendor', triple);
      for (const sub of ['bin', 'codex', '']) paths.push(p.join(vendor, sub, bin));
    }
  }
  return paths;
}
export async function cliPath(selected) {
  const candidates = selected ? [selected] : knownCliPaths();
  for (const bin of candidates) {
    if (!localPath(bin) || !/^codex(?:\.exe)?$/i.test(path.basename(bin))) continue;
    try {
      const real = await fs.realpath(bin);
      if (!localPath(real) || !(await fs.stat(real)).isFile()) continue;
      await fs.access(real, constants.X_OK);
      // A GUI launch often has no node on PATH. Prefer the native npm binary over its JavaScript wrapper.
      if (/\.(?:m?js|cmd|bat|ps1)$/i.test(real)) continue;
      return real;
    } catch {}
  }
}
export async function catalog(homeArg) {
  const home = await privateHome(homeArg);
  const file = path.join(home, 'desktop.json');
  const prefs = await json(file, {});
  const settings = await json(path.join(home, 'settings.json'), {});
  const primary = expand(settings.vault || path.join(home, 'Vault'));
  const items = new Map();
  function remember(dir, base = false) {
    if (!localPath(dir)) return;
    const id = keyFor(dir);
    if (!items.has(id)) items.set(id, { id, dir, name: path.basename(dir), primary: base });
  }
  if (settings.vault || (await exists(primary))) remember(primary, true);
  for (const dir of Array.isArray(prefs.recent) ? prefs.recent : []) remember(dir);
  const initial =
    prefs.active === 'demo' || items.has(prefs.active)
      ? prefs.active
      : items.has(keyFor(primary))
        ? keyFor(primary)
        : null;
  const store = async (change) => {
    const next = { ...prefs, ...change };
    await atomic(file, next);
    Object.assign(prefs, next);
  };
  function check(dir) {
    assert(
      localPath(dir) &&
        dir !== path.parse(dir).root &&
        !inside(dir, os.homedir()) &&
        !inside(dir, home) &&
        !inside(ROOT, dir) &&
        !inside(dir, ROOT),
      '请选择一个独立的笔记文件夹，请勿选择磁盘、用户主目录或应用目录',
    );
    assert(!inside(home, dir) || same(dir, primary), '不能选择应用的私有目录');
    assert(
      !/(^|[\\/])(?:\.git|\.obsidian|node_modules|AppData|Windows|Program Files(?: \(x86\))?|Mobile Documents|CloudStorage|OneDrive(?: - [^\\/]+)?|Dropbox)([\\/]|$)/i.test(
        dir,
      ),
      '请选择独立本地目录，避开系统、同步和隐藏配置目录',
    );
    for (const item of items.values())
      assert(
        same(item.dir, dir) || (!inside(item.dir, dir) && !inside(dir, item.dir)),
        '请选择与已有库互不包含的文件夹',
      );
  }
  async function open(dir) {
    assert(localPath(dir), '仅支持本地文件夹');
    const vault = await realDir(dir);
    check(vault);
    const id = keyFor(vault),
      isMain = same(vault, primary);
    let dataHome = home;
    if (!isMain) {
      const base = await realDir(path.join(home, 'desktop-libraries'), true);
      assert(inside(home, base), '私有目录不可用');
      dataHome = await privateHome(path.join(base, id));
      const settingsFile = path.join(dataHome, 'settings.json');
      const prior = await json(settingsFile, null);
      if (!prior) await atomic(settingsFile, { vault }, { exclusive: true });
      else assert(prior.vault && same(expand(prior.vault), vault), '此库的索引与笔记目录不匹配');
    }
    const ctx = await context(dataHome, { createVault: false });
    assert(same(ctx.vault, vault), '知识库目录已变更，请重新选择');
    ctx.otherVaults = [home, ...[...items.values()].map((x) => x.dir).filter((d) => !same(d, vault))];
    return { ctx, id, dir: vault, name: path.basename(vault), primary: isMain };
  }
  async function load(id) {
    if (id === 'demo') {
      const sandbox = path.join(home, 'desktop-demo');
      const cfg = await json(path.join(sandbox, 'settings.json'), {});
      assert(!cfg.vault, '示例目录不可重定向');
      const ctx = await context(sandbox);
      ctx.otherVaults = [home, ...[...items.values()].map((x) => x.dir)];
      await locked(ctx, () => demo(ctx));
      return { ctx, id, dir: ctx.vault, name: '示例知识库', demo: true };
    }
    assert(items.has(id), '请重新选择知识库');
    return open(items.get(id).dir);
  }
  async function create(parent, raw) {
    assert(localPath(parent), '请选择本机文件夹');
    const dir = path.join(await realDir(parent), folderName(raw));
    check(dir);
    assert(!(await exists(dir)), '同名文件夹已存在，可选择「打开已有库」');
    await fs.mkdir(dir, { mode: 0o700 });
    return open(dir);
  }
  async function activate(entry) {
    const recent = [entry.demo ? null : entry.dir, ...[...items.values()].map((x) => x.dir)].filter(
      Boolean,
    );
    const list = [...new Set(recent)];
    await store({ active: entry.id, recent: list });
    if (!entry.demo) remember(entry.dir, entry.primary);
  }
  return {
    initial,
    home,
    prefs,
    load,
    open,
    create,
    activate,
    list: () =>
      [...items.values()].sort((a, b) => prefs.recent?.indexOf(a.dir) - prefs.recent?.indexOf(b.dir)),
    setCli: (bin) => store({ codex: bin }),
  };
}

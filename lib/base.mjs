import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { constants } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const uid = () => randomBytes(16).toString('hex');
export const hash = (s) => createHash('sha256').update(s).digest('hex');
export const dateKey = (d = new Date()) =>
  new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export function assert(ok, message) {
  if (!ok) throw new Error(message);
}
export function expand(raw) {
  assert(typeof raw === 'string' && raw.trim() && !/[\0\r\n]/.test(raw), '请输入有效的本机路径');
  if (process.platform === 'win32') {
    const value = raw.trim();
    assert(
      !/^[\\/]{2}|^[a-z]:(?![\\/])/i.test(value) && !value.replace(/^[a-z]:/i, '').includes(':'),
      '请选择本地盘符下的绝对路径',
    );
  }
  return path.resolve(raw.trim().replace(/^~(?=[/\\]|$)/, os.homedir()));
}
export function inside(parent, file) {
  const rel = path.relative(parent, file);
  return !rel || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}
export async function exists(file) {
  try {
    return await fs.lstat(file);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
export async function realDir(dir, create = false) {
  if (create) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const st = await fs.lstat(dir);
  assert(st.isDirectory() && !st.isSymbolicLink(), '目录不存在或为符号链接');
  return fs.realpath(dir);
}
export async function json(file, initial) {
  const st = await exists(file);
  if (!st) return initial;
  assert(st.isFile() && !st.isSymbolicLink(), '拒绝读取非普通文件');
  return JSON.parse(await fs.readFile(file, 'utf8'));
}
export async function atomic(file, value, { exclusive = false } = {}) {
  const part = path.join(path.dirname(file), '.loom-' + uid() + '.tmp');
  const b =
    typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2) + '\n';
  try {
    await fs.writeFile(part, b, { flag: 'wx', mode: 0o600 });
    if (exclusive) {
      try {
        await fs.link(part, file);
      } catch (err) {
        // Removable FAT/exFAT volumes may have no hard links. Never replace an existing file.
        if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP'].includes(err.code)) throw err;
        await fs.copyFile(part, file, constants.COPYFILE_EXCL);
      }
    } else await fs.rename(part, file);
  } finally {
    await fs.unlink(part).catch(() => {});
  }
}
export function clip(s, n = 500) {
  return String(s ?? '')
    .replace(/[\0-\x08\x0b-\x1f\x7f]/g, ' ')
    .slice(0, n)
    .trim();
}
export function line(s, n = 200) {
  return clip(s, n).replace(/\s+/g, ' ');
}
export function md(s) {
  return line(s, 800).replace(/[\\`*_[\]<>#!|~^]/g, '\\$&');
}
export function safeName(s) {
  return (
    line(s, 62)
      .replace(/[<>:"/\\|?*#%[\]`^]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[. ]+|[. ]+$/g, '') || '未命名'
  );
}
export function esc(s) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m],
  );
}
export function clean(s) {
  return clip(s, 200000)
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,
      '[私钥已隐藏]',
    )
    .replace(/(?:gh[pousr]_|github_pat_|glpat-|sk-|ntn_|secret_)[a-zA-Z0-9_.-]{12,}/g, '[凭据已隐藏]')
    .replace(
      /(?:password|api[_-]?key|authorization|access[_-]?token|secret|密码)\s*[:=]\s*[^\n]+/gi,
      '[敏感字段已隐藏]',
    )
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[邮箱已隐藏]')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机已隐藏]')
    .replace(/\b\d{17}[\dX]\b/gi, '[证件号已隐藏]');
}
export async function privateHome(homeArg) {
  const raw = expand(homeArg || process.env.PKB_AGENT_HOME || '~/.pkb-agent');
  assert(raw !== path.parse(raw).root && !inside(ROOT, raw), '私有目录应位于代码仓库外');
  const home = await realDir(raw, true);
  assert(!inside(await fs.realpath(ROOT), home), '私有目录应位于代码仓库外');
  const st = await fs.stat(home);
  if (process.platform !== 'win32')
    assert(!(st.mode & 0o077) && st.uid === process.getuid(), '请使用本人独占的私有目录（权限 700）');
  return home;
}
export async function context(homeArg, { createVault = true } = {}) {
  const home = await privateHome(homeArg);
  const file = (n) => path.join(home, n);
  const cfg = await json(file('settings.json'), {});
  const vaultPath = expand(cfg.vault || file('Vault'));
  assert(!inside(ROOT, vaultPath) && !inside(vaultPath, home), '知识库不能包含私有索引或位于源码内');
  const vault = await realDir(vaultPath, createVault);
  assert(!inside(await fs.realpath(ROOT), vault) && !inside(vault, home), '私有目录与笔记路径冲突');
  const load = (n, init) => json(file(n + '.json'), init);
  const save = (n, data) => atomic(file(n + '.json'), data);
  const dir = async (sub) => {
    assert(/^[^/\\]+$/.test(sub) && sub !== '.' && sub !== '..', '笔记目录错误');
    const d = await realDir(path.join(vault, sub), true);
    assert(inside(vault, d), '笔记目录越界');
    return d;
  };
  return { home, file, vault, cfg, load, save, dir };
}
export async function locked(ctx, run) {
  const lock = ctx.file('active.lock');
  try {
    await atomic(lock, { pid: process.pid, at: Date.now() }, { exclusive: true });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const prior = await json(lock, null);
    if (prior?.pid > 0) {
      let stale = false;
      try {
        process.kill(prior.pid, 0);
      } catch (check) {
        stale = check.code === 'ESRCH';
      }
      if (stale && (await json(lock, null))?.at === prior.at) {
        await fs.unlink(lock);
        return locked(ctx, run);
      }
    }
    throw new Error('另一个写入正在进行，请稍后重试');
  }
  try {
    return await run();
  } finally {
    await fs.unlink(lock).catch(() => {});
  }
}

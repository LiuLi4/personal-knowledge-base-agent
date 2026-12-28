import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { extract } from '@electron-internal/extract-zip';
import { ROOT, assert, exists } from '../lib/base.mjs';

export const buildRoot = path.resolve(
  process.env.PKB_DESKTOP_BUILD || path.join(ROOT, '.desktop-build'),
);
export const output = path.resolve(process.env.PKB_DESKTOP_OUT || path.join(buildRoot, 'releases'));
export const cache = path.join(buildRoot, 'cache');
export const product = '个人知识库agent';
export const electronVersion = '45.8.2';
export const hashes = {
  'darwin-x64': '5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f',
  'darwin-arm64': '4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e',
  'win32-x64': '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3',
};
export const run = (file, args, options = {}) =>
  execFileSync(file, args, { stdio: 'inherit', windowsHide: true, ...options });
export async function checksum(file) {
  const sha = createHash('sha256');
  for await (const bytes of createReadStream(file)) sha.update(bytes);
  return sha.digest('hex');
}
async function obtain(name, url, expected) {
  await fs.mkdir(cache, { recursive: true });
  const file = path.join(cache, name);
  if (!(await exists(file))) {
    const tmp = file + '.part';
    console.log('Downloading ' + name);
    assert(url.startsWith('https://'), '下载地址必须为 HTTPS');
    run(process.platform === 'win32' ? 'curl.exe' : 'curl', [
      '--fail',
      '--location',
      '--proto',
      '=https',
      '--silent',
      '--show-error',
      '--retry',
      '3',
      '--connect-timeout',
      '20',
      '--continue-at',
      '-',
      '--output',
      tmp,
      url,
    ]);
    assert((await checksum(tmp)) === expected, '下载文件校验失败，请清理缓存中对应的 .part 文件');
    await fs.rename(tmp, file);
  }
  assert((await checksum(file)) === expected, '缓存校验失败 ' + name);
  return file;
}
export async function distribution(platform, arch) {
  const target = platform + '-' + arch;
  assert(Object.hasOwn(hashes, target), '暂不支持此构建目标 ' + target);
  const name = 'electron-v' + electronVersion + '-' + target + '.zip';
  return obtain(
    name,
    'https://github.com/electron/electron/releases/download/v' + electronVersion + '/' + name,
    hashes[target],
  );
}
export async function nsis(work) {
  const bundle = 'nsis-bundle-3.13.tar.gz';
  const archive = await obtain(
    bundle,
    'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis%402.0.4/' +
      bundle,
    'c18e9ad9684cf4c5bbd7b768cbf1b056d40771d7bd9ae1b513346452decf89d2',
  );
  run('tar', ['-xzf', archive, '-C', work]);
  const base = path.join(work, 'nsis-bundle');
  const exe =
    process.platform === 'win32'
      ? path.join(base, 'windows', 'makensis.exe')
      : path.join(base, process.platform === 'darwin' ? 'mac' : 'linux', process.arch, 'makensis');
  return { exe, dir: path.join(base, 'windows') };
}
export async function devExecutable() {
  if (process.env.PKB_ELECTRON) return process.env.PKB_ELECTRON;
  const plat = process.platform;
  const zip = await distribution(plat, process.arch);
  const dir = path.join(cache, 'dev-' + electronVersion + '-' + plat + '-' + process.arch);
  const bin = path.join(
    dir,
    plat === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron.exe',
  );
  if (!(await exists(bin))) {
    await fs.mkdir(dir, { recursive: true });
    await extract(zip, { dir });
  }
  return bin;
}

export async function fullSevenZip(work) {
  if (process.env.PKB_7ZIP) {
    assert(path.isAbsolute(process.env.PKB_7ZIP), 'PKB_7ZIP 必须指向绝对路径');
    return process.env.PKB_7ZIP;
  }
  if (process.platform === 'win32') {
    const bin = path.join(process.env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe');
    assert(
      await exists(bin),
      '构建 Windows 安装程序需要完整版 7-Zip 进行解包校验，可用 PKB_7ZIP 指定 7z.exe',
    );
    return bin;
  }
  const available = {
    'darwin-x64': ['mac-x64', '3af68b124052da7fc2a246c96b0bea6a68bfee389baa788f4cead1a133445586'],
    'darwin-arm64': ['mac', 'b6f17920b4240940461dac8ef4009891881ac44d2a5ead625ede2ec8472185dd'],
    'linux-x64': ['linux-x64', '2b539cf067b2ad48e1baa5093dbaa8818b73542d1222a0ffde9dc5f2922ea62e'],
  }[process.platform + '-' + process.arch];
  assert(available, '请安装完整 7-Zip 并设置 PKB_7ZIP');
  const name = '7z2606-' + available[0] + '.tar.xz';
  const archive = await obtain(
    name,
    'https://github.com/ip7z/7zip/releases/download/26.06/' + name,
    available[1],
  );
  run('tar', ['-xf', archive, '-C', work, '7zz']);
  const bin = path.join(work, '7zz');
  const formats = run(bin, ['i'], { stdio: 'pipe', encoding: 'utf8' });
  assert(/Nsis/i.test(formats), '此版本 7-Zip 无法校验 NSIS 安装程序');
  return bin;
}

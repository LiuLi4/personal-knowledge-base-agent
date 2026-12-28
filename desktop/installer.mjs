import fs from 'node:fs/promises';
import path from 'node:path';
import { getRawHeader } from '@electron/asar';
import { ROOT, hash, assert } from '../lib/base.mjs';
import { run, checksum, nsis, product, fullSevenZip } from './runtime.mjs';
import { verifyFlags } from './pack.mjs';
import { checkApp } from './check-app.mjs';

async function list(base) {
  const entries = await fs.readdir(base, { recursive: true, withFileTypes: true });
  return entries.map((e) => {
    const relative = path.relative(base, path.join(e.parentPath, e.name));
    assert(!e.isSymbolicLink() && !/["\r\n$]/.test(relative), '安装目录包含不支持的文件');
    return { rel: relative, dir: e.isDirectory() };
  });
}
function verifyPE(pe, machine) {
  const offset = pe.readUInt32LE(60);
  assert(pe.toString('ascii', 0, 2) === 'MZ' && pe.readUInt32LE(offset) === 0x4550, '无效 Windows 程序');
  if (machine) assert(pe.readUInt16LE(offset + 4) === machine, 'Windows 架构不符');
}
export async function windows(work, app, version, dest) {
  const zip = await fullSevenZip(work);
  const { exe, dir } = await nsis(work);
  const entries = await list(app.dir);
  const files = entries.filter((x) => !x.dir).map((x) => x.rel);
  const windowsPath = (p) => p.split(path.sep).join('\\');
  const remove = files
    .filter((x) => x !== 'PKBAgent.exe')
    .map((x) => 'Delete "$INSTDIR\\' + windowsPath(x) + '"');
  for (const { rel } of entries.filter((x) => x.dir).sort((a, b) => b.rel.length - a.rel.length))
    remove.push('RMDir "$INSTDIR\\' + windowsPath(rel) + '"');
  const instructions = path.join(work, 'remove.nsh');
  await fs.writeFile(instructions, '\uFEFF' + remove.join('\r\n') + '\r\n');
  const prefix = process.platform === 'win32' ? '/' : '-';
  const params = {
    APPVERSION: version,
    APPICON: path.join(ROOT, 'desktop/assets/app.ico'),
    DEST: dest,
    SOURCE: app.dir,
    REMOVELIST: instructions,
  };
  assert(!Object.values(params).some((v) => /["$\n\r]/.test(v)), '请使用不含引号或美元符号的构建路径');
  run(
    exe,
    [
      prefix + 'V3',
      prefix + 'INPUTCHARSET',
      'UTF8',
      ...Object.entries(params).map(([k, v]) => prefix + 'D' + k + '=' + v),
      path.join(ROOT, 'desktop/setup.nsi'),
    ],
    { env: { ...process.env, NSISDIR: dir }, cwd: work },
  );
  const check = path.join(work, 'unpacked');
  verifyPE(await fs.readFile(dest));
  const originals = new Map();
  for (const rel of files) originals.set(rel, await checksum(path.join(app.dir, rel)));
  // Release only the disposable staging copy before extracting the entire installed payload.
  assert(path.relative(work, app.dir).startsWith('packages' + path.sep), '临时目录异常');
  await fs.rm(app.dir, { recursive: true });
  run(zip, ['x', '-tNsis', '-y', '-bd', '-o' + check, dest], {
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
  });
  for (const rel of files) {
    assert(originals.get(rel) === (await checksum(path.join(check, rel))), '安装包解压内容不符 ' + rel);
  }
  const packed = path.join(check, 'resources', 'app.asar');
  const payload = path.join(check, 'PKBAgent.exe');
  const pe = await fs.readFile(payload);
  verifyPE(pe, 0x8664);
  assert(pe.includes(Buffer.from(product, 'utf16le')), '缺少中文程序名');
  assert(pe.includes(Buffer.from(hash(getRawHeader(packed).headerString))), '缺少 ASAR 完整性摘要');
  await verifyFlags(payload);
  if (process.platform === 'win32' && process.arch === 'x64') await checkApp(payload);
  console.log('Windows installer verified · AMD64 · ' + files.length + ' files match');
}
export async function macOS(work, app, arch, dest) {
  const volume = path.join(work, 'disk');
  await fs.mkdir(volume);
  const binary = path.join(volume, product + '.app');
  await fs.rename(app.binary, binary);
  await fs.symlink('/Applications', path.join(volume, 'Applications'));
  run('hdiutil', [
    'create',
    '-quiet',
    '-volname',
    product,
    '-srcfolder',
    volume,
    '-fs',
    'HFS+',
    '-format',
    'UDZO',
    '-imagekey',
    'zlib-level=7',
    dest,
  ]);
  run('hdiutil', ['verify', '-quiet', dest]);
  const mount = path.join(work, 'mounted');
  await fs.mkdir(mount);
  run('hdiutil', [
    'attach',
    '-quiet',
    '-nobrowse',
    '-readonly',
    '-noautoopen',
    '-mountpoint',
    mount,
    dest,
  ]);
  try {
    const installed = path.join(mount, product + '.app');
    run('codesign', ['--verify', '--deep', '--strict', installed]);
    const executable = path.join(installed, 'Contents', 'MacOS', product);
    const framework = path.join(
      installed,
      'Contents',
      'Frameworks',
      'Electron Framework.framework',
      'Electron Framework',
    );
    for (const binary of [executable, framework])
      run('lipo', [binary, '-verify_arch', arch === 'arm64' ? 'arm64' : 'x86_64']);
    assert(
      (await fs.readlink(path.join(mount, 'Applications'))) === '/Applications',
      'Applications 快捷方式异常',
    );
    const resource = path.join(installed, 'Contents', 'Resources');
    assert(
      (await checksum(path.join(resource, 'app.asar'))) ===
        (await checksum(path.join(work, 'app.asar'))),
      'DMG 内容校验失败',
    );
    assert(
      (await checksum(path.join(resource, 'electron.icns'))) ===
        (await checksum(path.join(ROOT, 'desktop/assets/app.icns'))),
      'Mac 图标异常',
    );
    await verifyFlags(installed);
    if (process.arch === arch) await checkApp(installed);
    console.log('DMG verified · ' + arch + ' · ad hoc signature');
  } finally {
    run('hdiutil', ['detach', '-quiet', mount]);
  }
  return binary;
}

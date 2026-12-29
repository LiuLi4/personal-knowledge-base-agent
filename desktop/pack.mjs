import fs from 'node:fs/promises';
import path from 'node:path';
import { createPackage, extractFile, listPackage, statFile } from '@electron/asar';
import { packager } from '@electron/packager';
import {
  flipFuses,
  getCurrentFuseWire,
  FuseV1Options as F,
  FuseVersion,
  FuseState,
} from '@electron/fuses';
import { assert, hash, ROOT } from '../lib/base.mjs';
import { cache, checksum, distribution, electronVersion, product, run } from './runtime.mjs';

import { reachFiles } from '../lib/reach-runtime.mjs';
const files = [
  ...['LICENSE', 'UPSTREAM.md', ...reachFiles].map((f) => 'vendor/agent-reach/' + f),
  'vendor/marked/LICENSE.md',
  'vendor/marked/marked.esm.js',
  'examples/demo.mjs',
  'examples/jobs.csv',
  ...[
    'base',
    'codex',
    'github',
    'html',
    'intake',
    'inventory',
    'jobs',
    'job-tags',
    'practice',
    'knowledge',
    'methods',
    'notion',
    'notion-api',
    'reach',
    'reach-runtime',
    'reach-native',
    'organize',
    'placement',
    'resume',
    'server',
    'sync',
  ].map((f) => 'lib/' + f + '.mjs'),
  ...[
    'app.mjs',
    'reader.mjs',
    'reach.mjs',
    'library.mjs',
    'practice.mjs',
    'resume-check.mjs',
    'resume-check.css',
    'organize.css',
    'index.html',
    'mark.svg',
    'styles.css',
    'theme.css',
    'workspace.mjs',
  ].map((f) => 'web/' + f),
  ...[
    'main.mjs',
    'preload.cjs',
    'print.mjs',
    'transfer.mjs',
    'gitlab.mjs',
    'paths.mjs',
    'welcome.html',
    'welcome.mjs',
    'welcome.css',
  ].map((f) => 'desktop/' + f),
];
const modules = {
  fflate: /^(?:esm\/index\.mjs|lib\/[\w.-]+\.cjs)$/,
  'ipaddr.js': /^lib\/[^/]+\.js$/,
  parse5: /^dist\/[\w./-]+\.js$/,
  'parse5/node_modules/entities': /^dist\/[\w./-]+\.js$/,
  'robots-parser': /^(?:index|Robots)\.js$/,
  saxes: /^saxes\.js$/,
  xmlchars: /^(?:xmlchars|xmln?s?\/[\w./-]+)\.js$/,
  lucide: /^dist\/umd\/lucide\.min\.js$/,
  'pdfjs-dist':
    /^(?:build\/pdf(?:\.worker)?\.min\.mjs|legacy\/build\/pdf(?:\.worker)?\.mjs|cmaps\/[\w.-]+\.bcmap|standard_fonts\/[\w.-]+\.(?:ttf|pfb)|(?:cmaps|standard_fonts)\/LICENSE[\w.-]*)$/,
};
export async function prepare(work, version) {
  const source = path.join(work, 'source');
  const expected = new Map();
  async function put(rel, data) {
    assert(!rel.split('/').some((s) => s.startsWith('.')), '隐藏文件不能打包');
    const dest = path.join(source, rel);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, data, { flag: 'wx' });
    expected.set(rel, hash(data));
  }
  async function copy(rel) {
    const original = path.join(ROOT, rel);
    const real = await fs.realpath(original);
    assert(real === original && (await fs.lstat(original)).isFile(), '打包源应为普通文件 ' + rel);
    await put(rel, await fs.readFile(original));
  }
  for (const rel of files) await copy(rel);
  for (const [name, regex] of Object.entries(modules)) {
    const mod = 'node_modules/' + name;
    const root = path.join(ROOT, mod);
    for (const raw of await fs.readdir(root, { recursive: true })) {
      const f = raw.split(path.sep).join('/');
      if (regex.test(f) || /^(?:package\.json|LICENSE(?:\.md)?)$/.test(f)) await copy(mod + '/' + f);
    }
  }
  await put(
    'node_modules/saxes/LICENSE',
    await fs.readFile(path.join(ROOT, 'desktop/assets/saxes-LICENSE.txt')),
  );
  await put(
    'package.json',
    JSON.stringify({
      name: 'personal-knowledge-base-agent',
      productName: product,
      version,
      private: true,
      type: 'module',
      main: 'desktop/main.mjs',
    }),
  );
  const archive = path.join(work, 'app.asar');
  await createPackage(source, archive);
  const seen = new Set();
  for (const entry of listPackage(archive)) {
    const rel = entry.replaceAll('\\', '/').replace(/^\/+/, '');
    const info = statFile(archive, rel);
    if (info.files) continue;
    assert(!info.link && !info.unpacked && expected.has(rel), '打包文件异常 ' + rel);
    assert(expected.get(rel) === hash(extractFile(archive, rel)), '打包后内容不符 ' + rel);
    seen.add(rel);
  }
  assert(expected.size === seen.size, '程序包缺失文件');
  console.log('ASAR verified · ' + seen.size + ' files · ' + (await checksum(archive)));
  return { source, archive };
}
const flags = {
  [F.RunAsNode]: false,
  [F.EnableNodeOptionsEnvironmentVariable]: false,
  [F.EnableNodeCliInspectArguments]: false,
  [F.EnableEmbeddedAsarIntegrityValidation]: true,
  [F.OnlyLoadAppFromAsar]: true,
  [F.GrantFileProtocolExtraPrivileges]: false,
};
export async function verifyFlags(binary) {
  const wire = await getCurrentFuseWire(binary);
  for (const [flag, value] of Object.entries(flags))
    assert(
      wire[flag] === (value ? FuseState.ENABLE : FuseState.DISABLE),
      'Electron 安全开关不一致 ' + F[flag],
    );
}
export async function assemble(work, platform, arch, version) {
  const mac = platform === 'darwin';
  await distribution(platform, arch);
  const { source, archive } = await prepare(work, version);
  const [dir] = await packager({
    dir: source,
    prebuiltAsar: archive,
    name: product,
    appVersion: version,
    buildVersion: version,
    appBundleId: 'io.github.pkb.agent',
    appCategoryType: 'public.app-category.productivity',
    platform,
    arch,
    out: path.join(work, 'packages'),
    tmpdir: path.join(work, 'tmp'),
    electronVersion,
    electronZipDir: cache,
    overwrite: false,
    icon: path.join(ROOT, 'desktop', 'assets', mac ? 'app.icns' : 'app.ico'),
    ...(mac
      ? {
          extendInfo: {
            CFBundleDevelopmentRegion: 'zh_CN',
            NSHumanReadableCopyright: '个人知识库agent',
          },
        }
      : {
          executableName: 'PKBAgent',
          win32metadata: {
            CompanyName: 'PKB Agent',
            ProductName: product,
            FileDescription: product,
            OriginalFilename: 'PKBAgent.exe',
            InternalName: 'PKBAgent',
          },
        }),
  });
  assert(dir, '无法创建桌面应用');
  const binary = path.join(dir, mac ? product + '.app' : 'PKBAgent.exe');
  const resources = mac ? path.join(binary, 'Contents', 'Resources') : path.join(dir, 'resources');
  const packed = path.join(resources, 'app.asar');
  assert((await checksum(archive)) === (await checksum(packed)), 'ASAR 归档不一致');
  assert(
    !(await fs.readdir(resources)).some((f) =>
      ['default_app.asar', 'app', 'app.asar.unpacked'].includes(f),
    ),
    '发现其他运行入口',
  );
  await flipFuses(binary, { version: FuseVersion.V1, ...flags });
  await verifyFlags(binary);
  if (mac) {
    for (const f of await fs.readdir(dir)) {
      if (/^LICENSE/.test(f)) await fs.copyFile(path.join(dir, f), path.join(resources, f));
    }
    run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', binary]);
    run('codesign', ['--verify', '--deep', '--strict', binary]);
    run('lipo', [
      path.join(binary, 'Contents', 'MacOS', product),
      '-verify_arch',
      arch === 'arm64' ? 'arm64' : 'x86_64',
    ]);
  }
  return { dir, binary, packed };
}

import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { ROOT, assert, exists } from '../lib/base.mjs';
import { devExecutable, buildRoot, checksum, output, product, run, hashes } from './runtime.mjs';
import { assemble } from './pack.mjs';
import { macOS, windows } from './installer.mjs';

const input = process.argv.slice(2);
const { version } = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
async function build(target) {
  assert(Object.hasOwn(hashes, target), '可用目标为 ' + Object.keys(hashes).join('、'));
  const [platform, arch] = target.split('-'),
    mac = platform === 'darwin';
  assert(!mac || process.platform === 'darwin', '制作 DMG 需要 macOS');
  await fs.mkdir(buildRoot, { recursive: true });
  await fs.mkdir(output, { recursive: true });
  const name = 'PKB-Agent-' + version + '-' + (mac ? 'macOS-' + arch + '.dmg' : 'Windows-x64-Setup.exe');
  const result = path.join(output, name);
  assert(!(await exists(result)), '已存在同名文件，请指定其他输出目录或移走旧文件 ' + name);
  const work = await fs.mkdtemp(path.join(buildRoot, 'build-'));
  let completed = false;
  try {
    await fs.mkdir(path.join(work, 'tmp'));
    const temp = path.join(work, name);
    const app = await assemble(work, platform, arch, version);
    if (mac) {
      const bundle = await macOS(work, app, arch, temp);
      if (process.env.PKB_KEEP_APP === '1' && process.arch === arch) {
        const local = path.join(output, product + '.app');
        assert(!(await exists(local)), '已有同名应用');
        await fs.rename(bundle, local);
      }
    } else await windows(work, app, version, temp);
    const digest = await checksum(temp);
    await fs.copyFile(temp, result, constants.COPYFILE_EXCL);
    assert((await checksum(result)) === digest, '输出文件校验失败');
    await fs.writeFile(result + '.sha256', digest + '  ' + name + '\n', { flag: 'wx' });
    console.log(digest + '  ' + name);
    completed = true;
  } finally {
    if (
      completed ||
      (process.env.PKB_KEEP_FAILED !== '1' && !(await exists(path.join(work, 'mounted'))))
    )
      await fs.rm(work, { recursive: true, force: true, maxRetries: 3 });
    else console.warn('构建未完成。请确认镜像已卸载后再清理临时目录', work);
  }
}
if (input[0] === 'run') run(await devExecutable(), [path.join(ROOT, 'desktop/main.mjs')]);
else {
  const targets = input.length ? input : [process.platform + '-' + process.arch];
  for (const target of targets) await build(target);
}

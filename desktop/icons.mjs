// Rebuild the checked-in multi-size icons from the project's original vector mark on macOS.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { openBrowser } from '../lib/resume.mjs';
import { ROOT } from '../lib/base.mjs';

const svg = await fs.readFile(path.join(ROOT, 'web', 'mark.svg'));
const browser = await openBrowser();
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pkb-icons-'));
const dest = path.join(ROOT, 'desktop', 'assets');
const iconset = path.join(tmp, 'app.iconset');
try {
  await fs.mkdir(dest, { recursive: true });
  await fs.mkdir(iconset);
  const page = await browser.newPage({ offline: true });
  const render = async (n, mac) =>
    Buffer.from(
      await page.evaluate(
        async ([src, n, mac]) => {
          const mark = new Image();
          mark.src = 'data:image/svg+xml;base64,' + src;
          await mark.decode();
          const c = document.createElement('canvas');
          c.width = c.height = n;
          const pad = Math.round(n * (mac ? 0.085 : 0.012));
          c.getContext('2d').drawImage(mark, pad, pad, n - 2 * pad, n - 2 * pad);
          return c.toDataURL('image/png').split(',')[1];
        },
        [svg.toString('base64'), n, mac],
      ),
      'base64',
    );
  for (const n of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2])
      await fs.writeFile(
        path.join(iconset, 'icon_' + n + 'x' + n + (scale === 2 ? '@2x' : '') + '.png'),
        await render(n * scale, true),
      );
  }
  execFileSync('iconutil', ['-c', 'icns', '-o', path.join(dest, 'app.icns'), iconset]);
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const head = Buffer.alloc(6 + sizes.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  const parts = [head];
  let offset = head.length;
  for (const [i, n] of sizes.entries()) {
    const png = await render(n, false);
    const pos = 6 + i * 16;
    head[pos] = head[pos + 1] = n % 256;
    head.writeUInt16LE(1, pos + 4);
    head.writeUInt16LE(32, pos + 6);
    head.writeUInt32LE(png.length, pos + 8);
    head.writeUInt32LE(offset, pos + 12);
    parts.push(png);
    offset += png.length;
  }
  await fs.writeFile(path.join(dest, 'app.ico'), Buffer.concat(parts));
} finally {
  await browser.close();
  await fs.rm(tmp, { recursive: true, force: true });
}

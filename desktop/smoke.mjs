import { _electron } from 'playwright-core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { hash, ROOT } from '../lib/base.mjs';
import { extract } from '../lib/knowledge.mjs';
import { devExecutable } from './runtime.mjs';

process.umask(0o077);
const root = await fs.mkdtemp(path.join(os.homedir(), 'pkb-pc-'));
const executablePath = await devExecutable();
const profile = path.join(root, 'isolated');
const work = path.join(root, '文稿');
const target = path.join(root, '示例简历.pdf');
const scan = path.join(root, '资料 空格');
const book = path.join(work, '成长记录');
const env = { ...process.env, PKB_AGENT_HOME: profile, PKB_CODEX_BIN: path.join(root, 'missing') };
for (const k of ['ELECTRON_RUN_AS_NODE', 'PKB_GITLAB_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY'])
  delete env[k];
const errors = [];
let app, p;
async function launch() {
  app = await _electron.launch({
    executablePath,
    args: ['--user-data-dir=' + path.join(root, 'browser'), path.join(ROOT, 'desktop', 'main.mjs')],
    env,
    timeout: 30000,
  });
  p = await app.firstWindow();
  p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => {
    if (!/^(?:pkbdesk:\/\/local\/|blob:|http:\/\/127\.0\.0\.1:\d+\/|data:)/.test(r.url()))
      errors.push('外部请求 ' + new URL(r.url()).protocol);
  });
  // Electron may omit response bodies from DevTools. Hash the actual Blob sent to PDF.js.
  await p.addInitScript(() => {
    const base = Response.prototype.blob;
    Response.prototype.blob = async function () {
      const blob = await base.call(this);
      if (this.url.endsWith('/api/pdf') && this.ok) {
        const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
        window.__previewDigest = [...new Uint8Array(bytes)]
          .map((n) => n.toString(16).padStart(2, '0'))
          .join('');
      }
      return blob;
    };
  });
  await app.evaluate(({ dialog }, out) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: out });
    dialog.showMessageBox = async () => ({ response: 1 });
    dialog.showMessageBoxSync = () => 1;
  }, target);
}
const pick = (paths) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async () => ({ canceled: !filePaths.length, filePaths });
  }, paths);
const click = (sel) => p.locator(sel).first().click();
const act = (cmd) => click('[data-action="' + cmd + '"]');
const visible = (sel) => p.locator(sel).first().waitFor();
async function ready() {
  await visible('.paper canvas');
  await visible('[data-action="download"]:enabled');
}
async function capture(name) {
  if (!process.env.PKB_DESKTOP_PREVIEWS) return;
  await p.waitForTimeout(200);
  const data = await app.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((w) => w.isVisible());
    const img = await window.webContents.capturePage();
    return img.resize({ width: window.getContentSize()[0] }).toPNG().toString('base64');
  });
  await fs.writeFile(
    path.join(process.env.PKB_DESKTOP_PREVIEWS, name + '.png'),
    Buffer.from(data, 'base64'),
  );
}
async function switcher() {
  await act('desktop');
  await act('switch-book');
  await visible('[data-op="demo"]');
}
try {
  await fs.mkdir(work);
  await fs.mkdir(scan);
  await fs.writeFile(path.join(scan, '学习笔记.md'), '# 这是一份测试记录');
  await launch();
  await visible('[data-op=demo]');
  await p.waitForFunction(() => document.querySelector('#version')?.textContent);
  await capture('pc-welcome');
  assert.equal((await fs.readdir(profile)).length, 0);
  await pick([]);
  await click('[data-op=open]');
  await p.waitForSelector('[data-op=demo]:enabled');
  await click('[data-op=demo]');
  await ready();
  assert.equal(await p.locator('[data-card]:checked').count(), 7);
  assert.equal(await p.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await p.evaluate(() => typeof window.process), 'undefined');
  assert.equal(await p.evaluate(() => location.hash), '');
  assert.equal(await p.evaluate(() => window.open('https://example.org/') === null), true);
  await capture('pc-studio');
  console.log('✓ 独立欢迎页、示例数据、沙盒和本机预览');
  await act('one-page');
  await visible('[data-action="one-page"][aria-pressed="true"]');
  await ready();
  assert.equal(await p.locator('.paper').count(), 1);
  assert.match(await p.locator('#fit-report').innerText(), /pt/i);
  await capture('pc-single');
  await act('resume-check');
  await visible('dialog[open] .dialog-body');
  assert((await p.locator('dialog[open] .dialog-body').innerText()).trim());
  await click('dialog[open] [data-action="close"]');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  console.log('✓ 一页 PDF、字号报告和本地简历检查');
  await act('download');
  await p.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('已保存'));
  const file = await fs.readFile(target);
  assert.equal(hash(file), await p.evaluate(() => window.__previewDigest));
  const documentText = (await extract('saved.pdf', file)).text.replace(/\s+/g, '');
  assert(documentText.includes('林知远'));
  assert(!documentText.includes('项目经历') && documentText.includes('纸桥协作台'));
  assert.equal(await p.locator('.nested-project input:checked').count(), 2);
  await p.locator('[data-card]').last().uncheck();
  await ready();
  assert.notEqual(await p.evaluate(() => window.__previewDigest), hash(file));
  await act('import');
  await p.locator('#doc-file').setInputFiles(target);
  await p.waitForFunction(() => document.querySelector('#raw')?.value.includes('林知远'));
  await act('close');
  console.log('✓ PDF 预览与另存字节相同、中文提取、重新选材');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())
      .setContentSize(998, 666),
  );
  await p.waitForTimeout(550);
  await capture('pc-small');
  for (const sel of ['#top', '.materials .toolbar', '.preview .toolbar']) {
    assert(
      await p.locator(sel).evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      '小屏有溢出 ' + sel,
    );
  }
  await switcher();
  await click('[data-op=new]');
  await p.fill('#name', '成长记录');
  await pick([work]);
  await click('[type=submit]');
  await visible('.paper canvas');
  assert.equal(await p.locator('[data-card]').count(), 0);
  assert.equal((await fs.readdir(book)).length, 0);
  console.log('✓ 窄屏、切换、独立创建本地库');
  await click('[data-view=sync]');
  await act('gitlab');
  await p.fill('#lab-url', 'https://gitlab.example.org');
  await p.fill('#lab-projects', 'example/test');
  await p.fill('#lab-key', 'example-local-test-only');
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0 });
  });
  await act('lab-save');
  await p.waitForFunction(() => document.querySelector('main')?.innerText.includes('GitLab 已配置'));
  await act('gitlab');
  assert.equal(await p.inputValue('#lab-key'), '');
  await act('lab-remove');
  await p.waitForFunction(() => document.querySelector('main')?.innerText.includes('GitLab 未配置'));
  console.log('✓ 通过桌面设置绑定、清除临时 GitLab 连接，无网络请求');
  await act('settings');
  await pick([scan]);
  await act('add-roots');
  assert.equal(await p.inputValue('#roots'), scan);
  await act('settings-save');
  await p.waitForSelector('dialog', { state: 'hidden' });
  await act('sync');
  await p.waitForFunction(() => document.querySelector('#files')?.textContent.includes('学习笔记.md'));
  await click('[data-view=reach]');
  await visible('#reach-query');
  assert((await p.locator('.reach-brand').innerText()).includes('Agent-Reach'));
  await p.selectOption('#reach-scope', 'maimai');
  await p.fill('#reach-query', '/tmp/local-not-public');
  await act('reach-run');
  await visible('.reach-notice');
  await click('[data-view=library]');
  await act('method');
  await p.selectOption('#method-group', '01 软件交付');
  await p.fill('#method-title', '离线验证步骤');
  await p.fill('#method-topic', '演示方法');
  await p.fill(
    '#method-text',
    '## 准备\n\n1. 选择演示文件。\n\n## 验证\n\n| 步骤 | 要求 |\n| --- | --- |\n| 检查 | 断网可用 |',
  );
  await act('method-save');
  await visible('.reader-layout .markdown table');
  assert.equal(await p.locator('.reader-toc button').count(), 2);
  await click('dialog [data-action=close]');
  await act('folder');
  console.log('✓ 桌面端公开检索、方法分类、目录与表格');
  await act('import');
  await p.fill('#imp-title', '我的第一个项目');
  await p.fill('#raw', '这个项目是测试用虚构案例，使用本地工具。');
  await act('store');
  await p.waitForFunction(() => document.querySelector('main')?.textContent.includes('我的第一个项目'));
  console.log('✓ 选择本地目录、盘点、Markdown 入库');
  await app.close();
  app = null;
  await launch();
  await visible('.paper canvas');
  assert.equal(await p.locator('.library-picker span').textContent(), '成长记录');
  await click('[data-view=library]');
  await p.waitForFunction(() => document.querySelector('main')?.textContent.includes('我的第一个项目'));
  await switcher();
  assert.equal(await p.locator('#items button').count(), 1);
  await click('[data-op=demo]');
  await ready();
  assert.equal(await p.locator('[data-card]:checked').count(), 6);
  console.log('✓ 重启选中上次打开的库、隔离选材和索引');
  const archive = path.join(root, '新电脑.pkb');
  await app.evaluate(
    ({ dialog }, { archive, work }) => {
      dialog.showMessageBox = async () => ({ response: 0 });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: archive });
      const paths = [archive, work];
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.shift()] });
    },
    { archive, work },
  );
  await act('desktop');
  await act('transfer');
  await p.waitForFunction(() => document.querySelector('#toast').textContent.includes('已导出'));
  assert(!(await fs.readFile(archive, 'utf8')).includes(root));
  await switcher();
  await click('[data-op=restore]');
  await ready();
  assert.equal(await p.locator('[data-card]:checked').count(), 6);
  assert((await p.locator('.library-picker span').innerText()).startsWith('迁入的知识库'));
  assert.deepEqual(errors, []);
  console.log('✓ 导出本地迁移文件、在新目录恢复选材与笔记');
} catch (e) {
  if (p && !p.isClosed()) {
    console.error(
      '示例测试所在页面',
      await p.title(),
      (await p.locator('body').innerText()).slice(-220),
      errors,
    );
  }
  throw e;
} finally {
  if (app) await app.close().catch(() => {});
  await fs.rm(root, { recursive: true, force: true });
}

// Browser acceptance tests with a temporary synthetic library and a fully offline provider.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { context } from '../lib/base.mjs';
import { library } from '../lib/knowledge.mjs';
import { createReach } from '../lib/reach.mjs';
import { createApp } from '../lib/server.mjs';
import { demo } from '../examples/demo.mjs';
import { openBrowser } from '../lib/resume.mjs';

process.umask(0o077);
const tmp = await fs.mkdtemp(path.join(os.homedir(), 'pkb-workflows-'));
let browser, app;
try {
  const ctx = await context(path.join(tmp, 'private'));
  await demo(ctx);
  const calls = [],
    errors = [];
  const runtime = {
    async status() {
      return { version: '1.6.3', runtime: 'native' };
    },
    async query(payload) {
      calls.push(payload);
      if (payload.value.includes('限流')) return { error: 'RATE_LIMITED' };
      const reading = payload.op.endsWith('_read');
      return {
        items: [
          {
            title: 'AI 应用开发工程师',
            url: 'https://www.zhipin.com/job_detail/offline-test.html',
            text: reading
              ? '负责开发智能问答系统，要求掌握 Python、RAG 和数据处理技术，3-5 年。'
              : '负责 <script>test</script> RAG 应用交付，3-5 年。',
          },
        ],
      };
    },
  };
  const reach = createReach({ runtime, check: async () => {} });
  app = await createApp(ctx, { port: 0, timers: false, reach });
  browser = await openBrowser();
  const p = await browser.newPage({ viewport: { width: 1360, height: 920 }, locale: 'zh-CN' });
  p.setDefaultTimeout(9000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => {
    if (![app.origin + '/', 'blob:', 'data:'].some((x) => r.url().startsWith(x)))
      errors.push('unexpected nonlocal resource');
  });
  const shot = async (name) => {
    const out = process.env.PKB_TEST_SCREENSHOTS;
    if (!out) return;
    await p.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
  };
  const act = async (name) =>
    p
      .locator('[data-action="' + name + '"]')
      .first()
      .click();
  const go = async (v) => p.locator('button[data-view="' + v + '"]').click();
  const folder = async (path) => p.locator('button.tree-target[data-id="' + path + '"]').click();
  const dialogClose = async () => p.locator('.dialog-head [data-action=close]').click();
  const fits = async () => {
    const width = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert(width <= 0, 'Horizontal overflow: ' + width);
  };
  // Click while the initial library snapshot is still in flight.
  let resumeFirst;
  const gate = new Promise((resolve) => {
    resumeFirst = resolve;
  });
  await p.route(
    '**/api/state',
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  await p.goto(app.url);
  await go('library');
  resumeFirst();
  await p.waitForSelector('.library-tree');
  await go('sync');
  await act('notion-config');
  assert.match(await p.locator('dialog').innerText(), /Notion 单向备份/);
  assert.equal(await p.locator('#notion-page').inputValue(), '');
  if (process.platform === 'darwin')
    assert.equal(await p.locator('#notion-token').getAttribute('type'), 'password');
  await dialogClose();
  await go('library');
  await p.waitForSelector('.library-tree');
  await p.waitForSelector('#side-library .library-tree');
  await p.locator('[data-mode=list]').click();
  assert.equal(await p.locator('.column-heads').isVisible(), false);
  await p.locator('#collapse').click();
  await p.waitForSelector('.library-grid .library-tree');
  await p.locator('#collapse').click();
  await p.waitForSelector('#side-library .library-tree');
  await p.locator('[data-mode=table]').click();
  assert(await p.locator('.column-heads').isVisible());
  await p.keyboard.press('Control+k');
  await p.fill('#quick-query', '准备交付材料');
  await p.keyboard.press('Enter');
  await p.waitForSelector('dialog .doc-body');
  assert.match(await p.locator('.dialog-head').innerText(), /准备交付材料/);
  await dialogClose();
  await p.waitForSelector('dialog', { state: 'hidden' });
  console.log('✓ 收起与展开侧栏、表格与列表切换、键盘搜索并打开笔记');
  const root = '09 方法库',
    delivery = root + '/01 软件交付',
    section = delivery + '/版本交付';
  await act('projects');
  assert.equal(await p.locator('.project-card').count(), 3);
  assert.equal(await p.locator('.project-card .owner-link').count(), 2);
  await shot('projects');
  await p.locator('.project-card .owner-link').first().click();
  await p.waitForSelector('.doc-body');
  assert((await p.locator('dialog').innerText()).includes('云杉信息技术工作室'));
  await p.locator('dialog [data-action=close]').first().click();
  await p.locator('[data-project="重点项目"]').click();
  assert.equal(await p.locator('.project-card').count(), 1);
  assert.match(await p.locator('.project-card').innerText(), /负责检索与评估/);
  await folder(root);
  await p.locator('#subfolders button').nth(5).waitFor();
  assert.equal(await p.locator('#shelf-list article').count(), 9);
  await fits();
  await shot('library');
  await folder(delivery);
  await folder(section);
  assert.equal(await p.locator('#shelf-list article').count(), 3);
  await shot('folder');
  await act('note');
  await p.waitForSelector('.reader-toc');
  assert.equal(await p.locator('.markdown table tr').count(), 4);
  await shot('reader');
  await act('follow');
  await p.waitForSelector('[data-action=note-back]');
  assert.match(await p.locator('.dialog-head').innerText(), /验证安装与升级/);
  await act('note-back');
  await p.waitForSelector('.markdown table');
  await dialogClose();
  await p.fill('#keyword', '全部附件');
  await p.waitForFunction(() => document.querySelector('#result-total')?.textContent === '1 篇');
  assert.equal(await p.locator('.note-list article').count(), 1);
  await p.fill('#keyword', '');
  await act('method');
  const text =
    '## 安装包\n\n1. 选择正确的版本。\n\n## 检查表\n\n| 文件 | 要求 |\n| --- | --- |\n| 说明 | 提供中文 |';
  await p.setInputFiles('#method-file', {
    name: '04 交付手册.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(text),
  });
  await p.waitForSelector('#method-render table');
  assert.equal(await p.inputValue('#method-text'), text);
  await shot('method');
  await act('method-save');
  await p.waitForSelector('.reader-toc');
  await dialogClose();
  assert((await fs.readFile(path.join(ctx.vault, section, '04 交付手册.md'), 'utf8')).includes(text));
  console.log('✓ 分类、子目录、全文检索、表格、链接和原文保存');
  const before = (await library(ctx)).notes.length;
  await go('jobs');
  await act('go-reach');
  await p.waitForSelector('#reach-query');
  assert.equal(await p.inputValue('#reach-scope'), 'boss');
  await p.locator('#toast').waitFor({ state: 'hidden' });
  await fits();
  await shot('search');
  assert.equal(calls.length, 0);
  await p.fill('#reach-query', '全栈工程师');
  await p.press('#reach-query', 'Enter');
  await p.waitForSelector('.reach-item');
  assert.equal(calls[0].value, 'site:zhipin.com 全栈工程师');
  assert.equal(await p.locator('.reach-item script').count(), 0);
  await act('reach-read');
  await p.waitForSelector('.reach-text.reading');
  assert.equal(calls[1].op, 'web_read');
  assert.equal((await library(ctx)).notes.length, before);
  await act('reach-note');
  await p.fill('#reach-body', '这类职位强调如何衡量检索质量。');
  await act('reach-save');
  await p.waitForSelector('dialog', { state: 'hidden' });
  const notes = (await library(ctx)).notes;
  assert.equal(notes.length, before + 1);
  assert(notes.some((n) => n.folder === '92 收集箱' && !n.card && n.text.includes('Agent-Reach')));
  await act('reach-job');
  await act('reach-save');
  await p.waitForSelector('.form-error:not(:empty)');
  await p.check('#reach-confirm');
  await p.fill('#reach-company', '虚构研发工作室');
  await act('reach-save');
  await p.waitForSelector('dialog', { state: 'hidden' });
  assert((await ctx.load('jobs')).some((x) => x.reviewReason && x.platform.includes('Agent-Reach')));
  await act('reach-back');
  await p.fill('#reach-query', '模拟限流');
  await act('reach-run');
  await p.waitForSelector('.reach-notice');
  assert.match(await p.locator('.reach-notice').innerText(), /限流/);
  await go('ip');
  await act('go-reach');
  await p.waitForSelector('#reach-query');
  assert.equal(await p.inputValue('#reach-scope'), 'zhihu');
  await p.selectOption('#reach-scope', 'douyin');
  await p.fill('#reach-query', '/Users/private/path');
  await act('reach-run');
  await p.waitForSelector('.reach-notice');
  assert.equal(calls.length, 3);
  console.log('✓ 站点范围、读取、预览、核对后保存、限流、敏感输入阻断');
  for (const w of [1080, 960, 768, 390, 340]) {
    await p.setViewportSize({ width: w, height: 805 });
    await go('reach');
    await p.waitForSelector('#reach-query');
    await fits();
    if (w === 390) await shot('small-search');
    await go('library');
    await p.waitForSelector('.tree-scroll');
    await act('projects');
    await fits();
    await folder(root);
    await fits();
    if (w === 390) await shot('small-library');
    await act('note');
    await p.waitForSelector('.reader-layout');
    await fits();
    assert(
      await p.evaluate(() => {
        const d = document.querySelector('dialog');
        return d.scrollWidth <= d.clientWidth + 1;
      }),
    );
    if (w === 390) await shot('small-reader');
    await dialogClose();
  }
  assert.deepEqual(errors, []);
  console.log('✓ 五种视口宽度和外部资源隔离');
} finally {
  await browser?.close();
  await app?.close();
  await fs.rm(tmp, { recursive: true, force: true });
}

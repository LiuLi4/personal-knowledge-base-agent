// Run with node tests/practice-browser.mjs. Synthetic notes and an offline GitHub adapter only.
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { context } from '../lib/base.mjs';
import { createReach } from '../lib/reach.mjs';
import { createApp } from '../lib/server.mjs';
import { openBrowser, workspace } from '../lib/resume.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pkb-practice-browser-'));
let browser, app;
try {
  const ctx = await context(tmp);
  await ctx.save('inventory', {
    repoDirs: [path.join(tmp, 'private-sample', '离线检索')],
    unavailable: [],
  });
  const url = 'https://github.com/example/repo';
  const reach = createReach({
    runtime: {
      async status() {
        return { version: 'test', runtime: 'native' };
      },
      async query(payload) {
        assert.equal(payload.op, 'github_search');
        return { items: [{ title: '示例仓库', url, text: '此处是远程说明，不得自动写入。' }] };
      },
    },
  });
  app = await createApp(ctx, { port: 0, timers: false, reach });
  browser = await openBrowser();
  const p = await browser.newPage({ viewport: { width: 1320, height: 880 }, locale: 'zh-CN' });
  p.setDefaultTimeout(8500);
  const errors = [];
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  p.on('request', (r) => {
    if (![app.origin + '/', 'blob:', 'data:'].some((x) => r.url().startsWith(x)))
      errors.push('unexpected nonlocal resource');
  });
  const act = async (name, scope = '') =>
    p
      .locator(scope + ' [data-action="' + name + '"]')
      .first()
      .click();
  const save = async () => {
    await act('practice-save');
    await p.locator('dialog .doc-body').waitFor();
  };
  const close = async () => act('close', 'dialog .dialog-head');
  const shot = async (name) => {
    if (process.env.PKB_TEST_SCREENSHOTS)
      await p.screenshot({
        path: path.join(process.env.PKB_TEST_SCREENSHOTS, name + '.png'),
        animations: 'disabled',
      });
  };
  const fits = async () =>
    assert(
      await p.evaluate(() => {
        const d = document.querySelector('dialog');
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          (!d.open || d.scrollWidth <= d.clientWidth + 1)
        );
      }),
    );
  let calls = 0;
  await p.route('**/api/practice-apps', async (route) => {
    calls++;
    await route.fulfill({ json: { names: ['演示软件', '第二个示例'] } });
  });
  await p.goto(app.url);
  const library = () => p.locator('[data-view=library]').click();
  await library();
  await act('practice-list');
  await act('practice-new');
  await p.selectOption('#practice-name-choice', '离线检索');
  assert.equal(await p.inputValue('#practice-title'), '离线检索');
  assert.equal(await p.inputValue('#practice-url'), '');
  await close();
  await act('go-reach');
  await p.fill('#reach-query', 'example');
  await act('reach-run');
  await act('practice-github');
  assert.equal(await p.inputValue('#practice-url'), url);
  assert.equal(await p.inputValue('#practice-title'), 'example/repo');
  await p.fill('#practice-detail', '验证本地样例');
  await p.fill('#practice-version', 'v1.0');
  await p.selectOption('#practice-stage', '已跑通');
  await shot('practice-study');
  await save();
  assert.doesNotMatch(await p.innerText('dialog'), /此处是远程说明/);
  await close();
  await act('practice-github');
  assert.equal(await p.locator('#practice-title').count(), 0);
  await p.selectOption('#practice-stage', '已应用');
  await p.fill('#practice-detail', '将样例应用于本地实验。');
  await save();
  assert.match(await p.innerText('dialog'), /已应用[\s\S]*已跑通/);
  await close();
  await library();
  await act('practice-list');
  for (const [kind, name, stage] of [
    ['project', '离线检索', '验证中'],
    ['tool', '演示软件', '常用'],
  ]) {
    await p.click('[data-practice="' + kind + '"]');
    await act('practice-new');
    assert.equal(await p.inputValue('#practice-kind'), kind);
    if (kind === 'tool') {
      assert.equal(calls, 0);
      await p.click('#practice-local-apps');
      await p.waitForSelector('#practice-name-choice');
      assert.equal(calls, 1);
      assert.equal(await p.inputValue('#practice-title'), '');
    }
    await p.selectOption('#practice-name-choice', name);
    assert.equal(await p.inputValue('#practice-title'), name);
    assert.equal(await p.inputValue('#practice-url'), '');
    assert.equal(await p.inputValue('#practice-detail'), '');
    await p.selectOption('#practice-stage', stage);
    await p.fill('#practice-detail', '测试操作');
    const sample = '   Cmd + K\n  printf "a   b"\n~~~~\n  🧭';
    if (kind === 'tool') await p.fill('#practice-shortcut', sample);
    await save();
    if (kind === 'tool')
      assert.equal(await p.locator('dialog .doc-body pre code').textContent(), sample);
    assert.doesNotMatch(await p.innerText('dialog'), /private-sample|第二个示例/);
    await close();
  }
  assert.equal((await workspace(ctx)).cards.length, 0);
  await p.click('[data-practice=""]');
  assert.equal(await p.locator('.practice-row').count(), 3);
  await shot('practice-all');
  await p.selectOption('#practice-filter', '常用');
  assert.equal(await p.locator('.practice-row').count(), 1);
  await p.fill('#keyword', 'Cmd + K');
  await act('note', '.practice-row');
  await act('attach', 'dialog');
  assert.equal(await p.inputValue('#card-section'), '专业技能');
  assert.equal(await p.inputValue('#card-points'), '');
  await p.fill('#card-points', '能使用演示软件进行测试');
  await act('attach-save', 'dialog');
  await p.waitForSelector('dialog', { state: 'hidden' });
  assert.equal((await workspace(ctx)).cards[0].selected, false);
  await act('projects');
  assert.equal(await p.locator('.project-card').count(), 1);
  await act('practice-list');
  for (const width of [1060, 768, 390]) {
    await p.setViewportSize({ width, height: 804 });
    await fits();
    if (width === 390) await shot('practice-small');
    await act('practice-edit', '.practice-row');
    await fits();
    await close();
  }
  assert.equal(calls, 1);
  assert.deepEqual(errors, []);
  console.log('✓ GitHub 学习、进展历史、项目探索、软件操作、分类与阶段筛选、手动选材及三种宽度。');
} finally {
  await browser?.close();
  await app?.close();
  await fs.rm(tmp, { recursive: true, force: true });
}

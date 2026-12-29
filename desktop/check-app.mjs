// Test the final binary without an inspector, test backdoor or personal data in the bundle.
import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { product } from './runtime.mjs';

export async function checkApp(binary) {
  const exe = binary.endsWith('.app') ? path.join(binary, 'Contents', 'MacOS', product) : binary;
  await fs.access(exe);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'pkb-binary-'));
  const env = {
    ...process.env,
    PKB_AGENT_HOME: path.join(temp, 'index'),
    PKB_CODEX_BIN: path.join(temp, 'none'),
  };
  for (const k of [
    'ELECTRON_RUN_AS_NODE',
    'PKB_GITLAB_TOKEN',
    'OPENAI_API_KEY',
    'CODEX_API_KEY',
    'NODE_OPTIONS',
  ])
    delete env[k];
  let browser,
    logs = '',
    page;
  const proc = spawn(
    exe,
    [
      '--user-data-dir=' + path.join(temp, 'profile'),
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
    ],
    { cwd: temp, env, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const end = once(proc, 'exit');
  proc.stderr.on('data', (d) => {
    logs = (logs + d).slice(-12000);
  });
  try {
    let url;
    for (let i = 0; i < 180 && proc.exitCode === null; i++) {
      url = logs.match(
        /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+)/,
      )?.[1];
      if (url) break;
      await delay(100);
    }
    assert(url, '应用未启动调试测试端口');
    browser = await chromium.connectOverCDP(url, { timeout: 12000 });
    const context = browser.contexts()[0];
    page = context.pages()[0] || (await context.waitForEvent('page', { timeout: 12000 }));
    page.setDefaultTimeout(22000);
    const failures = [];
    page.on('pageerror', (e) => failures.push(e.message));
    await page.waitForSelector('[data-op=demo]');
    await page.waitForFunction(() => document.querySelector('#version').innerText.length);
    console.log('Verified welcome', await page.locator('#version').innerText());
    await page.locator('[data-op=demo]').click();
    await page.waitForSelector('.paper canvas');
    await page.waitForSelector('[data-action=download]:enabled');
    assert.equal(await page.locator('[data-card]:checked').count(), 7);
    assert.equal(await page.locator('.nested-project [data-card]:checked').count(), 2);
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    await page.locator('[data-action=one-page]').click();
    await page.waitForSelector('[data-action=download]:enabled');
    assert.equal(await page.locator('.paper').count(), 1);
    assert.match(await page.locator('#fit-report').textContent(), /1 页.*pt/);
    await page.locator('[data-action=import]').first().click();
    const bytes = await page.evaluate(async () => {
      const r = await fetch('/api/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PKB-Session': sessionStorage.getItem('pkb') },
        body: '{}',
      });
      return [...new Uint8Array(await r.arrayBuffer())];
    });
    assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), '%PDF-');
    await page
      .locator('#doc-file')
      .setInputFiles({ name: '示例.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
    await page.waitForFunction(() => document.querySelector('#raw').value.includes('林知远'));
    const resume = (await page.locator('#raw').inputValue()).replace(/\s+/g, '');
    assert(!resume.includes('项目经历') && resume.includes('林间问答') && resume.includes('纸桥协作台'));
    await page.locator('dialog [data-action=close]').first().click();
    for (const view of ['library', 'jobs', 'ip', 'sync', 'reach', 'resume']) {
      await page.locator('[data-view=' + view + ']').click();
      await page.waitForSelector('[data-view=' + view + '][aria-current=page]');
      if (view === 'library') {
        await page.locator('[data-action=practice-list]').click();
        await page.waitForSelector('[data-practice=tool]');
      }
      if (view === 'reach') {
        await page.waitForSelector('#reach-query');
        const runtimeText = await page.locator('.reach-brand').innerText();
        assert.match(runtimeText, /Agent-Reach 1\.6\.3/);
        console.log('Verified packaged search', runtimeText.replaceAll('\n', ' '));
      }
    }
    await page.waitForSelector('.paper canvas');
    assert.deepEqual(failures, []);
    console.log('Verified standalone binary, 6 views, PDF creation, text import and demo isolation.');
  } catch (e) {
    console.error(logs.replace(/(?:ws:|http:)[^\s]+/g, '[local]').slice(-1000));
    if (page && !page.isClosed())
      console.error(
        (
          await page
            .locator('body')
            .innerText({ timeout: 2000 })
            .catch(() => '-')
        ).slice(-250),
      );
    throw e;
  } finally {
    await browser?.close().catch(() => {});
    if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGTERM');
    await Promise.race([end, delay(3000)]);
    if (proc.exitCode === null && !proc.signalCode) {
      proc.kill('SIGKILL');
      await end;
    }
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 4 });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await checkApp(path.resolve(process.argv[2]));

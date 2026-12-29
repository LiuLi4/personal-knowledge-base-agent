import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { hash, context, exists } from '../lib/base.mjs';
import { createApp } from '../lib/server.mjs';
import { demo } from '../examples/demo.mjs';
import { openBrowser, renderPDF, workspace } from '../lib/resume.mjs';
import { extract } from '../lib/knowledge.mjs';

process.umask(0o077);
const root = await fs.mkdtemp(path.join(os.homedir(), 'pkb-browser-'));
const ctx = await context(path.join(root, 'data'));
const errors = [];
let app, browser;
try {
  await demo(ctx);
  app = await createApp(ctx, { port: 0, timers: false });
  browser = await openBrowser();
  const p = await browser.newPage({ viewport: { width: 1440, height: 950 }, locale: 'zh-CN' });
  p.setDefaultTimeout(17000);
  const act = (name, scope = p) =>
    scope
      .locator('[data-action="' + name + '"]')
      .first()
      .click();
  const view = async (name) => {
    await p.locator('[data-view=' + name + ']').click();
    await p.locator('[data-view=' + name + '][aria-current=page]').waitFor();
  };
  const has = (sel) => p.locator(sel).first().waitFor();
  const ready = async () => {
    await has('.paper canvas');
    await has('[data-action=download]:enabled');
  };
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => {
    if (!r.url().startsWith(app.origin + '/') && !r.url().startsWith('blob:')) errors.push('非本机请求');
  });
  let bytes;
  p.on('response', async (r) => {
    if (r.url().endsWith('/api/pdf') && r.ok()) bytes = await r.body();
  });
  await p.goto(app.url);
  await ready();
  const capture = async (file) => {
    if (process.env.PKB_DEMO_SCREENSHOTS !== '1') return;
    await p.locator('#toast').waitFor({ state: 'hidden' });
    await p.screenshot({ path: path.join('docs', file + '.png') });
  };
  await capture('studio');
  console.log('✓ 真实 PDF 已加载');
  const [download] = await Promise.all([p.waitForEvent('download'), act('download')]);
  const saved = await fs.readFile(await download.path());
  assert.equal(hash(bytes), hash(saved));
  const preview = (await extract('resume.pdf', saved)).text.replace(/\s+/g, '');
  assert(preview.includes('林知远'));
  assert(!preview.includes('项目经历'));
  assert(preview.indexOf('工作经历') < preview.indexOf('林间问答'));
  assert(preview.includes('纸桥协作台'));
  assert.equal(await p.locator('.nested-project input:checked').count(), 2);
  await act('edit-card', p.locator('.nested-project').first());
  assert((await p.locator('#project-owner option:checked').innerText()).includes('云杉信息技术工作室'));
  await act('close');
  assert.equal(await p.inputValue('#quick-size'), '10');
  await act('one-page');
  await ready();
  assert.equal(await p.getAttribute('[data-action=one-page]', 'aria-pressed'), 'true');
  assert.match(await p.innerText('#fit-report'), /1 页.*10 pt/);
  assert.equal(await p.locator('.paper').count(), 1);
  assert(
    await p.evaluate(
      () =>
        document.querySelector('.paper').clientHeight <= document.querySelector('#stage').clientHeight,
    ),
  );
  await act('resume-check');
  await p.click('[aria-controls=rc-match]');
  await p.fill('#rc-jd', 'Python Docker Kubernetes Git');
  assert.match(await p.innerText('#rc-results'), /简历已提及[\s\S]*Python/);
  assert.match(await p.innerText('#rc-results'), /待核实的关键词[\s\S]*Kubernetes/);
  await act('close');
  await p.locator('[data-action=section-up][data-id=工作经历]').click();
  await ready();
  const moved = (await extract('resume.pdf', bytes)).text.replace(/\s+/g, '');
  assert(moved.indexOf('工作经历') < moved.indexOf('个人简介'));
  assert.equal(await p.locator('.nested-project [data-card]:checked').count(), 2);
  await p.locator('[data-action=section-down][data-id=工作经历]').click();
  await ready();
  // A pending typography save must not lose an edit made in an already open dialog.
  let proceed;
  const pending = new Promise((resolve) => {
    proceed = resolve;
  });
  await p.route(
    '**/api/resume',
    async (route) => {
      await pending;
      await route.continue();
    },
    { times: 1 },
  );
  await p.selectOption('#quick-size', '9.5');
  await act('edit-card');
  proceed();
  await ready();
  await p.fill('#card-points', '并发保存后保留的选材。');
  await act('save-card');
  await ready();
  assert((await extract('resume.pdf', bytes)).text.replace(/\s+/g, '').includes('并发保存后保留的选材'));
  await p.reload();
  await ready();
  assert.equal(await p.inputValue('#quick-size'), '9.5');
  assert.equal(await p.getAttribute('[data-action=one-page]', 'aria-pressed'), 'true');
  await act('edit-card');
  await p.fill('#card-points', Array(12).fill('大段模拟经历，验证全文保留。'.repeat(25)).join('\n'));
  await act('save-card');
  await has('[data-action=auto-pages]');
  assert(await p.locator('[data-action=download]').isDisabled());
  assert.equal(await p.locator('.paper').count(), 0);
  await act('auto-pages');
  await ready();
  assert((await p.locator('.paper').count()) > 1);
  await act('edit-card');
  await p.fill('#card-points', '示例中的个人简介。');
  await act('save-card');
  await ready();
  console.log('✓ 一页开关、整页预览、字号、岗位对照、板块顺序、并发编辑和长文恢复');
  const original = hash(bytes);
  await p.locator('input[data-card]').last().uncheck();
  await ready();
  assert.notEqual(hash(bytes), original);
  assert.equal(await p.locator('input[data-card]:checked').count(), 6);
  await act('edit-card');
  await p.fill('#card-points', '新编辑内容，测试本机预览。擅长查询门店与车辆的路线。');
  await act('save-card');
  await ready();
  const edited = (await extract('resume.pdf', bytes)).text.replace(/\s+/g, '');
  assert(edited.includes('新编辑内容'));
  if (process.platform === 'darwin')
    assert(edited.includes('擅长查询门店与车辆的路线'), '中文需要能正常搜索和复制');
  await act('style');
  await capture('resume-style');
  await p.check('#layout input[value=classic]');
  await p.selectOption('#accent', 'blue');
  await act('save-style');
  await ready();
  await p.reload();
  await ready();
  assert.equal(await p.locator('input[data-card]:checked').count(), 6);
  console.log('✓ 下载与预览字节一致，改写、样式、选择和重启读取正常');
  await act('versions');
  await p.fill('#version-name', '内容运营版');
  await act('version-save');
  await has('[data-action=version-use]');
  await act('close');
  await p.locator('input[data-card]').last().check();
  await ready();
  assert.equal(await p.locator('input[data-card]:checked').count(), 7);
  await act('versions');
  await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/api/pdf') && r.ok()),
    act('version-use'),
  ]);
  await ready();
  assert.equal(await p.locator('input[data-card]:checked').count(), 6);
  console.log('✓ 简历版本恢复选材，中文文案能搜索和复制');
  await p.locator('input[aria-label="选择云杉信息技术工作室"]').uncheck();
  await ready();
  assert.equal(await p.locator('.nested-project input:disabled').count(), 2);
  assert(!(await extract('resume.pdf', bytes)).text.replace(/\s+/g, '').includes('林间问答'));
  await act('versions');
  await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/api/pdf') && r.ok()),
    act('version-use'),
  ]);
  await ready();
  assert.equal(await p.locator('.nested-project input:checked').count(), 2);
  console.log('✓ 项目跟随所属经历取消，简历版本恢复关联');
  await view('library');
  await has('.note-list article');
  await act('import');
  await p.setInputFiles('#doc-file', {
    name: '本地项目.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('独立开发虚构图书检索模块。完成离线阅读功能。'),
  });
  await p.waitForFunction(() => document.querySelector('#raw').value.includes('图书检索'));
  await act('ai-import');
  await has('#ai-text');
  await act('ai-go');
  await has('.form-error:not(:empty)');
  await act('ai-back');
  await p.selectOption('#imp-section', '项目经历');
  await act('store');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await p.fill('#keyword', '本地项目');
  await has('.note-list article');
  assert.equal(await p.locator('.note-list article').count(), 1);
  await act('note');
  await has('.doc-body');
  await act('close');
  console.log('✓ 文件提取、Codex 未确认拦截、Markdown 写入与检索');
  await view('jobs');
  await has('.job');
  await capture('jobs');
  await act('add-jobs');
  await p.fill(
    '#job-text',
    '后端工程师 | 小树工作室 | 深圳 | 3年以上 | 本科\n负责 Java 实现的多智能体知识检索系统和服务部署。',
  );
  await act('job-import');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await p.fill('#job-q', '小树工作室');
  await has('.job');
  assert.equal(await p.locator('.job').count(), 1);
  await act('proof');
  await has('.dialog-body');
  await act('close');
  await view('sync');
  await has('#files');
  await act('settings');
  const docs = path.join(root, 'notes');
  await fs.mkdir(docs);
  await fs.writeFile(path.join(docs, '试验.md'), '完成社区阅读服务');
  await p.fill('#roots', docs);
  await p.check('#auto-scan');
  await act('settings-save');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await act('sync');
  await has('.file-row');
  await act('read-file');
  await act('extract');
  await has('#imp-title');
  assert.equal(await p.inputValue('#raw'), '完成社区阅读服务');
  await act('close');
  console.log('✓ 岗位导入、关键词筛选、范围设置和选取后才读取正文');
  await view('library');
  await act('import');
  await p.fill(
    '#raw',
    '示例使用者\n工作经历\n云朵图书社 | 后端研发 2021.04 - 2023.02\n开发图书检索服务\n教育背景\n星云大学\n计算机科学专业\n工作期间主要项目经历\n### 借阅查询服务\n实现分馆过滤。',
  );
  await act('split');
  await has('#take-1');
  await p.uncheck('#take-1');
  await p.selectOption('#owner-2', 'draft-0');
  await p.check('#split-include');
  await act('split-store');
  await ready();
  assert.equal(await p.locator('input[data-card]:checked').count(), 8);
  const imported = (await extract('resume.pdf', bytes)).text.replace(/\s+/g, '');
  assert(imported.includes('云朵图书社') && imported.includes('借阅查询服务'));
  assert(!imported.includes('星云大学') && !imported.includes('项目经历'));
  assert(
    (await p.locator('.nested-project').filter({ hasText: '借阅查询服务' }).innerText()).includes(
      '云朵图书社',
    ),
  );
  console.log('✓ 整份简历分段核对、只保存已选片段、自动更新 PDF');
  await view('library');
  await act('organize');
  await act('organize-save');
  await p.locator('dialog').waitFor({ state: 'hidden' });
  await p.locator('.note-list h3').filter({ hasText: '知识库导览' }).first().waitFor();
  assert(
    (await fs.readFile(path.join(ctx.vault, '01 个人画像', '求职画像草稿.md'), 'utf8')).includes(
      '云朵图书社',
    ),
  );
  console.log('✓ 导览与求职画像使用同一组选材');
  await p.setViewportSize({ width: 390, height: 820 });
  for (const name of ['ip', 'jobs', 'library', 'sync', 'reach', 'resume']) {
    await view(name);
    assert(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      name + ' 横向溢出',
    );
    assert(
      await p.evaluate(() => document.querySelector('nav').scrollWidth <= innerWidth),
      '移动导航溢出',
    );
  }
  await act('mobile');
  await ready();
  assert.equal(await p.locator('.paper').count(), 1);
  const w = await workspace(ctx);
  w.cards[0].points = Array(6).fill('分页测试，保留原始信息。'.repeat(28));
  const large = await renderPDF(w, browser);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(large.buffer), isEvalSupported: false })
    .promise;
  assert(doc.numPages >= 2);
  await doc.destroy();
  const dense = {
    profile: { name: '测试', role: '产品开发', layout: 'minimal', fontSize: 12, onePage: true },
    cards: Array.from({ length: 14 }, (_, i) => ({
      section: '工作经历',
      title: '示例团队' + i,
      time: '2022.10 – 2024.12',
      subtitle: '工程师',
      points: ['验证流程与交付内容'.repeat(6) + 'A' + i, '复查各阶段结果'.repeat(6) + '完成标记' + i],
      selected: true,
    })),
  };
  const single = await renderPDF(dense, browser);
  assert(single.fit.actual < 12 && single.fit.actual >= 8);
  const result = await pdfjs.getDocument({ data: new Uint8Array(single.buffer), isEvalSupported: false })
    .promise;
  assert.equal(result.numPages, 1);
  const paper = await result.getPage(1);
  const viewport = paper.getViewport({ scale: 1 });
  assert(Math.abs(viewport.width - 595) < 2 && Math.abs(viewport.height - 842) < 2);
  const lines = await paper.getTextContent();
  const plain = lines.items
    .map((t) => t.str)
    .join('')
    .replace(/\s+/g, '');
  for (const c of dense.cards) {
    for (const s of [c.title, ...c.points]) assert(plain.includes(s), '单页应保留每个标题和要点');
  }
  assert(lines.items.every((t) => t.transform[5] > 14 && t.transform[5] < viewport.height - 12));
  await result.destroy();
  console.log('✓ 高密度简历自动缩排，实际 A4 一页，保留所有标题、要点与页脚安全空间');
  assert.deepEqual(errors, []);
  console.log('✓ 六页手机布局、长简历分页、无外部资源请求');
} finally {
  await browser?.close();
  await app?.close();
  await fs.rm(root, { force: true, recursive: true });
}

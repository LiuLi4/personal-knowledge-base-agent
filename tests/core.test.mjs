import test from 'node:test';
import { organize } from '../lib/organize.mjs';
import { versions, changeVersion } from '../lib/resume.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { zipSync, strToU8 } from 'fflate';
import { context, clean, atomic, hash, exists, locked } from '../lib/base.mjs';
import { bytes, inventory, changes, selected, allowedRoot } from '../lib/inventory.mjs';
import { addNote, extract, materialBlock, readCard, library, attachCard } from '../lib/knowledge.mjs';
import { generated, gitlabActivity, sync } from '../lib/sync.mjs';
import {
  parseJobs,
  crawl,
  matchJobs,
  normalizeJob,
  jobUrl,
  publicArticle,
  yearsRange,
} from '../lib/jobs.mjs';
import { workspace, saveWorkspace, resumeHTML } from '../lib/resume.mjs';
import { codex, promptFor, validateResult } from '../lib/codex.mjs';
import { publicRepos, account, saveRepos } from '../lib/github.mjs';
import { splitResume, importSections } from '../lib/intake.mjs';
import { createApp, saveJobs } from '../lib/server.mjs';

async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.homedir(), 'pkb-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const ctx = await context(path.join(root, 'store'));
  const docs = path.join(root, 'docs');
  await fs.mkdir(docs);
  ctx.cfg.roots = [docs];
  ctx.cfg.autoScan = true;
  return { ctx, root, docs };
}
const card = {
  title: '青柠索引',
  section: '项目经历',
  points: ['用 Python 构建 Agent 知识检索，增加人工审批和可观测性。'],
  selected: true,
};
test('递归盘点包含边界、互斥计数、重叠范围、失联目录和链接隔离', async (t) => {
  const { ctx, root, docs } = await temp(t);
  await fs.mkdir(path.join(docs, 'node_modules'));
  await fs.mkdir(path.join(docs, '课程'));
  await fs.mkdir(path.join(docs, '其他库', '.obsidian'), { recursive: true });
  for (const name of [
    '个人简历.pdf',
    '课程/报告.md',
    'node_modules/secret.txt',
    '密码.txt',
    'image.png',
    '脚本.exe',
    '其他库/秘密.md',
    'memo.icloud',
  ])
    await fs.writeFile(path.join(docs, name), 'demo');
  if (process.platform !== 'win32') await fs.symlink(ctx.vault, path.join(docs, 'shortcut'));
  const r = await inventory(ctx, [docs, docs, path.join(docs, '课程'), path.join(root, 'lost')]);
  assert.equal(r.entries.length, 2);
  assert.equal(r.unavailable.length, 1);
  assert.equal(r.total.offline, 1);
  assert.equal(
    r.total.enumerated,
    r.total.candidates + r.total.excluded + r.total.offline + r.total.failed,
  );
  assert.equal(changes(r, r).added.length, 0);
  assert(!JSON.stringify(r.entries).includes('密码'));
  await assert.rejects(() => bytes(ctx, path.join(docs, '密码.txt')));
  await assert.rejects(() => allowedRoot(ctx, ctx.home));
  await assert.rejects(() => allowedRoot(ctx, ctx.vault));
  const partial = await inventory(ctx, [docs], { maxFiles: 1 });
  assert.equal(partial.truncated, true);
});
test('选择读取重新校验路径和版本，不跟随换入的符号链接', async (t) => {
  const { ctx, docs, root } = await temp(t),
    f = path.join(docs, '安全.md');
  await fs.writeFile(f, 'text');
  const scan = await inventory(ctx, [docs]);
  await ctx.save('inventory', scan);
  const id = scan.entries[0].id;
  assert.equal((await selected(ctx, id)).buffer.toString(), 'text');
  await fs.appendFile(f, 'updated');
  await assert.rejects(() => selected(ctx, id));
  if (process.platform !== 'win32') {
    await fs.rename(f, path.join(root, 'old.md'));
    await fs.symlink(path.join(root, 'old.md'), f);
    await assert.rejects(() => bytes(ctx, f));
  }
});
test('原子覆盖保护，写入冲突另存建议，不覆盖手写文本', async (t) => {
  const { ctx } = await temp(t);
  const dir = await ctx.dir('91 本地动态');
  assert.equal(await generated(ctx, '91 本地动态', '概览', 'one'), 'written');
  assert.equal(await generated(ctx, '91 本地动态', '概览', 'one'), 'unchanged');
  await fs.writeFile(path.join(dir, '概览.md'), 'by hand');
  assert.equal(await generated(ctx, '91 本地动态', '概览', 'two'), 'conflict');
  assert.equal(await fs.readFile(path.join(dir, '概览.md'), 'utf8'), 'by hand');
  await locked(ctx, async () => assert.rejects(() => locked(ctx, async () => {})));
  await assert.rejects(() => atomic(path.join(dir, '概览.md'), 'oops', { exclusive: true }));
});
test('定时更新的单轮逻辑可重复运行，空差异无重复笔记，移除不删除原件', async (t) => {
  const { ctx, docs } = await temp(t);
  const f = path.join(docs, '报告.md');
  await fs.writeFile(f, '项目复盘');
  const first = await sync(ctx);
  assert.equal(first.added, 1);
  const before = (await library(ctx)).notes.length;
  assert.equal((await sync(ctx)).added, 0);
  assert.equal((await library(ctx)).notes.length, before);
  await fs.appendFile(f, ' 记录变化');
  assert.equal((await sync(ctx)).changed, 1);
  await fs.rename(f, path.join(docs, '改名.md'));
  assert.equal((await sync(ctx)).missing, 1);
  assert.equal(await fs.readFile(path.join(docs, '改名.md'), 'utf8'), '项目复盘 记录变化');
  ctx.cfg.roots = [path.join(docs, 'gone')];
  assert((await sync(ctx)).errors.length > 0);
  assert.equal((await ctx.load('inventory')).entries.length, 1);
});
test('本地 Git 只读记录指定仓库和匹配作者，重复扫描幂等', async (t) => {
  const { ctx, docs } = await temp(t);
  const git = (...args) =>
    execFileSync(
      'git',
      ['-C', docs, '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
      { stdio: 'ignore' },
    );
  git('init', '-b', 'main');
  git('config', 'user.name', 'Fiction');
  git('config', 'user.email', 'owner@example.org');
  git('commit', '--allow-empty', '-m', '整理文档');
  git('commit', '--allow-empty', '--author=Other <other@example.org>', '-m', '其他贡献');
  ctx.cfg.gitRepos = [docs];
  ctx.cfg.captureGit = true;
  ctx.cfg.authorEmails = ['owner@example.org'];
  assert.equal((await sync(ctx)).newActivity, 1);
  assert.equal((await sync(ctx)).newActivity, 0);
  const a = await ctx.load('activity');
  assert.equal(a[0].title, '整理文档');
  assert(!JSON.stringify(a).includes('@'));
});
test('GitLab 身份、分页、项目路径编码、提交去重和令牌隔离', async () => {
  const urls = [],
    cfg = { url: 'https://gitlab.example.org', projects: ['teams/docs'] };
  const mock = async (url, opts) => {
    assert.equal(opts.headers['PRIVATE-TOKEN'], 'mock-only');
    assert.equal(opts.redirect, 'error');
    urls.push(url);
    if (url.endsWith('/user')) return Response.json({ id: 8, email: 'owner@example.org' });
    assert(url.includes('teams%2Fdocs'));
    if (url.includes('merge_requests'))
      return Response.json([
        { author: { id: 8 }, id: 2, iid: 3, updated_at: '2024-05-01', title: '审阅' },
      ]);
    const second = url.includes('&page=2');
    return Response.json(
      [
        { author_email: 'owner@example.org', id: second ? 'def' : 'abc', title: '提交' },
        { author_email: 'other@example.org', id: 'ghi', title: '别人的提交' },
      ],
      { headers: { 'x-next-page': second ? '' : '2' } },
    );
  };
  const r = await gitlabActivity(cfg, '2024-01-01', { fetcher: mock, token: 'mock-only' });
  assert.equal(r.events.length, 3);
  assert.equal(urls.length, 4);
  assert(!JSON.stringify(r).includes('mock-only'));
  await assert.rejects(() => gitlabActivity(cfg, '', { fetcher: mock, token: '' }));
  await assert.rejects(() =>
    gitlabActivity({ ...cfg, url: 'http://git.example.org' }, '', { fetcher: mock, token: 'a' }),
  );
});
test('导入、去重、选材与来源变动撤回', async (t) => {
  const { ctx } = await temp(t);
  const input = { title: '第一条', text: '自选输入的公开示例', card };
  assert((await addNote(ctx, input)).created);
  assert(!(await addNote(ctx, input)).created);
  const w = await workspace(ctx);
  assert.equal(w.cards.length, 1);
  assert(!w.cards[0].selected);
  w.cards[0].selected = true;
  w.profile.name = '<img src=x>';
  const next = await saveWorkspace(ctx, w);
  assert(next.cards[0].selected);
  assert(!resumeHTML(next).includes('<img'));
  await assert.rejects(() => saveWorkspace(ctx, w));
  const n = (await library(ctx)).notes[0];
  await attachCard(ctx, n, { ...card, title: '已修改' });
  const changed = await workspace(ctx);
  assert(changed.cards[0].stale);
  assert(!changed.cards[0].selected);
  assert.equal(readCard(materialBlock(card)).points[0], card.points[0]);
});
test('导入的 Word、PPT、HTML 不执行脚本，敏感字段遮盖', async () => {
  for (const [ext, entry, tag] of [
    ['docx', 'word/document.xml', 'w'],
    ['pptx', 'ppt/slides/slide1.xml', 'a'],
  ]) {
    const buf = zipSync({
      [entry]: strToU8('<' + tag + ':p><' + tag + ':t>导入测试</' + tag + ':t></' + tag + ':p>'),
    });
    assert.equal((await extract('example.' + ext, buf)).text, '导入测试');
  }
  const html = Buffer.from('<p>正文</p><script>alert(1)</script>');
  assert.equal((await extract('a.html', html)).text, '正文');
  assert(!clean('a@example.org').includes('@'));
  assert(!clean('password=private').includes('private'));
});
test('Codex 只接收预览文字，未确认拒绝调用，校验输出类型', async () => {
  assert(!promptFor('jobs', 'short resume owner@example.org').includes('@'));
  await assert.rejects(() => codex('jobs', 'no permission'));
  assert.throws(() => validateResult({ title: 'X' }));
  assert.throws(() => promptFor('unsafe', 'x'));
  assert.equal(
    validateResult({
      title: '青藤',
      summary: '正文',
      category: '创作',
      points: [],
      keywords: [],
      warnings: [],
    }).title,
    '青藤',
  );
});
test('招聘解析支持常见卡片、JSON-LD、CSV、纯文本和筛选依据', async () => {
  const jd = {
    title: 'AI 工程师',
    company: '青林',
    city: '杭州',
    description: '开发 Python 智能体与知识检索服务。',
    years: '3-5年',
    degree: '本科',
  };
  const parsed = parseJobs(
    '<script type="application/ld+json">' +
      JSON.stringify({ '@type': 'JobPosting', ...jd }) +
      '</script>',
  );
  assert.equal(parsed[0].city, '杭州');
  assert.equal(
    parseJobs('岗位,公司,城市,经验,学历,职位描述\n产品研发,青林,杭州,3年,本科,"负责平台,服务交付"')
      .length,
    1,
  );
  assert.equal(parseJobs('AI 开发 | 青林 | 上海 | 3-5年 | 本科\n负责智能体交付').length, 1);
  const html =
    '<ul class="job-list"><li><h3>数据工程师</h3><span class="company-name">青林</span><p>Java 开发与上线</p>3-5年 本科</li></ul>';
  assert.equal(parseJobs(html)[0].company, '青林');
  const ranked = matchJobs(parsed, { years: 3, degree: '硕士', cities: '' }, [{ ...card, id: 'one' }]);
  assert.equal(ranked[0].group, '优先核对');
  assert.equal(ranked[0].proof.Python[0].id, 'one');
  const bad = matchJobs(parsed, { years: 0, degree: '大专', cities: '广州' }, [])[0];
  assert.equal(bad.failed.length, 3);
  assert.equal(bad.matches.length, 0);
  assert.deepEqual(yearsRange('3–5年'), [3, 5]);
  assert.deepEqual(yearsRange('2年以内'), [0, 2]);
});
test('公开访问拒绝隐私路径、未允许域、robots 拒绝与验证页', async () => {
  assert.throws(() => jobUrl('https://zhipin.com.bad.test/path'));
  assert.throws(() => jobUrl('https://maimai.cn/account'));
  const fake = async (u) =>
    u.pathname === '/robots.txt'
      ? { code: 200, text: 'User-agent: *\nAllow: /' }
      : { code: 200, text: '<html>请完成验证</html>', mime: 'text/html' };
  await assert.rejects(() => crawl('https://www.zhipin.com/job_detail/123', [], fake), /验证/);
  await assert.rejects(
    () =>
      crawl('https://maimai.cn/n/job/geo/test', [], async () => ({
        code: 200,
        text: 'User-agent: *\nDisallow: /',
      })),
    /限制/,
  );
  await assert.rejects(() => publicArticle('https://creator.xiaohongshu.com/note', fake));
  const article = await publicArticle('https://zhuanlan.zhihu.com/p/demo', async (u) =>
    u.pathname === '/robots.txt'
      ? { code: 404 }
      : {
          code: 200,
          text: '<title>读书</title><article>选择一份公开文章作为信息来源，整理重要项目与关键决策。</article>',
          mime: 'text/html',
        },
  );
  assert.equal(article.title, '读书');
});
test('本机接口拒绝无会话、跨域和非白名单资源', async (t) => {
  const { ctx } = await temp(t);
  const app = await createApp(ctx, { port: 0, timers: false });
  t.after(() => app.close());
  const url = app.origin + '/api/state';
  const post = (headers) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: '{}',
    });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ 'X-PKB-Session': app.key, Origin: 'https://example.org' })).status, 403);
  assert.equal((await post({ 'X-PKB-Session': app.key })).status, 200);
  assert.equal((await fetch(app.origin + '/settings.json')).status, 404);
  assert.equal((await fetch(app.origin + '/')).headers.get('x-frame-options'), 'DENY');
});

test('限制遍历深度与移出扫描范围后拒绝导入', async (t) => {
  const { ctx, docs } = await temp(t);
  await fs.mkdir(path.join(docs, '子目录'));
  await fs.writeFile(path.join(docs, '子目录', '示例.md'), '人工核对');
  assert.equal((await inventory(ctx, [docs], { maxDepth: 0 })).entries.length, 0);
  const r = await inventory(ctx, [docs], { maxDepth: 1 });
  assert.equal(r.entries.length, 1);
  await ctx.save('inventory', r);
  ctx.cfg.roots = [];
  await assert.rejects(() => selected(ctx, r.entries[0].id), /范围/);
});
test('完整简历分段、显式选入、重复不改写、保存前预检', async (t) => {
  const { ctx } = await temp(t);
  const example =
    '姓名：示例\n邮箱：demo@example.org\n## 工作经历\n云端图书社 | 软件开发 2021.06 - 2022.07\n- 开发借阅服务\n## 项目经历\n### 社区索引\n负责条码查询。\n### 新书推荐\n为阅读社区增加互动功能。\n专业技能\nPython 与数据库';
  const { drafts, skipped } = splitResume(example);
  assert.equal(skipped, 2);
  assert.equal(drafts.length, 4);
  assert(!JSON.stringify(drafts).includes('@'));
  assert.equal(drafts[0].time, '2021.06 - 2022.07');
  assert.equal(drafts[0].subtitle, '软件开发');
  assert.equal(drafts[1].title, '社区索引');
  assert.equal(drafts[3].section, '专业技能');
  assert.throws(() => splitResume('不含标题的材料'));
  await assert.rejects(() => importSections(ctx, { items: [drafts[0], { ...drafts[1], points: [] }] }));
  assert.equal((await library(ctx)).notes.length, 0);
  const input = {
    items: drafts,
    title: '我的简历',
    include: true,
    revision: (await workspace(ctx)).revision,
  };
  assert.equal((await importSections(ctx, input)).created, 4);
  const after = await workspace(ctx);
  assert.equal(after.cards.filter((c) => c.selected).length, 4);
  assert.equal((await importSections(ctx, { ...input, include: false })).duplicates, 4);
  await assert.rejects(() => importSections(ctx, input), /工作台已更新/);
});

test('只记录公开 GitHub 仓库，分页保留 Fork，不自动生成个人贡献', async (t) => {
  const { ctx } = await temp(t);
  assert.throws(() => account('https://example.org/users/x'));
  assert.throws(() => account('https://github.com/test?token=sample'));
  const row = (i) => ({
    name: 'repo-' + i,
    owner: { login: 'Sample' },
    private: false,
    fork: i % 2 === 0,
  });
  let requests = 0;
  const data = await publicRepos('https://github.com/Sample/', async (url, opts) => {
    requests++;
    assert.equal(new URL(url).hostname, 'api.github.com');
    assert.equal(opts.headers.Authorization, undefined);
    if (requests === 1) return Response.json(Array.from({ length: 100 }, (_, i) => row(i)));
    return Response.json([row(99), row(100), { ...row(101), private: true }]);
  });
  assert.equal(requests, 2);
  assert.equal(data.count, 101);
  assert.equal(data.forks, 51);
  assert.equal((await saveRepos(ctx, data)).result, 'written');
  assert.equal((await saveRepos(ctx, data)).result, 'unchanged');
  const w = await workspace(ctx);
  assert.equal(w.notes.length, 1);
  assert.equal(w.cards.length, 0);
  await assert.rejects(
    () => publicRepos('sample', async () => new Response('', { status: 403 })),
    /限流/,
  );
});

test('多方向简历能切换和恢复，跳过过时证据，联系方式沿用当前设置', async (t) => {
  const { ctx } = await temp(t);
  for (const title of ['版本一', '版本二'])
    await addNote(ctx, { title, text: title + '的贡献', card: { ...card, title } });
  const w = await workspace(ctx);
  w.cards.forEach((c) => (c.selected = true));
  w.profile.email = 'owner@example.org';
  w.profile.role = '数据应用';
  const original = await saveWorkspace(ctx, w);
  const first = await changeVersion(ctx, 'save', { name: '首次', revision: original.revision });
  await assert.rejects(
    () => changeVersion(ctx, 'save', { name: '首次', revision: original.revision }),
    /使用/,
  );
  assert(!JSON.stringify(await ctx.load('versions')).includes('@'));
  original.profile.role = '前端';
  original.profile.email = 'next@example.org';
  original.cards.forEach((c) => (c.selected = false));
  const updated = await saveWorkspace(ctx, original);
  const note = (await library(ctx)).notes[0];
  await attachCard(ctx, note, { ...card, title: '更新了的事实' });
  assert.equal((await versions(ctx)).items[0].changed, 1);
  const result = await changeVersion(ctx, 'use', { id: first.id, revision: updated.revision });
  assert.equal(result.skipped, 1);
  const after = await workspace(ctx);
  assert.equal(after.profile.role, '数据应用');
  assert.equal(after.profile.email, 'next@example.org');
  assert.equal(after.cards.filter((c) => c.selected).length, 1);
  await changeVersion(ctx, 'use', { id: (await versions(ctx)).previous.id, revision: after.revision });
  const final = await workspace(ctx);
  assert.equal(final.profile.role, '前端');
  assert(!final.cards.some((c) => c.selected));
  await changeVersion(ctx, 'remove', { id: first.id, revision: final.revision });
  assert.equal((await versions(ctx)).items.length, 0);
});

test('缺失的职位正文与失效的岗位不会进入优先列表', () => {
  const jd = normalizeJob({
    title: '工程师',
    company: '云朵科技',
    description: '使用 Python 开发知识检索智能体',
    years: '3–5年',
    degree: '本科',
    待核原因: '仅有列表摘要',
  });
  const profile = { years: 3, degree: '硕士', cities: '不限城市' };
  assert.equal(matchJobs([jd], profile, [card])[0].group, '信息待核');
  assert.equal(matchJobs([{ ...jd, validThrough: '2000-01-01' }], profile, [card])[0].group, '不在范围');
});

test('空库到导览、画像与来源清单，保持相对链接、引用边界与手写版本', async (t) => {
  const { ctx } = await temp(t);
  const first = await organize(ctx);
  assert.equal(first.count, 0);
  assert.equal((await library(ctx)).notes.length, 3);
  await addNote(ctx, { title: '项目（社区）', text: '构建社区查询能力', card });
  await addNote(ctx, { title: '待核课堂', text: '这个内容没有入选。' });
  const w = await workspace(ctx);
  w.profile.email = 'demo@example.org';
  w.cards[0].selected = true;
  await saveWorkspace(ctx, w);
  const result = await organize(ctx);
  assert.equal(result.count, 2);
  assert.equal(result.selected, 1);
  const next = await organize(ctx);
  assert(Object.values(next.results).every((x) => x === 'unchanged'));
  const dest = path.join(ctx.vault, '01 个人画像', '求职画像草稿.md');
  const text = await fs.readFile(dest, 'utf8');
  assert(!text.includes('待核课堂'));
  assert(!text.includes('@'));
  assert(text.includes('Python'));
  const link = text.match(/\[青柠索引\]\(([^)]+)\)/)[1];
  assert((await fs.stat(path.resolve(path.dirname(dest), decodeURIComponent(link)))).isFile());
  await fs.writeFile(dest, '人工维护的画像');
  assert.equal((await organize(ctx)).results.profile, 'conflict');
  assert.equal(await fs.readFile(dest, 'utf8'), '人工维护的画像');
  assert.equal((await organize(ctx)).count, 2);
});

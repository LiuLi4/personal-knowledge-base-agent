import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { context, ROOT } from '../lib/base.mjs';
import { createReach, reachRequest } from '../lib/reach.mjs';
import { nativeReach, exaResults, jinaResult } from '../lib/reach-native.mjs';
import { reachFiles, reachRuntime, reachVersion } from '../lib/reach-runtime.mjs';
import { createApp } from '../lib/server.mjs';
import { normalizeJob } from '../lib/jobs.mjs';
import { library, safeUrl } from '../lib/knowledge.mjs';

const url = 'https://careers.tencent.com/jobdesc.html?postId=1200188800999000222';
const search = { scope: 'tencent', mode: 'search', value: '全栈开发工程师', limit: 3 };
const item = {
  url,
  title: '全栈开发工程师',
  author: '招聘团队',
  text: '负责企业知识检索，使用 Python 和 SQL。',
};
function fixture(items = [item], options = {}) {
  const calls = [],
    checks = [];
  const reach = createReach({
    check: async (u) => checks.push(u.href),
    runtime: {
      status: async () => ({ runtime: 'native', version: reachVersion }),
      query: async (req) => {
        calls.push(req);
        return { items };
      },
    },
    ...options,
  });
  return { reach, calls, checks };
}

test('Agent-Reach 内核和许可证在本机可用，探测过程不进行检索', async () => {
  for (const f of [...reachFiles, 'LICENSE', 'UPSTREAM.md'])
    assert((await fs.stat(path.join(ROOT, 'vendor/agent-reach', f))).isFile());
  const status = await reachRuntime().status();
  assert.equal(status.version, '1.6.3');
  assert(['python', 'native'].includes(status.runtime));
  if (process.env.PKB_REACH_PYTHON === 'native') assert.equal(status.runtime, 'native');
});
test('只转交公开关键词，禁止泄露凭据、路径、长数字、链接和站点指令', () => {
  assert.deepEqual(
    reachRequest({ ...search, profile: { private: 'not sent' }, notes: 'not sent' }).payload,
    { op: 'web_search', value: 'site:careers.tencent.com 全栈开发工程师', limit: 3 },
  );
  for (const value of [
    '/Users/private/file',
    'C:\\Documents',
    '~/my',
    'a@example.org',
    'site:private',
    '--secret',
    'ACCESS_TOKEN=hidden',
    '密码: example',
    '12345678901',
    'http://localhost',
    '192.168.1.2',
    '词\n语',
    '',
  ])
    assert.throws(() => reachRequest({ ...search, value }));
  for (const scope of ['toString', 'constructor', 'private', '__proto__', {}])
    assert.throws(() => reachRequest({ ...search, scope }));
  for (const limit of [0, 7, 1.2, 'x']) assert.throws(() => reachRequest({ ...search, limit }));
  assert.equal(reachRequest({ ...search, scope: 'github' }).payload.op, 'github_search');
});
test('只接受所支持站点的公开详情页，保留有效职位标识', () => {
  for (const value of [
    url,
    'https://github.com/example/test',
    'https://www.zhipin.com/job_detail/abc123.html',
    'https://maimai.cn/n/job/geo/abc123',
    'https://www.zhihu.com/question/100/answer/10',
    'https://zhuanlan.zhihu.com/p/10000',
    'https://www.xiaohongshu.com/explore/123abc123abc123abc',
    'https://www.douyin.com/video/123456789',
    'https://talent.baidu.com/jobs/detail/SOCIAL/abcd-efg',
  ])
    assert.equal(reachRequest({ mode: 'read', value }).payload.value, value);
  for (const value of [
    'http://github.com/me/repo',
    'https://evil.example/abc',
    'https://127.0.0.1/a',
    'https://github.com/user/repo',
    'https://github.com/a/b?access_token=x',
    'https://example.org@github.com/org/repo',
    'https://github.com/org/repo#anchor',
    'https://github.com/a/b/../c',
    'https://github.com:444/a/b',
    'https://www.zhihu.com/creator',
    'https://www.douyin.com/user/self',
    'https://creator.xiaohongshu.com/new/note-manager',
    url + '&session=fake',
    'https://careers.tencent.com/jobdesc.html?postId=wrong',
  ])
    assert.throws(() => reachRequest({ mode: 'read', value }));
  assert.equal(safeUrl(url + '&other=removed'), url);
  assert.equal(
    normalizeJob({ ...item, description: item.text, url: url + '&tracking=removed' }).url,
    url,
  );
  assert.equal(safeUrl('https://example.org/test?postId=123'), 'https://example.org/test');
});
test('站点过滤、去重、来源清洗、原文许可与预览超时', async () => {
  let time = 100;
  const { reach, calls, checks } = fixture(
    [
      item,
      { ...item, url: url + '&tracking=x' },
      { ...item, url: 'https://other.example/topic' },
      { ...item, url: url.replace('222', '225'), text: '先进行安全验证' },
      { ...item, url: 'https://localhost/redirect' },
      { url: 'javascript:alert(1)' },
    ],
    { now: () => time },
  );
  assert.equal(calls.length, 0);
  const r = await reach.query(search);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].canJob, true);
  assert.equal(checks.length, 0);
  const b = {
    id: r.items[0].id,
    title: '已核对',
    text: '我需要补充一份检索质量实验。',
    url: 'https://other.example/forged',
    source: '假来源',
    kind: 'note',
    card: {},
  };
  const draft = reach.draft(b).note;
  assert.equal(draft.url, url);
  assert(!draft.card);
  assert.match(reach.draft({ ...b, usage: 'ip' }).note.category, /个人 IP 选题线索/);
  assert(draft.source.includes('Agent-Reach'));
  assert.throws(() => reach.draft({ ...b, kind: 'job' }), /核对/);
  assert(reach.draft({ ...b, kind: 'job', confirmed: true }).job.reviewReason);
  assert.equal((await reach.query({ mode: 'read', value: url })).items[0].reading, true);
  assert.deepEqual(checks, [url]);
  time += 1800001;
  assert.throws(() => reach.draft(b), /过期/);
});
test('聚合页只作待核资料，拒绝冒充单个岗位', async () => {
  const { reach } = fixture([{ ...item, url: 'https://www.zhipin.com/zhaopin/abc123/' }]);
  const r = await reach.query({ ...search, scope: 'boss' });
  assert.equal(r.items[0].isListing, true);
  assert.throws(() => reach.draft({ ...r.items[0], kind: 'job', confirmed: true }), /聚合页/);
});
test('站点拒绝时不启动阅读器，限流只影响对应的检索通道', async () => {
  const { reach, calls } = fixture([item], {
    check: async () => {
      throw Error('拒绝');
    },
  });
  await assert.rejects(reach.query({ mode: 'read', value: url }), /拒绝/);
  assert.equal(calls.length, 0);
  let n = 0;
  const denied = createReach({
    runtime: {
      query: async () => {
        n++;
        return { error: 'RATE_LIMITED' };
      },
    },
  });
  await assert.rejects(denied.query(search), /限流/);
  await assert.rejects(denied.query({ ...search, scope: 'maimai' }), /限流/);
  assert.equal(n, 1);
  await assert.rejects(denied.query({ ...search, scope: 'github' }), /限流/);
  assert.equal(n, 2);
});
test('原生适配解析 Exa JSON / SSE 和 Jina 正文，过滤挑战页与限流', async () => {
  const body =
    'Title: Example\nURL: https://example.org/a\nAuthor: Desk\nPublished: 2025\nText:\nWell formed';
  const raw = JSON.stringify({ result: { content: [{ type: 'text', text: body }] } });
  for (const v of [raw, 'event: message\ndata: ' + raw + '\n\n'])
    assert.equal(exaResults(v, 1)[0].text, 'Well formed');
  assert.throws(() => exaResults('{"error":{"code":429}}', 1), /RATE_LIMITED/);
  assert.throws(() => exaResults('{"result":{}}', 1));
  assert.equal(jinaResult('Title: Page\nMarkdown Content:\nText', url)[0].text, 'Text');
  assert.throws(
    () => jinaResult('Warning: Target URL returned error 404\nMarkdown Content:\nError', url),
    /NOT_FOUND/,
  );
  assert.throws(
    () => jinaResult('Title: Just a moment...\nMarkdown Content:\nCheck', url),
    /PLATFORM_BLOCKED/,
  );
  const { payload } = reachRequest(search);
  const result = await nativeReach(payload, async (u, init) => {
    assert.equal(u, 'https://mcp.exa.ai/mcp');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(JSON.parse(init.body).params.arguments.numResults, 3);
    return new Response(raw);
  });
  assert.equal(result.items[0].author, 'Desk');
  const rate = await nativeReach(payload, async () => new Response('private failure', { status: 429 }));
  assert.deepEqual(rate, { error: 'RATE_LIMITED' });
  const gh = await nativeReach(
    { op: 'github_read', value: 'https://github.com/example/public', limit: 1 },
    async (u, init) => {
      assert(!init.headers.Authorization);
      return u.endsWith('/readme')
        ? new Response('Public README')
        : Response.json({ full_name: 'example/public', html_url: 'https://github.com/example/public' });
    },
  );
  assert.equal(gh.items[0].text, 'Public README');
});
test('服务端会话校验、明示保存、重复保护与简历隔离', async (t) => {
  const root = await fs.mkdtemp(path.join(os.homedir(), 'pkb-reach-test-'));
  const ctx = await context(root);
  const { reach, calls } = fixture();
  const app = await createApp(ctx, { port: 0, timers: false, reach });
  t.after(async () => {
    await app.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  async function post(endpoint, body, auth = true) {
    const r = await fetch(app.origin + '/api/' + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PKB-Session': auth ? app.key : 'invalid' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  }
  assert.equal((await post('reach', search, false)).status, 403);
  assert.equal(calls.length, 0);
  const r = await post('reach', search);
  const b = {
    ...r.body.items[0],
    kind: 'note',
    title: '我记录的要点',
    text: '先核对来源再引用实际要求。',
  };
  assert.equal((await library(ctx)).notes.length, 0);
  assert.equal((await post('reach-save', { ...b, id: 'forged' })).status, 400);
  assert.equal((await post('reach-save', b)).body.created, true);
  assert.equal((await post('reach-save', b)).body.created, false);
  const notes = (await library(ctx)).notes;
  assert.equal(notes.length, 1);
  assert(!notes[0].card);
  assert(notes[0].pending);
  const job = { ...b, kind: 'job', confirmed: true, company: '虚构公司' };
  assert.equal((await post('reach-save', job)).body.added, 1);
  assert.equal(
    (await post('reach-save', { ...job, text: '不要以摘要覆盖已有岗位' })).body.duplicate,
    true,
  );
  assert.equal((await ctx.load('jobs'))[0].description, job.text);
});

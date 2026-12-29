import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { context, clean } from '../lib/base.mjs';
import { attachCard, library, materialBlock } from '../lib/knowledge.mjs';
import { workspace, saveWorkspace, resumeHTML } from '../lib/resume.mjs';
import { configureNotion, pageId, notionClient } from '../lib/notion-api.mjs';
import { backupNotion } from '../lib/notion.mjs';
import { sync } from '../lib/sync.mjs';
import { createApp, overview } from '../lib/server.mjs';

const id = (n) => String(n).padStart(32, '0');
const root = id(1),
  child = id(2),
  row = id(3),
  token = 'test'.repeat(7);
const card = { title: '知识检索', section: '项目经历', points: ['完成检索和复核'] };
const result = (results, next_cursor = null) =>
  Response.json({ results, has_more: Boolean(next_cursor), next_cursor });
const childBlock = { id: child, type: 'child_page', has_children: true };
async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.homedir(), 'pkb-notion-'));
  const prev = process.env.PKB_NOTION_TOKEN;
  process.env.PKB_NOTION_TOKEN = token;
  t.after(async () => {
    if (prev === undefined) delete process.env.PKB_NOTION_TOKEN;
    else process.env.PKB_NOTION_TOKEN = prev;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const ctx = await context(dir);
  const data = {
    title: '同名项目',
    text: '测试笔记',
    rootText: '<page url="https://app.notion.com/p/' + child + '">\n同名项目\n</page>',
    blocks: [childBlock],
  };
  const calls = [];
  const options = {
    wait: async () => {},
    request: async (url, init) => {
      const { origin, pathname, searchParams } = new URL(url);
      assert.equal(origin, 'https://api.notion.com');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer ' + token);
      const [, v, kind, key, op] = pathname.split('/');
      assert.equal(v, 'v1');
      calls.push([kind, key, op]);
      const override = data.mock?.(kind, key, op, searchParams, init);
      if (override) return override;
      assert.equal(init.method, 'GET');
      if (kind === 'blocks') return result(key === root ? data.blocks : []);
      assert.equal(kind, 'pages');
      if (op === 'markdown')
        return Response.json({
          markdown: key === root ? data.rootText : data.text,
          truncated: false,
          unknown_block_ids: [],
        });
      const title = key === root ? '个人知识库' : key === child ? data.title : '同名项目';
      return Response.json({
        id: key,
        icon: { type: 'emoji', emoji: '📚' },
        properties: { Name: { type: 'title', title: [{ plain_text: title }] } },
      });
    },
  };
  await configureNotion(ctx, { page: 'https://www.notion.so/space/notes-' + root + '?v=1' }, options);
  return { ctx, data, options, calls };
}

test('限定官方页面和主机，限流遵循 Retry-After，分页不循环', async () => {
  assert.equal(pageId('https://app.notion.com/p/' + root), root);
  assert.equal(pageId('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'), 'aaaaaaaabbbbccccddddeeeeeeeeeeee');
  for (const s of [
    'https://notion.so.evil.org/' + root,
    'http://localhost/' + root,
    '../a',
    root + '?x',
  ])
    assert.throws(() => pageId(s));
  assert(!clean('ntn_' + 'x'.repeat(32)).includes('ntn_'));
  const waits = [];
  let count = 0;
  const api = notionClient(token, {
    wait: async (ms) => waits.push(ms),
    request: async () =>
      ++count === 1
        ? new Response('', { status: 429, headers: { 'Retry-After': '2' } })
        : result([], 'duplicate'),
  });
  await assert.rejects(async () => {
    for await (const _ of api.list(root)) assert.fail();
  }, /分页异常/);
  await assert.rejects(api.get('/pages/' + root, {}), /只允许查询/);
  assert(waits.includes(2000));
  assert.equal(count, 3);
});

test('备份、搜索、重命名、选材、简历与手改历史相互兼容', async (t) => {
  const { ctx, data, options } = await setup(t);
  const first = await sync(ctx, { notionOptions: options });
  assert.deepEqual(first.errors, []);
  assert.equal(first.notion.added, 2);
  const lib = await library(ctx);
  const note = lib.notes.find((n) => n.notionId === child);
  assert.equal(note.emoji, '📚');
  assert.equal(note.snippet, data.text);
  const index = lib.notes.find((n) => n.notionId === root);
  assert.match(await fs.readFile(path.join(ctx.vault, index.rel), 'utf8'), /\[📚 同名项目\]\(.*\.md\)/);
  await attachCard(ctx, note, card);
  const draft = await workspace(ctx);
  draft.cards[0].selected = true;
  await saveWorkspace(ctx, draft);
  assert.equal((await backupNotion(ctx, options)).unchanged, 2);
  data.title = '改名后';
  data.text = '新资料';
  const changed = await backupNotion(ctx, options);
  assert.equal(changed.localEdits, 0);
  assert.equal(changed.updated, 2);
  const w = await workspace(ctx);
  assert.equal(w.notes.find((n) => n.title === data.title).id, note.id);
  assert.equal(w.cards[0].selected, true);
  assert(resumeHTML(w).includes(card.points[0]));
  const file = path.join(ctx.vault, note.rel);
  const local = (await fs.readFile(file, 'utf8')).replace('新资料', '本机手改') + '选材之后仍有备注';
  await fs.writeFile(file, local);
  assert.equal((await backupNotion(ctx, options)).localEdits, 1);
  const history = ctx.file('notion-history');
  const saved = await Promise.all(
    (await fs.readdir(history)).map((f) => fs.readFile(path.join(history, f), 'utf8')),
  );
  assert(saved.includes(local));
  assert.equal((await workspace(ctx)).cards[0].selected, true);
  data.blocks = [];
  data.rootText = '移除子页';
  assert.equal((await backupNotion(ctx, options)).missing, 1);
  assert((await fs.readFile(file, 'utf8')).includes('新资料'));
  assert(!(await fs.readFile(ctx.file('settings.json'), 'utf8')).includes(token));
  assert(!JSON.stringify(await overview(ctx, {})).includes(token));
  await configureNotion(ctx, { remove: true });
  assert(!ctx.cfg.notion);
  assert.equal((await library(ctx)).notes.length, 2);
});

test('遍历折叠块、分页和数据库记录，不追踪外链和同步副本，过滤临时地址和远程简历块', async (t) => {
  const { ctx, data, calls, options } = await setup(t);
  data.mock = (kind, key, op, params, init) => {
    if (kind === 'blocks' && key === root)
      return params.has('start_cursor')
        ? result([{ type: 'child_database', id: id(5) }])
        : result(
            [
              { type: 'toggle', has_children: true, id: id(4) },
              {
                type: 'synced_block',
                id: id(7),
                has_children: true,
                synced_block: { synced_from: { block_id: id(8) } },
              },
              { type: 'link_to_page', id: id(9), has_children: true },
            ],
            'more',
          );
    if (kind === 'blocks' && key === id(4)) return result([childBlock, childBlock]);
    if (kind === 'databases') return Response.json({ data_sources: [{ id: id(6) }] });
    if (kind === 'data_sources') {
      assert.equal(init.method, 'POST');
      assert.equal(op, 'query');
      return result([{ object: 'page', id: row }]);
    }
  };
  data.text =
    materialBlock({ ...card, selected: true }) +
    '\n![图](https://example.org/a?X-Amz-Signature=private)';
  const saved = await backupNotion(ctx, options);
  assert.equal(saved.pages, 3);
  assert.equal(saved.attachments, 2);
  assert(!calls.some(([, id]) => [7, 8, 9].includes(Number(id))));
  const w = await workspace(ctx);
  assert.equal(w.cards.length, 0);
  assert.equal(new Set(w.notes.map((n) => n.rel)).size, 3);
  for (const n of w.notes)
    assert(!(await fs.readFile(path.join(ctx.vault, n.rel), 'utf8')).includes('Signature'));
});

test('权限错误、内容截断和网络异常均不覆盖上次成功备份，不泄露令牌', async (t) => {
  const { ctx, data, options } = await setup(t);
  const first = await backupNotion(ctx, options);
  data.rootText = '不应写入';
  for (const failure of [
    () => new Response(token, { status: 403 }),
    () => Response.json({ truncated: true, markdown: '截断' }),
    () => {
      throw Error(token);
    },
  ]) {
    data.mock = (_, key, op) => (key === child && op === 'markdown' ? failure() : null);
    const r = await sync(ctx, { notionOptions: options });
    assert(r.errors.length);
    assert.equal(r.notion.lastSuccess, first.lastSuccess);
    assert(!JSON.stringify(r).includes(token));
    assert(!(await library(ctx)).notes.some((n) => n.text.includes('不应写入')));
  }
});

test('拒绝备份目录软链和未认领的同名笔记', async (t) => {
  const { ctx, options } = await setup(t);
  const folder = path.join(ctx.vault, 'Notion');
  await fs.symlink(ctx.home, folder, 'junction');
  assert((await backupNotion(ctx, options)).error);
  await fs.unlink(folder);
  await fs.mkdir(folder);
  const original = path.join(folder, '个人知识库 · ' + root.slice(-12) + '.md');
  await fs.writeFile(original, '手稿');
  assert.match((await backupNotion(ctx, options)).error, /同名/);
  assert.equal(await fs.readFile(original, 'utf8'), '手稿');
});

test('仅启用 Notion 时，启动、定时更新、重新连接和断开均生效', async (t) => {
  const { ctx, data, options, calls } = await setup(t);
  let tick;
  const original = globalThis.setInterval;
  t.mock.method(globalThis, 'setInterval', (fn, delay, ...args) => {
    if (delay === 3600000) tick = fn;
    return original(fn, delay, ...args);
  });
  const app = await createApp(ctx, { port: 0, launchSync: true, notionOptions: options });
  t.after(() => app.close());
  const idle = async () => {
    for (let i = 0; i < 250 && app.busy; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert(!app.busy);
  };
  const configure = async (body) => {
    const res = await fetch(app.origin + '/api/notion-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PKB-Session': app.key },
      body: JSON.stringify(body),
    });
    assert.deepEqual(await res.json(), { ok: true });
    await idle();
  };
  await idle();
  const first = await ctx.load('sync');
  assert.equal(first.notion.added, 2);
  const count = calls.length;
  await tick();
  assert.equal(calls.length, count);
  first.notion.at = new Date(Date.now() - 3600000).toISOString();
  await ctx.save('sync', first);
  data.text = '一小时后的修改';
  await tick();
  assert.equal((await ctx.load('sync')).notion.updated, 1);
  data.text = '立即重试';
  await configure({ page: root });
  assert((await library(ctx)).notes.some((n) => n.snippet === data.text));
  await configure({ remove: true });
  assert(!ctx.cfg.notion);
  assert.equal((await library(ctx)).notes.length, 2);
});

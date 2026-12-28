import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { context, hash } from '../lib/base.mjs';
import { library, extract, materialBlock } from '../lib/knowledge.mjs';
import { workspace } from '../lib/resume.mjs';
import { organize } from '../lib/organize.mjs';
import { methodGroups, saveMethod, noteImages } from '../lib/methods.mjs';

const sample = {
  group: methodGroups[0],
  topic: '版本交付',
  title: '01 使用手册',
  text: '## 一、准备\n\n按版本提交。\n\n| 资料 | 说明 |\n| --- | --- |\n| 说明书 | 一份 |',
};
async function tmp(t) {
  const root = await fs.mkdtemp(path.join(os.homedir(), 'pkb-method-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return context(root);
}

test('方法按原文存为独立 Markdown，保持序号、表格、分类，禁止同名覆盖', async (t) => {
  const ctx = await tmp(t);
  const raw = Buffer.from(sample.text);
  assert.equal((await extract('guide.md', raw, { preserve: true })).text, sample.text);
  const r = await saveMethod(ctx, sample);
  const s = await fs.readFile(path.join(ctx.vault, r.rel), 'utf8');
  assert(s.includes(sample.text));
  assert(s.includes('分类: "软件交付"'));
  assert(!s.includes('pkb:resume'));
  await assert.rejects(saveMethod(ctx, { ...sample, text: '新正文' }), /同名/);
  assert.equal(await fs.readFile(path.join(ctx.vault, r.rel), 'utf8'), s);
  assert.equal((await workspace(ctx)).cards.length, 0);
  const lib = await library(ctx, r.id);
  assert.equal(lib.notes[0].id, r.id);
  assert.equal(lib.notes[0].rel, '09 方法库/01 软件交付/版本交付/01 使用手册.md');
  assert.equal(lib.notes[0].method, true);
  assert(lib.notes[0].markdown.includes('| 说明书 |'));
  assert(!Object.hasOwn((await workspace(ctx)).notes[0], 'markdown'));
  await organize(ctx);
  const idx = await fs.readFile(path.join(ctx.vault, '00 首页', '知识库导览.md'), 'utf8');
  assert.match(idx, /## 方法库/);
  assert.match(idx, /### 01 软件交付 \/ 版本交付/);
  assert.match(idx, /01%20使用手册\.md/);
});
test('写入拒绝跨目录、符号链接、保留名、隐藏凭据和活动嵌入', async (t) => {
  const ctx = await tmp(t);
  for (const x of [
    { group: '..' },
    { topic: '../outside' },
    { topic: 'PRN' },
    { topic: 'CON.md' },
    { topic: 'a\\b' },
    { title: 'folder/abc' },
    { title: 'NUL.txt' },
    { title: '.hidden' },
    { title: 'a:b' },
    { text: '<!-- pkb:resume {} -->' },
    { text: '![remote](https://example.org/other.png)' },
    { text: '<script>bad</script>' },
    { text: 'password: example' },
    { text: 'abc@example.com' },
    { text: '![[folder]]' },
  ]) {
    await assert.rejects(saveMethod(ctx, { ...sample, ...x }));
  }
  assert.deepEqual(await fs.readdir(ctx.vault), []);
  if (process.platform !== 'win32') {
    const root = await ctx.dir('09 方法库');
    await fs.symlink(ctx.home, path.join(root, sample.group));
    await assert.rejects(saveMethod(ctx, sample));
  }
});
test('只加载正文引用的库内图片，远程、越界、伪装图片与符号链接全部跳过', async (t) => {
  const ctx = await tmp(t);
  const dir = await ctx.dir('文件');
  const root = path.join(dir, '附件');
  await fs.mkdir(root);
  const png = Buffer.from('89504e470d0a1a0a01020304', 'hex');
  await fs.writeFile(path.join(root, 'a b.png'), png);
  await fs.writeFile(path.join(root, 'fake.png'), '<svg></svg>');
  await fs.writeFile(path.join(ctx.home, 'private.png'), png);
  if (process.platform !== 'win32')
    await fs.symlink(path.join(ctx.home, 'private.png'), path.join(root, 'bad.png'));
  await fs.link(path.join(ctx.home, 'private.png'), path.join(root, 'link.png'));
  const m =
    '---\n类型: "方法"\n---\n# 说明\n\n[原件](file:///private/file.pdf#page=1)\n' +
    [
      '附件/a%20b.png',
      '附件/fake.png',
      '附件/bad.png',
      '附件/link.png',
      '附件/../../private.png',
      'https://example.org/other.png',
      '附件/%2e%2e%2fprivate.png',
    ]
      .map((url) => '![图](' + url + ')')
      .join('\n');
  await fs.writeFile(path.join(dir, '示例.md'), m);
  const n = (await library(ctx, hash('文件/示例.md').slice(0, 20))).notes[0];
  assert(!n.markdown.includes('private/file'));
  const images = await noteImages(ctx, n);
  assert.deepEqual(Object.keys(images), ['附件/a b.png']);
  assert(images['附件/a b.png'].startsWith('data:image/png;'));
});
test('项目总览使用明确的类型、项目目录或项目选材，方法标题和 Fork 名称不会冒充项目经历', async (t) => {
  const ctx = await tmp(t);
  const projects = await ctx.dir('05 项目档案');
  await fs.writeFile(
    path.join(projects, 'A.md'),
    '---\n类型: "重点项目"\n状态: "试用中"\n---\n# 项目甲',
  );
  await fs.writeFile(path.join(projects, 'B.md'), '---\n类型: "工作项目"\n---\n# 项目乙');
  await fs.writeFile(path.join(await ctx.dir('04 个人探索'), 'C.md'), '# 实验记录');
  await fs.writeFile(
    path.join(ctx.vault, 'git.md'),
    '# GitHub 公开仓库\n\nFork 样例\n\n类型: "重点项目"',
  );
  await fs.writeFile(
    path.join(ctx.vault, 'D.md'),
    '# 项目丁\n\n' + materialBlock({ title: '项目丁', section: '项目经历', points: ['示例任务与结果'] }),
  );
  await saveMethod(ctx, { ...sample, title: '个人项目如何复盘' });
  const notes = (await library(ctx)).notes;
  assert.equal(notes.length, 6);
  assert.equal(notes.filter((n) => n.projectGroup).length, 4);
  assert.equal(notes.find((n) => n.projectGroup === '重点项目').status, '试用中');
  assert(!notes.find((n) => n.method).projectGroup);
  assert(!notes.find((n) => n.rel === 'git.md').projectGroup);
});

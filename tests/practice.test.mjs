import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { context } from '../lib/base.mjs';
import { library, savePractice, attachCard } from '../lib/knowledge.mjs';
import { workspace } from '../lib/resume.mjs';
import { appNamesFromDirectories } from '../lib/practice.mjs';
import { organize } from '../lib/organize.mjs';

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pkb-practice-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return context(root);
}
const study = {
  kind: 'study',
  stage: '阅读中',
  title: 'sample/demo',
  version: '1.1',
  url: 'https://github.com/sample/demo',
  focus: '怎样同步索引？',
  detail: '在本地阅读源码',
};

test('三类实践进入原有学习、探索与方法目录，默认不生成选材', async (t) => {
  const ctx = await temporary(t);
  const a = await savePractice(ctx, study);
  const b = await savePractice(ctx, {
    kind: 'project',
    stage: '验证中',
    title: '离线检索',
    detail: '对比检索结果',
  });
  const c = await savePractice(ctx, {
    kind: 'tool',
    stage: '常用',
    title: '演示工具',
    detail: '打开设置面板',
    shortcut: 'Cmd + K',
  });
  const { notes } = await library(ctx, a.id);
  const learn = notes.find((n) => n.id === a.id);
  assert.equal(learn.practice.section, '专业技能');
  assert.equal(learn.practice.url, study.url);
  assert.equal(learn.status, study.stage);
  assert.match(learn.markdown, /未声明贡献/);
  assert.equal(notes.find((n) => n.id === b.id).projectGroup, '个人探索');
  const tool = notes.find((n) => n.id === c.id);
  assert.equal(tool.method, true);
  assert.match(tool.text, /Cmd \+ K/);
  assert.equal((await workspace(ctx)).cards.length, 0);
  await organize(ctx);
  const index = await fs.readFile(path.join(ctx.vault, '00 首页', '知识库导览.md'), 'utf8');
  assert.match(index, /## 学习与研究[\s\S]*?### 开源学习[\s\S]*?阅读中 · 1.1/);
  assert.match(index, /## 项目与实践[\s\S]*?### 项目探索/);
  assert.match(index, /## 方法库[\s\S]*?### 07 常用软件/);
});

test('更新阶段保留旧记录、手写内容与选材，写入前备份并检测冲突', async (t) => {
  const ctx = await temporary(t);
  const { rel, id } = await savePractice(ctx, study);
  const file = path.join(ctx.vault, rel);
  const find = async () => (await library(ctx, id)).notes[0];
  const old = await find();
  await fs.appendFile(file, '\n手动补充不应消失。\n');
  const update = {
    id,
    stage: '已复现',
    version: '1.2',
    url: study.url,
    detail: '复现了最小示例',
    next: '尝试不同版本',
  };
  await assert.rejects(savePractice(ctx, { ...update, revision: old.revision }), /变化/);
  await attachCard(ctx, await find(), {
    title: '学习记录',
    points: ['本地实验'],
    section: '专业技能',
    selected: true,
  });
  const before = await find();
  const body = await fs.readFile(file, 'utf8');
  await savePractice(ctx, { ...update, revision: before.revision });
  const after = await find();
  assert.equal(after.status, update.stage);
  assert.equal(after.practice.version, '1.2');
  assert.match(after.markdown, /复现了最小示例[\s\S]*?在本地阅读源码[\s\S]*?手动补充不应消失/);
  assert.deepEqual(after.card, before.card);
  assert.equal((await workspace(ctx)).cards[0].selected, false);
  assert.equal(
    await fs.readFile(ctx.file('backups/' + id + '-' + before.revision + '.md'), 'utf8'),
    body,
  );
  await assert.rejects(savePractice(ctx, { ...update, revision: before.revision }), /变化/);
});

test('无证据的贡献、敏感信息、非 HTTPS 来源、跨类阶段、覆盖与目录链接均被阻止', async (t) => {
  const ctx = await temporary(t);
  for (const bad of [
    { stage: '已发布' },
    { kind: '../outside' },
    { detail: '<!-- pkb:resume {} -->' },
    { url: 'https://key@example.org/other' },
    { url: 'https://example.org/t?token=value' },
    { url: 'file:///etc' },
    { contribution: '声称合并' },
    { detail: 'password: example' },
  ]) {
    await assert.rejects(savePractice(ctx, { ...study, ...bad }));
  }
  await savePractice(ctx, {
    ...study,
    contribution: '修订文档',
    evidence: 'https://github.com/sample/demo/pull/1',
  });
  await assert.rejects(savePractice(ctx, study), /同名/);
  const n = (await library(ctx)).notes[0];
  assert.match(n.text, /修订文档/);
  assert.equal(n.card, null);
  if (process.platform !== 'win32') {
    await fs.symlink(ctx.home, path.join(ctx.vault, '04 个人探索'));
    await assert.rejects(
      savePractice(ctx, { kind: 'project', title: '跨目录', stage: '验证中', detail: '示例' }),
    );
  }
});

test('本机软件仅取顶层应用目录或开始菜单快捷方式的名称，不跟随链接、不缓存', async (t) => {
  const ctx = await temporary(t);
  const root = ctx.vault;
  const nested = path.join(root, 'nested');
  await fs.mkdir(nested);
  await fs.mkdir(path.join(nested, 'Hidden.app'));
  await fs.mkdir(path.join(root, 'Editor.app'));
  await fs.mkdir(path.join(root, '.Hidden.app'));
  await fs.writeFile(path.join(root, 'Bad.app'), '');
  await fs.writeFile(path.join(root, 'Tool.lnk'), '');
  await fs.writeFile(path.join(nested, 'Nested.lnk'), '');
  if (process.platform !== 'win32') {
    await fs.symlink(nested, path.join(root, 'Linked.app'));
    await fs.symlink(path.join(root, 'Tool.lnk'), path.join(root, 'Linked.lnk'));
  }
  assert.deepEqual(await appNamesFromDirectories('darwin', [root, root]), ['Editor']);
  assert.deepEqual(await appNamesFromDirectories('win32', [root]), ['Tool']);
  assert.deepEqual(await appNamesFromDirectories('linux', [root]), []);
  await fs.unlink(path.join(root, 'Tool.lnk'));
  assert.deepEqual(await appNamesFromDirectories('win32', [root]), []);
});

test('命令、缩进与长行按原文写入，拒绝凭据和鉴权片段', async (t) => {
  const ctx = await temporary(t);
  const shortcut = '  printf "a   b"\n\tprintf "~~~~"\n  # done';
  const detail = '    🧭'.repeat(480) + '\n  示例\n~~~~\n下一行';
  const record = { kind: 'tool', title: '代码工具', stage: '常用', shortcut, detail };
  for (const change of [
    { shortcut: 'curl -H "X-Token: example"' },
    { detail: 'token=example' },
    { url: 'https://example.org/#token=test' },
    { evidence: 'https://example.org/#access_token%3Dabc' },
    { url: 'https://example.org/#%74oken%3Dabc' },
  ])
    await assert.rejects(savePractice(ctx, { ...record, ...change }), /敏感|鉴权/);
  const { id } = await savePractice(ctx, record);
  const { markdown } = (await library(ctx, id)).notes[0];
  assert(markdown.includes('\n~~~~~\n' + shortcut + '\n~~~~~'));
  assert(markdown.includes('\n~~~~~\n' + detail + '\n~~~~~\n'));
  assert(!markdown.includes('\uFFFD'));
});

test('实践索引还原 Markdown 转义，兼容单引号和自定义状态', async (t) => {
  const ctx = await temporary(t);
  const { id, rel } = await savePractice(ctx, {
    ...study,
    title: 'foo_bar/ops_1',
    detail: '阅读 demo_branch 文件',
  });
  const file = path.join(ctx.vault, rel);
  const data = (await fs.readFile(file, 'utf8'))
    .replace(/^(编号|类型): "(.+)"$/gm, "$1: '$2'")
    .replace('状态: "阅读中"', "状态: '研读中'");
  await fs.writeFile(file, data);
  const n = (await library(ctx, id)).notes[0];
  assert.equal(n.title, 'foo_bar/ops_1');
  assert.equal(n.status, '研读中');
  assert.equal(n.practice.kind, 'study');
  assert.match(n.text, /阅读 demo_branch 文件/);
  assert.match(n.snippet, /demo_branch/);
  await savePractice(ctx, { id, revision: n.revision, stage: n.status, detail: '追加笔记' });
  assert.equal((await library(ctx, id)).notes[0].status, '研读中');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { catalog, knownCliPaths, localPath, folderName } from '../desktop/paths.mjs';
import { parseBinding, saveBinding, unlockBinding, describeBinding } from '../desktop/gitlab.mjs';
import { context, atomic, exists } from '../lib/base.mjs';
import { gitlabToken } from '../lib/sync.mjs';
import { createApp, overview } from '../lib/server.mjs';
import { inventory } from '../lib/inventory.mjs';
import { workspace, resumeHTML } from '../lib/resume.mjs';
import { connect } from 'node:net';
import { once } from 'node:events';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.homedir(), 'pkb-desktop-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const home = path.join(root, 'index');
  return { root, home, books: await catalog(home) };
}
test('Windows 本地盘、UNC、保留文件名和两端的原生 Codex 路径', () => {
  for (const v of ['D:\\项目 空格', 'C:/Users/示例']) assert(localPath(v, 'win32'));
  for (const v of [
    '..',
    '\\\\server\\share',
    '\\\\?\\C:\\root',
    'C:file',
    'C:\\abc:secret',
    '//network/a',
  ])
    assert(!localPath(v, 'win32'));
  for (const name of [
    '..',
    '.git',
    '../secret',
    'AUX',
    'com2.txt',
    'a:b',
    'a\\b',
    'LPT9',
    'test.',
    'a/b',
  ])
    assert.throws(() => folderName(name));
  assert.equal(folderName('开发 记录'), '开发 记录');
  const bins = knownCliPaths(
    'win32',
    'x64',
    { APPDATA: 'C:\\U\\AppData\\Roaming', Path: 'C:\\Program Files\\Codex;.;\\\\network\\bin' },
    'C:\\U',
  );
  assert(bins.includes('C:\\Program Files\\Codex\\codex.exe'));
  assert(
    bins.includes(
      'C:\\U\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe',
    ),
  );
  assert(!bins.some((b) => b.includes('network')));
  for (const arch of ['x64', 'arm64']) {
    const paths = knownCliPaths('darwin', arch, {}, '/home/dev');
    assert(paths.includes('/opt/homebrew/bin/codex'));
    assert(paths.some((s) => s.includes('darwin-' + arch + '/vendor/')));
  }
});
test('桌面端不自动创建空库，独立示例不会更改个人笔记或索引', async (t) => {
  const { root, home, books } = await fixture(t);
  assert.equal(books.initial, null);
  assert(!(await exists(path.join(home, 'Vault'))));
  const first = await books.create(root, '学习 笔记');
  await books.activate(first);
  await fs.writeFile(path.join(first.dir, '经历.md'), '# 只在此库');
  const second = await books.create(root, '其他知识库');
  assert.notEqual(first.ctx.home, second.ctx.home);
  assert.equal((await workspace(second.ctx)).notes.length, 0);
  assert.equal((await inventory(second.ctx, [root])).entries.length, 0);
  await assert.rejects(() => books.create(root, '学习 笔记'));
  await assert.rejects(() => books.create(first.dir, '嵌套'));
  assert.equal((await workspace((await books.load('demo')).ctx)).cards.length, 7);
  assert.equal((await workspace(first.ctx)).cards.length, 0);
  const again = await catalog(home);
  assert.equal((await again.load(again.initial)).dir, first.dir);
  await fs.rename(first.dir, path.join(root, '已移动'));
  await assert.rejects(() => again.load(again.initial));
  assert(!(await exists(first.dir)));
});
test('已有命令行配置、简历和版本由桌面版原位读取', async (t) => {
  const { home, root } = await fixture(t);
  const vault = path.join(root, '现有文件夹');
  await fs.mkdir(vault);
  await atomic(path.join(home, 'settings.json'), { vault });
  const old = await context(home);
  await old.save('resume', { profile: { name: '本地示例' }, cards: [] });
  const book = await catalog(home);
  const opened = await book.load(book.initial);
  assert.equal(opened.ctx.home, home);
  assert.equal((await workspace(opened.ctx)).profile.name, '本地示例');
  assert.deepEqual(await fs.readdir(vault), []);
});
test('GitLab 只对绑定实例提供令牌，切库清除临时令牌，系统存储不可用时拒绝明文回退', async (t) => {
  const { home } = await fixture(t);
  const ctx = await context(home);
  const raw = {
    url: 'https://gitlab.example.org',
    projects: 'team/project\n12\n12',
    token: 'fictional-read-credential',
  };
  for (const url of [
    'http://example.org',
    'https://name@host.test',
    'https://host.test/api/v4',
    'https://host.test/?token=x',
  ])
    assert.throws(() => parseBinding({ ...raw, url }));
  for (const projects of ['a/../../b', '/team', 'a/b//c', '../a', ''])
    assert.throws(() => parseBinding({ ...raw, projects }));
  const parsed = parseBinding(raw);
  assert.deepEqual(parsed.projects, ['team/project', '12']);
  const memory = new Map();
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    async encryptStringAsync(text) {
      memory.set('opaque', text);
      return Buffer.from('opaque');
    },
    async decryptStringAsync(bin) {
      return { result: memory.get(bin.toString()) };
    },
  };
  await saveBinding(ctx, parsed, storage);
  assert.equal(gitlabToken(ctx), raw.token);
  assert(!JSON.stringify(await overview(ctx, {})).includes(raw.token));
  assert(!JSON.stringify(await ctx.load('settings')).includes(raw.token));
  assert(!JSON.stringify(describeBinding(ctx)).includes(raw.token));
  assert.equal(gitlabToken(await context(home)), '');
  await assert.rejects(() =>
    saveBinding(ctx, { ...parsed, remember: true }, { isAsyncEncryptionAvailable: async () => false }),
  );
  await saveBinding(ctx, { ...parsed, remember: true }, storage);
  const next = await context(home);
  assert(!JSON.stringify(next.cfg).includes(raw.token));
  await unlockBinding(next, storage);
  assert.equal(gitlabToken(next), raw.token);
  next.cfg.gitlab.url = 'https://other.example.org/';
  assert(!gitlabToken(next));
  await unlockBinding(next, storage);
  assert(!gitlabToken(next));
  await saveBinding(next, null, storage);
  assert.equal((await next.load('settings')).gitlab, null);
});
test('未发送 HTTP 请求的预连接不会挂起切库或退出', { timeout: 6000 }, async (t) => {
  const { home } = await fixture(t);
  const app = await createApp(await context(home), { port: 0, timers: false });
  const socket = connect(app.server.address().port, '127.0.0.1');
  t.after(() => socket.destroy());
  await once(socket, 'connect');
  // Closing an unused preconnection can deliver FIN or RST depending on the OS.
  const disconnected = new Promise((resolve, reject) => {
    socket.on('error', (error) => {
      if (error.code !== 'ECONNRESET') reject(error);
    });
    socket.once('close', resolve);
  });
  await app.close();
  await disconnected;
  assert(!app.server.listening);
});

import { exportData, readTransfer, restoreData } from '../desktop/transfer.mjs';
import { changeVersion, versions, saveWorkspace } from '../lib/resume.mjs';
import { hash } from '../lib/base.mjs';
test('跨电脑迁入只恢复 Markdown、选材、版本和岗位，不携带设备配置、令牌、插件与索引', async (t) => {
  const { books, root } = await fixture(t);
  const demo = (await books.load('demo')).ctx;
  const w = await workspace(demo);
  w.profile.name = '测试迁移';
  w.cards[0].points = ['已编辑的中文'];
  const latest = await saveWorkspace(demo, w);
  await changeVersion(demo, 'save', { name: '跨端版', revision: latest.revision });
  await demo.save('settings', {
    roots: ['不应迁移'],
    autoScan: true,
    gitlab: { desktop: { sealed: 'not-in-export' } },
  });
  await demo.save('inventory', { entries: [{ path: '私人绝对路径' }] });
  await fs.mkdir(path.join(demo.vault, '.obsidian'));
  await fs.writeFile(path.join(demo.vault, '.obsidian', 'plugin.md'), '插件内容不应复制');
  await fs.writeFile(path.join(demo.vault, '学习记录.md'), '# 迁入测试\r\n原文不变');
  const raw = await exportData(demo);
  for (const skip of ['插件内容不应复制', '不应迁移', 'not-in-export', '私人绝对路径', root])
    assert(!raw.includes(skip));
  const target = (await books.create(root, '新电脑')).ctx;
  await restoreData(target, readTransfer(raw));
  const next = await workspace(target);
  assert.equal(next.profile.name, '测试迁移');
  assert.deepEqual(next.cards[0].points, ['已编辑的中文']);
  assert.equal(next.cards.filter((x) => x.selected).length, 7);
  assert.equal((await versions(target)).items[0].changed, 0);
  assert.equal(next.profile.standaloneProjects, false);
  assert.equal((await target.load('versions')).items[0].style.standaloneProjects, false);
  assert.equal(
    next.cards.filter((c) => c.parent?.id === next.cards.find((n) => n.section === '工作经历').id)
      .length,
    2,
  );
  assert.equal((resumeHTML(next).match(/class="project"/g) || []).length, 2);
  assert(!resumeHTML(next).includes('项目经历'));
  assert.equal((await target.load('jobs')).length, (await demo.load('jobs')).length);
  assert.deepEqual(Object.keys(target.cfg), ['vault']);
  assert.equal(
    await fs.readFile(path.join(target.vault, '学习记录.md'), 'utf8'),
    '# 迁入测试\r\n原文不变',
  );
  await assert.rejects(() => restoreData(target, readTransfer(raw)));
  assert.throws(() => readTransfer(raw.replace('测试迁移', '篡改')));
  for (const rel of [
    '../x.md',
    'C:\\temp.md',
    '/a.md',
    '.obsidian/theme.md',
    'CON.md',
    'test.txt',
    'x.md:ads.md',
    'a/../b.md',
    'demo./1.md',
    'LPT3.TXT.md',
  ]) {
    const envelope = JSON.parse(raw);
    envelope.data.notes.push({ rel, text: 'x' });
    envelope.digest = hash(JSON.stringify(envelope.data));
    assert.throws(() => readTransfer(JSON.stringify(envelope)));
  }
  const data = readTransfer(raw);
  data.notes.push({ rel: 'A.md', text: '' }, { rel: 'a.md', text: '' });
  await assert.rejects(() => restoreData(target, data), /同名/);
});

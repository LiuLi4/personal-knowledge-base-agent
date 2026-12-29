import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  screen,
  session,
  shell,
  protocol,
  safeStorage,
} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, atomic, inside, line, ROOT, safeName, dateKey, uid } from '../lib/base.mjs';
import { createApp } from '../lib/server.mjs';
import { workspace, pdfRenderer } from '../lib/resume.mjs';
import { codexStatus } from '../lib/codex.mjs';
import { catalog, cliPath, localPath } from './paths.mjs';
import { parseBinding, describeBinding, saveBinding, unlockBinding } from './gitlab.mjs';
import { exportData, readTransfer, restoreData, maxTransfer } from './transfer.mjs';
import { printResume } from './print.mjs';

const title = '个人知识库agent';
const mac = process.platform === 'darwin';
const folder = fileURLToPath(new URL('.', import.meta.url));
protocol.registerSchemesAsPrivileged([
  { scheme: 'pkbdesk', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
const welcome = 'pkbdesk://local/desktop/welcome.html';
const files = new Map(
  [
    ['desktop/welcome.html', 'text/html; charset=utf-8'],
    ['desktop/welcome.mjs', 'text/javascript'],
    ['desktop/welcome.css', 'text/css'],
    ['web/mark.svg', 'image/svg+xml'],
    ['web/theme.css', 'text/css'],
    ['node_modules/lucide/dist/umd/lucide.min.js', 'text/javascript'],
  ].map(([file, type]) => ['pkbdesk://local/' + file, [file, type]]),
);
const message = (e) => (e.code ? '无法访问所选路径，请检查本地文件和读写权限。' : line(e.message, 170));
let win,
  books,
  active,
  moving = false,
  closing = false,
  problem = '';
app.setName(title);
app.enableSandbox();
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-sync');
if (!mac) app.setAppUserModelId('io.github.pkb.agent');
function menu() {
  const send = (label, command, accelerator) => ({
    label,
    accelerator,
    click: () => win?.webContents.send('pkb:menu', command),
  });
  const sep = { type: 'separator' };
  const quit = { label: '退出' + title, role: 'quit', accelerator: 'CommandOrControl+Q' };
  const template = [
    ...(mac
      ? [
          {
            label: title,
            submenu: [
              { label: '关于' + title, role: 'about' },
              sep,
              { label: '隐藏' + title, role: 'hide' },
              { label: '隐藏其他', role: 'hideOthers' },
              { label: '全部显示', role: 'unhide' },
              sep,
              quit,
            ],
          },
        ]
      : []),
    {
      label: '文件',
      submenu: [
        send('切换知识库…', 'chooser', 'CommandOrControl+O'),
        send('在' + (mac ? '访达' : '资源管理器') + '中显示', 'folder', 'CommandOrControl+Shift+O'),
        sep,
        send('添加材料…', 'import', 'CommandOrControl+N'),
        send('保存简历 PDF…', 'download', 'CommandOrControl+Shift+S'),
        sep,
        send('本机设置…', 'desktop', 'CommandOrControl+,'),
        ...(mac ? [] : [sep, quit]),
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        sep,
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' },
      ],
    },
    {
      label: '工作区',
      submenu: [
        ...['简历工作台', '知识库', '岗位探索', '个人 IP', '资料同步', '公开检索'].map((l, i) =>
          send(l, 'view-' + i, 'CommandOrControl+' + (i + 1)),
        ),
        sep,
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大界面' },
        { role: 'zoomOut', label: '缩小界面' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { label: '最小化', role: 'minimize' },
        { label: '全屏', role: 'togglefullscreen' },
        { label: '关闭窗口', role: 'close' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        send('使用说明', 'help', 'F1'),
        ...(!mac ? [{ label: '关于' + title, role: 'about' }] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function stop() {
  const old = active;
  active = null;
  if (old) await old.service.close();
}
function currentUrl(url) {
  return !!active && url === active.service.origin + '/';
}
function trusted(event) {
  return (
    win &&
    !win.isDestroyed() &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    (event.senderFrame.url === welcome || currentUrl(event.senderFrame.url))
  );
}
async function chooser(error = '') {
  await stop();
  problem = error;
  await win.loadURL(welcome);
  win.setTitle(title + ' · 选择知识库');
  win.webContents.navigationHistory.clear();
}
async function launch(entry) {
  await unlockBinding(entry.ctx, safeStorage);
  const renderer = pdfRenderer(printResume);
  const service = await createApp(entry.ctx, { port: 0, renderer, launchSync: true });
  active = { ...entry, service, renderer };
  try {
    await books.activate(entry);
    await win.loadURL(service.url);
    win.setTitle(entry.name + ' · ' + title);
    win.webContents.navigationHistory.clear();
    problem = '';
  } catch (e) {
    await stop();
    throw e;
  }
}
async function exportTransfer() {
  const confirm = await dialog.showMessageBox(win, {
    type: 'warning',
    message: '导出当前库的本地迁移文件？',
    detail:
      '文件包含可索引的 Markdown 原文、个人信息、简历版本和岗位记录，使用明文保存。附件、插件、扫描索引、同步配置和令牌不会导出。请保存在私有位置，只在自己的设备间传递。',
    buttons: ['选择保存位置', '取消'],
    defaultId: 1,
    cancelId: 1,
  });
  if (confirm.response !== 0) return false;
  const out = await dialog.showSaveDialog(win, {
    title: '导出本地迁移文件',
    defaultPath: path.join(app.getPath('downloads'), safeName(active.name) + '-' + dateKey() + '.pkb'),
    filters: [{ name: '知识库迁移文件', extensions: ['pkb'] }],
    properties: ['createDirectory', 'dontAddToRecent'],
  });
  if (out.canceled) return false;
  assert(localPath(out.filePath) && /\.pkb$/i.test(out.filePath), '请选择本地 .pkb 文件');
  const parent = await fs.realpath(path.dirname(out.filePath));
  assert(
    !inside(active.dir, parent) && !inside(books.home, parent) && !inside(ROOT, parent),
    '请保存到知识库和应用目录之外',
  );
  const file = await exportData(active.ctx);
  try {
    await atomic(path.join(parent, path.basename(out.filePath)), file, { exclusive: true });
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('该文件已存在，请使用其他名称');
    throw e;
  }
  return true;
}
async function restoreTransfer() {
  const picked = await dialog.showOpenDialog(win, {
    title: '选择自己导出的迁移文件',
    properties: ['openFile', 'dontAddToRecent'],
    filters: [{ name: '知识库迁移文件', extensions: ['pkb'] }],
  });
  if (picked.canceled) return;
  const file = picked.filePaths[0];
  assert(localPath(file) && /\.pkb$/i.test(file), '请使用本地迁移文件');
  const stat = await fs.lstat(file);
  assert(stat.isFile() && stat.size <= maxTransfer, '迁移文件无法读取或超过 64 MB');
  const data = readTransfer(await fs.readFile(file, 'utf8'));
  const confirm = await dialog.showMessageBox(win, {
    type: 'question',
    message: '在新文件夹中恢复知识库？',
    detail: `共 ${data.notes.length} 篇 Markdown、${data.versions.items.length} 个简历版本、${data.jobs.length} 条岗位。仅导入你信任的文件。不会更改已有知识库，也不会启用自动盘点。`,
    buttons: ['选择恢复位置', '取消'],
    defaultId: 1,
    cancelId: 1,
  });
  if (confirm.response !== 0) return;
  const location = await dialog.showOpenDialog(win, {
    title: '选择存放新知识库的位置',
    properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
  });
  if (location.canceled) return;
  const entry = await books.create(
    location.filePaths[0],
    '迁入的知识库-' + dateKey() + '-' + uid().slice(0, 5),
  );
  await restoreData(entry.ctx, data);
  return entry;
}
async function choose({ type, id }) {
  if (type === 'restore') return restoreTransfer();
  if (type === 'open' || type === 'create') {
    const create = type === 'create';
    const result = await dialog.showOpenDialog(win, {
      title: create ? '选择新知识库的上级文件夹' : '打开已有 Markdown 知识库',
      message: create ? '将在所选位置创建独立文件夹' : '请选择笔记所在的文件夹，保留原有目录结构',
      buttonLabel: create ? '在此新建' : '打开知识库',
      properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
    });
    if (result.canceled) return;
    const dir = result.filePaths[0];
    return create ? books.create(dir, id) : books.open(dir);
  }
  assert(type === 'recent' || type === 'demo', '请选择有效的知识库');
  return books.load(type === 'demo' ? 'demo' : id);
}
async function openLink(raw) {
  assert(typeof raw === 'string' && raw.length < 6000, '链接无效');
  const url = new URL(raw);
  if (url.protocol === 'obsidian:') {
    const file = url.searchParams.get('path');
    assert(
      localPath(file) && /\.md$/i.test(file) && inside(active.ctx.vault, file),
      '只允许打开当前库的 Markdown',
    );
    const real = await fs.realpath(file);
    assert(
      inside(active.ctx.vault, real) && /\.md$/i.test(real) && (await fs.lstat(real)).isFile(),
      '请确认笔记仍在当前库内',
    );
    await shell.openExternal('obsidian://open?path=' + encodeURIComponent(real));
    return;
  }
  assert(
    url.protocol === 'https:' && url.hostname && !url.username && !url.password,
    '仅支持 HTTPS 链接',
  );
  const result = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['在浏览器打开', '取消'],
    defaultId: 1,
    cancelId: 1,
    message: '离开本机工作台并打开 ' + url.hostname + '？',
    detail: url.href.slice(0, 480),
  });
  if (result.response === 0) await shell.openExternal(url.href);
}
async function savePDF(id) {
  const w = await workspace(active.ctx);
  assert(
    w.cards.some((x) => x.selected && !x.stale),
    '请先选择简历材料',
  );
  const result = await active.renderer.get(w);
  assert(result.id === id, '简历内容已变更，请刷新预览后重新导出');
  const choice = await dialog.showSaveDialog(win, {
    title: '保存简历 PDF',
    defaultPath: path.join(
      app.getPath('downloads'),
      safeName(w.profile.name || '个人') + '-求职简历.pdf',
    ),
    filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    properties: ['createDirectory', 'showOverwriteConfirmation', 'dontAddToRecent'],
  });
  if (choice.canceled) return false;
  const dest = choice.filePath;
  assert(localPath(dest) && /\.pdf$/i.test(dest), '请使用 .pdf 扩展名并选择本地文件夹');
  const parent = await fs.realpath(path.dirname(dest));
  assert(!inside(ROOT, parent) && !inside(books.home, parent), '请在应用和私有索引之外保存文件');
  await atomic(path.join(parent, path.basename(dest)), result.buffer);
  return true;
}
async function chooseCli() {
  const choice = await dialog.showOpenDialog(win, {
    title: '选择本机已安装的 Codex 可执行文件',
    message: '仅选择你信任的 Codex CLI。应用会运行该文件检查版本。',
    properties: ['openFile', 'showHiddenFiles', 'dontAddToRecent'],
    ...(!mac ? { filters: [{ name: 'Codex CLI', extensions: ['exe'] }] } : {}),
  });
  if (choice.canceled) return null;
  const selected = choice.filePaths[0];
  const real = await cliPath(selected);
  assert(real, '请选择名为 codex 或 codex.exe 的原生可执行文件');
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    message: '信任这个 Codex CLI？',
    detail: real + '\n将运行 --version 进行检测。只有逐次确认后才会发送模型请求。',
    buttons: ['信任并检测', '取消'],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return null;
  const status = await codexStatus(real);
  assert(status.available && /codex/i.test(status.version), '未识别到 Codex CLI，请检查文件与版本');
  await books.setCli(selected);
  process.env.PKB_CODEX_BIN = real;
  return active.service.refreshModel();
}
async function invoke(event, action, arg) {
  assert(trusted(event), '请在应用内进行操作');
  if (action === 'info')
    return {
      version: app.isPackaged ? app.getVersion() : '开发版',
      platform: mac ? 'macOS' : 'Windows',
      arch: process.arch,
      ...(active
        ? {
            name: active.name,
            dir: active.dir,
            gitlab: describeBinding(active.ctx),
            demo: !!active.demo,
            cli: process.env.PKB_CODEX_BIN || '',
          }
        : { recent: books.list(), problem }),
    };
  assert(!moving && !closing, '上一项操作正在进行中');
  moving = true;
  try {
    if (action === 'open') {
      assert(!active && event.senderFrame.url === welcome, '请先切换知识库');
      const next = await choose(arg);
      if (next) await launch(next);
      return;
    }
    assert(active && currentUrl(event.senderFrame.url), '请先打开知识库');
    switch (action) {
      case 'chooser':
        assert(!active.service.busy, '正在同步或整理材料，请稍后切换');
        return await chooser();
      case 'roots': {
        const res = await dialog.showOpenDialog(win, {
          title: '选择允许盘点的本地目录',
          properties: ['openDirectory', 'multiSelections', 'dontAddToRecent'],
        });
        if (res.canceled) return [];
        assert(
          res.filePaths.every((s) => localPath(s)),
          '只支持本地目录',
        );
        return res.filePaths;
      }
      case 'gitlab': {
        assert(!active.service.busy, '请在同步完成后更新连接');
        const values = arg?.remove === true ? null : parseBinding(arg);
        const answer = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: [values ? '确认连接' : '断开连接', '取消'],
          defaultId: 1,
          cancelId: 1,
          message: values ? '确认你信任此 GitLab 实例？' : '断开本库的 GitLab 连接？',
          detail: values
            ? values.url +
              '\n' +
              values.projects.length +
              ' 个项目。同步时会把你填写的令牌发送到以上地址。\n' +
              (values.remember ? '令牌经系统加密后保存在这台电脑。' : '令牌仅在当前知识库打开期间有效。')
            : '将移除实例设置和已保存的访问令牌。保留既有活动和笔记。',
        });
        if (answer.response !== 0) return null;
        const updated = await saveBinding(active.ctx, values, safeStorage);
        active.service.schedule();
        return updated;
      }
      case 'cli':
        return await chooseCli();
      case 'folder':
        assert(
          (await fs.lstat(active.dir)).isDirectory() && !(await shell.openPath(active.dir)),
          '未能打开文件夹',
        );
        return;
      case 'link':
        return await openLink(arg);
      case 'save':
        return await savePDF(arg);
      case 'transfer':
        return await exportTransfer();
      default:
        throw Error('未知操作');
    }
  } finally {
    moving = false;
  }
}
async function start() {
  books = await catalog();
  const selected = process.env.PKB_CODEX_BIN || books.prefs.codex;
  const bin = await cliPath(selected);
  if (bin) process.env.PKB_CODEX_BIN = bin;
  else delete process.env.PKB_CODEX_BIN;
  const dirs = mac
    ? ['/opt/homebrew/bin', '/usr/local/bin']
    : ['ProgramFiles', 'LOCALAPPDATA']
        .filter((k) => process.env[k])
        .map((k) => path.join(process.env[k], k === 'LOCALAPPDATA' ? 'Programs' : '', 'Git', 'cmd'));
  process.env.PATH = [
    ...(process.env.PATH || '').split(path.delimiter).filter((s) => localPath(s)),
    ...dirs,
  ].join(path.delimiter);
  const ui = session.fromPartition('pkb-ui', { cache: false });
  ui.protocol.handle('pkbdesk', async (request) => {
    const asset = files.get(request.url);
    if (!asset || request.method !== 'GET') return new Response(null, { status: 404 });
    const [rel, mime] = asset;
    return new Response(await fs.readFile(path.join(ROOT, rel)), {
      headers: {
        'Content-Type': mime,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  });
  ui.setPermissionCheckHandler(() => false);
  ui.setPermissionRequestHandler((_sender, _what, reply) => reply(false));
  ui.on('will-download', (event) => event.preventDefault());
  ui.webRequest.onBeforeRequest(({ url }, done) => {
    const ok =
      files.has(url) ||
      (active &&
        (url.startsWith(active.service.origin + '/') ||
          url.startsWith('blob:' + active.service.origin + '/')));
    done({ cancel: !ok });
  });
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    title,
    show: false,
    width: Math.min(width, 1472),
    height: Math.min(height, 960),
    minWidth: Math.min(width, 980),
    minHeight: Math.min(height, 630),
    backgroundColor: '#f6f9f8',
    webPreferences: {
      session: ui,
      preload: path.join(folder, 'preload.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged,
      navigateOnDragDrop: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.webContents.on('will-prevent-unload', (e) => {
    const i = dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: '还有未保存的修改，确定要离开吗？',
      buttons: ['继续编辑', '放弃修改'],
      defaultId: 0,
      cancelId: 0,
    });
    if (i === 1) e.preventDefault();
  });
  win.webContents.on('page-title-updated', (e) => e.preventDefault());
  win.on('closed', () => {
    win = null;
    closing = true;
    stop().finally(() => app.quit());
  });
  ipcMain.handle('pkb:desktop', async (e, action, arg) => {
    try {
      return { ok: true, value: await invoke(e, action, arg) };
    } catch (err) {
      return { ok: false, error: message(err) };
    }
  });
  menu();
  if (books.initial) {
    try {
      await launch(await books.load(books.initial));
    } catch {
      await chooser('上次的知识库暂时无法打开。请检查磁盘连接和权限，或选择其他本地库。');
    }
  } else await chooser();
  win.show();
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
  app.on('window-all-closed', () => {});
  app.on('before-quit', (event) => {
    if (win && !closing) {
      event.preventDefault();
      win.close();
    }
  });
  app
    .whenReady()
    .then(start)
    .catch(async (e) => {
      if (app.isPackaged) dialog.showErrorBox(title, '桌面版未能启动。' + message(e));
      else console.error(e);
      closing = true;
      await stop().catch(() => {});
      app.exit(1);
    });
}

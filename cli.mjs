#!/usr/bin/env node
import { parseArgs } from 'node:util';
import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import {
  atomic,
  context,
  expand,
  assert,
  exists,
  locked,
  uid,
  hash,
  ROOT,
  inside,
  realDir,
} from './lib/base.mjs';
import { configureNotion } from './lib/notion-api.mjs';
import { sync } from './lib/sync.mjs';
import { bytes, allowedRoot } from './lib/inventory.mjs';
import { addNote, extract, suggest } from './lib/knowledge.mjs';
import { codexStatus } from './lib/codex.mjs';
import { workspace, renderPDF, openBrowser } from './lib/resume.mjs';
import { createApp, saveJobs } from './lib/server.mjs';
import { parseJobs, crawl, matchJobs } from './lib/jobs.mjs';
import { publicRepos, saveRepos } from './lib/github.mjs';
import { organize } from './lib/organize.mjs';
import { demo } from './examples/demo.mjs';

process.umask(0o077);
const help = `个人知识库agent · 本地工作台
  npm start                            启动工作台并在本机打开
  npm run demo                         独立的虚构演示
  node cli.mjs init --vault <目录>     连接独立笔记目录
  node cli.mjs scan <目录...>          设置元数据范围，盘点并在应用运行期间定时更新
  node cli.mjs import <文件>           选择一份文件，去除常见敏感字段后存为待核 Markdown
  node cli.mjs sync                    立即更新已选范围、Git、GitLab 和 Notion
  node cli.mjs notion <页面链接或ID>   用 PKB_NOTION_TOKEN 绑定只读备份
  node cli.mjs notion-off              断开 Notion，保留已有备份
  node cli.mjs watch                   只启动前台定时进程，按 Ctrl+C 结束
  node cli.mjs github <用户名>         查询并记录公开仓库，包括全部可见 Fork
  node cli.mjs gitlab <HTTPS地址> <项目ID或组/项目...>  仅绑定，令牌从 PKB_GITLAB_TOKEN 读取
  node cli.mjs gitlab-off              移除 GitLab 来源配置
  node cli.mjs jobs <网址或本机文件>   抓取一页公开职位或导入 CSV/JSON/文本/HTML
  node cli.mjs export [新文件.pdf] [--one-page]  导出当前选材，可选一页排版，不覆盖现有文件
  node cli.mjs organize                在私有库生成导览、求职画像草稿和来源清单
  node cli.mjs doctor                  检查依赖和连接状态
  通用选项 --home <独占私有目录>  --port <端口>  --no-open  --interval <5–1440 分钟>`;
function open(url) {
  const tool =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const p = spawn(tool, args, { stdio: 'ignore', detached: true, shell: false });
  p.on('error', () => console.warn('请在浏览器中打开终端给出的本机地址。'));
  p.unref();
}
async function main() {
  const {
    values: v,
    positionals: [cmd = 'serve', ...args],
  } = parseArgs({
    allowPositionals: true,
    options: {
      home: { type: 'string' },
      vault: { type: 'string' },
      port: { type: 'string' },
      interval: { type: 'string' },
      'one-page': { type: 'boolean' },
      'no-open': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (cmd === 'help' || v.help) return console.log(help);
  const home = expand(
    cmd === 'demo'
      ? path.join(expand(v.home || process.env.PKB_AGENT_HOME || '~/.pkb-agent'), 'demo-space')
      : v.home || process.env.PKB_AGENT_HOME || '~/.pkb-agent',
  );
  const ctx = await context(home);
  if (cmd === 'notion' || cmd === 'notion-off') {
    if (v.interval) ctx.cfg.intervalMinutes = interval(v.interval);
    await locked(ctx, () => configureNotion(ctx, { page: args[0], remove: cmd === 'notion-off' }));
    console.log(
      cmd === 'notion'
        ? '已验证 Notion，请执行 sync 或启动工作台。已有运行实例请重启。'
        : '已断开，请重启已有工作台。',
    );
    return;
  }
  if (cmd === 'init') {
    if (v.vault) {
      const vault = expand(v.vault);
      assert(
        vault !== path.parse(vault).root &&
          !inside(vault, home) &&
          !inside(ROOT, vault) &&
          !inside(vault, ROOT),
        '请指定独立笔记目录',
      );
      assert(
        !(await exists(ctx.file('resume.json'))) || ctx.vault === vault,
        '已有选材，请使用另一个 --home 独立保存',
      );
      ctx.cfg.vault = await realDir(vault, true);
    }
    ctx.cfg.intervalMinutes = interval(v.interval || ctx.cfg.intervalMinutes || 60);
    await ctx.save('settings', ctx.cfg);
    return console.log('本机知识库已连接到', ctx.cfg.vault || ctx.vault);
  }
  if (cmd === 'organize') {
    const result = await locked(ctx, () => organize(ctx));
    console.log('本地 Markdown 汇总已处理', result);
    return;
  }
  if (cmd === 'doctor') {
    const info = await codexStatus();
    let ok = false;
    try {
      const b = await openBrowser();
      ok = true;
      await b.close();
    } catch {}
    const w = await workspace(ctx);
    console.log('Node', process.version, '· 浏览器', ok ? '可用' : '缺失', '· Codex', info.version);
    console.log(
      'Markdown',
      w.notes.length,
      '· 已选材料',
      w.cards.filter((c) => c.selected).length,
      '· GitLab',
      !ctx.cfg.gitlab?.desktop && ctx.cfg.gitlab?.projects?.length && process.env.PKB_GITLAB_TOKEN
        ? '已配置，连接需同步验证'
        : ctx.cfg.gitlab?.desktop
          ? '已在桌面版绑定，请在桌面版同步'
          : '未配置',
    );
    if (ctx.cfg.notion) {
      const last = await ctx.load('notion-status', {});
      console.log(
        'Notion 已绑定 · 上次成功',
        (last.root === ctx.cfg.notion.root && last.lastSuccess) || '尚未备份',
      );
    }
    if (w.warnings.length) console.warn(w.warnings.length, '项需核对');
    if (!ok) process.exitCode = 1;
    return;
  }
  if (cmd === 'scan' || cmd === 'sync' || cmd === 'watch') {
    if (cmd === 'scan') {
      assert(args.length, '请逐一指定可盘点目录');
      ctx.cfg.roots = await Promise.all(args.map((p) => allowedRoot(ctx, p)));
      ctx.cfg.autoScan = true;
      ctx.cfg.intervalMinutes = interval(v.interval || ctx.cfg.intervalMinutes || 60);
      await ctx.save('settings', ctx.cfg);
    }
    let busy = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await sync(ctx, { forceScan: cmd !== 'watch' });
        const r = await ctx.load('inventory');
        if (r) console.log('文件统计', r.total, '· Git 仓库', r.repoDirs.length);
        console.log(result);
        if (result.errors.length && cmd !== 'watch') process.exitCode = 2;
      } finally {
        busy = false;
      }
    };
    await run();
    if (cmd === 'watch')
      setInterval(
        () => run().catch(() => console.warn('同步未完成')),
        interval(v.interval || ctx.cfg.intervalMinutes || 60) * 60000,
      );
    return;
  }
  if (cmd === 'import') {
    const file = expand(args[0]),
      buf = await bytes(ctx, file);
    const { text, truncated } = await extract(file, buf);
    const hint = suggest(text, path.basename(file));
    const result = await locked(ctx, () =>
      addNote(ctx, { ...hint, text, source: '本机文件 ' + hash(buf).slice(0, 14) }),
    );
    console.log(
      result.created ? '已保存到收集箱，等待核实' : '这份内容已收录',
      truncated ? '仅收录前 20 万字符' : '',
    );
    return;
  }
  if (cmd === 'github') {
    const data = await publicRepos(args[0]);
    console.log('GitHub 公开快照', await locked(ctx, () => saveRepos(ctx, data)));
    return;
  }
  if (cmd === 'gitlab' || cmd === 'gitlab-off') {
    if (cmd === 'gitlab') {
      const url = new URL(args[0]),
        projects = args.slice(1);
      assert(
        url.protocol === 'https:' &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          projects.length > 0 &&
          projects.length <= 50,
        '请指定可信 GitLab HTTPS 实例和项目 ID 或完整项目路径',
      );
      ctx.cfg.gitlab = { url: url.href, projects };
    } else ctx.cfg.gitlab = null;
    await ctx.save('settings', ctx.cfg);
    return console.log('配置已保存，请重启工作台使其生效。');
  }
  if (cmd === 'jobs') {
    const input = args[0];
    assert(input, '请输入地址或本地文件');
    const example = path.join(ROOT, 'examples', 'jobs.csv');
    const jobs = /^https:\/\//.test(input)
      ? await crawl(input, ctx.cfg.jobDomains || [])
      : expand(input) === example
        ? parseJobs(await fs.readFile(example, 'utf8'))
        : parseJobs((await bytes(ctx, input, 2000000)).toString('utf8'));
    console.log(await locked(ctx, () => saveJobs(ctx, jobs)));
    return;
  }
  if (cmd === 'export') {
    const target = expand(
      args[0] || ctx.file('resume-' + new Date().toISOString().replaceAll(':', '-') + '.pdf'),
    );
    assert(!inside(ROOT, target) && /\.pdf$/i.test(target), '请将 PDF 保存在项目目录之外');
    const w = await workspace(ctx);
    assert(
      w.cards.some((c) => c.selected),
      '请先在工作台核对并勾选材料',
    );
    if (v['one-page']) w.profile.onePage = true;
    const { buffer } = await renderPDF(w);
    await atomic(target, buffer, { exclusive: true });
    return console.log('已保存 PDF', target);
  }
  if (!['serve', 'demo'].includes(cmd)) return console.log(help);
  if (cmd === 'demo') await demo(ctx);
  const port = Number(v.port ?? (cmd === 'demo' ? 4318 : 4317));
  assert(Number.isInteger(port) && port >= 0 && port < 65536, '端口无效');
  const session = ctx.file('session.json');
  const app = await createApp(ctx, { port, timers: cmd !== 'demo', launchSync: cmd !== 'demo' });
  await atomic(session, { pid: process.pid, url: app.url });
  console.log(
    '个人知识库agent · ' + (cmd === 'demo' ? '虚构演示' : '本地私有工作台') + ' · Ctrl+C 停止',
  );
  console.log('仅在本机打开，链接含临时密钥，请勿分享。');
  console.log(app.url);
  if (!v['no-open']) open(app.url);
  const end = async () => {
    if ((await ctx.load('session', {})).pid === process.pid) await fs.unlink(session).catch(() => {});
    await app.close();
  };
  process.once('SIGINT', end);
  process.once('SIGTERM', end);
}
function interval(value) {
  const n = Number(value);
  assert(Number.isInteger(n) && n >= 5 && n <= 1440, '间隔应为 5 至 1440 分钟');
  return n;
}
main().catch((e) => {
  console.error(
    e.code === 'EADDRINUSE' ? '端口已占用，请更换端口或返回已有工作台。' : e.code || e.message,
  );
  process.exitCode = 1;
});

import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { createReach } from './reach.mjs';
import { methodGroups, saveMethod, noteImages } from './methods.mjs';
import { ROOT, uid, assert, clean, line, clip, locked, atomic, hash, expand, inside } from './base.mjs';
import { selected, readable, allowedRoot } from './inventory.mjs';
import { localAppNames, practiceTypes } from './practice.mjs';
import { library, addNote, attachCard, savePractice, extract, suggest, safeUrl } from './knowledge.mjs';
import { workspace, saveWorkspace, pdfRenderer, versions, changeVersion } from './resume.mjs';
import { codex, codexStatus, promptFor } from './codex.mjs';
import { configureNotion, notionSettings } from './notion-api.mjs';
import { sync, generated, gitlabToken } from './sync.mjs';
import { parseJobs, crawl, publicArticle, matchJobs, recommendations, jobReport } from './jobs.mjs';

import { publicRepos, saveRepos } from './github.mjs';
import { splitResume, importSections } from './intake.mjs';

import { organize } from './organize.mjs';

const assets = new Map([
  ['/', ['web/index.html', 'text/html; charset=utf-8']],
  ['/theme.css', ['web/theme.css', 'text/css']],
  ['/styles.css', ['web/styles.css', 'text/css']],
  ['/app.mjs', ['web/app.mjs', 'text/javascript']],
  ['/job-tags.mjs', ['lib/job-tags.mjs', 'text/javascript']],
  ['/resume-check.css', ['web/resume-check.css', 'text/css']],
  ['/resume-check.mjs', ['web/resume-check.mjs', 'text/javascript']],
  ['/placement.mjs', ['lib/placement.mjs', 'text/javascript']],
  ['/marked.js', ['vendor/marked/marked.esm.js', 'text/javascript']],
  ...['reader', 'library', 'reach', 'practice', 'workspace'].map((name) => [
    '/' + name + '.mjs',
    ['web/' + name + '.mjs', 'text/javascript'],
  ]),
  ['/organize.css', ['web/organize.css', 'text/css']],
  ['/mark.svg', ['web/mark.svg', 'image/svg+xml']],
  ['/lucide.js', ['node_modules/lucide/dist/umd/lucide.min.js', 'text/javascript']],
  ['/pdf.mjs', ['node_modules/pdfjs-dist/build/pdf.min.mjs', 'text/javascript']],
  ['/pdf.worker.mjs', ['node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'text/javascript']],
]);
const headers = {
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
async function readRequest(req) {
  const chunks = [];
  let size = 0;
  for await (const b of req) {
    size += b.length;
    assert(size <= 18 * 1024 * 1024, '请求超过大小限制');
    chunks.push(b);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
  } catch {
    throw Error('无法解析请求');
  }
}
function send(res, v, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(v));
}
export async function overview(ctx, model) {
  const w = await workspace(ctx);
  const r = await ctx.load('inventory', null);
  const status = await ctx.load('sync', null);
  const notion = notionSettings(ctx);
  if (notion.root) {
    const backup = await ctx.load('notion-status', {});
    if (backup.root === notion.root) notion.status = backup;
  }
  const jobs = matchJobs(await ctx.load('jobs', []), w.profile, w.cards);
  const repoList = (r?.repoDirs || []).map((p) => ({
    id: hash(p).slice(0, 16),
    name: path.basename(p),
    enabled: (ctx.cfg.gitRepos || []).map(expand).includes(p),
  }));
  return {
    ...w,
    model,
    jobList: jobs,
    canOrganize: true,
    methodGroups,
    practiceTypes,
    recommend: recommendations(jobs),
    jobsCount: jobs.length,
    vault: path.basename(ctx.vault),
    sync: status,
    notion,
    gitlabEnabled: Boolean(gitlabToken(ctx)),
    settings: {
      roots: ctx.cfg.roots || [],
      autoScan: !!ctx.cfg.autoScan,
      interval: ctx.cfg.intervalMinutes || 60,
      captureGit: !!ctx.cfg.captureGit,
      hasAuthor: !!ctx.cfg.authorEmails?.length,
      repoList,
    },
    inventory: r
      ? {
          at: r.at,
          total: r.total,
          classes: r.classes,
          repoCount: r.repoDirs.length,
          gaps: r.unavailable.length,
          truncated: r.truncated,
        }
      : null,
  };
}
export async function saveJobs(ctx, rows) {
  assert(rows.length > 0, '未发现有效岗位，请填写标题和职责或导入规范数据');
  const prior = await ctx.load('jobs', []);
  const map = new Map(prior.map((j) => [j.id, j]));
  let updated = 0;
  for (const job of rows) {
    const old = map.get(job.id);
    if (old && old.description !== job.description) updated++;
    map.set(job.id, { ...old, ...job });
  }
  const all = [...map.values()];
  const w = await workspace(ctx);
  const ranked = matchJobs(all, w.profile, w.cards);
  if (prior.length) await ctx.save('previous-jobs', prior);
  await ctx.save('jobs', all);
  const outcome = await generated(ctx, '93 职业发展', '岗位对照', jobReport(ranked));
  return { added: all.length - prior.length, updated, count: all.length, outcome };
}
export async function createApp(
  ctx,
  {
    port = 4317,
    timers = true,
    key = uid() + uid(),
    launchSync = false,
    notionOptions,
    renderer = pdfRenderer(),
    reach = createReach(),
  } = {},
) {
  let running = null,
    aiBusy = false,
    settingsTimer = null;
  const startSync = (manual = false, configured = false) => {
    if (running) return running;
    running = (async () => {
      if (!manual && !configured) {
        const last = await ctx.load('sync', null);
        const interval = Math.min(1440, Math.max(5, Number(ctx.cfg.intervalMinutes) || 60));
        // The CLI and desktop can share one library. Avoid a second scan in the same interval.
        // Measure from the start of a crawl so a slow backup does not skip the next tick.
        const start = ctx.cfg.notion ? last?.notion?.at : last?.at;
        const recent = Date.now() - Date.parse(start) < (interval - 0.25) * 60000;
        if (recent && (!ctx.cfg.notion || last.notion?.root === ctx.cfg.notion.root)) return last;
      }
      return sync(ctx, { forceScan: manual, notionOptions });
    })().finally(() => {
      running = null;
    });
    return running;
  };
  const schedule = () => {
    clearInterval(settingsTimer);
    if (timers && (ctx.cfg.autoScan || gitlabToken(ctx) || ctx.cfg.captureGit || ctx.cfg.notion)) {
      const minutes = Math.min(1440, Math.max(5, Number(ctx.cfg.intervalMinutes) || 60));
      settingsTimer = setInterval(
        () => startSync().catch(() => console.warn('周期更新未完成，请检查配置与上一次同步状态')),
        minutes * 60000,
      );
      settingsTimer.unref();
    }
  };
  let model = await codexStatus();
  async function api(action, b, res) {
    if (action === 'state') return { ...(await overview(ctx, model)), syncing: !!running };
    if (action === 'reach-status') return reach.status();
    if (action === 'reach') return reach.query(b);
    if (action === 'reach-save')
      return locked(ctx, async () => {
        const { note, job } = reach.draft(b);
        if (note) return addNote(ctx, note);
        const prior = await ctx.load('jobs', []);
        if (prior.some((j) => j.id === job.id || j.url === job.url)) return { duplicate: true };
        return saveJobs(ctx, [job]);
      });
    if (action === 'practice-apps') return { names: await localAppNames() };
    if (action === 'practice-save') return locked(ctx, () => savePractice(ctx, b));
    if (action === 'method-save') return locked(ctx, () => saveMethod(ctx, b));
    if (action === 'organize') return locked(ctx, () => organize(ctx));
    if (action === 'versions') return versions(ctx);
    if (action === 'version') return locked(ctx, () => changeVersion(ctx, b.op, b));
    if (action === 'resume') {
      return locked(ctx, async () => {
        const data = await saveWorkspace(ctx, b);
        return { revision: data.revision, cards: data.cards, profile: data.profile };
      });
    }
    if (action === 'pdf') {
      const data = await workspace(ctx);
      if (b.revision) assert(b.revision === data.revision, '简历已变动，请刷新');
      const { buffer, fit, id } = await renderer.get(data);
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'X-PDF-ID': id,
        'X-Fit-Size': String(fit.actual),
        'X-Page-Fill': String(fit.fill ?? 0),
        'Content-Length': buffer.length,
      });
      res.end(buffer);
      return;
    }
    if (action === 'note-find') {
      const normalized = (value) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
      const q = normalized(line(b.q, 160));
      assert(q, '请输入关键词');
      const { notes } = await library(ctx);
      return { ids: notes.filter((n) => normalized(n.text).includes(q)).map((n) => n.id) };
    }
    if (action === 'note') {
      const lib = await library(ctx, b.id),
        note = lib.notes.find((n) => n.id === b.id);
      assert(note, '找不到笔记');
      return {
        ...note,
        images: await noteImages(ctx, note),
        uri: 'obsidian://open?path=' + encodeURIComponent(path.join(ctx.vault, note.rel)),
      };
    }
    if (action === 'attach') {
      return locked(ctx, async () => {
        const note = (await library(ctx)).notes.find((n) => n.id === b.id);
        assert(note && note.revision === b.revision, '笔记已变更，请刷新后继续');
        return attachCard(ctx, note, b.card);
      });
    }
    if (action === 'split') return splitResume(b.text);
    if (action === 'sections') return locked(ctx, () => importSections(ctx, b));
    if (action === 'note-add') return locked(ctx, () => addNote(ctx, b));
    if (action === 'extract') {
      let buf, name;
      if (b.id) {
        const { rec, buffer } = await selected(ctx, b.id);
        buf = buffer;
        name = path.basename(rec.path);
      } else {
        assert(typeof b.file === 'string' && typeof b.name === 'string', '缺少文件');
        buf = Buffer.from(b.file, 'base64');
        name = path.basename(b.name);
      }
      const parsed = await extract(name, buf, { preserve: b.method === true });
      return { ...parsed, sourceName: name, draft: suggest(parsed.text, name) };
    }
    if (action === 'github') {
      const data = await publicRepos(b.login);
      return locked(ctx, () => saveRepos(ctx, data));
    }
    if (action === 'article') return publicArticle(b.url);
    if (action === 'suggest') return suggest(String(b.text || ''), String(b.title || ''));
    if (action === 'prompt') return { prompt: promptFor(b.kind, b.text) };
    if (action === 'codex') {
      assert(!aiBusy, '已有一个 Codex 请求在运行');
      assert(b.prompt === promptFor(b.kind, b.text), '文字已变化，请重新确认');
      aiBusy = true;
      try {
        return await codex(b.kind, b.text, { confirmed: b.confirmed });
      } finally {
        aiBusy = false;
      }
    }
    if (action === 'files') {
      const r = await ctx.load('inventory', null);
      const keyword = line(b.keyword, 100).toLowerCase(),
        offset = Math.max(0, Number(b.offset) || 0);
      const roots = (ctx.cfg.roots || []).map(expand);
      const matched = (r?.entries || []).filter(
        (x) =>
          roots.some((p) => inside(p, x.root)) &&
          (!b.category || b.category === x.category) &&
          (x.path.toLowerCase().includes(keyword) || x.id.startsWith(keyword)),
      );
      return {
        total: matched.length,
        items: matched
          .slice(offset, offset + 35)
          .map((x) => ({ ...x, root: path.basename(x.root), canImport: readable.test(x.path) })),
      };
    }
    if (action === 'notion-config') {
      assert(!running, '请等待同步结束');
      const result = await locked(ctx, () => configureNotion(ctx, b, notionOptions));
      schedule();
      if (ctx.cfg.notion)
        startSync(false, true).catch(() => console.warn('首次备份未完成，请在资料同步中重试'));
      return result;
    }
    if (action === 'settings') {
      return locked(ctx, async () => {
        const roots = [...new Set((b.roots || []).map((s) => s.trim()).filter(Boolean))];
        for (const folder of roots) await allowedRoot(ctx, folder);
        const inv = await ctx.load('inventory', null);
        const repos = (inv?.repoDirs || []).filter(
          (p) =>
            roots.some((r) => inside(expand(r), p)) && (b.repoIds || []).includes(hash(p).slice(0, 16)),
        );
        const cfg = {
          ...ctx.cfg,
          roots,
          autoScan: b.autoScan === true,
          gitRepos: repos,
          captureGit: b.captureGit === true,
          intervalMinutes: Math.min(1440, Math.max(5, Number(b.interval) || 60)),
        };
        if (b.authors)
          cfg.authorEmails = b.authors.split(/[,，\s]+/).filter((x) => /^[^@\s]+@[^@\s]+$/.test(x));
        cfg.onlyVerified = true;
        if (cfg.captureGit)
          assert(cfg.authorEmails?.length && repos.length, '请先勾选仓库，并设置本人 Git 署名邮箱');
        await ctx.save('settings', cfg);
        ctx.cfg = cfg;
        schedule();
        return { ok: true };
      });
    }
    if (action === 'sync') return startSync(true);
    if (action === 'jobs') {
      if (b.url)
        return locked(ctx, async () => saveJobs(ctx, await crawl(b.url, ctx.cfg.jobDomains || [])));
      return locked(ctx, () => saveJobs(ctx, parseJobs(String(b.text || ''), safeUrl(b.source))));
    }
    if (action === 'report')
      return locked(ctx, async () => {
        const w = await overview(ctx, model);
        return { status: await generated(ctx, '93 职业发展', '岗位对照', jobReport(w.jobList)) };
      });
    throw Error('未知请求');
  }
  const server = http.createServer(async (req, res) => {
    for (const [h, v] of Object.entries(headers)) res.setHeader(h, v);
    try {
      const host = '127.0.0.1:' + server.address().port;
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
        return send(res, { error: '无效来源' }, 403);
      if (req.method === 'GET' && assets.has(req.url)) {
        const [file, type] = assets.get(req.url);
        const data = await fs.readFile(path.join(ROOT, file));
        res.writeHead(200, { 'Content-Type': type });
        res.end(data);
        return;
      }
      if (req.method !== 'POST' || !/^\/api\/[a-z-]+$/.test(req.url))
        return send(res, { error: '页面不存在' }, 404);
      if (
        req.headers['x-pkb-session'] !== key ||
        !/^application\/json(?:;|$)/.test(req.headers['content-type'] || '')
      )
        return send(res, { error: '请使用本次启动生成的本机链接重新打开。' }, 403);
      const b = await readRequest(req);
      const value = await api(req.url.slice(5), b, res);
      if (!res.writableEnded) send(res, value);
    } catch (e) {
      if (!res.headersSent)
        send(
          res,
          {
            error:
              e.code || e instanceof SyntaxError
                ? '读取或写入失败，请检查文件格式与路径权限。'
                : line(e.message, 180),
          },
          400,
        );
      else res.end();
    }
  });
  // An idle browser can leave a speculative connection open without sending any request.
  const unused = new Set();
  server.on('connection', (socket) => {
    unused.add(socket);
    socket.once('close', () => unused.delete(socket));
  });
  server.prependListener('request', (req) => unused.delete(req.socket));
  server.requestTimeout = 190000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  schedule();
  if (launchSync && (ctx.cfg.autoScan || ctx.cfg.captureGit || gitlabToken(ctx) || ctx.cfg.notion)) {
    startSync().catch(() => console.warn('启动时同步失败'));
  }
  const origin = 'http://127.0.0.1:' + server.address().port;
  return {
    server,
    key,
    origin,
    url: origin + '/#session=' + key,
    schedule,
    async refreshModel() {
      model = await codexStatus();
      return model;
    },
    get busy() {
      return Boolean(running || aiBusy || reach.busy);
    },
    async close() {
      clearInterval(settingsTimer);
      await new Promise((resolve) => {
        server.close(resolve);
        for (const idle of unused) idle.destroy();
        server.closeIdleConnections();
      });
      if (running) await running.catch(() => {});
      await renderer.close();
    },
  };
}

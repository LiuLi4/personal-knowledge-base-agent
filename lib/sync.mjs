import { backupNotion } from './notion.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  hash,
  atomic,
  assert,
  dateKey,
  md,
  line,
  clean,
  expand,
  inside,
  exists,
  locked,
} from './base.mjs';
import { inventory, changes, inventoryNote, allowedRoot } from './inventory.mjs';

const run = promisify(execFile);
const iso = (t) => new Date(t).toISOString();
const day = 86400000;

async function git(dir, args) {
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    ...(process.platform === 'win32'
      ? {
          SystemRoot: process.env.SystemRoot,
          USERPROFILE: process.env.USERPROFILE,
          TEMP: process.env.TEMP,
        }
      : {}),
    LC_ALL: 'C',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_NO_LAZY_FETCH: '1',
  };
  return (
    await run(
      process.platform === 'win32' ? 'git.exe' : 'git',
      [
        '--no-pager',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
        '-c',
        'log.showSignature=false',
        '-C',
        dir,
        ...args,
      ],
      { timeout: 12000, maxBuffer: 4 * 1024 * 1024, env },
    )
  ).stdout;
}
export async function localActivity(ctx, dirs, since) {
  const events = [],
    errors = [],
    allowed = new Set((ctx.cfg.gitRepos || []).map(expand));
  for (const dir of dirs.filter((p) => allowed.has(p))) {
    try {
      await allowedRoot(ctx, dir);
      const gd = await fs.lstat(path.join(dir, '.git'));
      assert(gd.isDirectory() && !gd.isSymbolicLink(), 'Git 元数据不可用');
      const repo = path.basename(dir);
      const authors = (ctx.cfg.authorEmails || []).filter(Boolean);
      if (!authors.length) {
        errors.push('未配置 Git 署名邮箱');
        continue;
      }
      const text = await git(dir, [
        'log',
        '--branches',
        '--max-count=501',
        '--fixed-strings',
        '--regexp-ignore-case',
        ...authors.map((email) => '--author=<' + email + '>'),
        '--since=' + since,
        '--no-ext-diff',
        '--no-textconv',
        '--format=%H%x1f%aI%x1f%ae%x1f%s%x00',
      ]);
      const records = text
        .split('\0')
        .map((s) => s.trim())
        .filter(Boolean);
      if (records.length > 500) errors.push('单仓超过 500 条变更，请缩短日期范围');
      for (const record of records.slice(0, 500)) {
        const [sha, date, email, title] = record.split('\x1f');
        if (!/^[0-9a-f]{40,64}$/.test(sha) || !date || !title) continue;
        const matched = (ctx.cfg.authorEmails || []).some(
          (s) => s.trim().toLowerCase() === email.toLowerCase(),
        );
        if (ctx.cfg.authorEmails?.length && !matched) continue;
        events.push({
          id: 'git:' + sha,
          repo: line(repo, 80),
          date,
          ref: sha.slice(0, 9),
          title: line(clean(title), 120),
          kind: 'Git',
          attribution: matched ? '邮箱匹配' : '仓库动态，作者待核',
        });
      }
    } catch {
      errors.push('一个本地 Git 仓库不可读或尚无提交');
    }
  }
  return { events, errors };
}
export function gitlabToken(ctx) {
  const cfg = ctx.cfg.gitlab;
  if (!cfg?.projects?.length) return '';
  if (!cfg.desktop) return process.env.PKB_GITLAB_TOKEN || '';
  return ctx.gitlabCredential?.url === cfg.url ? ctx.gitlabCredential.token : '';
}
export async function gitlabActivity(
  config,
  since,
  { fetcher = fetch, token = process.env.PKB_GITLAB_TOKEN } = {},
) {
  if (!config?.projects?.length) return { events: [], errors: [] };
  const base = new URL(config.url);
  assert(
    base.protocol === 'https:' && !base.username && !base.password && !base.search && !base.hash,
    'GitLab 必须使用可信 HTTPS 地址',
  );
  assert(token && token.trim(), '未设置 PKB_GITLAB_TOKEN，未向 GitLab 发起请求');
  const api = base.href.replace(/\/$/, '') + '/api/v4/';
  const headers = { 'PRIVATE-TOKEN': token, Accept: 'application/json' };
  const request = async (uri) => {
    const r = await fetcher(api + uri, {
      headers,
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    });
    assert(r.ok, 'GitLab 请求未成功，状态 ' + r.status);
    return r;
  };
  const me = await (await request('user')).json();
  assert(Number.isInteger(me.id), 'GitLab 未返回当前用户');
  const emails = new Set(
    [me.email, me.public_email, me.commit_email, ...(config.authorEmails || [])]
      .filter(Boolean)
      .map((s) => s.toLowerCase()),
  );
  const events = [],
    errors = [];
  for (const project of config.projects.slice(0, 50)) {
    assert(/^[\w./-]+$/.test(String(project)) && !String(project).includes('..'), '项目名无效');
    const prefix = 'projects/' + encodeURIComponent(project) + '/';
    for (const kind of ['commits', 'merge_requests']) {
      const mr = kind === 'merge_requests';
      try {
        let page = 1;
        while (page <= 20) {
          const params = new URLSearchParams({
            per_page: 100,
            page,
            ...(mr
              ? { updated_after: since, scope: 'all', author_id: me.id, state: 'all' }
              : { since, all: 'true' }),
          });
          const r = await request(
            prefix + (mr ? 'merge_requests' : 'repository/commits') + '?' + params,
          );
          const data = await r.json();
          assert(Array.isArray(data), 'GitLab 返回格式错误');
          for (const entry of data) {
            if (mr ? entry.author?.id !== me.id : !emails.has(String(entry.author_email).toLowerCase()))
              continue;
            if (!entry.id || !entry.title) continue;
            const ref = mr ? '!' + entry.iid : String(entry.id).slice(0, 9);
            const date = mr ? entry.updated_at : entry.committed_date;
            const id = mr
              ? 'mr:' + hash(base.origin + project + ':' + entry.iid + ':' + date)
              : 'git:' + entry.id;
            events.push({
              id,
              ref,
              title: line(clean(entry.title), 120),
              repo: line(project, 100),
              date,
              kind: mr ? 'GitLab MR' : 'GitLab',
              attribution: mr ? '本人创建 · ' + line(entry.state, 20) : '邮箱匹配',
            });
          }
          const next = r.headers.get('x-next-page');
          if (next === '' || (next === null && data.length < 100)) break;
          page++;
          if (page > 20) errors.push('GitLab 单次读取页数已达上限');
        }
      } catch {
        errors.push('一个 GitLab 来源读取失败，请核对项目、权限或网络');
      }
    }
  }
  if (config.projects.length > 50) errors.push('单次最多同步 50 个 GitLab 项目');
  return { events, errors };
}
export async function generated(ctx, dir, name, body) {
  const target = path.join(await ctx.dir(dir), name + '.md');
  const refs = await ctx.load('outputs', {});
  const key = hash(target);
  const st = await exists(target);
  if (st) {
    assert(st.isFile() && !st.isSymbolicLink(), '拒绝覆盖链接或目录');
    const prev = hash(await fs.readFile(target));
    if (prev === hash(body)) return 'unchanged';
    if (prev !== refs[key]) {
      const conflict = path.join(
        path.dirname(target),
        name + ' · 更新建议 ' + hash(body).slice(0, 10) + '.md',
      );
      if (!(await exists(conflict))) await atomic(conflict, body, { exclusive: true });
      return 'conflict';
    }
    await atomic(ctx.file('previous-' + key + '.md'), await fs.readFile(target));
    assert(hash(await fs.readFile(target)) === prev, '笔记已手改，本次停止写入');
  }
  await atomic(target, body, { exclusive: !st });
  refs[key] = hash(body);
  await ctx.save('outputs', refs);
  return 'written';
}
export function activityNote(events) {
  return [
    '# 项目活动记录',
    '',
    '只记录配置范围内的仓库活动。作者待核的提交不归为个人贡献。相同提交在多个来源仅展示一次。',
    '',
    ...events
      .slice(0, 1000)
      .map(
        (x) =>
          '- ' +
          md(x.date?.slice(0, 10)) +
          ' · ' +
          md(x.kind) +
          ' · ' +
          md(x.repo) +
          ' · ' +
          md(x.ref) +
          ' · ' +
          md(x.title) +
          '（' +
          md(x.attribution) +
          '）',
      ),
    ...(events.length > 1000 ? ['', '最近 1,000 条在此显示，完整记录保留于私有索引。'] : []),
    '',
  ].join('\n');
}
export async function sync(ctx, { forceScan = false, notionOptions } = {}) {
  const notion = ctx.cfg.notion ? await backupNotion(ctx, notionOptions) : null;
  return locked(ctx, async () => {
    const entered = Date.now(),
      last = await ctx.load('sync', {}),
      errors = notion?.error ? [notion.error] : [];
    // A newly bound source needs its own initial window even after recent file scans.
    const localKey = hash(
      JSON.stringify([ctx.cfg.gitRepos, ctx.cfg.authorEmails, ctx.cfg.roots, ctx.cfg.exclude]),
    );
    const labKey = hash(
      JSON.stringify(
        ctx.cfg.gitlab?.desktop
          ? { url: ctx.cfg.gitlab.url, projects: ctx.cfg.gitlab.projects }
          : ctx.cfg.gitlab || null,
      ),
    );
    const since = (key) =>
      iso((last.cursors?.[key] ? Date.parse(last.cursors[key]) : entered - 30 * day) - 60000);
    const cursors = {};
    let report = await ctx.load('inventory', null);
    let delta = { added: [], changed: [], missing: [] };
    const write = async (name, body) => {
      if ((await generated(ctx, '91 本地动态', name, body)) === 'conflict')
        errors.push(name + ' 已手改，另存为更新建议');
    };
    if (ctx.cfg.roots?.length && (ctx.cfg.autoScan || forceScan)) {
      const now = await inventory(ctx, ctx.cfg.roots);
      if (now.truncated || now.unavailable.length || now.total.failed) {
        await ctx.save('partial-inventory', now);
        errors.push('盘点不完整，保留上次完整索引，请查看 partial-inventory.json');
        if (!report) report = now;
      } else {
        delta = changes(report, now);
        const changed = delta.added.length + delta.changed.length + delta.missing.length;
        const updatedScope = report && JSON.stringify(report.roots) !== JSON.stringify(now.roots);
        if (
          updatedScope ||
          changed ||
          !report ||
          JSON.stringify(report.classes) !== JSON.stringify(now.classes) ||
          JSON.stringify(report.total) !== JSON.stringify(now.total) ||
          !(await exists(path.join(ctx.vault, '91 本地动态', '资料盘点.md')))
        ) {
          await write('资料盘点', inventoryNote(now, delta));
          if (changed && report && !updatedScope) {
            const digest = hash(
              JSON.stringify([
                delta.added.map((r) => r.id),
                delta.changed.map((r) => [r.id, r.mtime]),
                delta.missing.map((r) => r.id),
              ]),
            ).slice(0, 10);
            const lines = [
              '# 资料变动 · ' + dateKey(),
              '',
              '仅列候选变化，正文与作者待核。此次未见的原件未从笔记删除。',
            ];
            for (const [key, title] of [
              ['added', '新增'],
              ['changed', '修改'],
              ['missing', '此次未见'],
            ]) {
              const a = delta[key];
              lines.push(
                '',
                '## ' + title + ' · ' + a.length,
                '',
                ...a
                  .slice(0, 100)
                  .map(
                    (x) =>
                      '- ' +
                      x.id +
                      ' · ' +
                      x.category +
                      ' · ' +
                      x.ext +
                      (ctx.cfg.showFileNames ? ' · ' + md(clean(path.basename(x.path))) : ''),
                  ),
              );
            }
            await write(dateKey() + ' 资料变动 ' + digest, lines.join('\n') + '\n');
          }
        }
        report = now;
        await ctx.save('inventory', report);
      }
    }
    const recent = await ctx.load('activity', []);
    const seen = new Map(recent.map((e) => [e.id, e]));
    if (ctx.cfg.captureGit && report && !report.truncated) {
      const git = await localActivity(
        ctx,
        report.repoDirs.filter(
          (dir) =>
            ctx.cfg.roots?.some((r) => inside(expand(r), dir)) &&
            !(ctx.cfg.exclude || []).some((r) => inside(expand(r), dir)),
        ),
        since(localKey),
      );
      if (!git.errors.length) cursors[localKey] = iso(entered);
      else if (last.cursors?.[localKey]) cursors[localKey] = last.cursors[localKey];
      errors.push(...git.errors);
      for (const e of git.events) if (!seen.has(e.id)) seen.set(e.id, e);
    }
    if (ctx.cfg.gitlab?.projects?.length) {
      try {
        const lab = await gitlabActivity(ctx.cfg.gitlab, since(labKey), { token: gitlabToken(ctx) });
        if (!lab.errors.length) cursors[labKey] = iso(entered);
        else if (last.cursors?.[labKey]) cursors[labKey] = last.cursors[labKey];
        errors.push(...lab.errors);
        for (const e of lab.events) seen.set(e.id, e);
      } catch {
        if (last.cursors?.[labKey]) cursors[labKey] = last.cursors[labKey];
        errors.push(
          ctx.cfg.gitlab.desktop
            ? 'GitLab 未同步，请在桌面版检查实例、令牌和权限'
            : 'GitLab 未同步，请检查地址、环境变量和权限',
        );
      }
    }
    const events = [...seen.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (
      events.length &&
      (JSON.stringify(recent) !== JSON.stringify(events) ||
        !(await exists(path.join(ctx.vault, '91 本地动态', '项目活动.md'))))
    ) {
      await write('项目活动', activityNote(events));
      await ctx.save('activity', events);
    }
    const status = {
      ...(notion ? { notion } : {}),
      at: iso(entered),
      cursors,
      lastSuccess: errors.length ? last.lastSuccess : iso(entered),
      errors,
      added: delta.added.length,
      changed: delta.changed.length,
      missing: delta.missing.length,
      newActivity: seen.size - recent.length,
      totalActivity: events.length,
    };
    await ctx.save('sync', status);
    return status;
  });
}

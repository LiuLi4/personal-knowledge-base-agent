import { assert, md, clean, dateKey, line } from './base.mjs';
import { generated } from './sync.mjs';

export function account(input) {
  const login = String(input || '')
    .trim()
    .replace(/^https:\/\/github\.com\//i, '')
    .replace(/\/$/, '')
    .replace(/^@/, '');
  assert(
    /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(login) && !login.includes('--'),
    '请输入 GitHub 用户名或完整的公开个人主页地址',
  );
  return login.toLowerCase();
}

// Only the public account is sent. No browser cookies, Git or GitLab credentials.
export async function publicRepos(input, fetcher = fetch) {
  const login = account(input);
  const found = new Map();
  for (let page = 1; page <= 50; page++) {
    const u = new URL('https://api.github.com/users/' + login + '/repos');
    u.search = new URLSearchParams({
      type: 'owner',
      sort: 'full_name',
      direction: 'asc',
      per_page: '100',
      page,
    });
    const response = await fetcher(u.href, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'PKB-Agent/0.1',
        'X-GitHub-Api-Version': '2026-03-10',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(16000),
    });
    assert(
      response.ok,
      response.status === 404 ? '未找到该公开账号' : 'GitHub 公开接口不可用或已限流，未写入不完整结果',
    );
    const rows = await response.json();
    assert(Array.isArray(rows), '未识别仓库列表');
    for (const r of rows) {
      if (
        !r ||
        r.private !== false ||
        r.owner?.login?.toLowerCase() !== login ||
        !/^[a-z0-9_.-]{1,100}$/i.test(r.name) ||
        ['.', '..'].includes(r.name)
      )
        continue;
      found.set(r.name.toLowerCase(), {
        name: r.name,
        fork: r.fork === true,
        archived: r.archived === true,
        url: 'https://github.com/' + login + '/' + r.name,
        language: line(r.language, 44),
        description: line(clean(r.description), 155),
        pushed: line(r.pushed_at, 10),
      });
    }
    if (
      rows.length < 100 ||
      (response.headers.get('link') && !/rel="next"/.test(response.headers.get('link')))
    )
      break;
    assert(page < 50, '公开仓库超过本次上限，未写入不完整结果');
  }
  const repositories = [...found.values()];
  return {
    login,
    repositories,
    count: repositories.length,
    forks: repositories.filter((r) => r.fork).length,
  };
}
export function repoNote(data) {
  const { login, repositories, count, forks } = data;
  const lines = [
    '# GitHub 公开仓库 · ' + md(login),
    '',
    '[个人主页](https://github.com/' +
      login +
      ') · ' +
      dateKey() +
      ' 公开快照。共 ' +
      count +
      ' 个仓库，含 ' +
      forks +
      ' 个 Fork。',
    '',
    '仅含公开仓库元数据。推送日期可能来自上游或其他贡献者。Fork 关系、仓库说明和编程语言都不能单独证明作者身份，请另写项目笔记说明本人负责的部分。',
  ];
  for (const [isFork, heading] of [
    [false, '非 Fork 仓库'],
    [true, 'Fork 仓库'],
  ]) {
    const group = repositories.filter((r) => r.fork === isFork);
    lines.push('', '## ' + heading + ' · ' + group.length, '');
    if (!group.length) continue;
    lines.push('| 仓库 | 主语言 | 最近推送 | 公开说明 |', '| --- | --- | --- | --- |');
    for (const r of group) {
      lines.push(
        '| [' +
          md(r.name) +
          '](' +
          r.url +
          ')' +
          (r.archived ? '（归档）' : '') +
          ' | ' +
          md(r.language || '—') +
          ' | ' +
          md(r.pushed || '—') +
          ' | ' +
          md(r.description || '—') +
          ' |',
      );
    }
  }
  return lines.join('\n') + '\n';
}
export async function saveRepos(ctx, data) {
  const result = await generated(ctx, '91 本地动态', 'GitHub 公开仓库 ' + data.login, repoNote(data));
  return { result, count: data.count, forks: data.forks };
}

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { assert, hash } from './base.mjs';

export const notionVersion = '2026-12-01';
const service = 'pkb-agent.notion';
const account = (ctx, root) => hash(ctx.home + '\n' + root);

export function pageId(value) {
  let id = String(value || '').trim();
  if (id.startsWith('https://')) {
    const url = new URL(id);
    assert(/(^|\.)notion\.(so|com|site)$/.test(url.hostname), '请提供 Notion 页面地址');
    id = url.pathname.replace(/\/$/, '').split('/').pop();
    id = id.match(/(?:^|-)([a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i)?.[1] || '';
  }
  assert(/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(id), 'Notion 页面 ID 无效');
  return id.replaceAll('-', '').toLowerCase();
}

// security -i reads commands from stdin. Restrict the alphabet before constructing a line;
// neither argv, environment, logs nor an error object should ever contain the credential.
function keychain(args, input = '') {
  assert(process.platform === 'darwin', '请设置 PKB_NOTION_TOKEN 后启动服务');
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/security', args, {
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 30000,
    });
    let value = '';
    const fail = () => reject(Error('无法访问 macOS 钥匙串，请解锁后重试'));
    child.on('error', fail);
    child.stdout.on('data', (chunk) => {
      value += chunk;
    });
    child.stdin.on('error', fail);
    child.on('close', (code) => {
      // A manually removed entry must not prevent disconnecting.
      if (code === 0 || (code === 44 && args[0] === 'delete-generic-password')) resolve(value.trim());
      else fail();
    });
    child.stdin.end(input);
  });
}
export async function readToken(ctx, cfg) {
  if (cfg.source === 'env') return process.env.PKB_NOTION_TOKEN;
  return keychain(['find-generic-password', '-s', service, '-a', account(ctx, cfg.root), '-w']);
}
export async function rememberToken(ctx, root, token) {
  checkToken(token);
  await keychain(
    ['-i'],
    'add-generic-password -U -s ' + service + ' -a ' + account(ctx, root) + ' -w ' + token + '\n',
  );
  assert((await readToken(ctx, { root })) === token, '钥匙串未保存连接，请重试');
}
export async function forgetToken(ctx, cfg) {
  if (cfg.source === 'keychain')
    await keychain(['delete-generic-password', '-s', service, '-a', account(ctx, cfg.root)]);
}
function checkToken(token) {
  assert(typeof token === 'string' && /^[A-Za-z0-9_-]{20,256}$/.test(token), '请检查 Notion API 令牌');
}

export class NotionError extends Error {}
export function notionClient(token, { request = fetch, wait = sleep } = {}) {
  checkToken(token);
  let next = 0;
  async function get(route, body) {
    // POST is used only for the read-only data source query.
    assert(
      /^\/(pages|blocks|databases|data_sources)\/[a-f0-9]{32}(?:\/(?:children|markdown|query))?(?:\?.*)?$/.test(
        route,
      ),
      'Notion 请求路径无效',
    );
    if (body) assert(/^\/data_sources\/[a-f0-9]{32}\/query$/.test(route), '只允许查询数据源');
    for (let attempt = 0; attempt < 4; attempt++) {
      if (Date.now() < next) await wait(next - Date.now());
      next = Date.now() + 360;
      let response;
      try {
        response = await request('https://api.notion.com/v1' + route, {
          method: body ? 'POST' : 'GET',
          headers: {
            Authorization: 'Bearer ' + token,
            'Notion-Version': notionVersion,
            'Content-Type': 'application/json',
          },
          redirect: 'error',
          signal: AbortSignal.timeout(30000),
          body: body ? JSON.stringify(body) : undefined,
        });
        if (response.ok) return await response.json();
      } catch {
        if (attempt === 3) throw new NotionError('Notion 网络请求未完成，请检查网络');
      }
      const status = response?.status;
      if (response && !response.ok) await response.body?.cancel().catch(() => {});
      if (status === 401) throw new NotionError('Notion 令牌无效或已过期');
      if (status === 403 || status === 404)
        throw new NotionError('Notion 页面无法读取，请核对链接、页面授权和读取权限');
      if (status && status < 500 && status !== 429 && status !== 409 && status !== 200)
        throw new NotionError('Notion 请求失败，状态码 ' + status);
      const retry = Number(response?.headers?.get('retry-after')) || 2 ** attempt;
      if (retry > 60 || attempt === 3) throw new NotionError('Notion 服务繁忙或限流，请稍后重试');
      await wait(retry * 1000);
    }
  }
  async function* list(id, db = false) {
    const seen = new Set();
    let cursor;
    do {
      const params = { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) };
      const result = db
        ? await get('/data_sources/' + id + '/query', params)
        : await get('/blocks/' + id + '/children?' + new URLSearchParams(params));
      assert(Array.isArray(result.results), 'Notion 分页响应无效');
      yield* result.results;
      if (!result.has_more) return;
      cursor = result.next_cursor;
      assert(cursor && !seen.has(cursor) && seen.size < 500, 'Notion 分页异常');
      seen.add(cursor);
    } while (cursor);
  }
  return { get, list };
}

export function notionSettings(ctx) {
  const cfg = ctx.cfg.notion;
  return {
    root: cfg?.root || '',
    source: cfg?.source,
    mac: process.platform === 'darwin',
    env: Boolean(process.env.PKB_NOTION_TOKEN),
  };
}

export async function configureNotion(ctx, { page, token, remove = false }, options = {}) {
  const current = ctx.cfg.notion;
  const cfg = { ...ctx.cfg };
  if (remove) {
    if (current) await forgetToken(ctx, current);
    delete cfg.notion;
  } else {
    const root = pageId(page);
    assert(!current || current.root === root, '更换根页面前请先断开连接，原有备份会保留');
    const source = token ? 'keychain' : 'env';
    const api = notionClient(token || process.env.PKB_NOTION_TOKEN, options);
    const result = await api.get('/pages/' + root);
    assert(pageId(result.id) === root && !result.in_trash && !result.is_archived, '找不到可用的根页面');
    if (token) await rememberToken(ctx, root, token);
    else if (current?.source === 'keychain') await forgetToken(ctx, current);
    cfg.notion = { root, source };
  }
  await ctx.save('settings', cfg);
  ctx.cfg = cfg;
  return { ok: true };
}

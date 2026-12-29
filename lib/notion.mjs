import fs from 'node:fs/promises';
import path from 'node:path';
import { assert, atomic, exists, hash, inside, line, locked, md, realDir, safeName } from './base.mjs';
import { notionClient, NotionError, pageId, readToken } from './notion-api.mjs';

const maxBytes = 2 * 1024 * 1024;
const source = (id) => 'https://www.notion.so/' + id;
const indexName = (root) => 'notion-index-' + root;
const live = (obj) => !obj.in_trash && !obj.is_archived && !obj.archived;

// Only descend through owned children. A link, mention, or synced copy is not a grant
// to follow the original into another part of the workspace.
async function children(api, id, add, depth = 0) {
  assert(depth <= 50, 'Notion 块嵌套过深');
  for await (const block of api.list(id)) {
    if (!live(block)) continue;
    const key = pageId(block.id);
    if (block.type === 'child_page') add(key);
    else if (block.type === 'child_database') {
      const db = await api.get('/databases/' + key);
      for (const ds of db.data_sources) {
        for await (const row of api.list(pageId(ds.id), true)) {
          if (live(row) && row.object === 'page') add(pageId(row.id));
        }
      }
    } else if (block.has_children && !block.synced_block?.synced_from && block.type !== 'link_to_page') {
      await children(api, key, add, depth + 1);
    }
  }
}

async function download(api, root, previous) {
  const queue = new Map([[root, null]]);
  const pages = new Map();
  let size = 0;
  for (const [id, parent] of queue) {
    const data = await api.get('/pages/' + id);
    assert(live(data) && pageId(data.id) === id, '页面已移除');
    const name = Object.values(data.properties).find((p) => p.type === 'title');
    const title = line(name?.title.map((t) => t.plain_text).join(''), 300) || '未命名';
    const doc = await api.get('/pages/' + id + '/markdown');
    if (doc.truncated || doc.unknown_block_ids?.length || typeof doc.markdown !== 'string')
      throw new NotionError('Notion 返回的正文不完整，请检查子页权限或拆分过长页面。已保留原备份');
    size += Buffer.byteLength(doc.markdown);
    if (size > 128 * 1024 * 1024) throw new NotionError('单次备份超过 128 MB，请拆分根页面');
    // The Agent keys résumé selections by relative path. Keep paths stable on rename/move.
    const folder = parent && parent.id !== root ? parent.rel.slice(0, -3) : 'Notion';
    const rel = previous[id]?.rel || folder + '/' + safeName(title) + ' · ' + id.slice(-12) + '.md';
    if (rel.split('/').length > 10 || queue.size > 4900)
      throw new NotionError('超过本地笔记索引范围，请拆分根页面');
    const page = {
      id,
      rel,
      title,
      icon: data.icon?.emoji || '',
      parent,
      body: doc.markdown,
      children: [],
    };
    pages.set(id, page);
    await children(api, id, (child) => {
      if (queue.has(child)) return;
      queue.set(child, page);
      page.children.push(child);
    });
  }
  return pages;
}

function render(page, pages, stats) {
  const { id, rel, title, icon, parent, children } = page;
  const link = (p) => {
    const href = path.posix
      .relative(path.posix.dirname(rel), p.rel)
      .split('/')
      .map(encodeURIComponent)
      .join('/')
      .replaceAll('(', '%28')
      .replaceAll(')', '%29');
    return '[' + md((p.icon ? p.icon + ' ' : '') + p.title) + '](' + href + ')';
  };
  const linked = new Set();
  // Signed file URLs expire and contain temporary credentials. Point back to the
  // source instead. Do not fetch arbitrary URLs embedded in personal notes.
  let assets = false;
  const body = page.body
    .replace(/https?:\/\/[^\s"<>]+/gi, (url) => {
      if (!/[?&](?:X-Amz-Signature|X-Goog-Signature|Signature)=/i.test(url)) return url;
      assets = true;
      return source(id) + (url.endsWith(')') ? ')' : '');
    })
    .replace(
      /<page url="https:\/\/(?:app\.)?notion\.(?:com|so)\/(?:p\/)?([\da-f-]{32,36})"[^>]*>[^<]*<\/page>/gi,
      (all, key) => {
        const target = pages.get(key.replaceAll('-', '').toLowerCase());
        if (!target) return all;
        linked.add(target.id);
        return link(target);
      },
    )
    .replace(/<!--\s*\/?pkb:/gi, '&lt;!-- pkb:');
  if (assets) stats.attachments++;
  if (/<unknown\b/i.test(body)) stats.unsupported++;
  const rest = children.filter((k) => !linked.has(k));
  return (
    [
      '---',
      '编号: "NOTION-' + id + '"',
      '类型: "Notion 备份"',
      '图标: ' + JSON.stringify(icon),
      '---',
      '',
      '# ' + title.replaceAll('<!--', '&lt;!--'),
      '',
      '[在 Notion 查看原文](' + source(id) + ')' + (parent ? ' · 上级页面 ' + link(parent) : ''),
      '',
      body.trim(),
      ...(rest.length ? ['', '## 子页面', '', ...rest.map((k) => '- ' + link(pages.get(k)))] : []),
      ...(assets ? ['', '> 附件请在 Notion 原文中打开。'] : []),
    ]
      .join('\n')
      .trimEnd() + '\n'
  );
}

async function destination(ctx, rel) {
  const parts = rel.split('/');
  assert(
    parts[0] === 'Notion' &&
      parts.every((p) => p && p !== '.' && p !== '..' && !/[\\:\0]/.test(p)) &&
      rel.endsWith('.md'),
    '无效的备份路径',
  );
  let folder = ctx.vault;
  for (const part of parts.slice(0, -1)) {
    folder = await realDir(path.join(folder, part), true);
    assert(inside(ctx.vault, folder), '备份目录越界');
  }
  return path.join(folder, parts.at(-1));
}

async function apply(ctx, root, pages, previous) {
  const stats = {
    pages: pages.size,
    added: 0,
    updated: 0,
    unchanged: 0,
    localEdits: 0,
    missing: 0,
    attachments: 0,
    unsupported: 0,
  };
  const items = { ...previous };
  const writes = [];
  const paths = new Set();
  for (const p of pages.values()) {
    const { id, rel } = p;
    const file = await destination(ctx, rel);
    const st = await exists(file);
    assert(!paths.has(file) && (!st || (st.isFile() && st.size <= maxBytes)), '备份路径冲突');
    paths.add(file);
    const old = st ? await fs.readFile(file, 'utf8') : null;
    const body = render(p, pages, stats);
    if (old !== null && !previous[id] && old !== body)
      throw new NotionError('同名本地文件未受备份管理，请先移开它再重试');
    // attachCard appends a local-only résumé block. Never import one from Notion.
    const card = old?.match(
      /(?:^|\r?\n\r?\n)## 求职选材\r?\n\r?\n<!-- pkb:resume [^\n]+ -->\r?\n[\s\S]*?<!-- \/pkb:resume -->/,
    )?.[0];
    const text = card ? body.trimEnd() + '\n\n' + card.trimStart() + '\n' : body;
    if (Buffer.byteLength(text) > maxBytes) throw new NotionError('单页超过本地 2 MB 限制，请拆分页面');
    items[id] = { rel, digest: hash(body) };
    if (old === text) {
      stats.unchanged++;
      continue;
    }
    if (old === null) stats.added++;
    else {
      stats.updated++;
      const local = card ? old.replace(card, '') : old;
      if (hash(local) !== previous[id]?.digest) stats.localEdits++;
    }
    writes.push({ file, old, text, id });
  }
  stats.missing = Object.keys(previous).filter((id) => !pages.has(id)).length;
  const history = await realDir(ctx.file('notion-history'), true);
  for (const { file, old, text, id } of writes) {
    if (old !== null) {
      const backup = path.join(history, id + '-' + hash(old) + '.md');
      if (!(await exists(backup))) await atomic(backup, old, { exclusive: true });
      const st = await fs.lstat(file);
      assert(st.isFile() && (await fs.readFile(file, 'utf8')) === old, '备份期间文件发生变化');
    }
    await atomic(file, text, { exclusive: old === null });
  }
  await ctx.save(indexName(root), items);
  return stats;
}

export async function backupNotion(ctx, options = {}) {
  const cfg = ctx.cfg.notion;
  const root = pageId(cfg.root);
  const last = await ctx.load('notion-status', {});
  const same = last.root === root;
  const at = new Date().toISOString();
  try {
    const token = await readToken(ctx, cfg);
    if (!token) throw new NotionError('未设置 PKB_NOTION_TOKEN');
    const api = notionClient(token, options);
    const previous = await ctx.load(indexName(root), {});
    // Do not hold the shared workspace lock during network I/O or throttling.
    const pages = await download(api, root, previous);
    return await locked(ctx, async () => {
      assert(ctx.cfg.notion === cfg, '连接已变更');
      const current = await ctx.load(indexName(root), {});
      assert(JSON.stringify(current) === JSON.stringify(previous), '另一实例已更新');
      const stats = await apply(ctx, root, pages, previous);
      const result = { root, at, lastSuccess: new Date().toISOString(), ...stats };
      await ctx.save('notion-status', result);
      return result;
    });
  } catch (e) {
    const error =
      e instanceof NotionError ? e.message : 'Notion 备份未完成，请检查令牌、钥匙串、连接及文件权限';
    const result = { ...(same ? last : {}), root, at, error };
    await ctx.save('notion-status', result);
    return result;
  }
}

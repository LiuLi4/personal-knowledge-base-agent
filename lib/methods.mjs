import fs from 'node:fs/promises';
import path from 'node:path';
import { assert, atomic, clean, dateKey, hash, inside, line, realDir, safeName, md } from './base.mjs';

export const methodGroups = [
  '01 软件交付',
  '02 AI 工程',
  '03 研发管理',
  '04 职业成长',
  '05 科研与办事',
  '06 个人 IP',
];
const portable =
  /^(?!\.|(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$))[^<>:"/\\|?*\0-\x1f]+(?<![ .])$/i;

export async function saveMethod(ctx, input) {
  const group = input.group,
    topic = String(input.topic ?? '').trim();
  assert(methodGroups.includes(group), '请选择方法分类');
  const title = String(input.title ?? '').trim(),
    name = safeName(title);
  const original = line(input.source, 120);
  let body = String(input.text ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
  assert(title && title === name && portable.test(name), '标题请用适合作为文件名的文字，最多 62 字');
  assert(
    !topic ||
      (topic === safeName(topic) &&
        portable.test(topic) &&
        topic.length <= 40 &&
        !/^(?:vendor|node_modules|dist|build)$/i.test(topic)),
    '主题文件夹请填写单层名称，最多 40 字',
  );
  assert(body && body.length <= 180000, '请填写方法正文，最多 18 万字');
  assert(
    [title, topic, body, original].every((x) => clean(x) === x),
    '检测到联系方式、超长内容或敏感字段，请在预览里删去后再保存。',
  );
  assert(
    !/^---\s*\n/.test(body) &&
      !/<%|<!--|<\/?[a-z!][^>]*>|!\[|(?:javascript|data|file|obsidian|vbscript):|^```\s*(?:dataviewjs|dataview|js-engine|run-)/im.test(
        body,
      ),
    '请保留步骤、表格和普通链接，移除属性块、嵌入、脚本、HTML 或本地文件链接。',
  );
  body = body.replace(/^# [^\n]+(?:\n|$)/, (s) => (s.slice(2).trim() === title ? '' : s)).trim();
  assert(body, '请在标题下填写方法正文');
  const pieces = ['09 方法库', group, ...(topic ? [topic] : [])];
  let dir = ctx.vault;
  for (const part of pieces) {
    dir = await realDir(path.join(dir, part), true);
    assert(inside(ctx.vault, dir), '方法目录不可用');
  }
  const dest = path.join(dir, name + '.md');
  const entries = await fs.readdir(dir);
  const canonical = (x) => x.normalize('NFC').toLowerCase();
  assert(
    !entries.some((x) => canonical(x) === canonical(path.basename(dest))),
    '该分类下已有同名笔记。请选择新标题，不会覆盖原文。',
  );
  const rel = [...pieces, name + '.md'].join('/');
  const data = [
    '---',
    '分类: ' + JSON.stringify(group.slice(3)),
    '类型: "办事方法"',
    '编号: "M-' + hash(rel).slice(0, 12) + '"',
    '日期: ' + dateKey(),
    '范围: "仅本人回顾"',
    '---',
    '',
    '# ' + md(title),
    '',
    ...(original ? ['原件　' + md(original), ''] : []),
    body,
    '',
  ].join('\n');
  await atomic(dest, data, { exclusive: true });
  return { rel, folder: pieces.join('/'), id: hash(rel).slice(0, 20) };
}

// Images are delivered only with an authenticated request for a note. Never
// dereference remote embeds, file: URLs, parent paths, hard links or symlinks.
export async function noteImages(ctx, note) {
  const images = Object.create(null);
  const dir = path.resolve(ctx.vault, path.dirname(note.rel));
  if (!inside(ctx.vault, dir)) return images;
  let remaining = 5 * 1024 * 1024,
    count = 0;
  for (const m of (note.markdown || '').matchAll(/!\[[^\]\n]{0,180}\]\(([^)\n]{1,240})\)/g)) {
    if (++count > 20 || remaining < 1) break;
    try {
      const rel = decodeURIComponent(m[1]);
      if (
        !/^(?:附件|assets|attachments)\/[^./\\:?\0-\x1f][^/\\:?\0-\x1f]*\.(?:jpe?g|png|webp)$/i.test(
          rel,
        ) ||
        images[rel]
      )
        continue;
      const src = path.resolve(dir, rel);
      if (!inside(dir, src) || path.relative(src, await fs.realpath(src)) !== '') continue;
      const stat = await fs.lstat(src);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > Math.min(remaining, 2 * 1024 * 1024))
        continue;
      const d = await fs.readFile(src);
      if (d.length > stat.size) continue;
      const mime = d.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
        ? 'png'
        : d.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
          ? 'jpeg'
          : d.toString('ascii', 0, 4) === 'RIFF' && d.toString('ascii', 8, 12) === 'WEBP'
            ? 'webp'
            : '';
      if (!mime) continue;
      images[rel] = 'data:image/' + mime + ';base64,' + d.toString('base64');
      remaining -= d.length;
    } catch {
      /* Inaccessible attachments stay as captions, not broken links. */
    }
  }
  return images;
}

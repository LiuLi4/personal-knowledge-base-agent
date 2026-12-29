import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import { visibleText, officeText } from './html.mjs';
import { unzipSync, strFromU8 } from 'fflate';
import {
  assert,
  clean,
  hash,
  line,
  clip,
  md,
  atomic,
  inside,
  exists,
  safeName,
  dateKey,
} from './base.mjs';
import { classify } from './inventory.mjs';
import { createPractice, practiceSummary, property, readPractice, updatePractice } from './practice.mjs';

export const sections = [
  '个人简介',
  '工作经历',
  '项目经历',
  '教育经历',
  '专业技能',
  '实习经历',
  '研究成果',
  '个人作品',
];
const generatedDirs =
  /^(?:90 |91 |93 |99 |00 首页\/知识库导览(?: · 更新建议 |\.md$)|01 个人画像\/求职画像草稿(?: · 更新建议 |\.md$))/;
export const textHTML = visibleText;
export const noteId = (rel) => hash(rel).slice(0, 20);
export const cardRevision = (card) => (card ? hash(JSON.stringify(card)).slice(0, 16) : '');
export async function extract(name, buf, { preserve = false } = {}) {
  assert(buf.length <= 12 * 1024 * 1024, '单份文档上限 12 MB');
  const ext = path.extname(name).toLowerCase();
  let text = '';
  if (ext === '.pdf') {
    const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdf.getDocument({
      data: new Uint8Array(buf),
      isEvalSupported: false,
      useSystemFonts: true,
      cMapUrl: fileURLToPath(new URL('../node_modules/pdfjs-dist/cmaps/', import.meta.url)),
      cMapPacked: true,
      standardFontDataUrl: fileURLToPath(
        new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url),
      ),
    });
    try {
      const doc = await task.promise;
      assert(doc.numPages <= 100, 'PDF 超过 100 页，请先选择所需页');
      for (let i = 1; i <= doc.numPages; i++) {
        const p = await doc.getPage(i);
        const data = await p.getTextContent();
        text += data.items.map((x) => x.str + (x.hasEOL ? '\n' : '')).join('') + '\n';
        p.cleanup();
      }
    } finally {
      await task.destroy();
    }
  } else if (ext === '.docx' || ext === '.pptx') {
    let size = 0;
    const parts = unzipSync(new Uint8Array(buf), {
      filter: (f) => {
        if (!/^(word\/document|ppt\/slides\/slide\d+)\.xml$/.test(f.name)) return false;
        size += f.originalSize;
        assert(size <= 20 * 1024 * 1024, 'Office 文档展开过大');
        return true;
      },
    });
    for (const key of Object.keys(parts).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
      text += officeText(strFromU8(parts[key])) + '\n';
    }
  } else if (/^\.html?$/.test(ext)) text = textHTML(buf.toString('utf8'));
  else {
    assert(
      /^\.(txt|md|markdown|csv|json|rst|log)$/.test(ext),
      '支持 PDF、DOCX、PPTX、HTML、Markdown、CSV、JSON 和纯文本',
    );
    text = buf.toString('utf8');
    assert(!text.includes('\0') && !text.startsWith('PK\u0003'), '请使用 UTF-8 纯文本');
  }
  const out = clean(preserve ? text : text.normalize('NFKC'));
  assert(out.length, '没有可读文字。加密或扫描文档请改用可复制文字');
  return { text: out, truncated: text.length > 200000 };
}
export function suggest(text, name = '') {
  const raw = clean(text);
  const rows = raw
    .split(/\n|(?<=[。！？])\s*/)
    .map((s) => line(s.replace(/^[#>* \-\d.、]+/, ''), 200))
    .filter((x) => x.length >= 4);
  const notable = rows.filter((s) =>
    /负责|完成|构建|协调|撰写|推广|运营|落地|设计|交付|开发|实现|发布|优化|迭代|毕业|建设|主导|参与|推进|created|built|led|launched/i.test(
      s,
    ),
  );
  const category = classify(name + ' ' + rows.slice(0, 4).join(' '));
  return {
    title: line(name.replace(/\.[a-z]{2,5}$/i, '') || rows[0] || '待整理材料', 66),
    category,
    summary: rows[0] || line(raw, 180),
    points: [...new Set([...notable, ...rows])].slice(0, 5),
    keywords: [],
    warnings: ['摘录由本地规则挑选，请核对个人职责与事实。'],
  };
}
export function safeUrl(s) {
  if (!s) return '';
  try {
    const u = new URL(String(s).trim());
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return '';
    u.hash = '';
    // This job page uses a numeric postId as its only resource identifier.
    const postId =
      u.hostname === 'careers.tencent.com' && u.pathname === '/jobdesc.html'
        ? u.searchParams.get('postId')
        : null;
    u.search = postId && /^\d{1,24}$/.test(postId) ? '?postId=' + postId : '';
    return u.href;
  } catch {
    return '';
  }
}
export function normalizeCard(v = {}) {
  const section = sections.includes(v.section) ? v.section : '项目经历';
  const parent = section === '项目经历' ? v.parent : null;
  if (parent != null)
    assert(
      typeof parent.id === 'string' &&
        /^[a-f0-9]{20}$/.test(parent.id) &&
        typeof parent.rev === 'string' &&
        /^[a-f0-9]{16}$/.test(parent.rev),
      '项目所属经历的引用无效，请重新选择',
    );
  return {
    section,
    title: line(v.title, 112),
    subtitle: line(v.subtitle, 88),
    time: line(v.time, 48),
    points: (Array.isArray(v.points) ? v.points : [])
      .map((p) => line(p, 420))
      .filter(Boolean)
      .slice(0, 12),
    selected: v.selected === true,
    ...(parent == null ? {} : { parent: { id: parent.id, rev: parent.rev } }),
  };
}
export function materialBlock(input) {
  const v = normalizeCard(input);
  return [
    '## 求职选材',
    '',
    '<!-- pkb:resume ' +
      JSON.stringify({ ...v, points: undefined })
        .replaceAll('<', '\\u003c')
        .replaceAll('>', '\\u003e') +
      ' -->',
    ...v.points.map(
      (p) =>
        '- ' +
        line(p, 420)
          .replaceAll('<', '＜')
          .replaceAll('>', '＞')
          .replaceAll('[', '［')
          .replaceAll(']', '］'),
    ),
    '<!-- /pkb:resume -->',
    '',
  ].join('\n');
}
export function readCard(raw) {
  const m = raw.match(/<!-- pkb:resume ([^\n]+?) -->\s*\n([\s\S]*?)<!-- \/pkb:resume -->/);
  if (!m) return null;
  const meta = JSON.parse(m[1]);
  return normalizeCard({
    ...meta,
    points: m[2]
      .split('\n')
      .filter((l) => /^[-*] /.test(l))
      .map((l) => l.slice(2)),
  });
}
export async function addNote(ctx, input) {
  const title = line(clean(input.title), 110);
  const body = clean(input.text);
  assert(title && body, '请填写标题和正文');
  const source = line(clean(input.source), 80) || '手动补记';
  const url = safeUrl(input.url);
  const category = line(input.category, 50) || classify(title);
  const identity = hash([source, url, body.replace(/\s+/g, ' ')].join('\0'));
  const short = identity.slice(0, 12);
  const dir = await ctx.dir('92 收集箱');
  const earlier = (await fs.readdir(dir)).find((x) => x.endsWith(' ' + short + '.md'));
  if (earlier) return { created: false, name: earlier };
  const name = dateKey() + ' ' + safeName(title) + ' ' + short + '.md';
  const items = [
    '---',
    '编号: "IN-' + short + '"',
    '类型: ' + JSON.stringify(category),
    '来源: ' + JSON.stringify(source),
    '日期: ' + dateKey(),
    '范围: "仅本人回顾"',
    '状态: "待核"',
    '---',
    '',
    '# ' + md(title),
    '',
    '**来源**　' + md(source) + (url ? ' · ' + md(url) : ''),
    '',
    '## 记录',
    '',
    ...body
      .split('\n')
      .flatMap((x) => (x ? (x.match(/.{1,800}/gu) || []).map((piece) => '> ' + md(piece)) : ['>'])),
    '',
  ];
  if (input.card) {
    const card = normalizeCard(input.card);
    assert(card.title && card.points.length, '选材需要标题和至少一条内容');
    items.push(materialBlock({ ...card, selected: false }));
  }
  await atomic(path.join(dir, name), items.join('\n'), { exclusive: true });
  return { created: true, name };
}
// Undo only the escape characters introduced by md(). Literal command
// blocks are already plain text and may contain intentional backslashes.
const unescapePractice = (s) => s.replace(/\\([\\\x60*_[\]<>#!|~^])/g, '$1');
function practiceText(raw) {
  let fence = '';
  return raw
    .split(/\r?\n/)
    .map((s) => {
      if (fence) {
        if (s === fence) {
          fence = '';
          return '';
        }
        return s;
      }
      if (/^~{3,}$/.test(s)) {
        fence = s;
        return '';
      }
      return unescapePractice(
        s
          .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
          .replaceAll('**', '')
          .replace(/^> ?/, ''),
      );
    })
    .join('\n')
    .trim();
}

export async function library(ctx, selectedNoteId) {
  const notes = [],
    warnings = [];
  const walk = async (dir, depth = 0) => {
    if (depth > 9 || notes.length >= 5000) {
      warnings.push('目录较大，已达索引范围');
      return;
    }
    for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
      if (
        ent.name.startsWith('.') ||
        ent.isSymbolicLink() ||
        /^(node_modules|vendor|dist|build)$/.test(ent.name)
      )
        continue;
      const file = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(file, depth + 1);
        continue;
      }
      if (!ent.isFile() || !file.endsWith('.md')) continue;
      const rel = path.relative(ctx.vault, file).split(path.sep).join('/');
      if (notes.length >= 5000) {
        warnings.push('达到 5000 篇笔记上限');
        break;
      }
      if ((await fs.stat(file)).size > 2 * 1024 * 1024) {
        warnings.push('跳过超过 2 MB 的 Markdown');
        continue;
      }
      const body = await fs.readFile(file, 'utf8');
      const meta = body.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\s|$)/)?.[1] || '';
      const code = line(property(meta || body, '编号'), 70);
      const notionId = rel.startsWith('Notion/') && code.match(/^NOTION-([a-f0-9]{32})$/)?.[1];
      const category = line(clean(property(meta, '类型')), 55);
      const status = line(clean(property(meta, '状态')), 92);
      const practice = readPractice(meta, code, rel);
      const heading = body.match(/^# (.+)$/m)?.[1] || path.basename(rel, '.md');
      const title = line(practice ? unescapePractice(heading) : heading, 136);
      const id = noteId(rel);
      let card = null;
      try {
        if (!generatedDirs.test(rel)) card = readCard(body);
      } catch {
        warnings.push('简历块格式需要检查 · ' + rel);
      }
      if (card && !card.title) card = null;
      const visible = body
        .replace(/^---\r?\n[\s\S]*?\n---\s*/, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\]\(file:\/\/[^)\n]+\)/gi, '](local:original)')
        .trim();
      const markdown = practice ? visible.replace(/^# .+(?:\r?\n|$)/, '').trimStart() : visible;
      const content = notionId ? visible.replace(/^\[在 Notion 查看原文\].*$/m, '') : visible;
      const plain = practice
        ? practiceText(markdown)
        : content
            .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
            .replace(/^# .+$/m, '')
            .replaceAll('**', '')
            .replace(/^> ?/gm, '')
            .trim();
      let projectGroup = '';
      if (!/^(?:09 |90 |91 |93 |99 )/.test(rel)) {
        if (/重点项目|亮点项目/.test(category)) projectGroup = '重点项目';
        else if (/个人项目|个人产品|个人探索|独立项目/.test(category) || /^04 个人探索\//.test(rel))
          projectGroup = '个人探索';
        else if (/工作项目|工作期间项目/.test(category)) projectGroup = '工作项目';
        else if (
          card?.section === '项目经历' ||
          /项目记录|项目经历|项目档案|工程项目/.test(category) ||
          /^(?:\d+ )?(?:项目|项目档案|个人项目|项目经历)\//.test(rel)
        )
          projectGroup = '项目记录';
      }
      const method = /^09 方法库\//.test(rel);
      const outline = method
        ? (plain.match(/^#{2,3} .+/gm) || [])
            .slice(0, 9)
            .map((s) => s.replace(/^#+\s+/, ''))
            .join(' · ')
        : '';
      const abstract = plain
        .split('\n')
        .filter(
          (x) =>
            x.trim() && !/^(?:[|#·→]|打开本地原件|第一步 ·|方法索引 ·|来源　|原件　|[!])/.test(x.trim()),
        )
        .join(' ');
      notes.push({
        id,
        code,
        title,
        ...(notionId ? { notionId, emoji: line(property(meta, '图标'), 16) } : {}),
        rel,
        folder: rel.includes('/') ? rel.split('/')[0] : '其他',
        text: plain,
        ...(id === selectedNoteId ? { markdown } : {}),
        method,
        ...(practice ? { practice } : {}),
        category,
        status,
        projectGroup,
        pending: /待核|待复核|待补|未核/.test(status),
        snippet: line(
          clean(
            practice
              ? practiceSummary(plain, practice)
              : (projectGroup && card?.points?.[0]) || outline || abstract || plain,
          ),
          125,
        ),
        card,
        revision: hash(body).slice(0, 16),
        cardRev: cardRevision(card),
      });
    }
  };
  await walk(ctx.vault);
  notes.sort((a, b) => a.rel.localeCompare(b.rel, 'zh-CN', { numeric: true }));
  return { notes, warnings: [...new Set(warnings)] };
}
export async function attachCard(ctx, note, input) {
  assert(!generatedDirs.test(note.rel), '来源核对、动态和报告不自动成为求职经历');
  const card = normalizeCard(input);
  assert(card.title && card.points.length, '请提供选材标题和内容');
  return reviseNote(ctx, note, (old) => {
    const marker = materialBlock({ ...card, selected: false });
    const re = /(?:## 求职选材\s*)?<!-- pkb:resume [^\n]+? -->[\s\S]*?<!-- \/pkb:resume -->/;
    return re.test(old) ? old.replace(re, () => marker) : old.trimEnd() + '\n\n' + marker;
  });
}

export async function savePractice(ctx, input) {
  if (!input.id) return createPractice(ctx, input);
  const note = (await library(ctx)).notes.find((n) => n.id === input.id);
  assert(note?.practice && note.revision === input.revision, '实践笔记有变化，请刷新后重试');
  await reviseNote(ctx, note, (old) => updatePractice(old, note, input));
  return { id: note.id, rel: note.rel };
}

async function reviseNote(ctx, note, apply) {
  const source = path.join(ctx.vault, note.rel);
  assert(
    inside(ctx.vault, await fs.realpath(source)) && !(await fs.lstat(source)).isSymbolicLink(),
    '笔记已移动',
  );
  const old = await fs.readFile(source, 'utf8');
  assert(hash(old).slice(0, 16) === note.revision, '笔记已变化，请刷新');
  const updated = apply(old);
  assert(Buffer.byteLength(updated) <= 2 * 1024 * 1024, '更新后超过笔记 2 MB 上限，请另建笔记');
  const backup = ctx.file('backups');
  await fs.mkdir(backup, { mode: 0o700, recursive: true });
  const dest = path.join(backup, note.id + '-' + note.revision + '.md');
  if (!(await exists(dest))) await atomic(dest, old, { exclusive: true });
  assert((await fs.readFile(source, 'utf8')) === old, '检测到手动改动，请刷新');
  await atomic(source, updated);
  return { saved: true };
}

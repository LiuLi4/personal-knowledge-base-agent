// One explicit local transfer. Neither the index directory nor its settings are copied.
import path from 'node:path';
import fs from 'node:fs/promises';
import { assert, atomic, hash, inside, line, locked, realDir } from '../lib/base.mjs';
import { library, normalizeCard } from '../lib/knowledge.mjs';
import { profileData } from '../lib/resume.mjs';
import { normalizeJob } from '../lib/jobs.mjs';

export const maxTransfer = 64 * 1024 * 1024;
const portableName = (part) =>
  part &&
  !/^[.]|[. ]$|[<>:"/\\|?*\u0000-\u001f]|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(
    part,
  ) &&
  Buffer.byteLength(part) <= 255;
const canonical = (s) => s.normalize('NFC').toLowerCase();
function verifyEntries(files) {
  assert(Array.isArray(files) && files.length <= 5000, '迁移文件最多容纳 5000 篇笔记');
  const seen = new Set(),
    parents = new Set();
  for (const file of files) {
    const parts = typeof file?.rel === 'string' ? file.rel.split('/') : [];
    assert(
      parts.length >= 1 &&
        parts.length <= 10 &&
        parts.every(portableName) &&
        file.rel.endsWith('.md') &&
        parts.every((p) => !/^(?:node_modules|vendor|dist|build)$/i.test(p)),
      '文件名无法安全地在两端使用，请检查 Markdown 相对路径',
    );
    assert(
      typeof file.text === 'string' && Buffer.byteLength(file.text) <= 2 * 1024 * 1024,
      '存在无效或超过 2 MB 的笔记',
    );
    const k = canonical(file.rel);
    assert(!seen.has(k) && !parents.has(k), '存在跨平台同名笔记');
    for (let i = 1; i < parts.length; i++) {
      const parent = canonical(parts.slice(0, i).join('/'));
      assert(!seen.has(parent), '笔记与目录同名');
      parents.add(parent);
    }
    seen.add(k);
  }
}
function cards(list) {
  assert(Array.isArray(list) && list.length <= 1500, '简历选材异常');
  return list.map((value, i) => {
    assert(/^[a-f0-9]{20}$/.test(value.id) && /^[a-f0-9]{16}$/.test(value.rev), '选材来源无效');
    return {
      ...normalizeCard(value),
      id: value.id,
      rev: value.rev,
      modified: value.modified === true,
      order: Number.isFinite(value.order) ? value.order : i,
    };
  });
}
function version(v) {
  assert(/^[a-f0-9]{20}$/.test(v.id) && Number.isFinite(Date.parse(v.at)), '版本信息无效');
  const { role, layout, accent, compact, onePage, font, fontSize, standaloneProjects } = profileData(
    v.style,
  );
  return {
    id: v.id,
    name: line(v.name, 48),
    at: new Date(v.at).toISOString(),
    style: { role, layout, accent, compact, onePage, font, fontSize, standaloneProjects },
    cards: cards(v.cards),
  };
}
function normalize(data) {
  verifyEntries(data.notes);
  assert(Array.isArray(data.versions?.items) && data.versions.items.length <= 80, '版本记录异常');
  assert(Array.isArray(data.jobs) && data.jobs.length <= 20000, '岗位记录异常');
  const jobs = data.jobs.map((value) => {
    const record = normalizeJob(value);
    assert(record, '岗位记录无法解析');
    return { ...record, captured: line(value.captured, 24) || record.captured };
  });
  return {
    notes: data.notes.map(({ rel, text }) => ({ rel, text })),
    resume: { profile: profileData(data.resume?.profile), cards: cards(data.resume?.cards || []) },
    versions: {
      items: data.versions.items.map(version),
      ...(data.versions.previous ? { previous: version(data.versions.previous) } : {}),
    },
    jobs,
  };
}
export async function exportData(ctx) {
  return locked(ctx, async () => {
    const collection = await library(ctx);
    assert(
      !collection.warnings.some((s) => /超过|上限|已达/.test(s)),
      '存在超过索引范围的笔记，请先处理后再迁移',
    );
    const notes = [];
    let total = 0;
    for (const note of collection.notes) {
      const file = path.join(ctx.vault, note.rel);
      const real = await fs.realpath(file);
      assert(
        inside(ctx.vault, real) && path.relative(file, real) === '' && (await fs.lstat(file)).isFile(),
        '笔记来源已变更',
      );
      const text = await fs.readFile(file, 'utf8');
      assert(hash(text).slice(0, 16) === note.revision, '笔记内容正在修改，请稍后重新导出');
      total += Buffer.byteLength(text);
      assert(total < maxTransfer, '迁移文件上限为 64 MB');
      notes.push({ rel: note.rel, text });
    }
    const data = normalize({
      notes,
      resume: await ctx.load('resume', {}),
      versions: await ctx.load('versions', { items: [] }),
      jobs: await ctx.load('jobs', []),
    });
    const file = JSON.stringify({ format: 'pkb-transfer-v1', data, digest: hash(JSON.stringify(data)) });
    assert(Buffer.byteLength(file) <= maxTransfer, '迁移文件超过 64 MB');
    return file;
  });
}
export function readTransfer(raw) {
  assert(
    typeof raw === 'string' && Buffer.byteLength(raw) <= maxTransfer,
    '请选择小于 64 MB 的 .pkb 文件',
  );
  let envelope;
  try {
    envelope = JSON.parse(raw);
  } catch {
    throw Error('无法识别迁移文件');
  }
  assert(
    envelope?.format === 'pkb-transfer-v1' &&
      envelope.data &&
      hash(JSON.stringify(envelope.data)) === envelope.digest,
    '迁移文件不完整或版本不兼容',
  );
  return normalize(envelope.data);
}
export async function restoreData(ctx, input) {
  const data = normalize(input);
  return locked(ctx, async () => {
    assert((await fs.readdir(ctx.vault)).length === 0, '请恢复到新建的空文件夹');
    for (const rel of ['resume', 'versions', 'jobs'])
      assert((await ctx.load(rel, null)) === null, '目标库已有数据，停止写入');
    const ids = new Map();
    for (const { rel, text } of data.notes) {
      const parts = rel.split('/');
      let parent = ctx.vault;
      for (const part of parts.slice(0, -1)) {
        parent = await realDir(path.join(parent, part), true);
        assert(inside(ctx.vault, parent), '目标路径超出知识库');
      }
      const dest = path.join(parent, parts.at(-1));
      await atomic(dest, text, { exclusive: true });
      const saved = path
        .relative(ctx.vault, await fs.realpath(dest))
        .split(path.sep)
        .join('/');
      assert(
        inside(ctx.vault, dest) && hash(await fs.readFile(dest)) === hash(text),
        '迁入后内容校验失败',
      );
      ids.set(hash(rel).slice(0, 20), hash(saved).slice(0, 20));
    }
    const groups = [data.resume, ...data.versions.items, data.versions.previous].filter(Boolean);
    for (const item of groups) {
      for (const card of item.cards) {
        card.id = ids.get(card.id) || card.id;
        const parentId = ids.get(card.parent?.id);
        if (parentId && parentId !== card.parent.id) {
          // A filesystem may normalize Unicode in a path. Keep the original Markdown intact.
          card.parent.id = parentId;
          card.modified = true;
        }
      }
    }
    for (const name of ['resume', 'versions', 'jobs'])
      await atomic(ctx.file(name + '.json'), data[name], { exclusive: true });
  });
}

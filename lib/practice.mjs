import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { assert, atomic, clean, dateKey, hash, inside, line, md, realDir, safeName } from './base.mjs';

export const practiceTypes = {
  study: {
    label: '开源学习',
    folder: '02 学习研究/开源学习',
    stages: ['待学习', '阅读中', '已跑通', '已复现', '已应用', '已暂停'],
    section: '专业技能',
    focus: '想弄懂的问题',
    detail: '实验步骤与学习心得',
  },
  project: {
    label: '项目探索',
    folder: '04 个人探索/项目探索',
    stages: ['构思中', '验证中', '原型完成', '已发布', '已暂停', '已归档'],
    section: '项目经历',
    focus: '要验证的想法',
    detail: '我做了什么、验证结果与取舍',
  },
  tool: {
    label: '常用软件',
    folder: '09 方法库/07 常用软件',
    stages: ['待试用', '试用中', '常用', '已停用'],
    section: '专业技能',
    focus: '使用场景',
    detail: '操作步骤与使用心得',
  },
};

export function property(meta, key) {
  const raw = meta.match(new RegExp('^' + key + ':[ \\t]*(.*)$', 'm'))?.[1].trim() || '';
  try {
    if (raw.startsWith('"')) return JSON.parse(raw);
    if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replaceAll("''", "'");
    return raw;
  } catch {
    return '';
  }
}

// Only notes authored with this template participate in progress updates.
// Keep the visible Obsidian properties as the source of truth.
export function readPractice(meta, code, rel) {
  if (!/^PR-[a-f0-9]{12}$/.test(code)) return;
  const kind = Object.keys(practiceTypes).find((k) => rel.startsWith(practiceTypes[k].folder + '/'));
  if (!kind || property(meta, '类型') !== practiceTypes[kind].label) return;
  return {
    kind,
    section: practiceTypes[kind].section,
    version: line(clean(property(meta, '版本')), 80),
    url: line(clean(property(meta, '来源链接')), 500),
    updated: line(property(meta, '最近更新'), 19),
  };
}

const credential =
  /(?:^|[^a-z0-9])(?:[\w.-]*token|authorization|x-api-key|cookie)["']?\s*[:=]\s*\S|--(?:[\w-]*token|api-key)\s+\S|\bbearer\s+[a-z0-9._-]{6,}/i;
function text(raw, max, literal = false) {
  const normalized = String(raw ?? '').replace(/\r\n?/g, '\n');
  const value = literal && normalized.trim() ? normalized : normalized.trim();
  assert(
    value.length <= max && (literal || !value.includes('\n')),
    '字段过长或含换行，最多 ' + max + ' 字',
  );
  assert(
    clean(value) === value.trim() && !credential.test(value) && !/<!--|<%/.test(value),
    '请移除联系方式、敏感字段和脚本标记',
  );
  return value;
}

// A fence longer than any run in the input keeps copied shell examples inert
// in both the Obsidian vault and the preview, without wrapping or reflowing them.
function literalBlock(value) {
  const longest = Math.max(2, ...(value.match(/~+/g) || []).map((x) => x.length));
  const fence = '~'.repeat(longest + 1);
  return [fence, value, fence, ''];
}

function link(raw) {
  const v = text(raw, 500);
  if (!v) return '';
  let u;
  try {
    u = new URL(v);
  } catch {}
  assert(
    u?.protocol === 'https:' &&
      u.hostname.includes('.') &&
      !u.username &&
      !u.password &&
      !u.search &&
      (!u.hash ||
        (/^#[a-z0-9._-]{1,110}$/i.test(u.hash) &&
          !/token|authorization|secret|password|api[_-]?key/i.test(u.hash))) &&
      !/[\s<>\\]/.test(v),
    '请使用 HTTPS 公开链接，移除登录信息、查询参数与鉴权片段',
  );
  const result = u.href.replaceAll('(', '%28').replaceAll(')', '%29');
  assert(result.length <= 500, '编码后的网址过长，请缩短链接');
  return result;
}
const showLink = (url) => '[' + md(url) + '](' + url + ')';

export function practiceSummary(plain, practice) {
  const { focus, detail } = practiceTypes[practice.kind];
  const recent = plain.split(/^## /m, 2)[1]?.split('\n').slice(1) || [];
  return (
    recent
      .map((x) => x.trim())
      .filter(
        (x) =>
          x &&
          !/^~{3,}$/.test(x) &&
          x !== detail &&
          !x.startsWith('来源　') &&
          !x.startsWith('本人贡献　仅作学习记录'),
      )
      .map((x) => (x.startsWith(focus + '　') ? x.slice(focus.length + 1) : x))
      .join(' · ') ||
    practice.url ||
    '打开笔记查看记录'
  );
}
function progress(input, prior) {
  const kind = prior?.practice.kind || input.kind;
  assert(Object.hasOwn(practiceTypes, kind), '请选择实践类型');
  const def = practiceTypes[kind];
  const stage = input.stage;
  assert(def.stages.includes(stage) || (prior && stage && prior.status === stage), '请选择当前阶段');
  const version = text(input.version ?? prior?.practice.version, 80),
    url = link(input.url ?? prior?.practice.url);
  const focus = text(input.focus, 240),
    detail = text(input.detail, 12000, true);
  const evidence = text(input.evidence, 500),
    next = text(input.next, 240);
  const shortcut = kind === 'tool' ? text(input.shortcut, 1200, true) : '';
  const contribution = kind === 'study' ? text(input.contribution, 500) : '';
  assert(!contribution || evidence, '声明开源贡献时请附上本人提交的 PR、提交记录或其他证据');
  assert(
    focus ||
      detail ||
      shortcut ||
      next ||
      contribution ||
      evidence ||
      (prior
        ? stage !== prior.status || version !== prior.practice.version || url !== prior.practice.url
        : url),
    prior ? '请更新阶段、版本或补充本次进展' : '请补充来源、学习目标或实践内容',
  );
  const now = new Date(),
    today = dateKey(now);
  const updated = today + ' ' + now.toTimeString().slice(0, 8);
  const properties = { 状态: stage, 版本: version, 来源链接: url, 最近更新: updated };
  const lines = [
    '## ' + updated.slice(0, 16) + ' · ' + md(stage) + (version ? ' · ' + md(version) : ''),
    '',
    ...(focus ? ['**' + def.focus + '**　' + md(focus), ''] : []),
    ...(detail
      ? [
          '**' + def.detail + '**',
          '',
          ...(detail.length > 800 || /\s{2}|\t|\n|^\s|\s$/.test(detail)
            ? literalBlock(detail)
            : ['> ' + md(detail), '']),
        ]
      : []),
    ...(shortcut ? ['**快捷键或命令**', '', ...literalBlock(shortcut)] : []),
    ...(kind === 'study'
      ? ['**本人贡献**　' + (contribution ? md(contribution) : '仅作学习记录，未声明贡献'), '']
      : []),
    ...(evidence
      ? ['**验证与证据**　' + (/^https?:/i.test(evidence) ? showLink(link(evidence)) : md(evidence)), '']
      : []),
    ...(next ? ['**下一步**　' + md(next), ''] : []),
    ...(url ? ['**来源**　' + showLink(url), ''] : []),
  ];
  return { def, today, properties, entry: lines.join('\n') };
}

export async function createPractice(ctx, input) {
  const { def, today, properties, entry } = progress(input);
  const title = text(input.title, 110);
  assert(title, '请填写名称');
  const file = safeName(title) + '.md';
  assert(!/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\./i.test(file), '请更换名称');
  let dir = ctx.vault;
  for (const folder of def.folder.split('/')) {
    dir = await realDir(path.join(dir, folder), true);
    assert(inside(ctx.vault, dir), '实践目录不可用');
  }
  const canonical = (x) => x.normalize('NFC').toLowerCase();
  assert(
    !(await fs.readdir(dir)).some((x) => canonical(x) === canonical(file)),
    '已有同名笔记，请打开原笔记更新进展或更换名称',
  );
  const rel = def.folder + '/' + file;
  const meta = {
    编号: 'PR-' + hash(rel).slice(0, 12),
    类型: def.label,
    日期: today,
    范围: '仅本人回顾',
    ...properties,
  };
  const body = [
    '---',
    ...Object.entries(meta).map(([key, v]) => key + ': ' + JSON.stringify(v)),
    '---',
    '',
    '# ' + md(title),
    '',
    entry,
  ].join('\n');
  await atomic(path.join(dir, file), body, { exclusive: true });
  return { rel, id: hash(rel).slice(0, 20) };
}

export function updatePractice(old, note, input) {
  assert(note.practice, '仅支持更新日常实践笔记');
  const { properties, entry } = progress(input, note);
  // Prepend one dated section, keeping hand-written notes and any résumé block intact.
  const match = old.match(/^---(\r?\n)([\s\S]*?)\r?\n---[ \t]*\r?\n([\s\S]*)$/);
  assert(match && /^# .+$/m.test(match[3]), '笔记结构已变化，请检查属性和标题');
  const [, eol, header, content] = match;
  const rows = header.split(eol);
  for (const [key, value] of Object.entries(properties)) {
    const i = rows.findIndex((s) => s.startsWith(key + ':'));
    const row = key + ': ' + JSON.stringify(value);
    if (i === -1) rows.push(row);
    else {
      assert(
        !/^\s/.test(rows[i + 1] || '') && !rows.slice(i + 1).some((s) => s.startsWith(key + ':')),
        '请在 Obsidian 将「' + key + '」整理为单行属性',
      );
      rows[i] = row;
    }
  }
  const body = content.replace(/^# .+$/m, (h) => h + eol + eol + entry.replaceAll('\n', eol));
  return ['---', ...rows, '---', body].join(eol);
}

// Enumerate names only. Do not resolve shortcuts, inspect bundle contents or
// infer which applications have been used from the presence of a launcher.
export async function appNamesFromDirectories(platform, roots) {
  if (!['darwin', 'win32'].includes(platform)) return [];
  const names = new Map();
  const mac = platform === 'darwin';
  for (const root of roots) {
    try {
      if (!(await fs.lstat(root)).isDirectory()) continue;
      for (const item of await fs.readdir(root, { withFileTypes: true })) {
        if (item.isSymbolicLink() || item.name.startsWith('.')) continue;
        if (
          mac
            ? !item.isDirectory() || !/\.app$/i.test(item.name)
            : !item.isFile() || !/\.lnk$/i.test(item.name)
        )
          continue;
        const name = item.name.slice(0, -4).normalize('NFC').trim();
        if (!name || name.length > 110 || /[\/\\\r\n]/.test(name) || clean(name) !== name) continue;
        if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
      }
    } catch {
      // Missing or inaccessible directories do not prevent manual entry.
    }
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
}

export async function localAppNames() {
  if (process.platform === 'darwin')
    return appNamesFromDirectories('darwin', ['/Applications', path.join(os.homedir(), 'Applications')]);
  if (process.platform === 'win32') {
    const roots = [process.env.ProgramData, process.env.APPDATA]
      .filter((base) => base && /^[a-z]:[\\/]/i.test(base))
      .map((base) => path.join(base, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
    return appNamesFromDirectories('win32', roots);
  }
  return [];
}

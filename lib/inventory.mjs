import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { constants } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT, assert, inside, realDir, expand, hash, line, md, clean, atomic } from './base.mjs';

const run = promisify(execFile);
export const readable = /\.(md|markdown|txt|pdf|docx|pptx|json|csv|html?|log|rst)$/i;
const skipDir =
  /^(?:ChatGPT|node_modules|vendor|target|out|dist|venv|env|__pycache__|deriveddata|pods|bower_components|coverage|build|cache|caches|tmp|temp|bin|obj|logs?|backups?|library|applications|appdata|windows|program files(?: \(x86\))?|system|public|private|mnt|etc|proc|sys|dev|run|boot|lost\+found|anaconda\d*|miniconda\d*|Music|Pictures|Movies|回收站|附件|缓存|备份|相片|照片|证件|合同|个人信息|入职材料|体检|医疗|银行|财务|发票|报销|通讯录|聊天记录|钥匙串|证书|敏感|私密|TencentMeeting|微信|WeChat Files|WeChat|Postman|cert|oradiag_.*|nacos|OneDrive.*|iCloud.*|Google Drive.*|Dropbox.*|Creative Cloud Files|Mobile Documents|CloudStorage|\\.Trash|ChatStorage|.*\\.app|.*\\.photoslibrary|.*\\.framework|.*\\.bundle|.*\\.xcassets)$/i;
const secret =
  /(银行卡|密码|私钥|密钥|账号密码|身份证|户口|社保|病历|体检|病假|就医|发票|收据|入职材料|工资|薪酬|税单|保险|护照|驾驶证|结婚证|保密|涉密|聊天记录|通讯录|应聘者|候选人|他人简历|钱包|password|credentials?|private[-_ ]?key|id_rsa|id_ed25519|access[-_ ]?token|secret|keychain|wallet|cookies?|^\.env|^\.git|^\.ssh|^\.aws|^\.gnupg|\.(?:p12|pem|key|pfx|crt|cer|jks|kdbx|sqlite3?|db|keystore|mobileprovision)$)/i;
const cloud = /(?:\.icloud$|\.cloud$|\.gdoc$|\.gsheet$|\.gslides$)/i;
export const categories = [
  '求职材料',
  '工作复盘',
  '教育研究',
  '内容创作',
  '工程项目',
  '学习笔记',
  '其他材料',
];
export function classify(filename) {
  const text = filename.normalize('NFKC');
  if (/简历|履历|求职|resume|curriculum.vitae|(?:^|[\s/_-])cv[. _-]/i.test(text)) return categories[0];
  if (/述职|复盘|周报|年报|汇报|绩效|总结|review|retrospective/i.test(text)) return categories[1];
  if (/论文|研究|答辩|毕业|开题|著作权|软著|专利|课程|thesis|academic|paper/i.test(text))
    return categories[2];
  if (/自媒体|文案|脚本|视频|公众号|知乎|小红书|抖音|博客|创作|blog|post|稿件/i.test(text))
    return categories[3];
  if (
    /项目|开发|产品|需求|架构|设计|部署|readme|changelog|proposal|architecture|project|方案|\.ipynb\b/i.test(
      text,
    )
  )
    return categories[4];
  if (/学习|笔记|教程|读书|课堂|notes?|tutorial|book/i.test(text)) return categories[5];
  return categories[6];
}
export function protectedPath(f) {
  const rel = inside(os.homedir(), f)
    ? path.relative(os.homedir(), f)
    : path.relative(path.parse(f).root, f);
  return rel
    .split(path.sep)
    .some(
      (n, i, arr) =>
        n && (n.startsWith('.') || secret.test(n) || (i < arr.length - 1 && skipDir.test(n))),
    );
}
export async function allowedRoot(ctx, raw) {
  const root = expand(raw);
  assert(
    root !== path.parse(root).root && !protectedPath(root) && !skipDir.test(path.basename(root)),
    '不支持系统、凭据或云盘目录',
  );
  const real = await realDir(root);
  assert(
    !protectedPath(real) &&
      !skipDir.test(path.basename(real)) &&
      !inside(ctx.home, real) &&
      !inside(ctx.vault, real) &&
      !(ctx.otherVaults || []).some((p) => inside(p, real)) &&
      !inside(ROOT, real),
    '不支持私有索引、源码或已排除目录',
  );
  return real;
}
function blocked(ctx, absolute) {
  return [
    ctx.vault,
    ctx.home,
    ROOT,
    ...(ctx.otherVaults || []),
    ...(ctx.cfg.exclude || []).map(expand),
  ].some((p) => inside(p, absolute));
}
async function canReadLocal(file, stat) {
  if (cloud.test(file) || (stat.size > 0 && stat.blocks === 0)) return false;
  if (process.platform === 'darwin') {
    const info = await run('/usr/bin/stat', ['-f', '%Sf', file], { timeout: 4000 });
    if (/dataless|offline/i.test(info.stdout)) return false;
  }
  return true;
}
// Only explicitly selected documents reach this function. Recheck the path after inventory.
export async function bytes(ctx, file, max = 12 * 1024 * 1024, roots = null) {
  const abs = expand(file);
  assert(
    !protectedPath(abs) && readable.test(abs) && !blocked(ctx, abs),
    '该文件不支持导入或属于排除项',
  );
  const real = await fs.realpath(abs);
  assert(real === abs && (!roots || roots.some((r) => inside(r, real))), '物理路径越界或已变动');
  const info = await fs.lstat(real);
  assert(
    info.isFile() && info.size <= max && (await canReadLocal(real, info)),
    '文件不可用、过大或未下载',
  );
  const fd = await fs.open(real, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const s = await fd.stat();
    assert(
      s.size <= max && s.ino === info.ino && s.dev === info.dev && s.isFile(),
      '文件在读取前发生变化',
    );
    const buffer = Buffer.alloc(s.size);
    let done = 0;
    while (done < buffer.length) {
      const x = await fd.read(buffer, done, buffer.length - done, done);
      if (!x.bytesRead) break;
      done += x.bytesRead;
    }
    const after = await fd.stat();
    assert(
      done === s.size && after.size === s.size && after.mtimeMs === s.mtimeMs,
      '文件在读取时发生变化',
    );
    return buffer;
  } finally {
    await fd.close();
  }
}
export async function inventory(ctx, rootNames, options = {}) {
  const roots = [],
    unavailable = [],
    repoDirs = [],
    entries = [],
    skipped = {},
    types = {},
    classes = {};
  const total = {
    enumerated: 0,
    candidates: 0,
    excluded: 0,
    offline: 0,
    failed: 0,
    skippedDirs: 0,
    links: 0,
  };
  const max = options.maxFiles ?? ctx.cfg.maxFiles ?? 800000;
  const maxDepth = options.maxDepth ?? ctx.cfg.maxDepth ?? 40;
  assert(Array.isArray(rootNames) && rootNames.length > 0, '请先配置资料目录');
  const skip = (reason, n = 1) => {
    skipped[reason] = (skipped[reason] || 0) + n;
  };
  for (const name of rootNames) {
    try {
      const real = await allowedRoot(ctx, name);
      if (!roots.includes(real)) roots.push(real);
    } catch (e) {
      unavailable.push({ path: line(name, 500), reason: e.code || 'excluded' });
    }
  }
  roots.sort((a, b) => a.length - b.length);
  const chosen = roots.filter((r, i) => !roots.slice(0, i).some((q) => inside(q, r)));
  const byRoot = {};
  let truncated = false;
  const ignore = [
    ctx.vault,
    ctx.home,
    path.resolve(ROOT),
    ...(ctx.otherVaults || []),
    ...(ctx.cfg.exclude || []).map(expand),
  ];
  const excluded = (p) =>
    ignore.some((v) =>
      process.platform === 'win32' ? inside(v, p) : p === v || p.startsWith(v + path.sep),
    );
  for (const root of chosen) {
    const sub = (byRoot[root] = {
      enumerated: 0,
      candidates: 0,
      excluded: 0,
      offline: 0,
      failed: 0,
      skippedDirs: 0,
      links: 0,
    });
    const mark = (reason) => {
      total[reason]++;
      sub[reason]++;
    };
    const q = [[root, 0, false]];
    while (q.length && !truncated) {
      const [dir, depth, inRepo] = q.pop();
      if (excluded(dir)) {
        skip('输出目录');
        mark('skippedDirs');
        continue;
      }
      let list;
      try {
        if ((await fs.realpath(dir)) !== dir) throw Error('path changed');
        list = await fs.readdir(dir, { withFileTypes: true });
      } catch (e) {
        unavailable.push({ path: dir, reason: e.code || 'changed' });
        continue;
      }
      if (list.some((x) => x.name === '.obsidian')) {
        skip('Obsidian');
        mark('skippedDirs');
        continue;
      }
      const hasGit = list.some((x) => x.name === '.git' && x.isDirectory());
      if (hasGit) repoDirs.push(dir);
      const repo = inRepo || hasGit;
      for (const item of list.sort((a, b) => a.name.localeCompare(b.name))) {
        if (total.enumerated >= max) {
          truncated = true;
          break;
        }
        const n = item.name,
          full = path.join(dir, n);
        if (item.isSymbolicLink()) {
          mark('links');
          continue;
        }
        if (item.isDirectory()) {
          if (
            n.startsWith('.') ||
            secret.test(n) ||
            skipDir.test(n) ||
            excluded(full) ||
            depth >= maxDepth
          ) {
            skip(depth >= maxDepth ? '达到深度限制' : '排除目录');
            mark('skippedDirs');
            continue;
          }
          q.push([full, depth + 1, repo]);
          continue;
        }
        if (!item.isFile()) continue;
        mark('enumerated');
        if (cloud.test(n)) {
          mark('offline');
          continue;
        }
        if (n.startsWith('.') || n.startsWith('~') || secret.test(n) || excluded(full)) {
          mark('excluded');
          skip('隐藏、凭据、敏感或用户排除');
          continue;
        }
        if (
          !/\.(?:md|markdown|rst|txt|rtf|pdf|docx?|pptx?|xlsx?|odt|odp|pages|keynote|numbers|ipynb|tex|html?|csv|mov|mp4|m4v|srt|vtt|mp3|m4a|drawio|fig|xmind|epub)$/i.test(
            n,
          ) ||
          (repo &&
            !/^(readme|changelog|architecture|design|roadmap|contributing|项目|需求|设计|复盘)|\.(?:pptx?|docx?|pdf|ipynb)$/i.test(
              n,
            ) &&
            !/\.(md|markdown|rst)$/i.test(n))
        ) {
          mark('excluded');
          skip('其他格式或源代码');
          continue;
        }
        try {
          const st = await fs.lstat(full);
          if (!st.isFile()) {
            mark('failed');
            continue;
          }
          if (st.size > 0 && st.blocks === 0) {
            mark('offline');
            continue;
          }
          const ext = path.extname(n).slice(1).toLowerCase();
          let category = classify(n);
          if (category === '其他材料') {
            if (['mp3', 'mov', 'mp4', 'm4v', 'm4a', 'srt', 'vtt'].includes(ext)) category = '音视频素材';
            else if (/(?:^|[/\\])(?:校招|求职|面试)(?:[/\\]|$)/.test(dir)) category = '求职材料';
            else if (/毕业论文|开题|答辩|软著/.test(dir)) category = '教育研究';
            else if (repo) category = '工程项目';
            else if (ext === 'ipynb') category = '学习笔记';
          }
          entries.push({
            id: hash(full).slice(0, 20),
            root,
            path: path.relative(root, full),
            ext,
            category,
            size: st.size,
            mtime: Math.round(st.mtimeMs),
            project: repo,
          });
          mark('candidates');
          types[ext] = (types[ext] || 0) + 1;
          classes[category] = (classes[category] || 0) + 1;
        } catch {
          mark('failed');
        }
      }
    }
    if (truncated) break;
  }
  assert(
    total.enumerated === total.excluded + total.candidates + total.failed + total.offline,
    '盘点计数不平衡',
  );
  entries.sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id));
  return {
    at: new Date().toISOString(),
    roots: chosen,
    total,
    classes,
    types,
    byRoot,
    skipped,
    unavailable,
    truncated,
    repoDirs,
    entries,
  };
}
export function changes(previous, current) {
  const old = new Map((previous?.entries || []).map((x) => [x.id, x]));
  const added = [],
    changed = [];
  for (const rec of current.entries) {
    const was = old.get(rec.id);
    if (!was) added.push(rec);
    else if (was.mtime !== rec.mtime || was.size !== rec.size) changed.push(rec);
    old.delete(rec.id);
  }
  return { added, changed, missing: [...old.values()] };
}
export function inventoryNote(r, delta) {
  const t = r.total;
  return [
    '# 本地资料盘点',
    '',
    '盘点时间 ' + r.at + '。仅统计文件元数据。文件名和目录名只表示线索，未自动推断归属或工作经历。',
    '',
    '| 范围 | 已枚举文件 | 待核候选 | 已排除 | 未下载 | 失败 |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(r.byRoot).map(
      ([root, x]) =>
        '| ' +
        md(path.basename(root)) +
        ' | ' +
        [x.enumerated, x.candidates, x.excluded, x.offline, x.failed].join(' | ') +
        ' |',
    ),
    '| 合计 | ' + [t.enumerated, t.candidates, t.excluded, t.offline, t.failed].join(' | ') + ' |',
    '',
    '跳过目录 ' +
      t.skippedDirs +
      ' 个，跳过链接 ' +
      t.links +
      ' 个，无法遍历 ' +
      r.unavailable.length +
      ' 处。未遍历的目录内部不计入已枚举文件。' +
      (r.truncated ? '已达文件上限，范围尚未遍历完毕。' : ''),
    '',
    '## 待核材料',
    '',
    ...Object.entries(r.classes).map(([k, v]) => '- ' + k + ' · ' + v + ' 份'),
    '',
    '发现 ' + r.repoDirs.length + ' 个本地 Git 仓库。来源目录和明细仅留在本机私有索引。',
    '',
    '较上次新增 ' +
      delta.added.length +
      ' 份，发生变化 ' +
      delta.changed.length +
      ' 份，此次未见 ' +
      delta.missing.length +
      ' 份。此次未见不代表已删除。',
    '',
  ].join('\n');
}
export async function selected(ctx, id) {
  const scan = await ctx.load('inventory', null);
  const rec = scan?.entries.find((x) => x.id === id);
  assert(rec, '找不到已盘点的材料');
  const root = await allowedRoot(ctx, rec.root);
  assert(
    !ctx.cfg.roots || ctx.cfg.roots.some((p) => inside(expand(p), root)),
    '材料已超出当前范围，请重新盘点',
  );
  const abs = path.resolve(root, rec.path);
  const st = await fs.lstat(abs);
  assert(st.size === rec.size && Math.round(st.mtimeMs) === rec.mtime, '材料已变化，请重新盘点');
  return { rec, buffer: await bytes(ctx, abs, undefined, [root]) };
}

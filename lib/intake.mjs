import { assert, clean, line } from './base.mjs';
import {
  sections,
  addNote,
  normalizeCard,
  materialBlock,
  readCard,
  noteId,
  cardRevision,
} from './knowledge.mjs';
import { canOwnProject, projectSection } from './placement.mjs';
import { workspace, saveWorkspace } from './resume.mjs';

const headings = [
  /^(?:个人简介|个人优势|个人介绍|职业概述|自我评价|关于我|profile|summary|aboutme)$/i,
  /^(?:工作经历|工作经验|职业经历|任职经历|workexperience|employment|professionalexperience)$/i,
  /^(?:(?:工作期间)?(?:主要|重点|代表)?项目(?:经历|经验|实践|介绍)?|个人项目|projects?|projectexperience)$/i,
  /^(?:教育经历|教育背景|学历信息|教育信息|学习经历|education)$/i,
  /^(?:技术栈|专业技能|技能专长|技能清单|核心技能|专业能力|个人技能|技术能力|skills|technicalskills)$/i,
  /^(?:实习经历|实习经验|实习实践|internships?|internshipexperience)$/i,
  /^(?:科研经历|学术成果|研究成果|论文与专利|publications|research)$/i,
  /^(?:个人作品|开源项目|代表作品|作品集|portfolio)$/i,
];
const range =
  /(?:19|20)\d{2}[年./-]\s*\d{1,2}月?\s*(?:[-–—~至])\s*(?:(?:19|20)\d{2}[年./-]\s*\d{1,2}月?|至今|现在|present|now)/i;
const bullet = /^(?:[•·●◆▪◎▸◦*+-]|\d{1,2}[.、)])\s*/;
function label(row) {
  const short = row.replace(/[\s#*【】\[\]:：]/g, '');
  if (short.length > 28) return '';
  return sections[headings.findIndex((re) => re.test(short))] || '';
}
// Preserve lines from the original text. Never infer a date, role or achievement.
export function splitResume(raw) {
  const input = clean(raw).normalize('NFKC');
  const rows = input
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  let section = '',
    block = [];
  const drafts = [];
  let skipped = 0;
  const flush = () => {
    if (!section || !block.length) return;
    const origin = block.join('\n');
    const date = origin.match(range)?.[0] || '';
    const first = block[0]
      .replace(/^#+\s*/, '')
      .replace(range, '')
      .replace(/^[\s|,，]+|[\s|,，]+$/g, '');
    const hasHeading =
      !['个人简介', '专业技能'].includes(section) &&
      block.length > 1 &&
      first.length > 1 &&
      first.length < 75 &&
      !bullet.test(first) &&
      !/[。！？;；]$/.test(first);
    const [title, subtitle] = hasHeading ? first.split(/\s*[|｜]\s*/) : [section, ''];
    const statements = block
      .slice(hasHeading ? 1 : 0)
      .map((r) => r.replace(bullet, '').trim())
      .filter((s) => s && s !== date);
    const points = statements.flatMap((s) => s.match(/.{1,420}/gu) || []).filter(Boolean);
    if (points.length)
      drafts.push({
        section,
        title,
        subtitle: subtitle || '',
        time: date,
        text: origin,
        points: points.slice(0, 12),
        more: points.length > 12,
      });
    block = [];
  };
  for (const row of rows) {
    const heading = label(row);
    if (heading) {
      flush();
      section = heading;
      continue;
    }
    if (
      !section ||
      /^(?:姓名|性别|联系电话|联系方式|出生年月|期望薪资|求职意向|身份证号|邮箱|电话|住址|年龄|微信号)\s*[:：]|\[(?:手机|邮箱|证件号|凭据|私钥|敏感字段)已隐藏\]/.test(
        row,
      )
    ) {
      skipped++;
      continue;
    }
    if (
      !['个人简介', '专业技能'].includes(section) &&
      block.length &&
      (/^#{2,4}\s+/.test(row) ||
        (range.test(row) && block.some((s) => range.test(s)) && !bullet.test(row)))
    )
      flush();
    block.push(row);
  }
  flush();
  assert(drafts.length, '未找到分行的板块标题。可添加“工作经历”“项目经历”等独立标题，或返回手动选材。');
  assert(drafts.length <= 30, '单次最多整理 30 段，请分批导入');
  return { drafts, skipped };
}

export async function importSections(ctx, input) {
  assert(
    Array.isArray(input.items) && input.items.length && input.items.length <= 30,
    '请选 1 至 30 段',
  );
  const drafts = input.items.map((item) => {
    assert(
      sections.includes(item.section) && item.title?.trim() && item.title.length <= 110,
      '请核对板块与标题',
    );
    assert(
      Array.isArray(item.points) &&
        item.points.length > 0 &&
        item.points.length <= 12 &&
        item.points.every((p) => typeof p === 'string' && p.trim() && p.length <= 420),
      '每段需 1 至 12 条要点，每条最多 420 字',
    );
    assert(
      typeof item.text === 'string' && item.text.trim() && item.text.length <= 200000,
      '请核对原文',
    );
    const card = normalizeCard({
      ...item,
      title: clean(item.title),
      subtitle: clean(item.subtitle),
      time: clean(item.time),
      points: item.points.map((p) => clean(p)),
      selected: false,
    });
    return {
      card,
      parentIndex: item.parentIndex,
      title: card.title,
      text: item.text,
      source: '个人简历 · ' + line(clean(input.title), 48),
      category: card.section,
    };
  });
  const before = await workspace(ctx);
  if (input.include === true) assert(before.revision === input.revision, '工作台已更新，请刷新后再选材');
  for (const { card, parentIndex } of drafts) {
    if (parentIndex != null)
      assert(
        Number.isInteger(parentIndex) &&
          !card.parent &&
          card.section === projectSection &&
          canOwnProject(drafts[parentIndex]?.card),
        '请在保留的工作、实习或教育经历中选择项目归属',
      );
    if (card.parent) {
      const owner = before.cards.find((x) => x.id === card.parent.id);
      assert(canOwnProject(owner) && owner.rev === card.parent.rev, '所属经历已变化，请重新选择');
    }
  }
  const created = new Set();
  const refs = new Map();
  // Import parents before children, independently of the order in the original document.
  for (const d of [
    ...drafts.filter((d) => d.parentIndex == null),
    ...drafts.filter((d) => d.parentIndex != null),
  ]) {
    if (d.parentIndex != null) d.card.parent = refs.get(drafts[d.parentIndex]);
    const r = await addNote(ctx, d);
    const rel = '92 收集箱/' + r.name;
    // Use the reviewed text even when deduplicating. A changed existing note must not
    // silently become a new parent just because its original source text matched.
    if (canOwnProject(d.card))
      refs.set(d, { id: noteId(rel), rev: cardRevision(readCard(materialBlock(d.card))) });
    if (r.created) created.add(rel);
  }
  let pending = 0;
  if (input.include === true && created.size) {
    const w = await workspace(ctx);
    for (const c of w.cards) if (created.has(c.source)) c.selected = true;
    const saved = await saveWorkspace(ctx, w);
    pending = created.size - saved.cards.filter((c) => created.has(c.source) && c.selected).length;
  }
  return { created: created.size, duplicates: drafts.length - created.size, pending };
}

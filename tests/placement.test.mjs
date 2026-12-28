import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { context } from '../lib/base.mjs';
import { materialBlock, readCard, library } from '../lib/knowledge.mjs';
import { changeVersion, resumeHTML, saveWorkspace, versions, workspace } from '../lib/resume.mjs';
import { importSections } from '../lib/intake.mjs';
import { organize } from '../lib/organize.mjs';
import { placement } from '../lib/placement.mjs';

async function store(t) {
  const dir = await fs.mkdtemp(path.join(os.homedir(), 'pkb-placement-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return context(dir);
}
const entry = (section, title, extra = {}) => ({
  section,
  title,
  text: title + '的素材',
  points: [title + '的要点'],
  selected: true,
  ...extra,
});
const branch = entry('工作经历', '青云分馆', { id: 'a'.repeat(20), rev: 'b'.repeat(16) });
const school = entry('教育经历', '城南大学', { id: 'c'.repeat(20), rev: 'd'.repeat(16) });
const link = ({ id, rev }) => ({ id, rev });
const project = entry('项目经历', '借阅检索', { parent: link(branch) });
const extra = entry('项目经历', '独立记录');
const profile = { standaloneProjects: false };

test('先选项目后选任职也只在对应单位下显示一次，未指明的记录不分配给相邻单位', () => {
  const cards = [
    project,
    school,
    entry('项目经历', '课程实践', { parent: link(school) }),
    branch,
    extra,
  ];
  const html = resumeHTML({ profile, cards });
  assert(!html.includes('项目经历') && !html.includes('独立记录'));
  assert.equal(html.match(/class="project"/g).length, 2);
  assert.equal(html.match(/<h3 class="heading">/g).length, 2);
  assert.equal(html.match(/<h4 class="heading">/g).length, 2);
  const education = html.split('<h2>工作经历')[0];
  assert(education.includes('课程实践') && !education.includes('借阅检索'));
  assert.equal(html.match(/<strong>借阅检索<\/strong>/g).length, 1);
  assert.deepEqual(readCard(materialBlock(project)).parent, link(branch));
  assert.throws(() => materialBlock({ ...project, parent: { id: 'x' } }), /所属经历/);
  const legacy = resumeHTML({ profile: {}, cards });
  assert(legacy.includes('项目经历') && legacy.includes('独立记录'));
  assert(!legacy.split('<h2>项目经历')[1].includes('借阅检索'));
});

test('取消选择、原任职变动、删除或改为其他类型时不把项目降级为独立经历', () => {
  for (const owner of [
    { ...branch, selected: false },
    { ...branch, stale: true },
    { ...branch, rev: 'c'.repeat(16) },
    { ...branch, section: '个人作品' },
    { ...branch, id: '5'.repeat(20) },
    school,
  ]) {
    const cards = [owner, project, extra];
    assert(placement(cards).blocked.has(project));
    const html = resumeHTML({ profile: { standaloneProjects: true }, cards });
    assert(!html.includes(project.title));
    assert(html.includes(extra.title));
  }
});
test('分段导入保留明确归属，Markdown、求职画像、选材与版本使用同一层级', async (t) => {
  const ctx = await store(t);
  const initial = await workspace(ctx);
  initial.profile.standaloneProjects = false;
  const base = await saveWorkspace(ctx, initial);
  const items = [entry('项目经历', '读者查询', { parentIndex: 2 }), extra, branch, school];
  const request = { items, revision: base.revision, include: true, title: '虚构测试' };
  await assert.rejects(
    () => importSections(ctx, { ...request, items: [{ ...items[0], parentIndex: 1 }, extra] }),
    /归属/,
  );
  assert.equal((await library(ctx)).notes.length, 0);
  const result = await importSections(ctx, request);
  assert.equal(result.created, 4);
  assert.equal(result.pending, 1);
  let w = await workspace(ctx);
  const job = w.cards.find((c) => c.title === branch.title);
  const record = w.cards.find((c) => c.title === items[0].title);
  assert.deepEqual(record.parent, link(job));
  assert(record.selected && !record.modified);
  const { id } = await changeVersion(ctx, 'save', { name: '带项目', revision: w.revision });
  await organize(ctx);
  const note = await fs.readFile(path.join(ctx.vault, '01 个人画像/求职画像草稿.md'), 'utf8');
  assert(
    note.includes('### [青云分馆]') && note.includes('#### [读者查询]') && !note.includes('## 项目经历'),
  );
  job.selected = false;
  w.profile.standaloneProjects = true;
  w = await saveWorkspace(ctx, w);
  assert(!w.cards.find((c) => c.id === record.id).selected);
  const restored = await changeVersion(ctx, 'use', { id, revision: w.revision });
  assert.equal(restored.skipped, 0);
  w = await workspace(ctx);
  assert(!w.profile.standaloneProjects);
  assert(w.cards.find((c) => c.id === record.id).selected);
  const previous = await fs.readFile(path.join(ctx.vault, job.source), 'utf8');
  await fs.writeFile(
    path.join(ctx.vault, job.source),
    previous.replace('青云分馆的要点', '更新后的职责'),
  );
  w = await workspace(ctx);
  assert(!w.cards.find((c) => c.id === record.id).selected);
  assert.equal((await versions(ctx)).items[0].changed, 2);
  const changed = await changeVersion(ctx, 'use', { id, revision: w.revision });
  assert.equal(changed.skipped, 2);
  const html = resumeHTML(await workspace(ctx));
  assert(html.includes('城南大学') && !html.includes('读者查询'));
});

test('已有任职可以作为新项目的归属。过期的引用不可用于导入', async (t) => {
  const ctx = await store(t);
  const w = await workspace(ctx);
  await importSections(ctx, { items: [branch], revision: w.revision, include: true });
  const after = await workspace(ctx);
  const parent = link(after.cards[0]);
  await assert.rejects(() => importSections(ctx, { items: [project] }), /所属经历/);
  await importSections(ctx, {
    items: [{ ...project, parent }],
    include: true,
    revision: after.revision,
  });
  const html = resumeHTML(await workspace(ctx));
  assert(html.includes('借阅检索') && !html.includes('项目经历'));
});

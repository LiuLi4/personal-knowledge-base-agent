import path from 'node:path';
import { assert, md, clean, dateKey } from './base.mjs';
import { workspace } from './resume.mjs';
import { placement } from './placement.mjs';
import { generated } from './sync.mjs';

const outputs = {
  index: '00 首页/知识库导览.md',
  profile: '01 个人画像/求职画像草稿.md',
  checklist: '90 资料核对/来源与待核材料.md',
};
const categories = [
  ['方法库', /^09 方法库$/],
  ['收集箱', /^92 收集箱$/],
  ['个人画像', /个人简介|个人画像|专业技能/],
  ['学习与研究', /教育经历|学习研究|学习笔记|研究成果/],
  ['工作与实习', /工作经历|工作记录|实习经历/],
  ['项目与实践', /项目经历|项目档案|项目记录|个人探索|个人作品/],
  ['创作与账号', /个人\s*IP|自媒体|账号|GitHub 公开仓库/],
  ['近期变化', /^91 /],
  ['职业发展', /^93 /],
  ['待核资料', /^90 /],
];
const ref = (from, to, label) => {
  const relative = path.posix.relative(path.posix.dirname(from), to);
  const uri = relative
    .split('/')
    .map((part) =>
      part
        .replaceAll('%', '%25')
        .replaceAll(' ', '%20')
        .replaceAll('(', '%28')
        .replaceAll(')', '%29')
        .replaceAll('#', '%23')
        .replaceAll('?', '%3F')
        .replaceAll('|', '%7C')
        .replaceAll('<', '%3C')
        .replaceAll('>', '%3E')
        .replaceAll('\\', '%5C'),
    )
    .join('/');
  return '[' + md(clean(label)) + '](' + uri + ')';
};
const header = (title, code) => [
  '---',
  '编号: "' + code + '"',
  '范围: "本人私有"',
  '状态: "自动汇总，待复核"',
  '---',
  '',
  '# ' + title,
  '',
  '整理日期 ' + dateKey() + '。只供本人核对。请在原文补充事实，手改本页后再次生成会产生独立的更新建议。',
  '',
];

// Compute the three linked Markdown views from one snapshot. Never promote file names to claims.
export async function organize(ctx) {
  const w = await workspace(ctx);
  assert(!w.warnings.length, '存在索引或选材警告，请核实后再生成导览');
  const files = Object.values(outputs);
  const sources = w.notes.filter((n) => !files.includes(n.rel) && !n.rel.includes(' · 更新建议 '));
  const byId = new Map(w.cards.map((c) => [c.id, c]));
  const selected = w.cards.filter((c) => c.selected && !c.stale);
  const groups = new Map([...categories.map(([k]) => k), '其他笔记'].map((k) => [k, []]));
  const checklist = [
    ...header('来源与待核材料', 'PKB-SOURCES'),
    ref(outputs.checklist, outputs.index, '返回知识库导览'),
    '',
    '每件材料先确认本人角色、日期、证据位置与使用权限。选入私人简历不会自动授权公开。',
    '',
    '| 来源 | 选材状态 | 版本 |',
    '| --- | --- | --- |',
  ];
  for (const n of sources) {
    const c = byId.get(n.id);
    const subject = [n.folder, c?.section, n.title, n.snippet?.slice(0, 52)].filter(Boolean).join(' ');
    const categoryFor = (s) => categories.find(([, pattern]) => pattern.test(s))?.[0];
    const group =
      n.practice?.kind === 'study'
        ? '学习与研究'
        : n.method
          ? '方法库'
          : n.projectGroup
            ? '项目与实践'
            : categoryFor(c?.section || '') ||
              categoryFor(n.folder) ||
              categoryFor(subject) ||
              '其他笔记';
    groups.get(group).push(n);
    const status = !c ? '仅笔记' : c.stale ? '来源变化，待核对' : c.selected ? '已选入当前草稿' : '备选';
    checklist.push(
      '| ' +
        ref(outputs.checklist, n.rel, n.title) +
        ' | ' +
        status +
        ' | ' +
        n.revision.slice(0, 10) +
        ' |',
    );
  }
  if (!sources.length) checklist.push('| 尚无材料 | 从一份本人简历或经历开始 | — |');
  const profile = [
    ...header('求职画像草稿', 'PKB-PROFILE'),
    ref(outputs.profile, outputs.index, '返回知识库导览'),
    '',
    '仅引用当前勾选的求职要点，不依据目录名、账号统计或仓库归属推断个人表现。',
    '',
    '求职方向　' + (md(clean(w.profile.role)) || '待填写'),
    '',
  ];
  if (!selected.length)
    profile.push('还没有选材。可在工作台挑选核实过的个人介绍、教育、工作或代表项目，然后重新生成。', '');
  for (const [section, entries] of placement(w.cards, w.profile).sections) {
    profile.push('## ' + md(section), '');
    for (const { card, projects } of entries) {
      for (const c of [card, ...projects]) {
        profile.push(
          (c === card ? '### ' : '#### ') + ref(outputs.profile, c.source, c.title),
          '',
          md(clean([c.subtitle, c.time].filter(Boolean).join(' · '))),
          '',
          ...c.points.map((p) => '- ' + md(clean(p))),
          '',
        );
      }
    }
  }
  const index = [
    ...header('知识库导览', 'PKB-INDEX'),
    ref(outputs.index, outputs.profile, '求职画像草稿') +
      ' · ' +
      ref(outputs.index, outputs.checklist, '来源与待核材料'),
    '',
    '共 ' +
      sources.length +
      ' 篇来源笔记，' +
      selected.length +
      ' 条已选材料。下一次整理时打开原笔记，补上背景、我的决定、验证方式和实际结果。',
    '',
  ];
  if (!sources.length)
    index.push(
      '## 开始使用',
      '',
      '1. 在工作台的「知识库」导入一份简历或写一篇项目记录。',
      '2. 从「资料同步」挑选允许盘点的目录，按需核实正文。',
      '3. 选择有依据的经历后，重新生成导览与画像。',
      '',
    );
  for (const [label, rows] of groups)
    if (rows.length) {
      index.push('## ' + label, '');
      let last = '';
      for (const n of rows) {
        const group = n.rel.split('/').slice(1, -1).join(' / ');
        if (group !== last) {
          if (group || last) index.push('', '### ' + (group ? md(group) : '本级笔记'), '');
          last = group;
        }
        index.push(
          '- ' +
            ref(outputs.index, n.rel, n.title) +
            (n.practice
              ? ' · ' +
                md(
                  [n.status, n.practice.version, n.practice.updated.slice(0, 10)]
                    .filter(Boolean)
                    .join(' · '),
                )
              : ''),
        );
      }
      index.push('');
    }
  const views = { profile, checklist, index };
  const results = {};
  for (const lines of Object.values(views))
    assert(Buffer.byteLength(lines.join('\n')) < 2 * 1024 * 1024, '汇总超过 2 MB，请先缩小资料范围');
  for (const [key, lines] of Object.entries(views)) {
    const dir = path.posix.dirname(outputs[key]);
    const name = path.posix.basename(outputs[key], '.md');
    const body = lines.join('\n').trimEnd() + '\n';
    results[key] = await generated(ctx, dir, name, body);
  }
  return { results, selected: selected.length, count: sources.length };
}
